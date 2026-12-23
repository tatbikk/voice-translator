import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  APPEARANCE_RULES,
  appearancePlaceOf,
  authorize,
  earlierThanProposal,
  moroccoDay,
  proposeHearing,
  startOfMoroccoDay,
  type CaseSnapshot,
  type HearingProposal,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, type EventActor } from '../events/append';
import { restoreListing } from './hearing-roll';
import { districtRules, holidayCalendar, NoRuleInForceError, timeLimitRules } from '../rules/store';

// «تعيين الجلسة» (case.hearing.set, arts. 81, 88 and 89; Phase 3, lot 4هـ, plan of lot 4, decision 3).
// The judge chooses one of the panel's scheduled hearings («جدول جلسات الهيئة»: the hearings of the
// file's court and panel, not held, in the future); their scheduling is the court's (Phase 9), seeded
// in the demo. The script proposes the first of them on or after the day the longest time to appear
// of the parties has elapsed, as if served today (packages/core/src/procedure/hearing-proposal.ts);
// an earlier hearing is a warning, never a refusal (decision 55). Setting the hearing lists the file in
// it and names it the file's next hearing (HEARING_SET is derived from it); set again, it moves the
// file (IR-46): the previous listing stays, its outcome MOVED, and nothing is erased. The roll of each
// hearing changed is then recorded by the automatic transition auto.hearing.roll (hearing-roll.ts).

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'caseFile' | 'caseParty' | 'hearing' | 'partyAddress'>;

export const HEARING_SET_ACT = 'case.hearing.set';

/** The hearing chosen: one id, nothing else. */
export const HearingBody = z.strictObject({ hearingId: z.uuid() });
export type HearingInput = z.infer<typeof HearingBody>;

/** How many of the panel's first hearings the window offers; the proposed one is offered besides. */
const SCHEDULE_SHOWN = 50;

export interface ScheduledHearing {
  readonly id: string;
  readonly startsAt: Date;
  readonly room: string;
}

const SCHEDULED = { id: true, startsAt: true, room: true } as const;

/** «جدول جلسات الهيئة»: the first hearings of the court and the panel, not held, after now, in their order. */
async function scheduleOf(db: Db, courtId: string, panelId: string, now: Date): Promise<ScheduledHearing[]> {
  return db.hearing.findMany({
    where: { courtId, panelId, heldAt: null, startsAt: { gt: now } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: SCHEDULE_SHOWN,
    select: SCHEDULED,
  });
}

/** No time-limit table in force today, or one without the three rules of the time to appear: a declared refusal (V-09). */
export class NoAppearanceRuleError extends Error {
  constructor(reason: string) {
    super(`no appearance rule in force: ${reason}`);
    this.name = 'NoAppearanceRuleError';
  }
}

/**
 * The proposal for a file (a script): every party of the file is summoned by the same order (decision
 * 85), each from the place its addresses kept at registration give; with the time-limit table and the
 * holidays in force today, and whether the districts table in force is marked uncertain (س42). The
 * proposed hearing is selected in the database, among all the panel's hearings from the earliest day
 * on, never among the first ones shown (review of lot 4هـ, C-1).
 */
async function proposalOf(db: Db, caseFileId: string, courtId: string, panelId: string, now: Date): Promise<{ proposal: HearingProposal; proposed: ScheduledHearing | null }> {
  const input = await appearanceInput(db, caseFileId, null, now);
  // The earliest day first, then the first hearing on or after it, whatever its rank in the schedule.
  const { earliestDay } = proposeHearing({ ...input, hearings: [] });
  const proposed = await db.hearing.findFirst({
    where: { courtId, panelId, heldAt: null, AND: [{ startsAt: { gt: now } }, { startsAt: { gte: startOfMoroccoDay(earliestDay) } }] },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    select: SCHEDULED,
  });
  return { proposal: proposeHearing({ ...input, hearings: proposed ? [proposed] : [] }), proposed };
}

/** The first day the time to appear of the parties named has elapsed, as if served today: of those summoned to the hearing a case is adjourned to (lot 5ب). */
export async function earliestAppearance(db: Db, caseFileId: string, partyIds: readonly string[], now: Date): Promise<string> {
  return proposeHearing({ ...(await appearanceInput(db, caseFileId, partyIds, now)), hearings: [] }).earliestDay;
}

/** The places of the parties called, every one of the file when null, with the time-limit table and the holidays in force today. */
async function appearanceInput(db: Db, caseFileId: string, partyIds: readonly string[] | null, now: Date) {
  const parties = await db.caseParty.findMany({
    where: { caseFileId, ...(partyIds === null ? {} : { id: { in: [...partyIds] } }) },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, addresses: { where: { supersededAt: null }, select: { kind: true, locality: true, country: true, withinCourtDistrict: true } } },
  });
  let rules: Awaited<ReturnType<typeof timeLimitRules>>;
  try {
    rules = await timeLimitRules(now);
  } catch (error) {
    if (error instanceof NoRuleInForceError) throw new NoAppearanceRuleError('NO_TABLE');
    throw error;
  }
  const missing = Object.values(APPEARANCE_RULES).filter((code) => !rules.rules.some((r) => r.code === code));
  if (missing.length > 0) throw new NoAppearanceRuleError(missing.join(','));
  const [calendar, districts] = await Promise.all([holidayCalendar(now), districtRules(now)]);
  return {
    parties: parties.map((p) => ({ partyId: p.id, place: appearancePlaceOf(p.addresses) })),
    rules,
    calendar,
    today: moroccoDay(now),
    districtTableUncertain: districts.uncertain === true,
  };
}

