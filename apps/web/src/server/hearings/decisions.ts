import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ADJOURNMENT_REASONS,
  adjournmentCalls,
  answeringSide,
  ATTENDANCE_STATES,
  attendanceProblem,
  authorize,
  benchHoldsRapporteur,
  CONCLUSION_KINDS,
  deadlineState,
  formatMoroccoDate,
  formatMoroccoTime,
  moroccoDay,
  PROSECUTION_ATTENDANCES,
  REOPENING_GROUNDS,
  reservationObstacles,
  SECURITY_POLICY,
  stripInvisible,
  unwarnedDefendants,
  type AdjournmentCall,
  type AttendanceEntry,
  type AttendedParty,
  type CaseSnapshot,
  type LegalBasis,
  type ProsecutionAttendance,
  type ReservationObstacle,
  type UserSubject,
} from '@mahkama/core';
import { Prisma } from '@/generated/prisma/client';
import { earliestAppearance, NoAppearanceRuleError } from '../cases/hearing';
import type { LimitStatements } from '../cases/effects';
import { caseSnapshot } from '../cases/snapshot';
import { dropReadySummonses, issueSummons } from '../cases/summons';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { asJson } from '../json';
import { LAST_MODE, modeOf } from './resource';
import { servicesFor } from './service-state';

// What is done on a file in a hearing (Phase 5, lot 5ب; decision 163): the presences its clerk marks and the one decision its president
// takes (arts. 6, 88, 90, 91, 100, 104, 106 and 108). Each runs in the act's transaction, the file locked; it then locks the hearing and
// asks the core again on the file as it stands, so that no decision races another, the closing of the hearing or a new composition
// (F5-01). The rows it writes never change (triggers HearingAttendance_guard and HearingDecision_guard); what the parties
// must have had is the core's (procedure/hearing-decisions.ts). The event log holds codes and counts, never a written reason.

type Tx = Prisma.TransactionClient;
type Db = Tx | ReturnType<typeof getDb>;

export const ATTENDANCE_ACT = 'case.hearing.attendance';
export const ADJOURN_ACT = 'case.hearing.adjourn';
export const RETURN_ACT = 'case.hearing.return-to-rapporteur';
export const RESERVE_ACT = 'case.hearing.reserve';
export const REOPEN_ACT = 'case.hearing.reopen';

export const DECISION_REASON_MAX = 2000;
const PARTIES_MAX = 100;
const HEARINGS_SHOWN = 50;

const secret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
const reason = z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(DECISION_REASON_MAX));
/** the presences the president saw: marked anew since, they are shown to him first */
const attendanceVersion = z.number().int().min(1);

export const AttendanceBody = z.strictObject({
  expectedVersion: z.number().int().min(0),
  parties: z
    .array(z.strictObject({ partyId: z.uuid(), state: z.enum(ATTENDANCE_STATES), counselUserId: z.uuid().nullish(), shortNotice: z.boolean().optional() }))
    .min(1)
    .max(PARTIES_MAX),
  prosecution: z.enum(PROSECUTION_ATTENDANCES).nullish(),
});
export const AdjournBody = z
  .strictObject({ attendanceVersion, hearingId: z.uuid(), reason: z.enum(ADJOURNMENT_REASONS), detail: reason.optional(), secret })
  .refine((b) => b.reason !== 'OTHER' || b.detail !== undefined);
export const ReturnBody = z.strictObject({ attendanceVersion, reason, secret });
export const ReserveBody = z.strictObject({ attendanceVersion, hearingId: z.uuid(), secret });
export const ReopenBody = z.strictObject({ attendanceVersion: attendanceVersion.optional(), ground: z.enum(REOPENING_GROUNDS), reason, secret });
export type AttendanceValue = z.infer<typeof AttendanceBody>;
export type AdjournValue = Omit<z.infer<typeof AdjournBody>, 'secret'>;
export type ReturnValue = Omit<z.infer<typeof ReturnBody>, 'secret'>;
export type ReserveValue = Omit<z.infer<typeof ReserveBody>, 'secret'>;
export type ReopenValue = Omit<z.infer<typeof ReopenBody>, 'secret'>;

