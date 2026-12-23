import 'server-only';
import {
  CONCLUSION_KINDS,
  delegatingLawyers,
  moroccoDay,
  organisationReach,
  startOfMoroccoDay,
  subjectMayHold,
  viewScope,
  type CaseFact,
  type Condition,
  SERVICE_ENVELOPE_PURPOSES,
  MEASURE_DEADLINES,
  type DeadlineCode,
  type DeadlineState,
  type FileScope,
  type PartyCondition,
  type PartyFact,
  type Relation,
  type ScopeBranch,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { inForce } from '../assignment/delegations';
import { MINUTES_DUTIES } from '../hearings/minutes-state';
import { CERTIFICATE_TO_ASSESS, DERIVED_CASE_FACTS, EXPERT_STANDS, INVESTIGATION_FACT_COLUMNS, JUDGMENT_DECISION_KINDS, MEASURE_FACTS, MEASURE_SERVICE_FAILED, pendingSummons, PREPARATION_FACTS, PREPARATION_PARTY_FACTS, PROSECUTION_FACTS, REPLY_ORDER_TO_COME, WRITTEN_ORDER_AWAITED } from './snapshot';

// The query of a list (independent review IR-11; decisions 75 and 76): a scope
// of the core (packages/core/src/scope.ts) translated into a where clause on
// CaseFile. Every relation, status, kind and condition of the table is read
// from the data the snapshot reads it from (snapshot.ts): the file's columns,
// its stored facts, the latest investigation (as the database marks it), the
// hearing on the platform's day, the parties' facts and time limits, the
// judgment's signature circle. Nothing is left out, so that the query selects
// the files the core grants and no other, and a page holds what it counts; the
// core still decides each row shown. What a relation asks of the subject alone
// is the core's (subjectMayHold). Nothing here decides by role.
//
// Every list is bound by the files the subject may open (case.view): the two
// exported translations always add viewScope. Each part of a where clause is
// written so that its negation (outsideScopeWhere) is the files where it does
// not hold: a nullable column is compared only once it is known not to be null.

type Where = Prisma.CaseFileWhereInput;
type PartyWhere = Prisma.CasePartyWhereInput;
type LimitWhere = Prisma.TimeLimitWhereInput;

/** A where clause no file satisfies. */
const NOTHING: Where = { id: { in: [] } };

/** The platform's time, and its day in Morocco, for the facts that depend on them. */
interface At {
  readonly now: Date;
  readonly day: string;
  readonly dayStart: Date;
}

function at(now: Date): At {
  const day = moroccoDay(now);
  return { now, day, dayStart: startOfMoroccoDay(day) };
}

/** A fact of the file's next hearing (snapshot.ts): held; else to come; else in session if on the platform's day. */
function hearingFact(hearing: (t: At) => Prisma.HearingWhereInput) {
  return (t: At) => ({
    holds: { AND: [{ nextHearingId: { not: null } }, { nextHearing: { is: hearing(t) } }] },
    not: { OR: [{ nextHearingId: null }, { nextHearing: { is: { NOT: hearing(t) } } }] },
  });
}

/** A fact of the judgment (the decision of a judgment's kind) or of its signature circle. */
function judgmentFact(decision: Prisma.DecisionWhereInput) {
  const where: Where = { decisions: { some: { kind: { in: [...JUDGMENT_DECISION_KINDS] }, ...decision } } };
  return () => ({ holds: where, not: { NOT: where } });
}

/** A fact of the latest investigation, from its column. */
function investigationFact(column: (typeof INVESTIGATION_FACT_COLUMNS)[keyof typeof INVESTIGATION_FACT_COLUMNS]) {
  const where: Where = { investigations: { some: { latest: true, [column]: { not: null } } } };
  return () => ({ holds: where, not: { NOT: where } });
}

/** A fact read from a column's moment: set or not. */
function momentFact(column: 'registrationStampedAt' | 'referredToProsecutionAt' | 'referredToCommissionerAt') {
  return () => ({ holds: { [column]: { not: null } } as Where, not: { [column]: null } as Where });
}

/** Every derived fact (snapshot.ts, DERIVED_CASE_FACTS), as the snapshot derives it. */
const DERIVED_WHERE: Readonly<Record<string, (t: At) => { readonly holds: Where; readonly not: Where }>> = {
  REGISTRATION_STAMPED: momentFact('registrationStampedAt'),
  REFERRED_TO_PROSECUTION: momentFact('referredToProsecutionAt'),
  REFERRED_TO_COMMISSIONER: momentFact('referredToCommissionerAt'),
  ELECTRONIC_DOCUMENT: () => {
    const where: Where = { documents: { some: { generated: false, channel: 'ELECTRONIC' } } };
    return { holds: where, not: { NOT: where } };
  },
  ENVELOPES_READY: () => {
    const where: Where = { envelopes: { some: { status: 'READY' } } };
    return { holds: where, not: { NOT: where } };
  },
  // «شهادة ورقية منتظرة» (RV-01): an envelope dispatched by a paper channel whose certificate has not come back.
  PAPER_CERTIFICATE_PENDING: () => {
    const where: Where = { envelopes: { some: { status: 'DISPATCHED', channel: { in: ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] } } } };
    return { holds: where, not: { NOT: where } };
  },
  // «شهادة تنتظر ترتيب أثرها» (decision 142).
  CERTIFICATE_TO_ASSESS: () => {
    const where: Where = { envelopes: { some: CERTIFICATE_TO_ASSESS } };
    return { holds: where, not: { NOT: where } };
  },
  // «ينتظر تعيين مفوض» (decision 140): an envelope of service dispatched by the bailiff that has none.
  BAILIFF_TO_DESIGNATE: () => {
    const where: Where = { envelopes: { some: { status: 'DISPATCHED', channel: 'BAILIFF', agentUserId: null, supersededAt: null, purpose: { in: [...SERVICE_ENVELOPE_PURPOSES] } } } };
    return { holds: where, not: { NOT: where } };
  },
  // Lot 4ج (decision 103; arts. 104 and 106): as snapshot.ts derives them.
  BRIEF_UNSERVED: () => {
    const where: Where = { briefs: { some: { servedAt: null, filedAfterReady: false } } };
    return { holds: where, not: { NOT: where } };
  },
  REPLIES_LAPSED: (t) => {
    const granted: Where = { timeLimits: { some: { ruleCode: 'REPLY' } } };
    const running: Where = { timeLimits: { some: { ruleCode: 'REPLY', status: 'RUNNING', endsAt: { gt: t.now } } } };
    // F4-09 (lot 4د): an order granting time to reply still on its way keeps its party's limit to come.
    const toCome: Where = { envelopes: { some: REPLY_ORDER_TO_COME } };
    return { holds: { AND: [granted, { NOT: running }, { NOT: toCome }] }, not: { OR: [{ NOT: granted }, running, toCome] } };
  },
  REPLY_TIME_OPEN: (t) => {
    const where: Where = { OR: [{ timeLimits: { some: { ruleCode: 'REPLY', status: 'RUNNING', endsAt: { gt: t.now } } } }, { envelopes: { some: REPLY_ORDER_TO_COME } }] };
    return { holds: where, not: { NOT: where } };
  },
  // Lot 4د: a site visit, an inquiry or a handwriting check under way, its sum deposited or owed by nobody.
  MEASURE_TO_RECORD: () => {
    const where: Where = {
      investigations: {
        some: {
          latest: true,
          kind: { not: 'EXPERTISE' },
          abandonedAt: null,
          withdrawnAt: null,
          heldAt: null,
          OR: [{ depositedAt: { not: null } }, { legalAidGrantId: { not: null } }],
        },
      },
    };
    return { holds: where, not: { NOT: where } };
  },
  // Lot 4هـ, as snapshot.ts derives them.
  EXPERT_SESSION_OPEN: () => {
    const where: Where = { investigations: { some: { latest: true, sessions: { some: { supersededAt: null, minutesFiledAt: null } } } } };
    return { holds: where, not: { NOT: where } };
  },
  DEFENDANT_CONCLUDED: () => {
    const where: Where = { briefs: { some: { filedAfterReady: false, kind: { in: [...CONCLUSION_KINDS] }, party: { is: { side: { in: ['DEFENDANT', 'GUARANTOR', 'RESPONDENT'] } } } } } };
    return { holds: where, not: { NOT: where } };
  },
  PREPARATION_MONTH_OPENED: () => {
    const where: Where = { timeLimits: { some: { ruleCode: 'RETURN_TO_HEARING' } } };
    return { holds: where, not: { NOT: where } };
  },
  // A limit extended by recorded outages, still provisional (decision 111): its computation keeps the mark.
  OUTAGE_EXTENSION_PROVISIONAL: () => {
    const where: Where = { timeLimits: { some: { NOT: { outageIds: { isEmpty: true } }, computation: { path: ['uncertainties'], array_contains: [{ kind: 'OUTAGE' }] } } } };
    return { holds: where, not: { NOT: where } };
  },
  // Lot 4و: the very clauses the snapshot reads.
  ...Object.fromEntries(
    Object.entries(MEASURE_FACTS).map(([fact, read]) => [
      fact,
      (t: At) => {
        const where: Where = read(t.now);
        return { holds: where, not: { NOT: where } };
      },
    ]),
  ),
  // Lot 4ز: the briefs, the presentation in force and the plea of incompetence.
  ...Object.fromEntries(
    Object.entries(PROSECUTION_FACTS).map(([fact, read]) => [
      fact,
      () => {
        const where: Where = read();
        return { holds: where, not: { NOT: where } };
      },
    ]),
  ),
  WRITTEN_ORDER_AWAITED: () => ({ holds: WRITTEN_ORDER_AWAITED, not: { NOT: WRITTEN_ORDER_AWAITED } }),
  // Lot 4ح: the requests for a document and the orders of the preparation not met yet.
  ...Object.fromEntries(
    Object.entries(PREPARATION_FACTS).map(([fact, read]) => {
      const where: Where = read;
      return [fact, () => ({ holds: where, not: { NOT: where } })];
    }),
  ),
  ...Object.fromEntries(Object.entries(INVESTIGATION_FACT_COLUMNS).map(([fact, column]) => [fact, investigationFact(column)])),
  HEARING_SET: () => ({ holds: { nextHearingId: { not: null } }, not: { nextHearingId: null } }),
  HEARING_HELD: hearingFact(() => ({ heldAt: { not: null } })),
  HEARING_UPCOMING: hearingFact((t) => ({ heldAt: null, openedAt: null, startsAt: { gt: t.now } })),
  HEARING_IN_SESSION: hearingFact(() => ({ heldAt: null, openedAt: { not: null } })),
  // Lot 5ب.
  HEARING_MISSED: hearingFact((t) => ({ heldAt: null, openedAt: null, startsAt: { lt: t.dayStart } })),
  ATTENDANCE_RECORDED: () => {
    const where: Where = { listings: { some: { outcome: null, attendances: { some: {} } } } };
    return { holds: where, not: { NOT: where } };
  },
  PRONOUNCEMENT_DAY: (t) => ({
    holds: { AND: [{ pronouncementDate: { not: null } }, { pronouncementDate: t.day }] },
    not: { OR: [{ pronouncementDate: null }, { AND: [{ pronouncementDate: { not: null } }, { NOT: { pronouncementDate: t.day } }] }] },
  }),
  JUDGMENT_PRONOUNCED: judgmentFact({ pronouncedAt: { not: null } }),
  DECISION_FINAL: judgmentFact({ final: true }),
  PROVISIONAL_ENFORCEMENT: judgmentFact({ provisionalEnforcement: true }),
  // The guard of the circles lets one complete only with every signature (signature_circle_guard).
  SIGNATURES_COMPLETE: judgmentFact({ signatureCircle: { is: { status: 'COMPLETED' } } }),
  SIGNATURE_CIRCLE_OPEN: judgmentFact({ signatureCircle: { is: { status: 'OPEN' } } }),
};

