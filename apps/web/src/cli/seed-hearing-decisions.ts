// The demo data of the sitting of a hearing (Phase 5, lot 5ب; arts. 90 and 104 to 110; every name and number is
// fictitious): on the day of the seed, a hearing of the demo panel with its composition fixed and three ready files listed
// in it. The owner opens it: the seed never does. The files are brought to «جاهز» by the domain functions of the acts
// themselves, at a past moment (seed-expert.ts, past): a time to reply granted to the plaintiff and run out, then «اعتبار
// القضية جاهزة» naming the hearing. The summonses of its defendants to that very hearing are written served, as
// seed-cases.ts writes the served summonses of the older files. Idempotent: each step is taken only when the file has not
// reached it, and a file the owner or a visitor moved on is left as it is. A file whose hearing went by unopened is listed
// again, by «تعيين الجلسة», in the one that sits on the day of the new run.
import { randomUUID } from 'node:crypto';
import { lawArticles, moroccoCalendarDate, moroccoDay, startOfMoroccoDay } from '@mahkama/core';
import { declareReady, grantReplyDeadline } from '@/server/briefs/serve';
import { setHearing } from '@/server/cases/hearing';
import { recordHearingRolls } from '@/server/cases/hearing-roll';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { appendEvent, eventTransaction } from '@/server/events/append';
import { fixComposition } from '@/server/hearings/acts';
import { demoEmail, type DemoCourtKey, type DemoPanelKey } from './seed-data/accounts';
import { DEMO_HEARING_DECISION_FILES as F } from './seed-data/hearing-decisions';
import { past } from './seed-expert';
import { addDays, demoHearingFrom, moroccoInstant } from './seed-lot4';
import { actingAs } from './seed-lot5';

const DAY = 86_400_000;
const MINUTE = 60_000;
const PANEL: DemoPanelKey = 'fiFirst';
/** The roll of a hearing changed by an act is recorded with it (art. 90), as auto.hearing.roll does. */
const ROLL_BASIS = lawArticles(90);

const userId = async (key: string) => (await getDb().user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true } })).id;

/** The demo hearing of the panel that sits today: found, or scheduled at 09:00, or just after midnight before that hour. */
async function todaysHearing(panelId: string, courtId: string): Promise<string> {
  const db = getDb();
  const now = clock.now();
  const day = moroccoCalendarDate(now);
  const nine = moroccoInstant(day, '09:00');
  const startsAt = nine.getTime() <= now.getTime() ? nine : new Date(startOfMoroccoDay(day).getTime() + MINUTE);
  const existing = await db.hearing.findFirst({ where: { panelId, isDemo: true, kind: 'ORDINARY', heldAt: null, startsAt }, select: { id: true } });
  if (existing) return existing.id;
  return eventTransaction(async (tx) => {
    const hearing = await tx.hearing.create({ data: { courtId, panelId, room: F.room, startsAt, isDemo: true }, select: { id: true } });
    await appendEvent(tx, { action: 'demo.hearing.scheduled', details: { hearingId: hearing.id, courtId, panelId, startsAt: startsAt.toISOString() } });
    return hearing.id;
  });
}

/** The composition of the hearing, by the act of its president, once. */
async function compose(hearingId: string): Promise<void> {
  if ((await getDb().hearingComposition.count({ where: { hearingId } })) > 0) return;
  const president = await actingAs(F.president, 'PANEL_PRESIDENT');
  const outcome = await fixComposition({
    hearingId,
    subject: president.subject,
    actor: president.actor,
    value: { expectedVersion: 0, memberUserIds: await Promise.all(F.members.map(userId)), clerkUserId: await userId(F.clerk) },
  });
  if (!outcome.ok) throw new Error(`seed-hearing-decisions: composition refused (${outcome.code})`);
}

/** A time to reply granted to the plaintiff long ago, so that it ran out (art. 106), then the case declared ready for the hearing. */
async function makeReady(caseFileId: string, hearingId: string): Promise<void> {
  const db = getDb();
  const now = clock.now();
  const rapporteur = await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR');
  if ((await db.timeLimit.count({ where: { caseFileId, ruleCode: 'REPLY' } })) === 0) {
    const plaintiff = await db.caseParty.findFirstOrThrow({ where: { caseFileId, side: 'PLAINTIFF' }, select: { id: true } });
    await past('case.order.reply-deadline', caseFileId, rapporteur, new Date(now.getTime() - 30 * DAY), (input) =>
      grantReplyDeadline(input.tx, { ...input, value: { partyIds: [plaintiff.id], days: 5 } }),
    );
  }
  await past('case.declare-ready', caseFileId, rapporteur, new Date(now.getTime() - 2 * DAY), async (input) => {
    const outcome = await declareReady(input.tx, { ...input, value: { hearingId, unservedReason: null, unservedBriefIds: [] } });
    if (outcome.ok) await recordHearingRolls(input.tx, caseFileId, input.now, ROLL_BASIS);
    return outcome;
  });
}