export interface HearingActInput<T> {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
  readonly value: T;
}

export type HearingOutcomeOf =
  | {
      readonly ok: true;
      readonly value: Readonly<Record<string, unknown>>;
      /** what its parties and the rapporteur are told */
      readonly told: { readonly templateKey: string; readonly params: Record<string, string> } | null;
      readonly limits?: LimitStatements;
      readonly endsLimitsOf?: readonly string[];
      readonly renewedParties?: readonly string[];
    }
  | { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode };
const refuse = (reasonOf: string, status: number, code: ErrorCode) => ({ ok: false, reason: reasonOf, status, code }) as const;

const LISTING = {
  id: true,
  listedAt: true,
  hearing: { select: { id: true, startsAt: true, courtId: true, panelId: true, compositions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true, presidentUserId: true, memberUserIds: true, clerkUserId: true } } } },
  attendances: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true, parties: true, prosecution: true } },
} as const satisfies Prisma.HearingListingSelect;
type Listing = Prisma.HearingListingGetPayload<{ select: typeof LISTING }>;

const openListing = (db: Db, caseFileId: string): Promise<Listing | null> => db.hearingListing.findFirst({ where: { caseFileId, outcome: null }, select: LISTING });
const entriesOf = (parties: Prisma.JsonValue): AttendanceEntry[] => parties as unknown as AttendanceEntry[];
const lockHearing = (tx: Tx, hearingId: string) => tx.$queryRaw`SELECT id FROM "Hearing" WHERE id = ${hearingId}::uuid FOR UPDATE`;