// A derived fact the query cannot read would leave a condition out: refuse to load.
for (const fact of DERIVED_CASE_FACTS) {
  if (!Object.hasOwn(DERIVED_WHERE, fact)) throw new Error(`scope: no translation of the derived fact ${fact}`);
}

/**
 * The signers of a circle the query reads by position: beyond, a longer circle
 * is selected for each of its signers not yet signed, and the core decides.
 */
const SIGNERS_READ = 16;

/**
 * The circles in which the user signs next: he is the signer at the position
 * of the number of signatures, which are given in order from 0 (signCircle).
 */
function nextSignerCircle(userId: string): Prisma.SignatureCircleWhereInput {
  const at = (position: number): Prisma.SignatureCircleWhereInput => ({
    AND: [
      { signers: { path: [String(position), 'userId'], equals: userId } },
      ...(position > 0 ? [{ signatures: { some: { position: position - 1 } } }] : []),
      { signatures: { none: { position } } },
    ],
  });
  const beyond: Prisma.SignatureCircleWhereInput = {
    AND: [
      { signers: { path: [String(SIGNERS_READ), 'userId'], string_contains: '' } },
      { signers: { array_contains: [{ userId }] } },
      { signatures: { none: { signerUserId: userId } } },
    ],
  };
  return { status: 'OPEN', OR: [...Array.from({ length: SIGNERS_READ }, (_, position) => at(position)), beyond] };
}

