import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  ACTIONS,
  AUTOMATIC_TRANSITIONS,
  automaticTransitionsAfter,
  addDays,
  computeTimeLimit,
  daysUnderCeiling,
  effectViolations,
  envelopeEffectViolations,
  lawArticles,
  limitRuleFor,
  moroccoDay,
  startOfMoroccoDay,
  type AutomaticRecord,
  type CaseEffects,
  type CaseFact,
  type CaseSnapshot,
  type CaseStatus,
  type DeadlineCode,
  type EffectViolation,
  type EnvelopeSnapshot,
  type LegalBasis,
  type ProcedureAction,
  type TimeLimitUncertainty,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { appendEvent, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import type { ErrorCode } from '../http/responses';
import { asJson } from '../json';
import { registeredOutages } from '../outages/register';
import { holidayCalendar, NoRuleInForceError, ruleSetId, timeLimitRules } from '../rules/store';
import { staleRolls } from './hearing-roll';
import { envelopeSnapshot } from '../envelopes/snapshot';
import { caseSnapshot, DERIVED_CASE_FACTS } from './snapshot';

// The one place that applies what the core's declarative table
// (packages/core/src/procedure/transitions.ts) says an act does (independent
// review IR-10, decision 73): its next status, the facts it sets and clears,
// the time limits it meets, closes and opens. It runs inside the act's
// transaction, after the act's own executor, then rebuilds the snapshot and asks the core whether
// every declared effect holds; if one does not, the transaction fails and
// nothing of the act stays. Every effect is recorded in the event log with the
// act's legal basis (IR-12). The executors of the acts are registered through
// actExecutors() below and run only from here. After an act, the automatic
// transitions that follow it on the file as it left it (the core's
// automaticTransitionsAfter) are applied here too, each with its own executor
// and its own events, no actor, and verified as an act is (Phase 3, lot 4هـ):
// a transition whose effect does not hold fails the whole act.

type Tx = Prisma.TransactionClient;

/** How a limit the act opens runs, which the table cannot know: the executor states it. */
export interface LimitStatement {
  /** the party the limit runs against; the file when null or not given */
  readonly partyId?: string | null;
  /**
   * the event it runs from (a service, an order…); the act itself when not given. Not later
   * than the act, nor earlier than the file's registration (review of the IR-10 fix).
   */
  readonly trigger?: Date;
  /** whether that event was done electronically (art. 602, last paragraph; art. 639) */
  readonly electronic: boolean;
  /** the day the judge set, for a limit the judge fixes (arts. 6, 77, 124); not before the trigger's day */
  readonly fixedDate?: string;
  /** the days the judge fixed under the ceiling of the rule (art. 119; IR-22); absent: the rule's own */
  readonly days?: number;
  /**
   * what the limit relies on beyond its rule that is not settled, which the executor knows (a receipt notice in an
   * account that is not a lawyer's, open question 2; an unknown place taken as the longest, open question 88: lot 5د)
   */
  readonly uncertainties?: readonly TimeLimitUncertainty[];
  /** the measure of investigation the limit belongs to (lot 4و): that of the expert it lets challenge, or that must report */
  readonly investigationId?: string;
  /** the order of the preparation the limit belongs to (lot 4ح) */
  readonly preparationOrderId?: string;
}

/** An order of the preparation met, on a day of Morocco (YYYY-MM-DD). */
export interface OrderMet {
  readonly orderId: string;
  readonly on: string;
}

export type LimitStatements = Partial<Record<DeadlineCode, readonly LimitStatement[]>>;

/** A declaration that cannot be carried out, or an effect that does not hold after the act. */
export class DeclaredEffectError extends Error {
  constructor(
    readonly action: string,
    readonly reason: string,
    readonly violations: readonly EffectViolation[] = [],
  ) {
    super(`declared effects of ${action}: ${reason}${violations.length > 0 ? ` ${JSON.stringify(violations)}` : ''}`);
    this.name = 'DeclaredEffectError';
  }

  /** The cause the refusal is recorded with (V-09): the reason without the limit it names. */
  override get cause(): string {
    const head = this.reason.split(':')[0] ?? this.reason;
    return head === 'NOT_HELD' ? 'EFFECT_NOT_HELD' : head;
  }

  /**
   * Whether the failure is the user's to know, not a fault of the platform: a time-limit table
   * not in force on the day a limit runs from (V-09). Every other cause is a disagreement
   * between the declaration and the executor.
   */
  get declaredRefusal(): boolean {
    return this.cause === 'NO_RULE_IN_FORCE';
  }
}

/**
 * The derived facts the applier writes itself: each is read from a column that
 * records the moment it was established (decision 73). The other derived facts
 * are read from rows the act's executor writes (a hearing, a document, a
 * decision, a signature circle): the applier only verifies them.
 */
const MOMENT_COLUMNS = {
  REGISTRATION_STAMPED: 'registrationStampedAt',
  REFERRED_TO_PROSECUTION: 'referredToProsecutionAt',
  REFERRED_TO_COMMISSIONER: 'referredToCommissionerAt',
} as const satisfies Partial<Record<CaseFact, string>>;
type MomentColumn = (typeof MOMENT_COLUMNS)[keyof typeof MOMENT_COLUMNS];
const momentColumn = (fact: CaseFact): MomentColumn | undefined => (MOMENT_COLUMNS as Partial<Record<CaseFact, MomentColumn>>)[fact];

/** What the applier carries out: an act's declaration, or an automatic transition's (lot 4هـ). */
export type Declaration = CaseEffects & {
  readonly code: string;
  /** what an automatic transition records outside the file, verified after it */
  readonly records?: readonly AutomaticRecord[];
};

export interface ApplyInput {
  readonly caseFileId: string;
  /** the act's declaration, from the core's table, or an automatic transition's */
  readonly action: Declaration;
  /** the snapshot the act was authorized on, inside its transaction */
  readonly before: CaseSnapshot;
  readonly actor: EventActor | null;
  /** the platform time of the act */
  readonly now: Date;
  readonly limits?: LimitStatements;
  /** the legal basis its events carry; the act's, from the core's table, when not given */
  readonly legalBasis?: LegalBasis;
  /** the party the act's party facts (setsParty) are for, as its executor names it; none: no party fact is set */
  readonly party?: string | null;
  /** the parties they are for, when the act serves several at once («تنفيذ» depositing summonses: lot 5د) */
  readonly parties?: readonly string[];
  /** the parties whose service the act's summons begins anew (clearsParty; lot 5ب); none: no party fact is ended */
  readonly renewedParties?: readonly string[];
  /** the act records what has no effect: a service done after the hearing its summons called to (art. 88; lot 5ب); it opens no limit */
  readonly withoutEffect?: boolean;
  /**
   * the limits the service of the envelope the act concerns opens, declared by the act that ordered it
   * (transitions.ts «opensOnService»: the warning's limit, art. 77): opened by this act as if it declared them
   */
  readonly onService?: readonly DeadlineCode[];
  /**
   * The parties whose limits the act meets and closes, when it ends one party's limit and not another's (the tenth day
   * of one party, lot 7: F3-35); none given, every running limit of the code in the file.
   */
  readonly endsLimitsOf?: readonly string[];
  /**
   * the order of the preparation whose limit the act meets, and no other's (lot 4ح), and the day it was met: a limit whose last
   * day is not before it is met whenever that is recorded (a payment at the counter; review R4H-3)
   */
  readonly endsLimitsOfOrder?: OrderMet;
}

export interface AppliedEffects {
  readonly status: CaseStatus;
  readonly opened: readonly { readonly id: string; readonly code: DeadlineCode; readonly partyId: string | null }[];
  readonly closed: readonly string[];
}

export async function applyDeclaredEffects(tx: Tx, input: ApplyInput): Promise<AppliedEffects> {
  const { caseFileId, before, actor, now } = input;
  // What the service of an envelope opens is the ordering act's declaration, carried by the act of service.
  const action: Declaration = input.withoutEffect
    ? { ...input.action, opens: [] }
    : input.onService && input.onService.length > 0
      ? { ...input.action, opens: [...new Set([...input.action.opens, ...input.onService])] }
      : input.action;
  const code = action.code;
  const legalBasis = input.legalBasis ?? basisOf(code, now, { kind: 'case', snapshot: before });
  const statements = input.limits ?? {};

  // What the executor states is what the table declares, no more, no less.
  for (const limit of Object.keys(statements) as DeadlineCode[]) {
    if (!action.opens.includes(limit)) throw new DeclaredEffectError(code, `LIMIT_NOT_DECLARED:${limit}`);
  }
  for (const limit of action.opens) {
    if ((statements[limit] ?? []).length === 0) throw new DeclaredEffectError(code, `LIMIT_NOT_STATED:${limit}`);
  }
  const parties = new Set(before.parties.map((p) => p.partyId));

  await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
  const file = await tx.caseFile.findUniqueOrThrow({
    where: { id: caseFileId },
    select: {
      status: true,
      facts: true,
      createdAt: true,
      registeredAt: true,
      registrationStampedAt: true,
      referredToProsecutionAt: true,
      referredToCommissionerAt: true,
    },
  });

  // 1. The facts and the status. A stored fact is added once and retracted only by a declaration
  // (clears); a moment keeps the first one. A derived fact is the executor's data: only verified.
  const added = action.sets.filter((f) => !DERIVED_CASE_FACTS.has(f) && !file.facts.includes(f));
  const retracted = action.clears.filter((f) => !DERIVED_CASE_FACTS.has(f));
  const facts = [...file.facts.filter((f) => !(retracted as readonly string[]).includes(f)), ...added];
  const moments: Partial<Record<MomentColumn, Date>> = {};
  for (const fact of action.sets) {
    const column = momentColumn(fact);
    if (column && file[column] === null) moments[column] = now;
  }
  const data: Prisma.CaseFileUpdateInput = {
    ...moments,
    ...(added.length > 0 || facts.length !== file.facts.length ? { facts: { set: facts } } : {}),
    ...(action.nextStatus ? { status: action.nextStatus } : {}),
  };
  if (Object.keys(data).length > 0) await tx.caseFile.update({ where: { id: caseFileId }, data });
  if (action.sets.length > 0) {
    await appendEvent(tx, { action: 'case.facts.set', details: { caseFileId, action: code, facts: action.sets.join(':') }, caseFileId, actor, legalBasis });
  }
  if (action.clears.length > 0) {
    await appendEvent(tx, { action: 'case.facts.cleared', details: { caseFileId, action: code, facts: action.clears.join(':') }, caseFileId, actor, legalBasis });
  }

  // 1b. The party facts (setsParty), for each party the executor names, each added once; none named, none set.
  const partySets = (action as Partial<ProcedureAction>).setsParty ?? [];
  const named = [...new Set([...(input.party ? [input.party] : []), ...(input.parties ?? [])])];
  for (const partyId of partySets.length > 0 ? named : []) {
    if (!parties.has(partyId)) throw new DeclaredEffectError(code, 'NOT_A_PARTY:setsParty');
    const party = await tx.caseParty.findUniqueOrThrow({ where: { id: partyId }, select: { facts: true } });
    const addedToParty = partySets.filter((f) => !party.facts.includes(f));
    if (addedToParty.length > 0) {
      await tx.caseParty.update({ where: { id: partyId }, data: { facts: { set: [...party.facts, ...addedToParty] } } });
      await appendEvent(tx, { action: 'case.party-facts.set', details: { caseFileId, partyId, action: code, facts: addedToParty.join(':') }, caseFileId, actor, legalBasis });
    }
  }

  // 1c. The party facts it ends (clearsParty), for each party whose service begins anew.
  const partyClears: readonly string[] = (action as Partial<ProcedureAction>).clearsParty ?? [];
  for (const partyId of new Set(input.renewedParties ?? [])) {
    if (!parties.has(partyId) || partyClears.length === 0) throw new DeclaredEffectError(code, 'NOT_A_PARTY:clearsParty');
    const party = await tx.caseParty.findUniqueOrThrow({ where: { id: partyId }, select: { facts: true } });
    const ended = party.facts.filter((f) => partyClears.includes(f));
    if (ended.length === 0) continue;
    await tx.caseParty.update({ where: { id: partyId }, data: { facts: { set: party.facts.filter((f) => !ended.includes(f)) } } });
    await appendEvent(tx, { action: 'case.party-facts.cleared', details: { caseFileId, partyId, action: code, facts: ended.join(':') }, caseFileId, actor, legalBasis });
  }

  // 2. The limits it meets (the act they awaited, done within them: MET) and those it ends
  // without meeting them (CLOSED): those still running; one elapsed stays elapsed.
  const closed: string[] = [];
  const ending = [
    ...action.meets.map((limit) => ({ limit, status: 'MET' as const, event: 'case.time-limit.met' as const })),
    ...action.closes.map((limit) => ({ limit, status: 'CLOSED' as const, event: 'case.time-limit.closed' as const })),
  ];
  for (const { limit, status, event } of ending) {
    const running = await tx.timeLimit.findMany({
      where: {
        caseFileId,
        ruleCode: limit,
        ...(input.endsLimitsOfOrder
          ? { preparationOrderId: input.endsLimitsOfOrder.orderId, status: { in: ['RUNNING', 'ELAPSED'] }, lastDay: { gte: input.endsLimitsOfOrder.on } }
          : { status: 'RUNNING', endsAt: { gt: now } }),
        ...(input.endsLimitsOf ? { partyId: { in: [...input.endsLimitsOf] } } : {}),
      },
      orderBy: { startsAt: 'asc' },
      select: { id: true },
    });
    for (const row of running) {
      await tx.timeLimit.update({ where: { id: row.id }, data: { status, closedAt: now } });
      await appendEvent(tx, { action: event, details: { caseFileId, timeLimitId: row.id, action: code, ruleCode: limit }, caseFileId, actor, legalBasis });
      closed.push(row.id);
    }
  }

  // 3. The limits it opens, each computed by the core's engine with the time-limit table in force
  // on the day of its trigger and the calendar of holidays in force on the day of the computation
  // (art. 603: the days the texts in force declare holidays; the latest calendar is the most
  // complete, decision 73), and kept with what the computation relied on.
  const registered = file.registeredAt ?? file.createdAt;
  let calendar: Awaited<ReturnType<typeof holidayCalendar>> | null = null;
  // The outage register (art. 639; decision 111): read in the event log's transaction, which serializes every
  // write of the register, so that a limit opened now sees every outage recorded before it.
  let outages: Awaited<ReturnType<typeof registeredOutages>> | null = null;
  const opened: { id: string; code: DeadlineCode; partyId: string | null }[] = [];
  for (const limit of action.opens) {
    for (const statement of statements[limit] ?? []) {
      const partyId = statement.partyId ?? null;
      if (partyId !== null && !parties.has(partyId)) throw new DeclaredEffectError(code, `NOT_A_PARTY:${limit}`);
      const trigger = statement.trigger ?? now;
      // An event that has not happened, or that happened before the file was in the register,
      // would choose an arbitrary table and open a limit elapsed at once.
      if (trigger.getTime() > now.getTime()) throw new DeclaredEffectError(code, `TRIGGER_AFTER_ACT:${limit}`);
      if (trigger.getTime() < registered.getTime()) throw new DeclaredEffectError(code, `TRIGGER_BEFORE_FILE:${limit}`);
      if (statement.fixedDate !== undefined && statement.fixedDate < moroccoDay(trigger)) throw new DeclaredEffectError(code, `FIXED_DATE_BEFORE_TRIGGER:${limit}`);
      // No table in force on the trigger's day is a declared refusal, recorded with its cause (V-09).
      let rules: Awaited<ReturnType<typeof timeLimitRules>>;
      try {
        rules = await timeLimitRules(trigger);
      } catch (error) {
        if (error instanceof NoRuleInForceError) throw new DeclaredEffectError(code, `NO_RULE_IN_FORCE:${limit}`);
        throw error;
      }
      // Of the table in force on the trigger's day, or of the one in force now when its rule states that it applies from an
      // earlier day (the eight days of art. 27 of a brief filed before version 2026-12-22.1; lot 4ز, R4G-7).
      const found = limitRuleFor(limit, moroccoDay(trigger), rules, await timeLimitRules(now));
      if (!found) throw new DeclaredEffectError(code, `NO_RULE:${limit}`);
      const { rule } = found;
      rules = found.set;
      if ((rule.fixedByJudge === true) !== (statement.fixedDate !== undefined)) throw new DeclaredEffectError(code, `FIXED_DATE:${limit}`);
      if (statement.days !== undefined && !daysUnderCeiling(rule, statement.days)) throw new DeclaredEffectError(code, `DAYS_ABOVE_CEILING:${limit}`);
      calendar ??= await holidayCalendar(now);
      outages ??= await registeredOutages(tx, now);
      const result = computeTimeLimit({
        rule,
        settings: rules.settings,
        trigger,
        electronic: statement.electronic,
        calendar,
        outages,
        ...(statement.fixedDate !== undefined ? { fixedDate: statement.fixedDate } : {}),
        ...(statement.days !== undefined ? { days: statement.days } : {}),
      });
      const id = randomUUID();
      await tx.timeLimit.create({
        data: {
          id,
          caseFileId,
          ruleCode: limit,
          ruleSetId: await ruleSetId('TIME_LIMITS', rules.version),
          partyId,
          investigationId: statement.investigationId ?? null,
          preparationOrderId: statement.preparationOrderId ?? null,
          startsAt: result.startsAt,
          endsAt: result.endsAt,
          lastDay: result.lastDay,
          // The last day before any outage, from which the register computes it again (decision 111).
          baseLastDay: result.baseLastDay,
          baseEndsAt: result.outageIds.length > 0 ? startOfMoroccoDay(addDays(result.baseLastDay, 1)) : result.endsAt,
          outageIds: [...result.outageIds],
          electronic: statement.electronic,
          status: result.endsAt.getTime() > now.getTime() ? 'RUNNING' : 'ELAPSED',
          // As the seeded limits (review P1-A-09), with the act and the trigger it was computed from.
          computation: asJson({
            action: code,
            trigger: trigger.toISOString(),
            fixedDate: statement.fixedDate ?? null,
            days: statement.days ?? null,
            steps: result.steps,
            articles: result.articles,
            ruleVersion: rules.version,
            calendarVersion: calendar.version,
            coversUntil: calendar.coversUntil,
            uncertainties: [...result.uncertainties, ...(statement.uncertainties ?? [])],
          }),
        },
      });
      await appendEvent(tx, {
        action: 'case.time-limit.opened',
        details: {
          caseFileId,
          timeLimitId: id,
          action: code,
          ruleCode: limit,
          ruleVersion: rules.version,
          calendarVersion: calendar.version,
          partyId,
          lastDay: result.lastDay,
          uncertain: result.uncertainties.length + (statement.uncertainties ?? []).length > 0,
        },
        caseFileId,
        actor,
        legalBasis,
      });
      opened.push({ id, code: limit, partyId });
    }
  }

  // 4. The status, recorded with the act it follows.
  if (action.nextStatus) {
    await appendEvent(tx, { action: 'case.transition.recorded', details: { action: code, fromStatus: file.status, toStatus: action.nextStatus }, caseFileId, actor, legalBasis });
  }

  // 5. Every declared effect holds in the snapshot rebuilt after the act, or nothing of it stays.
  const after = await caseSnapshot(caseFileId, now, { db: tx });
  if (!after) throw new DeclaredEffectError(code, 'NO_FILE');
  const violations = effectViolations(action, before, after, opened, now, input.endsLimitsOf, input.endsLimitsOfOrder?.orderId);
  if (violations.length > 0) throw new DeclaredEffectError(code, 'NOT_HELD', violations);
  // 6. What a transition records outside the file holds too: the roll of every hearing still to come the
  // file is or was listed in is, in its latest version, the hearing's list now (lot 4هـ, plan decision 4;
  // a hearing held or begun keeps its roll, review of lot 4هـ, S-1).
  if ((action.records ?? []).includes('HEARING_ROLL') && (await staleRolls(tx, caseFileId, now)).length > 0) {
    throw new DeclaredEffectError(code, 'NOT_HELD:HEARING_ROLL');
  }
  return { status: after.status, opened, closed };
}

// ---------------------------------------------------------------------------
// The registry of the executors of the acts.

/** What an act receives: a JSON body, or the bytes of a document and its query. */
export interface ExecutorInput {
  readonly body: unknown;
  readonly bytes: Uint8Array | null;
  readonly query: Readonly<Record<string, string>>;
  /** the key of the request the browser generated (L4D-C7; lot 5د): the same key is answered with the first result */
  readonly requestKey?: string;
}

export interface Prepared<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Invalid {
  readonly ok: false;
  readonly status: number;
  readonly code: ErrorCode;
  readonly reason: string;
}

export interface ActContext<T> {
  readonly tx: Tx;
  readonly caseFileId: string;
  /** the snapshot the act was authorized on, inside its transaction */
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly value: T;
}

export interface ActResult {
  /** what the route answers */
  readonly data: Record<string, unknown>;
  /** how each limit the table declares the act opens runs */
  readonly limits?: LimitStatements;
  /** the basis of the act when its input narrows the table's (the grounds of a warning, decision 124) */
  readonly legalBasis?: LegalBasis;
  /** the party the act's declared party facts are for (setsParty); none: no party fact is set */
  readonly party?: string | null;
  /** the parties they are for, when the act serves several at once (lot 5د) */
  readonly parties?: readonly string[];
  /** the parties whose service its summons begins anew (clearsParty; lot 5ب) */
  readonly renewedParties?: readonly string[];
  /** it recorded a service without effect, and opens nothing (lot 5ب) */
  readonly withoutEffect?: boolean;
  /** the limits the service of the act's envelope opens, declared by the act that ordered it (opensOnService) */
  readonly onService?: readonly DeadlineCode[];
  /** the parties whose limits the act meets or closes, when it ends one party's and not another's (lot 4أ, F3-47) */
  readonly endsLimitsOf?: readonly string[];
  /** the order of the preparation whose limit the act meets, and the day it was met (lot 4ح) */
  readonly endsLimitsOfOrder?: OrderMet;
}

/** The executor of an act: what is particular to it. What the table declares is the applier's. */
export interface ActExecutor<T> {
  readonly input: 'json' | 'upload';
  /**
   * Validation outside the transaction; an upload's bytes are stored here, under a generated key, and
   * the actor's signing secret is checked here, before anything is written (as at the filing, art. 76).
   */
  prepare(input: ExecutorInput, caseFileId: string, now: Date, subject: UserSubject): Promise<Prepared<T> | Invalid>;
  run(context: ActContext<T>): Promise<ActResult>;
}

export interface ActRegistry {
  /** the acts that have an executor */
  codes(): readonly string[];
  kind(code: string): 'json' | 'upload' | null;
  prepare(code: string, input: ExecutorInput, caseFileId: string, now: Date, subject: UserSubject): Promise<Prepared<unknown> | Invalid>;
  /** the act's executor, then what the table declares for it, in the act's transaction */
  execute(code: string, context: ActContext<unknown>): Promise<Record<string, unknown>>;
}

/** What an automatic transition's executor receives: the file as the act left it, inside its transaction. */
export interface TransitionContext {
  readonly tx: Tx;
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  /** the act it follows */
  readonly after: string;
  readonly now: Date;
  /** the transition's own articles */
  readonly legalBasis: LegalBasis;
}

/** The executor of an automatic transition: what is particular to it (what it records, whom it tells). */
export interface TransitionExecutor {
  run(context: TransitionContext): Promise<void>;
  /** how the limits the transition declares it opens run (the month counter, lot 4ج), stated after run */
  limits?(context: TransitionContext): Promise<LimitStatements>;
}

/**
 * The only way to register the executors of the acts: each must be a state-changing act of a file in
 * the core's table; and those of the automatic transitions, each a transition of the core's table. A
 * transition following a registered act that informs, records or files must have its executor.
 */
export function actExecutors(entries: Readonly<Record<string, ActExecutor<never>>>, automatic: Readonly<Record<string, TransitionExecutor>> = {}): ActRegistry {
  const table = new Map<string, { readonly executor: ActExecutor<unknown>; readonly action: ProcedureAction }>();
  for (const [code, executor] of Object.entries(entries)) {
    const action = ACTIONS[code]?.procedure;
    if (!action || action.resource !== 'case' || !action.changesState) throw new Error(`executor: ${code} is not a procedural act on a file`);
    table.set(code, { executor, action });
  }
  for (const code of Object.keys(automatic)) {
    if (!AUTOMATIC_TRANSITIONS.some((t) => t.code === code)) throw new Error(`executor: ${code} is not an automatic transition of the core`);
  }
  for (const code of table.keys()) {
    for (const t of AUTOMATIC_TRANSITIONS.filter((x) => x.after.includes(code))) {
      const particular = t.notifies.length > 0 || t.records.length > 0 || t.files !== null;
      if (particular && !Object.hasOwn(automatic, t.code)) throw new Error(`executor: ${t.code} follows ${code} and has no executor`);
    }
  }
  const entry = (code: string) => {
    const found = table.get(code);
    if (!found) throw new Error(`executor: no executor for ${code}`);
    return found;
  };
  return {
    codes: () => [...table.keys()],
    kind: (code) => table.get(code)?.executor.input ?? null,
    prepare: (code, input, caseFileId, now, subject) => entry(code).executor.prepare(input, caseFileId, now, subject),
    async execute(code, context) {
      const { executor, action } = entry(code);
      const result = await executor.run(context);
      await applyActResult(context, action, result, automatic);
      return result.data;
    },
  };
}

/** What the table declares for the act, after its executor; then the automatic transitions that follow it. */
async function applyActResult(
  context: ActContext<unknown>,
  action: ProcedureAction,
  result: ActResult,
  automatic: Readonly<Record<string, TransitionExecutor>>,
  afterEffects?: () => Promise<void>,
): Promise<void> {
  const code = action.code;
  await applyDeclaredEffects(context.tx, {
    caseFileId: context.caseFileId,
    action,
    before: context.snapshot,
    actor: context.actor,
    now: context.now,
    ...(result.limits ? { limits: result.limits } : {}),
    ...(result.legalBasis ? { legalBasis: result.legalBasis } : {}),
    ...(result.party !== undefined ? { party: result.party } : {}),
    ...(result.parties !== undefined ? { parties: result.parties } : {}),
    ...(result.onService ? { onService: result.onService } : {}),
    ...(result.endsLimitsOf ? { endsLimitsOf: result.endsLimitsOf } : {}),
    ...(result.renewedParties ? { renewedParties: result.renewedParties } : {}),
    ...(result.withoutEffect ? { withoutEffect: true } : {}),
    ...(result.endsLimitsOfOrder ? { endsLimitsOfOrder: result.endsLimitsOfOrder } : {}),
  });
  if (afterEffects) await afterEffects();
  // The automatic transitions that follow the act on the file as it left it, each applied and
  // verified as an act, with its own events and no actor (lot 4هـ).
  const { tx, caseFileId, now } = context;
  let left = await caseSnapshot(caseFileId, now, { db: tx });
  if (!left) throw new DeclaredEffectError(code, 'NO_FILE');
  for (const transition of automaticTransitionsAfter(code, left, now)) {
    const legalBasis = lawArticles(...transition.articles);
    await appendEvent(tx, { action: 'case.transition.automatic', details: { caseFileId, transition: transition.code, after: code }, caseFileId, actor: null, legalBasis });
    const run = automatic[transition.code];
    const transitionContext: TransitionContext = { tx, caseFileId, snapshot: left, after: code, now, legalBasis };
    if (run) await run.run(transitionContext);
    const limits = run?.limits ? await run.limits(transitionContext) : undefined;
    await applyDeclaredEffects(tx, { caseFileId, action: transition, before: left, actor: null, now, legalBasis, ...(limits ? { limits } : {}) });
    left = await caseSnapshot(caseFileId, now, { db: tx });
    if (!left) throw new DeclaredEffectError(transition.code, 'NO_FILE');
  }
}

// ---------------------------------------------------------------------------
// The acts on an envelope, the bailiff's (Phase 3, lot 6أ; decision 140): authorized by the core on the envelope's
// snapshot; what the table declares for the file is applied as for an act on the file, and what it declares for the
// envelope (its next status, its facts, its bailiff released) is verified on the envelope rebuilt after it.

export interface EnvelopeActContext<T> extends ActContext<T> {
  readonly envelopeId: string;
  /** the envelope's snapshot the act was authorized on, inside its transaction */
  readonly envelope: EnvelopeSnapshot;
}

export interface EnvelopeActExecutor<T> {
  readonly input: 'json' | 'upload';
  /** validation outside the transaction (the bailiff's signing secret is checked here, lot 6ب) */
  prepare(input: ExecutorInput, envelopeId: string, now: Date, subject: UserSubject): Promise<Prepared<T> | Invalid>;
  run(context: EnvelopeActContext<T>): Promise<ActResult>;
  /** what the answer adds once the table's effects are applied (the tenth day a refusal opened: lot 6ب) */
  complete?(context: EnvelopeActContext<T>): Promise<Record<string, unknown>>;
}

export interface EnvelopeActRegistry {
  codes(): readonly string[];
  has(code: string): boolean;
  kind(code: string): 'json' | 'upload' | null;
  prepare(code: string, input: ExecutorInput, envelopeId: string, now: Date, subject: UserSubject): Promise<Prepared<unknown> | Invalid>;
  execute(code: string, context: EnvelopeActContext<unknown>): Promise<Record<string, unknown>>;
}

/** The only way to register the executors of the acts on an envelope: each an act of the core's table on an envelope. */
export function envelopeActExecutors(
  entries: Readonly<Record<string, EnvelopeActExecutor<never>>>,
  automatic: Readonly<Record<string, TransitionExecutor>> = {},
): EnvelopeActRegistry {
  const table = new Map<string, { readonly executor: EnvelopeActExecutor<unknown>; readonly action: ProcedureAction }>();
  for (const [code, executor] of Object.entries(entries)) {
    const action = ACTIONS[code]?.procedure;
    if (!action || action.resource !== 'envelope' || !action.changesState) throw new Error(`executor: ${code} is not a procedural act on an envelope`);
    table.set(code, { executor, action });
  }
  const entry = (code: string) => {
    const found = table.get(code);
    if (!found) throw new Error(`executor: no executor for ${code}`);
    return found;
  };
  return {
    codes: () => [...table.keys()],
    has: (code) => table.has(code),
    kind: (code) => table.get(code)?.executor.input ?? null,
    prepare: (code, input, envelopeId, now, subject) => entry(code).executor.prepare(input, envelopeId, now, subject),
    async execute(code, context) {
      const { executor, action } = entry(code);
      const result = await executor.run(context);
      await applyActResult(context, action, result, automatic, async () => {
        const after = await envelopeSnapshot(context.envelopeId, context.tx);
        if (!after) throw new DeclaredEffectError(code, 'NO_ENVELOPE');
        const violations = envelopeEffectViolations(action, context.envelope, after);
        if (violations.length > 0) throw new DeclaredEffectError(code, `NOT_HELD:ENVELOPE ${JSON.stringify(violations)}`);
      });
      return executor.complete ? { ...result.data, ...(await executor.complete(context)) } : result.data;
    },
  };
}