/** The hearing it was ready for went by unopened: listed again in this one, as at the first moment of its day (art. 81). */
async function relist(caseFileId: string, hearingId: string): Promise<void> {
  const rapporteur = await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR');
  await past('case.hearing.set', caseFileId, rapporteur, startOfMoroccoDay(moroccoDay(clock.now())), async (input) => {
    const outcome = await setHearing(input.tx, { ...input, value: { hearingId } });
    if (!outcome.ok) return { ok: false, reason: outcome.refusal };
    await recordHearingRolls(input.tx, caseFileId, input.now, ROLL_BASIS);
    return { ok: true };
  });
}

/** The summonses of the defendants to this very hearing, served in time. */
async function summon(caseFileId: string, hearingId: string): Promise<void> {
  const db = getDb();
  if ((await db.envelope.count({ where: { caseFileId, purpose: 'SUMMONS', hearingId } })) > 0) return;
  const defendants = await db.caseParty.findMany({ where: { caseFileId, side: 'DEFENDANT' }, orderBy: { position: 'asc' }, select: { id: true } });
  const bailiff = await userId('bailiff.first');
  const now = clock.now();
  await eventTransaction(async (tx) => {
    for (const party of defendants) {
      const envelopeId = randomUUID();
      await tx.envelope.create({
        data: {
          id: envelopeId,
          caseFileId,
          partyId: party.id,
          purpose: 'SUMMONS',
          channel: 'BAILIFF',
          agentUserId: bailiff,
          hearingId,
          status: 'SERVED',
          dispatchedAt: new Date(now.getTime() - 22 * DAY),
          servedAt: new Date(now.getTime() - 20 * DAY),
          createdAt: new Date(now.getTime() - 24 * DAY),
        },
      });
      const details = { caseFileId, envelopeId, partyId: party.id, purpose: 'SUMMONS', channel: 'BAILIFF' as const };
      await appendEvent(tx, { action: 'case.envelope.prepared', details, caseFileId, legalBasis: lawArticles(81) });
    }
  });
}

/** Lists the three files of the sitting in today's hearing of the demo panel; returns how many it made ready. */
export async function seedHearingDecisions(courtIds: Record<DemoCourtKey, string>, panelIds: Record<DemoPanelKey, string>): Promise<number> {
  const db = getDb();
  const courtId = courtIds.firstInstance;
  const panelId = panelIds[PANEL];
  const now = clock.now();
  let ready = 0;
  let sitting: string | null = null;
  const today = async () => {
    if (sitting !== null) return sitting;
    // A hearing to come of the panel, for the adjournment and the judgment.
    await demoHearingFrom(panelIds, panelId, addDays(moroccoCalendarDate(now), 1));
    sitting = await todaysHearing(panelId, courtId);
    await compose(sitting);
    return sitting;
  };
  for (const number of [F.adjourn, F.reserve, F.return]) {
    const file = await db.caseFile.findFirst({
      where: { courtId, number, isDemo: true, filingDraft: { is: null }, rapporteurUserId: { not: null } },
      select: { id: true, status: true, nextHearing: { select: { startsAt: true, openedAt: true, heldAt: true } } },
    });
    if (!file) continue;
    const next = file.nextHearing;
    if (file.status === 'IN_PREPARATION') {
      await makeReady(file.id, await today());
      ready += 1;
    } else if (file.status === 'READY' && next?.openedAt === null && next.heldAt === null && moroccoDay(next.startsAt) < moroccoDay(now)) {
      await relist(file.id, await today());
      ready += 1;
    }
    // A run stopped between the two steps is completed: the file still listed in a hearing of today, not yet decided.
    const listing = await db.hearingListing.findFirst({ where: { caseFileId: file.id, outcome: null }, select: { hearingId: true, hearing: { select: { startsAt: true } } } });
    if (listing && moroccoDay(listing.hearing.startsAt) === moroccoDay(now)) await summon(file.id, listing.hearingId);
  }
  return ready;
}