/** Of the bench of a file: of the composition that reserved it, or of its next hearing's (lot 5ب). */
const onBench = (next: Where, reserved: Where): Where => ({ OR: [{ AND: [{ NOT: { status: 'IN_DELIBERATION' } }, next] }, { AND: [{ status: 'IN_DELIBERATION' }, reserved] }] });

/** The files in which the subject holds each relation, from what the snapshot reads; the record names every relation of the core. */
const RELATION_WHERE: Readonly<Record<Relation, (subject: UserSubject, t: At) => Where>> = {
  COUNSEL: ({ userId }) => ({ parties: { some: { representations: { some: { lawyerUserId: userId, endedAt: null } } } } }),
  // The files of the lawyers who delegated the assistant (core, law-firm.ts; lot 4ي).
  COUNSEL_ASSISTANT: (subject) => ({ parties: { some: { representations: { some: { lawyerUserId: { in: [...delegatingLawyers(subject)] }, endedAt: null } } } } }),
  RAPPORTEUR: ({ userId, courtId }) => (courtId ? { AND: [{ rapporteurUserId: { not: null } }, { rapporteurUserId: userId }, { courtId }] } : NOTHING),
  PANEL: ({ courtId, panelId }) => (courtId && panelId ? { AND: [{ panelId: { not: null } }, { panelId }, { courtId }] } : NOTHING),
  // Who presides over the composition that sits on the file, and its clerk (lot 5ب): the one that reserved it once it is in deliberation,
  // that of its next hearing before, as the snapshot reads its bench.
  PRESIDES: ({ userId, courtId, panelId }) =>
    courtId && panelId
      ? {
          AND: [
            { panelId: { not: null } },
            { panelId },
            { courtId },
            onBench({ nextHearing: { is: { benchPresidentUserId: userId } } }, { reservation: { is: { composition: { is: { presidentUserId: userId } } } } }),
          ],
        }
      : NOTHING,
  HEARING_CLERK: ({ userId, courtId }) => (courtId ? { AND: [{ courtId }, onBench({ nextHearing: { is: { benchClerkUserId: userId } } }, { reservation: { is: { composition: { is: { clerkUserId: userId } } } } })] } : NOTHING),
  COURT_STAFF: ({ courtId }) => (courtId ? { courtId } : NOTHING),
  PROSECUTION: ({ courtId }) => (courtId ? { courtId, referredToProsecutionAt: { not: null } } : NOTHING),
  COMMISSIONER: ({ courtId }) => (courtId ? { courtId, referredToCommissionerAt: { not: null }, court: { specialty: 'ADMINISTRATIVE' } } : NOTHING),
  // The expert of the latest measure whose mission is open: its sum deposited (lot 4د; missionExpertOf in the core).
  // Served on him with its documents and accepted, its sum deposited or owed by nobody under legal aid (lot 4هـ).
  EXPERT: ({ userId }) => ({
    investigations: {
      some: {
        ...EXPERT_STANDS,
        expertUserId: userId,
        // Suspended while a challenge of him is pending (art. 126; lot 4و).
        challenges: { none: { ruledAt: null } },
        missionNotifiedAt: { not: null },
        acceptedAt: { not: null },
        OR: [{ depositedAt: { not: null } }, { legalAidGrantId: { not: null } }],
      },
    },
  }),
  // The expert the latest measure names, until he declines or it is given up (lot 4هـ; appointedExpertOf in the core).
  APPOINTED_EXPERT: ({ userId }) => ({ investigations: { some: { ...EXPERT_STANDS, expertUserId: userId } } }),
  // An expert who reported, under whichever measure (lot 4و; F4-17).
  FILING_EXPERT: ({ userId }) => ({ investigations: { some: { expertUserId: userId, reportDepositedAt: { not: null } } } }),
  LITIGANT: ({ userId }) => ({ parties: { some: { litigantUserId: userId, OR: [{ eServiceAcceptedAt: { not: null } }, { facts: { has: 'E_SERVICE_ACCEPTED' } }] } } }),
  // Within the subject's scope in its organisation, as the core reads it (institution.ts; Phase 3, lot 7).
  ADMIN_PARTY: (subject) => {
    const reach = organisationReach(subject);
    if (reach.kind === 'NONE') return NOTHING;
    const party: Where = { parties: { some: { organizationId: reach.organizationId } } };
    return reach.kind === 'ALL'
      ? party
      : { AND: [party, { organizationAllocations: { some: { organizationId: reach.organizationId, unitId: reach.unitId } } }] };
  },
  GARNISHEE: ({ organizationId }) => (organizationId ? { enforcement: { some: { kind: 'GARNISHMENT', organizationId } } } : NOTHING),
  NEXT_SIGNER: ({ userId }) => ({
    decisions: { some: { kind: { in: [...JUDGMENT_DECISION_KINDS] }, signatureCircleId: { not: null }, signatureCircle: { is: nextSignerCircle(userId) } } },
  }),
  // A list never holds the summons code: only the request that presents it does.
  SUMMONS_HOLDER: () => NOTHING,
  // The bailiff acts on an envelope, never on a file through this relation.
  AGENT: () => NOTHING,
  // The minutes of the file in one of its hearings (lot 5ج), as the snapshot reads whose turn they are.
  MINUTES_SIGNER: ({ userId, courtId, panelId }) => (courtId === null || panelId === null ? NOTHING : MINUTES_DUTIES.PRESIDENT_SIGNER({ userId, courtId, panelId })),
  MINUTES_WRITER: ({ userId }) => MINUTES_DUTIES.WRITER(userId),
  MINUTES_CLERK_SIGNER: ({ userId }) => MINUTES_DUTIES.CLERK_SIGNER(userId),
  MINUTES_CORRECTOR: ({ userId }) => MINUTES_DUTIES.CORRECTOR(userId),
  // The snapshot reads no accreditation before the Court of Cassation yet: the core grants none, and the query selects none.
  CASSATION_ACCREDITED: () => NOTHING,
  // The judge the president delegated to assign, in the file's court, while the delegation is in
  // force at the platform's time: the snapshot's predicate (assignment/delegations.ts, decision 87).
  // Only a file waiting for its rapporteur (decision 114), as the core's relation reads it.
  PRESIDENT_DEPUTY: ({ userId, courtId }, t) =>
    courtId
      ? { courtId, status: 'REGISTERED', rapporteurUserId: null, court: { delegations: { some: { deputyUserId: userId, ...inForce(t.now) } } } }
      : NOTHING,
};