export type HearingRefusal = 'HEARING_NOT_AVAILABLE' | 'SAME_HEARING' | 'NO_TIME_LIMIT_RULE_IN_FORCE';

export type HearingOutcome =
  | { readonly ok: true; readonly hearingId: string; readonly listingId: string; readonly earlierThanProposal: boolean }
  | { readonly ok: false; readonly refusal: HearingRefusal };

/** Sets the hearing, inside the act's transaction, the file locked; refuses what the judge may not choose. */
export async function setHearing(
  tx: Tx,
  input: { caseFileId: string; snapshot: CaseSnapshot; subject: UserSubject; actor: EventActor; now: Date; value: HearingInput; legalBasis: LegalBasis },
): Promise<HearingOutcome> {
  const { caseFileId, subject, actor, now, value, legalBasis } = input;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true, panelId: true, nextHearingId: true } });
  const hearing = await tx.hearing.findUnique({ where: { id: value.hearingId }, select: { id: true, courtId: true, panelId: true, startsAt: true, heldAt: true } });
  // One of the panel's hearings, of the file's court, not held, in the future (memo row 42).
  if (
    !hearing ||
    file.panelId === null ||
    hearing.courtId !== file.courtId ||
    hearing.panelId !== file.panelId ||
    hearing.heldAt !== null ||
    hearing.startsAt.getTime() <= now.getTime()
  ) {
    return { ok: false, refusal: 'HEARING_NOT_AVAILABLE' };
  }
  let open = await tx.hearingListing.findFirst({ where: { caseFileId, outcome: null }, select: { id: true, hearingId: true } });
  // Out of a hearing that sits a file goes by its president's decision alone (lot 5ب): asked under that hearing's lock. (The log's lock,
  // taken first by every act, orders the locks of the hearings after it.)
  if (open) {
    await tx.$queryRaw`SELECT id FROM "Hearing" WHERE id = ${open.hearingId}::uuid FOR UPDATE`;
    if (await tx.hearing.findFirst({ where: { id: open.hearingId, openedAt: { not: null }, heldAt: null }, select: { id: true } })) return { ok: false, refusal: 'HEARING_NOT_AVAILABLE' };
  }
  if (file.nextHearingId === hearing.id || open?.hearingId === hearing.id) return { ok: false, refusal: 'SAME_HEARING' };

  let proposal: HearingProposal;
  try {
    proposal = (await proposalOf(tx, caseFileId, file.courtId, file.panelId, now)).proposal;
  } catch (error) {
    // Refused before anything is written (review of lot 4هـ, C-4).
    if (error instanceof NoAppearanceRuleError) return { ok: false, refusal: 'NO_TIME_LIMIT_RULE_IN_FORCE' };
    throw error;
  }
  const earlier = earlierThanProposal(moroccoDay(hearing.startsAt), proposal);

  // A file named in its hearing before listings existed, not yet repaired by the release (review of lot
  // 4هـ, C-2): its listing is restored first, so that the move keeps the trace of the hearing it leaves.
  if (!open && file.nextHearingId !== null) open = { id: await restoreListing(tx, caseFileId, file.nextHearingId), hearingId: file.nextHearingId };
  // The move (IR-46): the listing the file leaves stays, with the move recorded.
  if (open) await tx.hearingListing.update({ where: { id: open.id }, data: { outcome: 'MOVED', outcomeAt: now, movedToHearingId: hearing.id } });
  const listingId = randomUUID();
  await tx.hearingListing.create({ data: { id: listingId, hearingId: hearing.id, caseFileId, listedAt: now, listedByUserId: subject.userId } });
  await tx.caseFile.update({ where: { id: caseFileId }, data: { nextHearingId: hearing.id } });
  await appendEvent(tx, {
    action: 'case.hearing.set',
    details: {
      caseFileId,
      hearingId: hearing.id,
      listingId,
      previousHearingId: open?.hearingId ?? file.nextHearingId,
      movedListingId: open?.id ?? null,
      earlierThanProposal: earlier,
      proposalUncertain: proposal.uncertainties.length > 0,
    },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, hearingId: hearing.id, listingId, earlierThanProposal: earlier };
}

// ---------------------------------------------------------------------------
// The window of «تعيين الجلسة» on the case page.

export interface HearingChoices {
  readonly hearings: readonly (ScheduledHearing & { readonly day: string; readonly proposed: boolean })[];
  /** null when no time-limit table with the rules of the time to appear is in force today: the schedule alone */
  readonly proposal: HearingProposal | null;
}

/** «جدول جلسات الهيئة» and the proposal, for whoever may set the hearing of the file; null otherwise. */
export async function hearingChoicesOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<HearingChoices | null> {
  const env = getEnv();
  if (!authorize(subject, HEARING_SET_ACT, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  if (snapshot.panelId === null) return null;
  const db = getDb();
  const schedule = await scheduleOf(db, snapshot.courtId, snapshot.panelId, now);
  let found: Awaited<ReturnType<typeof proposalOf>> | null;
  try {
    found = await proposalOf(db, caseFileId, snapshot.courtId, snapshot.panelId, now);
  } catch (error) {
    if (!(error instanceof NoAppearanceRuleError)) throw error;
    found = null;
  }
  // The proposed hearing is offered even when it lies past the first hearings shown.
  const proposed = found?.proposed ?? null;
  const offered = proposed && !schedule.some((h) => h.id === proposed.id) ? [...schedule, proposed] : schedule;
  return {
    hearings: offered.map((h) => ({ ...h, day: moroccoDay(h.startsAt), proposed: h.id === found?.proposal.hearingId })),
    proposal: found?.proposal ?? null,
  };
}