/** The file and its hearing as they stand once the hearing is locked, the act asked again of the core; null when it may not be done any more. */
async function underTheHearing(tx: Tx, code: string, input: HearingActInput<unknown>): Promise<{ snapshot: CaseSnapshot; listing: Listing | null } | null> {
  const { caseFileId, subject, now } = input;
  const named = await tx.hearingListing.findFirst({ where: { caseFileId, outcome: null }, select: { hearingId: true } });
  if (named) await lockHearing(tx, named.hearingId);
  const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
  if (!snapshot || !authorize(subject, code, { kind: 'case', snapshot }, context(now)).allowed) return null;
  return { snapshot, listing: await openListing(tx, caseFileId) };
}
const context = (now: Date) => {
  const env = getEnv();
  return { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
};
const GONE = refuse('STATE_CHANGED', 409, 'ACTION_NO_LONGER_AVAILABLE');

/** Each party of the file as the hearing finds it: marked by its clerk, called to it, and heard (arts. 6, 86, 88, 90, 100 and 104). */
async function attendedParties(db: Db, snapshot: CaseSnapshot, listing: Listing, now: Date): Promise<AttendedParty[]> {
  const { caseFileId } = snapshot;
  const { hearing } = listing;
  const marked = entriesOf(listing.attendances[0]?.parties ?? []);
  const [services, briefs, before] = await Promise.all([
    servicesFor(snapshot, { hearingId: hearing.id, startsAt: hearing.startsAt }, listing.listedAt, now, db),
    // What was filed after the case was declared ready counts for nothing (art. 106).
    db.brief.findMany({ where: { caseFileId, filedAfterReady: false, kind: { in: [...CONCLUSION_KINDS] } }, select: { partyId: true } }),
    db.hearingDecision.findFirst({ where: { caseFileId, kind: 'ADJOURNED', toHearingId: hearing.id }, orderBy: { decidedAt: 'desc' }, select: { parties: true } }),
  ]);
  const calls = (before?.parties ?? []) as unknown as AdjournmentCall[];
  return snapshot.parties.map((p) => {
    const service = services.find((x) => x.partyId === p.partyId);
    const entry = marked.find((e) => e.partyId === p.partyId);
    const reached = service?.state === 'SERVED' || service?.state === 'DEEMED_SERVED';
    const call = calls.find((c) => c.partyId === p.partyId);
    return {
      partyId: p.partyId,
      answering: answeringSide(p.side),
      present: entry !== undefined && entry.state !== 'ABSENT',
      shortNotice: entry?.shortNotice ?? false,
      called: (reached && !service.appearanceShort) || service?.state === 'INFORMED' || service?.state === 'SERVED_EARLIER',
      exhausted: service?.state === 'EXHAUSTED',
      concluded: briefs.some((b) => b.partyId === p.partyId),
      // A warning written in a summons is given once it was served.
      warned: call !== undefined && call.warnings.length > 0 && (call.how === 'ORAL' || reached),
    };
  });
}

function obstaclesOf(snapshot: CaseSnapshot, listing: Listing, parties: readonly AttendedParty[], now: Date): ReservationObstacle[] {
  const composition = listing.hearing.compositions[0] ?? null;
  const concluded = snapshot.facts.includes('PROSECUTION_CONCLUDED') || listing.attendances[0]?.prosecution === 'PRESENT_CONCLUDED';
  return reservationObstacles({
    parties,
    rapporteurSits: benchHoldsRapporteur(composition, snapshot.rapporteurUserId),
    prosecutionTimeRunning: !concluded && (snapshot.facts.includes('PROSECUTION_TIME_PENDING') || deadlineState(snapshot.deadlines, 'PROSECUTION_REVIEW', null, now) === 'OPEN'),
  });
}

// ---------------------------------------------------------------------------
// «تأشير الحضور».

export async function markAttendance(tx: Tx, input: HearingActInput<AttendanceValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const at = await underTheHearing(tx, ATTENDANCE_ACT, input);
  if (!at?.listing) return GONE;
  const { snapshot, listing } = at;
  const last = listing.attendances[0]?.version ?? 0;
  if (value.expectedVersion !== last) return refuse('ATTENDANCE_CHANGED', 409, 'ATTENDANCE_CHANGED');
  const entries: AttendanceEntry[] = value.parties.map((p) => ({ partyId: p.partyId, state: p.state, counselUserId: p.counselUserId ?? null, shortNotice: p.shortNotice ?? false }));
  const prosecution: ProsecutionAttendance | null = value.prosecution ?? null;
  const problem = attendanceProblem({ entries, prosecution, referred: snapshot.facts.includes('REFERRED_TO_PROSECUTION') }, snapshot.parties);
  if (problem !== null) return refuse(`ATTENDANCE_${problem}`, 422, 'ATTENDANCE_INVALID');
  const version = last + 1;
  // In the order of the file's parties, whatever the order they came in.
  const parties = snapshot.parties.flatMap((p) => entries.filter((e) => e.partyId === p.partyId));
  await tx.hearingAttendance.create({ data: { id: randomUUID(), listingId: listing.id, version, parties: asJson(parties), prosecution, recordedByUserId: subject.userId, recordedAt: now } });
  const absent = parties.filter((p) => p.state === 'ABSENT').length;
  await appendEvent(tx, {
    action: 'case.hearing.attendance-marked',
    details: { caseFileId, hearingId: listing.hearing.id, listingId: listing.id, version, present: parties.length - absent, absent, prosecution },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { version }, told: null };
}

// ---------------------------------------------------------------------------
// The decisions of the president.

type Decided = { readonly snapshot: CaseSnapshot; readonly listing: Listing; readonly compositionId: string; readonly attendanceId: string };

/** The ground every decision taken in the hearing stands on: the presences the president saw, and the composition that sits. */
async function decidedOn(tx: Tx, code: string, input: HearingActInput<{ readonly attendanceVersion?: number | undefined }>): Promise<Decided | Extract<HearingOutcomeOf, { ok: false }>> {
  const at = await underTheHearing(tx, code, input);
  const composition = at?.listing?.hearing.compositions[0];
  const attendance = at?.listing?.attendances[0];
  if (!at?.listing || !composition || !attendance) return GONE;
  if (input.value.attendanceVersion !== attendance.version) return refuse('ATTENDANCE_CHANGED', 409, 'ATTENDANCE_CHANGED');
  return { snapshot: at.snapshot, listing: at.listing, compositionId: composition.id, attendanceId: attendance.id };
}

const by = (input: HearingActInput<unknown>) => ({ decidedByUserId: input.subject.userId, decidedByRoleAssignmentId: input.subject.roleAssignmentId, decidedAt: input.now });

/** A hearing of the same court and panel, after the one that sits and still to come, locked: what an adjournment and a reservation name. */
async function hearingToCome(tx: Tx, hearingId: string, from: Listing['hearing'], now: Date) {
  await lockHearing(tx, hearingId);
  const to = await tx.hearing.findUnique({ where: { id: hearingId }, select: { id: true, courtId: true, panelId: true, kind: true, startsAt: true, openedAt: true, heldAt: true, modeDecisions: LAST_MODE } });
  if (!to || to.courtId !== from.courtId || to.panelId !== from.panelId || to.openedAt !== null || to.heldAt !== null || to.startsAt <= now || to.startsAt <= from.startsAt) return null;
  return to;
}

/** The listing closed with its outcome, the summonses to its hearing that never left dropped, and the file listed in the hearing it goes to, if any. */
async function moveOn(tx: Tx, input: HearingActInput<unknown>, listing: Pick<Listing, 'id' | 'hearing'>, outcome: string, toHearingId: string | null): Promise<void> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  await dropReadySummonses(tx, { caseFileId, hearingId: listing.hearing.id, actor, legalBasis });
  await tx.hearingListing.update({ where: { id: listing.id }, data: { outcome, outcomeAt: now, movedToHearingId: toHearingId } });
  if (toHearingId !== null) await tx.hearingListing.create({ data: { id: randomUUID(), hearingId: toHearingId, caseFileId, listedAt: now, listedByUserId: subject.userId } });
}

const when = (at: Date) => ({ date: formatMoroccoDate(at), time: formatMoroccoTime(at) });

/** «تأخير»: to an ordinary hearing of the panel; who did not attend is summoned to it by the act itself (arts. 90, 100 and 104). */
export async function adjournCase(tx: Tx, input: HearingActInput<AdjournValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const on = await decidedOn(tx, ADJOURN_ACT, input);
  if ('ok' in on) return on;
  const { snapshot, listing } = on;
  const to = await hearingToCome(tx, value.hearingId, listing.hearing, now);
  if (!to || to.kind !== 'ORDINARY') return refuse('HEARING_NOT_AVAILABLE', 422, 'HEARING_NOT_AVAILABLE');
  const calls = adjournmentCalls(await attendedParties(tx, snapshot, listing, now));
  const summoned = calls.filter((c) => c.how === 'SUMMONS').map((c) => c.partyId);
  let earlier = false;
  if (summoned.length > 0) {
    // A hearing the time to appear does not reach is a warning, never a refusal (decision 55); no table in force is one.
    try {
      earlier = moroccoDay(to.startsAt) < (await earliestAppearance(tx, caseFileId, summoned, now));
    } catch (error) {
      if (error instanceof NoAppearanceRuleError) return refuse('NO_TIME_LIMIT_RULE_IN_FORCE', 409, 'NO_TIME_LIMIT_RULE_IN_FORCE');
      throw error;
    }
  }
  const decisionId = randomUUID();
  await tx.hearingDecision.create({
    data: { id: decisionId, caseFileId, listingId: listing.id, kind: 'ADJOURNED', compositionId: on.compositionId, attendanceId: on.attendanceId, reasonCode: value.reason, reason: value.detail ?? null, toHearingId: to.id, parties: asJson(calls), ...by(input) },
  });
  await moveOn(tx, input, listing, 'ADJOURNED', to.id);
  await tx.caseFile.update({ where: { id: caseFileId }, data: { nextHearingId: to.id } });
  await appendEvent(tx, {
    action: 'case.hearing.adjourned',
    details: { caseFileId, hearingId: listing.hearing.id, decisionId, toHearingId: to.id, reason: value.reason, informed: calls.filter((c) => c.how === 'ORAL').length, summoned: summoned.length, earlierThanProposal: earlier },
    caseFileId,
    actor,
    legalBasis,
  });
  let envelopeIds: readonly string[] = [];
  let renewedParties: readonly string[] = [];
  if (summoned.length > 0) {
    const issued = await issueSummons(tx, { caseFileId, snapshot, subject, actor, now, legalBasis, partyIds: summoned });
    if (!issued.ok) return refuse(issued.refusal, 422, 'HEARING_NOT_AVAILABLE');
    envelopeIds = issued.envelopeIds;
    renewedParties = issued.renewedPartyIds;
  }
  return {
    ok: true,
    value: { decisionId, hearingId: to.id, envelopeIds, earlierThanProposal: earlier },
    told: { templateKey: 'notifications.case.hearing-adjourned', params: { ...when(to.startsAt), reasonKey: `hearingResults.reason.${value.reason}` } },
    endsLimitsOf: summoned,
    renewedParties,
  };
}

/** «إرجاع إلى القاضي المقرر»: the file leaves the hearing, and the month to bring it back runs (art. 104, para. 3). */
export async function returnCase(tx: Tx, input: HearingActInput<ReturnValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, actor, legalBasis, value } = input;
  const on = await decidedOn(tx, RETURN_ACT, input);
  if ('ok' in on) return on;
  const { listing } = on;
  const decisionId = randomUUID();
  await tx.hearingDecision.create({ data: { id: decisionId, caseFileId, listingId: listing.id, kind: 'RETURNED', compositionId: on.compositionId, attendanceId: on.attendanceId, reason: value.reason, parties: [], ...by(input) } });
  await moveOn(tx, input, listing, 'RETURNED', null);
  await tx.caseFile.update({ where: { id: caseFileId }, data: { nextHearingId: null } });
  await appendEvent(tx, { action: 'case.hearing.returned', details: { caseFileId, hearingId: listing.hearing.id, decisionId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { decisionId }, told: { templateKey: 'notifications.case.hearing-returned', params: {} }, limits: { RETURN_TO_HEARING: [{ electronic: false }] } };
}

/** «حجز للمداولة»: the date of the judgment is a hearing of the panel, in person (arts. 108 and 109; س62, س142); who reserved deliberates. */
export async function reserveCase(tx: Tx, input: HearingActInput<ReserveValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const on = await decidedOn(tx, RESERVE_ACT, input);
  if ('ok' in on) return on;
  const { snapshot, listing } = on;
  const to = await hearingToCome(tx, value.hearingId, listing.hearing, now);
  if (!to || modeOf(to.modeDecisions) !== 'IN_PERSON') return refuse('HEARING_NOT_AVAILABLE', 422, 'HEARING_NOT_AVAILABLE');
  const parties = await attendedParties(tx, snapshot, listing, now);
  const [obstacle] = obstaclesOf(snapshot, listing, parties, now);
  if (obstacle) return refuse(obstacle.code, 409, obstacle.code);
  const decisionId = randomUUID();
  await tx.hearingDecision.create({ data: { id: decisionId, caseFileId, listingId: listing.id, kind: 'RESERVED', compositionId: on.compositionId, attendanceId: on.attendanceId, toHearingId: to.id, parties: [], ...by(input) } });
  await moveOn(tx, input, listing, 'RESERVED', to.id);
  const pronouncementDay = moroccoDay(to.startsAt);
  await tx.caseFile.update({ where: { id: caseFileId }, data: { nextHearingId: to.id, pronouncementDate: pronouncementDay, reservationId: decisionId } });
  await appendEvent(tx, {
    action: 'case.hearing.reserved',
    details: { caseFileId, hearingId: listing.hearing.id, decisionId, compositionId: on.compositionId, toHearingId: to.id, pronouncementDay, unwarned: unwarnedDefendants(parties).length },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { decisionId, hearingId: to.id, pronouncementDay }, told: { templateKey: 'notifications.case.hearing-reserved', params: when(to.startsAt) } };
}

/** «إعادة إلى المناقشة» (art. 106): in the hearing, as its decision on the file; or once reserved, the file taken off the hearing of its judgment. */
export async function reopenCase(tx: Tx, input: HearingActInput<ReopenValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, snapshot: before, actor, now, legalBasis, value } = input;
  const decisionId = randomUUID();
  const base = { id: decisionId, caseFileId, kind: 'REOPENED', reasonCode: value.ground, reason: value.reason, parties: [], ...by(input) };
  let hearingId: string | null = null;
  if (before.status === 'IN_DELIBERATION') {
    const at = await underTheHearing(tx, REOPEN_ACT, input);
    const reserved = at ? await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { reservation: { select: { id: true, compositionId: true } } } }) : null;
    if (!at || !reserved?.reservation) return GONE;
    await tx.hearingDecision.create({ data: { ...base, reservationId: reserved.reservation.id, compositionId: reserved.reservation.compositionId } });
    if (at.listing) await tx.hearingListing.update({ where: { id: at.listing.id }, data: { outcome: 'REMOVED', outcomeAt: now } });
  } else {
    const on = await decidedOn(tx, REOPEN_ACT, input);
    if ('ok' in on) return on;
    hearingId = on.listing.hearing.id;
    await tx.hearingDecision.create({ data: { ...base, listingId: on.listing.id, compositionId: on.compositionId, attendanceId: on.attendanceId } });
    await moveOn(tx, input, on.listing, 'REOPENED', null);
  }
  await tx.caseFile.update({ where: { id: caseFileId }, data: { nextHearingId: null, pronouncementDate: null, reservationId: null } });
  await appendEvent(tx, { action: 'case.hearing.reopened', details: { caseFileId, hearingId, decisionId, ground: value.ground }, caseFileId, actor, legalBasis });
  return { ok: true, value: { decisionId }, told: { templateKey: 'notifications.case.hearing-reopened', params: { reasonKey: `hearingResults.reason.${value.ground}` } } };
}