/** The limits of a code: of a measure's expert, those of the latest measure alone, as the snapshot reads them (lot 4و). */
const ofLatest = (code: DeadlineCode): LimitWhere => ({
  ruleCode: code,
  ...((MEASURE_DEADLINES as readonly string[]).includes(code) ? { investigation: { is: { latest: true } } } : {}),
});

/**
 * A time limit's state, as deadlineState reads the limits of the given code
 * (core, procedure/conditions.ts): open while one runs and has not ended;
 * elapsed when none is open and one elapsed or ended running; not elapsed
 * when one is open or there is none.
 */
function limitState<W extends Where | PartyWhere>(state: DeadlineState, code: DeadlineCode, now: Date, some: (limit: LimitWhere) => W, none: W): W {
  const open = some({ ...ofLatest(code), status: 'RUNNING', endsAt: { gt: now } });
  if (state === 'OPEN') return open;
  if (state === 'ELAPSED') return { AND: [{ NOT: open }, some({ ...ofLatest(code), OR: [{ status: 'ELAPSED' }, { status: 'RUNNING', endsAt: { lte: now } }] })] } as W;
  return { OR: [open, none] } as W;
}

function partyFactWhere(fact: PartyFact, holds: boolean, t: At): PartyWhere {
  // E_SERVICE_ACCEPTED is also read from the moment of the acceptance (snapshot.ts).
  if (fact === 'E_SERVICE_ACCEPTED') {
    return holds
      ? { OR: [{ eServiceAcceptedAt: { not: null } }, { facts: { has: fact } }] }
      : { AND: [{ eServiceAcceptedAt: null }, { NOT: { facts: { has: fact } } }] };
  }
  // SERVICE_PENDING is derived from the party's summonses only, never stored (snapshot.ts; review of lot 6ج, R6C-3).
  if (fact === 'SERVICE_PENDING') {
    const pending: PartyWhere = { envelopes: { some: pendingSummons(t.now) } };
    return holds ? pending : { NOT: pending };
  }
  // Read from the orders of the preparation not met yet, never stored (lot 4ح).
  if (Object.hasOwn(PREPARATION_PARTY_FACTS, fact)) {
    const where: PartyWhere = PREPARATION_PARTY_FACTS[fact as keyof typeof PREPARATION_PARTY_FACTS];
    return holds ? where : { NOT: where };
  }
  // DEPOSIT_DUE and DEPOSIT_AUTHORIZED: read from the measure under way only, never stored (snapshot.ts; lot 4د).
  if (fact === 'DEPOSIT_DUE' || fact === 'DEPOSIT_AWAITED' || fact === 'DEPOSIT_AUTHORIZED') {
    const awaiting = { latest: true, depositedAt: null, legalAidGrantId: null, abandonedAt: null, withdrawnAt: null, heldAt: null };
    const where: PartyWhere =
      fact === 'DEPOSIT_DUE'
        ? { investigationsCharged: { some: { ...awaiting, depositDueFrom: { not: null } } } }
        : fact === 'DEPOSIT_AWAITED'
          ? { investigationsCharged: { some: { ...awaiting, depositDueFrom: null, orderDocumentId: { not: null } } } }
          : { investigationsAuthorized: { some: awaiting } };
    return holds ? where : { NOT: where };
  }
  // Of the latest measure (lot 4و): the party challenged its expert, a service of it failed, or was established exhausted.
  if (fact === 'EXPERT_CHALLENGED' || fact === 'MEASURE_SERVICE_FAILED' || fact === 'MEASURE_EXHAUSTED') {
    const ofMeasure = { some: { investigation: { is: { latest: true } } } };
    const where: PartyWhere = fact === 'EXPERT_CHALLENGED' ? { expertChallenges: ofMeasure } : fact === 'MEASURE_EXHAUSTED' ? { serviceExhaustions: ofMeasure } : MEASURE_SERVICE_FAILED;
    return holds ? where : { NOT: where };
  }
  return holds ? { facts: { has: fact } } : { NOT: { facts: { has: fact } } };
}

