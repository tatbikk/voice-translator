import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  appearancePlaceOf,
  authorize,
  earlierThanProposal,
  moroccoDay,
  proposeHearing,
  type CaseSnapshot,
  type HearingProposal,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, type EventActor } from '../events/append';
import { districtRules, holidayCalendar, timeLimitRules } from '../rules/store';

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

/** How many of the panel's hearings the window offers. */
const SCHEDULE_SHOWN = 50;

export interface ScheduledHearing {
  readonly id: string;
  readonly startsAt: Date;
  readonly room: string;
}

/** «جدول جلسات الهيئة»: the hearings of the court and the panel, not held, after now, in their order. */
async function scheduleOf(db: Db, courtId: string, panelId: string, now: Date): Promise<ScheduledHearing[]> {
  return db.hearing.findMany({
    where: { courtId, panelId, heldAt: null, startsAt: { gt: now } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: SCHEDULE_SHOWN,
    select: { id: true, startsAt: true, room: true },
  });
}

/**
 * The proposal for a file (a script): every party of the file is summoned by the same order (decision
 * 85), each from the place its addresses kept at registration give; with the time-limit table and the
 * holidays in force today, and whether the districts table in force is marked uncertain (س42).
 */
async function proposalOf(db: Db, caseFileId: string, schedule: readonly ScheduledHearing[], now: Date): Promise<HearingProposal> {
  const parties = await db.caseParty.findMany({
    where: { caseFileId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, addresses: { where: { supersededAt: null }, select: { kind: true, locality: true, country: true, withinCourtDistrict: true } } },
  });
  const [rules, calendar, districts] = await Promise.all([timeLimitRules(now), holidayCalendar(now), districtRules(now)]);
  return proposeHearing({
    parties: parties.map((p) => ({ partyId: p.id, place: appearancePlaceOf(p.addresses) })),
    rules,
    calendar,
    today: moroccoDay(now),
    hearings: schedule,
    districtTableUncertain: districts.uncertain === true,
  });
}

export type HearingRefusal = 'HEARING_NOT_AVAILABLE' | 'SAME_HEARING';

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
  const open = await tx.hearingListing.findFirst({ where: { caseFileId, outcome: null }, select: { id: true, hearingId: true } });
  if (file.nextHearingId === hearing.id || open?.hearingId === hearing.id) return { ok: false, refusal: 'SAME_HEARING' };

  const proposal = await proposalOf(tx, caseFileId, await scheduleOf(tx, file.courtId, file.panelId, now), now);
  const earlier = earlierThanProposal(moroccoDay(hearing.startsAt), proposal);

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
  readonly proposal: HearingProposal;
}

/** «جدول جلسات الهيئة» and the proposal, for whoever may set the hearing of the file; null otherwise. */
export async function hearingChoicesOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<HearingChoices | null> {
  const env = getEnv();
  if (!authorize(subject, HEARING_SET_ACT, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  if (snapshot.panelId === null) return null;
  const db = getDb();
  const schedule = await scheduleOf(db, snapshot.courtId, snapshot.panelId, now);
  const proposal = await proposalOf(db, caseFileId, schedule, now);
  return {
    hearings: schedule.map((h) => ({ ...h, day: moroccoDay(h.startsAt), proposed: h.id === proposal.hearingId })),
    proposal,
  };
}
