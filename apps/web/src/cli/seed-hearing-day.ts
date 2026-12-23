// The demo data of the day of a hearing (Phase 5, lot 5أ; arts. 108 to 110), written by the act itself (fixComposition: the
// core's authorization, the version, its event and notices), never by hand in the tables. The rolls are those the earlier seeds
// filled: the files the demo rapporteur listed in the hearings she proposed, their parties in several states of service.
// Of the upcoming ordinary hearings of the first demo panel with files, the one with the most files is left without a
// composition for the owner to fix; the next is fixed here. Idempotent: an upcoming hearing of the panel already fixed, by
// the seed or by the owner, ends it.
import { moroccoDay, startOfMoroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { fixComposition } from '@/server/hearings/acts';
import { ON_ROLL } from '@/server/hearings/roll';
import { demoEmail, type DemoPanelKey } from './seed-data/accounts';
import { actingAs } from './seed-lot5';

const PANEL: DemoPanelKey = 'fiFirst';
const PRESIDENT = 'panel.president';
/** the most senior first (art. 110), as the demo president would state it */
const MEMBERS = ['panel.member', 'judge.rapporteur'] as const;
const CLERK = 'clerk.hearing';

/** Fixes the composition of one upcoming hearing of the demo panel; returns how many it fixed. */
export async function seedHearingCompositions(panelIds: Record<DemoPanelKey, string>): Promise<number> {
  const db = getDb();
  const now = clock.now();
  const hearings = await db.hearing.findMany({
    where: { panelId: panelIds[PANEL], isDemo: true, kind: 'ORDINARY', heldAt: null, startsAt: { gte: startOfMoroccoDay(moroccoDay(now)) } },
    orderBy: { startsAt: 'asc' },
    select: { id: true, _count: { select: { compositions: true, listings: { where: ON_ROLL } } } },
  });
  if (hearings.some((h) => h._count.compositions > 0)) return 0;
  // The busiest first, the earliest of equals: it stays the owner's to fix.
  const [, second] = hearings.filter((h) => h._count.listings > 0).sort((a, b) => b._count.listings - a._count.listings);
  if (!second) return 0;
  const userId = async (key: string) => (await db.user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true } })).id;
  const president = await actingAs(PRESIDENT, 'PANEL_PRESIDENT');
  const outcome = await fixComposition({
    hearingId: second.id,
    subject: president.subject,
    actor: president.actor,
    value: { expectedVersion: 0, memberUserIds: await Promise.all(MEMBERS.map(userId)), clerkUserId: await userId(CLERK) },
  });
  if (!outcome.ok) throw new Error(`seed-hearing-day: composition refused (${outcome.code})`);
  return 1;
}