function partyWhere(condition: PartyCondition, t: At): PartyWhere {
  const parts: PartyWhere[] = [
    ...(condition.sides ? [{ side: { in: [...condition.sides] } }] : []),
    ...(condition.facts ?? []).map((fact) => partyFactWhere(fact, true, t)),
    ...(condition.notFacts ?? []).map((fact) => partyFactWhere(fact, false, t)),
    ...(condition.deadline
      ? [
          limitState<PartyWhere>(condition.deadline.state, condition.deadline.code, t.now, (limit) => ({ timeLimits: { some: limit } }), {
            timeLimits: { none: ofLatest(condition.deadline.code) },
          }),
        ]
      : []),
    ...(condition.anyOf ? [{ OR: condition.anyOf.map((c) => partyWhere(c, t)) }] : []),
  ];
  return { AND: parts };
}

/** The parties the subject acts for (core, clientParties): those he represents, or his own. */
const clientOf = ({ userId }: UserSubject): PartyWhere => ({
  OR: [{ representations: { some: { lawyerUserId: userId, endedAt: null } } }, { AND: [{ litigantUserId: { not: null } }, { litigantUserId: userId }] }],
});

function conditionWhere(condition: Condition, subject: UserSubject, t: At): Where {
  if ('fact' in condition || 'notFact' in condition) {
    const holds = 'fact' in condition;
    const fact: CaseFact = holds ? condition.fact : condition.notFact;
    if (DERIVED_CASE_FACTS.has(fact)) {
      const derived = DERIVED_WHERE[fact];
      // Never leave a condition out: the list would count files where nothing awaits.
      if (!derived) throw new Error(`scope: no translation of the derived fact ${fact}`);
      const where = derived(t);
      return holds ? where.holds : where.not;
    }
    return holds ? { facts: { has: fact } } : { NOT: { facts: { has: fact } } };
  }
  if ('anyOf' in condition) return { OR: condition.anyOf.map((c) => conditionWhere(c, subject, t)) };
  if ('deadline' in condition) {
    return limitState<Where>(condition.state, condition.deadline, t.now, (limit) => ({ timeLimits: { some: { partyId: null, ...limit } } }), {
      timeLimits: { none: { ...ofLatest(condition.deadline), partyId: null } },
    });
  }
  if ('clientParty' in condition) return { parties: { some: { AND: [clientOf(subject), partyWhere(condition.clientParty, t)] } } };
  if ('anyParty' in condition) return { parties: { some: partyWhere(condition.anyParty, t) } };
  if ('everyParty' in condition) {
    // At least one party of the sides named, and none of them that fails the rest (core, everyPartyMatches).
    const { sides, ...rest } = condition.everyParty;
    const concerned: PartyWhere = sides ? { side: { in: [...sides] } } : {};
    return { AND: [{ parties: { some: concerned } }, { parties: { none: { AND: [concerned, { NOT: partyWhere(rest, t) }] } } }] };
  }
  if ('inStatus' in condition) return { status: { in: [...condition.inStatus] } };
  if ('rapporteur' in condition) return { rapporteurUserId: condition.rapporteur === 'NONE' ? null : { not: null } };
  // Lot 4ك: an order in the judge's own words waits for the subject's own office.
  if ('minutesToBegin' in condition) return MINUTES_DUTIES.BEGINNER(subject.userId);
  if ('orderForOffice' in condition) return { writtenOrders: { some: { executedAt: null, office: subject.role } } };
  return { court: { specialty: 'ADMINISTRATIVE' } };
}