// ---------------------------------------------------------------------------
// What the windows show, read for whoever may do the act alone.

export interface AttendanceForm {
  readonly version: number;
  readonly parties: readonly {
    readonly partyId: string;
    readonly name: string;
    readonly side: string;
    readonly counsel: readonly { readonly userId: string; readonly fullName: string }[];
    readonly entry: AttendanceEntry | null;
  }[];
  /** null for a file not referred to the prosecution */
  readonly prosecution: { readonly marked: ProsecutionAttendance | null } | null;
}

/** What the clerk marks: the parties of the file, the counsel each has, and the presences as last marked; null for anyone else. */
export async function attendanceForm(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<AttendanceForm | null> {
  if (!authorize(subject, ATTENDANCE_ACT, { kind: 'case', snapshot }, context(now)).allowed) return null;
  const db = getDb();
  const [listing, rows] = await Promise.all([
    openListing(db, snapshot.caseFileId),
    db.caseParty.findMany({ where: { caseFileId: snapshot.caseFileId }, orderBy: { position: 'asc' }, select: { id: true, displayName: true, side: true, representations: { where: { endedAt: null }, select: { lawyer: { select: { id: true, fullName: true } } } } } }),
  ]);
  if (!listing) return null;
  const last = listing.attendances[0];
  const marked = entriesOf(last?.parties ?? []);
  return {
    version: last?.version ?? 0,
    parties: rows.map((p) => ({ partyId: p.id, name: p.displayName, side: p.side, counsel: p.representations.map((r) => ({ userId: r.lawyer.id, fullName: r.lawyer.fullName })), entry: marked.find((e) => e.partyId === p.id) ?? null })),
    prosecution: snapshot.facts.includes('REFERRED_TO_PROSECUTION') ? { marked: (last?.prosecution ?? null) as ProsecutionAttendance | null } : null,
  };
}

export interface HearingChoice {
  readonly id: string;
  readonly startsAt: Date;
  readonly room: string;
}
export interface DecisionPreview {
  readonly attendanceVersion: number;
  readonly names: Readonly<Record<string, string>>;
  /** what stands against reserving the case: the act is refused as long as one does */
  readonly obstacles: readonly ReservationObstacle[];
  /** several sued, and not warned (arts. 100 and 104): told to the president, who decides (س142) */
  readonly unwarned: readonly string[];
  /** how each party would be called to the hearing the case is adjourned to */
  readonly calls: readonly AdjournmentCall[];
  /** the ordinary hearings to come, and the first the time to appear of who is summoned reaches */
  readonly adjournTo: readonly (HearingChoice & { readonly early: boolean })[];
  /** the hearings to come, in person, that may pronounce its judgment */
  readonly pronounceAt: readonly HearingChoice[];
}

/** What the president reads before he decides on a file in the hearing; null for anyone else, and before the presences are marked. */
export async function decisionPreview(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<DecisionPreview | null> {
  if (!authorize(subject, ADJOURN_ACT, { kind: 'case', snapshot }, context(now)).allowed) return null;
  const db = getDb();
  const listing = await openListing(db, snapshot.caseFileId);
  const attendance = listing?.attendances[0];
  if (!listing || !attendance) return null;
  const { hearing } = listing;
  const parties = await attendedParties(db, snapshot, listing, now);
  const calls = adjournmentCalls(parties);
  const summoned = calls.filter((c) => c.how === 'SUMMONS').map((c) => c.partyId);
  const from = hearing.startsAt > now ? hearing.startsAt : now;
  const [names, rows] = await Promise.all([
    db.caseParty.findMany({ where: { caseFileId: snapshot.caseFileId }, select: { id: true, displayName: true } }),
    db.hearing.findMany({
      where: { courtId: hearing.courtId, panelId: hearing.panelId, openedAt: null, heldAt: null, startsAt: { gt: from } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: HEARINGS_SHOWN,
      select: { id: true, startsAt: true, room: true, kind: true, modeDecisions: LAST_MODE },
    }),
  ]);
  let earliest: string | null = null;
  try {
    earliest = summoned.length > 0 ? await earliestAppearance(db, snapshot.caseFileId, summoned, now) : null;
  } catch (error) {
    if (!(error instanceof NoAppearanceRuleError)) throw error;
  }
  const choice = (h: (typeof rows)[number]): HearingChoice => ({ id: h.id, startsAt: h.startsAt, room: h.room });
  return {
    attendanceVersion: attendance.version,
    names: Object.fromEntries(names.map((p) => [p.id, p.displayName])),
    obstacles: obstaclesOf(snapshot, listing, parties, now),
    unwarned: unwarnedDefendants(parties),
    calls,
    adjournTo: rows.filter((h) => h.kind === 'ORDINARY').map((h) => ({ ...choice(h), early: earliest !== null && moroccoDay(h.startsAt) < earliest })),
    pronounceAt: rows.filter((h) => modeOf(h.modeDecisions) === 'IN_PERSON').map(choice),
  };
}