function branchWhere(subject: UserSubject, branch: ScopeBranch, t: At): Where {
  if (!branch.relations.every((relation) => subjectMayHold(subject, relation))) return NOTHING;
  const relations = branch.relations.map((relation) => RELATION_WHERE[relation](subject, t));
  if (relations.includes(NOTHING)) return NOTHING;
  return {
    AND: [
      ...relations,
      ...(branch.statuses ? [{ status: { in: [...branch.statuses] } }] : []),
      ...(branch.kinds ? [{ kind: { in: [...branch.kinds] } }] : []),
      ...branch.when.map((condition) => conditionWhere(condition, subject, t)),
    ],
  };
}

/** The files of one scope, unbounded: never a list's where clause by itself, which is why it is not exported. */
function scopeWhere(subject: UserSubject, scope: FileScope, t: At): Where {
  const branches = scope.map((branch) => branchWhere(subject, branch, t)).filter((where) => where !== NOTHING);
  return branches.length === 0 ? NOTHING : { OR: branches };
}

/**
 * What awaits an act, the oldest first (decision 75): by the moment the file
 * was registered, one without it first, then by its creation; the identifier
 * makes the order stable from one page to the next.
 */
export const OLDEST_FIRST: readonly Prisma.CaseFileOrderByWithRelationInput[] = [
  { registeredAt: { sort: 'asc', nulls: 'first' } },
  { createdAt: 'asc' },
  { id: 'asc' },
];

/** The files the subject may open (case.view) that are in every scope given, at the platform's time. */
export function scopesWhere(subject: UserSubject, now: Date, ...scopes: readonly FileScope[]): Where {
  const t = at(now);
  return { AND: [viewScope(subject), ...scopes].map((scope) => scopeWhere(subject, scope, t)) };
}

/** The files the subject may open (case.view) that are outside the scope given, at the platform's time. */
export function outsideScopeWhere(subject: UserSubject, now: Date, scope: FileScope): Where {
  const t = at(now);
  return { AND: [scopeWhere(subject, viewScope(subject), t), { NOT: scopeWhere(subject, scope, t) }] };
}
