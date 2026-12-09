// The demo data of station 4 (Phase 3, lot 4ز), written as the platform writes them, each with its event:
//   - «جدول جلسات الهيئة»: the hearings of each demo panel from tomorrow for several weeks, on its weekdays,
//     at its hour and in its room, skipping the holidays of the calendar in force (seed-data/cases.ts,
//     DEMO_HEARING_SCHEDULE). The court programs them in Phase 9; the demo stands for its programme;
//   - «ملفات جديدة»: the files of DEMO_NEW_FILES, registered, stamped by the registry and assigned to the demo
//     rapporteur by the president through the acts of stations 2 and 3 themselves (executeCaseAction: the
//     core's authorization, the signed order, the applier, the notices), and never opened.
// Idempotent: a hearing already held at the same hour by the same panel is not added again, and a file
// that has its rapporteur is left as it is; a second run on the same day adds nothing.
import { isHoliday, moroccoCalendarDate, type UserSubject } from '@mahkama/core';
import { proposalFor } from '@/server/assignment/proposal';
import { executeCaseAction } from '@/server/cases/executors';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { appendEvent, eventTransaction, type EventActor } from '@/server/events/append';
import { holidayCalendar } from '@/server/rules/store';
import { DEMO_HEARING_SCHEDULE, DEMO_NEW_FILES, type DemoPanelSchedule } from './seed-data/cases';
import { demoEmail, type DemoCourtKey, type DemoPanelKey } from './seed-data/accounts';

/** A wall-clock time in Morocco on a calendar day, as an instant (any offset, Ramadan included). */
export function moroccoInstant(day: string, time: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  let guess = Date.UTC(y, mo - 1, d, h, m);
  for (let i = 0; i < 2; i += 1) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Casablanca',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const lh = Number(parts.find((p) => p.type === 'hour')?.value ?? h);
    const lm = Number(parts.find((p) => p.type === 'minute')?.value ?? m);
    guess -= (lh * 60 + lm - (h * 60 + m)) * 60_000;
  }
  return new Date(guess);
}

export function addDays(day: string, days: number): string {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10);
}

/** 1 for Monday to 7 for Sunday. */
function isoWeekday(day: string): number {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  return ((new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7) + 1;
}

/** Schedules the hearings of each demo panel; returns how many it added. */
export async function seedHearingSchedule(courtIds: Record<DemoCourtKey, string>, panelIds: Record<DemoPanelKey, string>): Promise<number> {
  const db = getDb();
  const now = clock.now();
  const today = moroccoCalendarDate(now);
  const calendar = await holidayCalendar(now);
  let added = 0;
  for (const schedule of DEMO_HEARING_SCHEDULE.panels) {
    const panelId = panelIds[schedule.panel];
    const panel = await db.panel.findUniqueOrThrow({ where: { id: panelId }, select: { courtId: true } });
    if (!Object.values(courtIds).includes(panel.courtId)) throw new Error('seed-lot4: a demo panel outside the demo courts');
    for (let offset = 1; offset <= DEMO_HEARING_SCHEDULE.weeks * 7; offset += 1) {
      const day = addDays(today, offset);
      if (!schedule.weekdays.includes(isoWeekday(day)) || isHoliday(calendar, day)) continue;
      if ((await scheduleDemoHearing(panelId, panel.courtId, schedule, day)).added) added += 1;
    }
  }
  return added;
}

/** One hearing of a demo panel's schedule on `day`, unless the panel already holds one at that hour. */
async function scheduleDemoHearing(panelId: string, courtId: string, schedule: DemoPanelSchedule, day: string): Promise<{ hearingId: string; added: boolean }> {
  const db = getDb();
  const startsAt = moroccoInstant(day, schedule.time);
  const existing = await db.hearing.findFirst({ where: { panelId, startsAt }, select: { id: true } });
  if (existing) return { hearingId: existing.id, added: false };
  // The hearing and its event together: a run stopped between them leaves neither.
  const hearingId = await eventTransaction(async (tx) => {
    const hearing = await tx.hearing.create({ data: { courtId, panelId, room: schedule.room, startsAt, isDemo: true }, select: { id: true } });
    await appendEvent(tx, { action: 'demo.hearing.scheduled', details: { hearingId: hearing.id, courtId, panelId, startsAt: startsAt.toISOString() } });
    return hearing.id;
  });
  return { hearingId, added: true };
}

/**
 * The first hearing of a demo panel's schedule on or after `fromDay` (its weekday, not a holiday), scheduled
 * if the panel does not hold it yet; null for a panel without a demo schedule. For a file whose time to appear
 * runs past the weeks scheduled ahead (a party of unknown place: three months, art. 89), so that the seed
 * never leaves it without a hearing to set (review of شطر 5أ, F3-R-01).
 */
export async function demoHearingFrom(panelIds: Record<DemoPanelKey, string>, panelId: string, fromDay: string): Promise<string | null> {
  const schedule = DEMO_HEARING_SCHEDULE.panels.find((p) => panelIds[p.panel] === panelId);
  if (!schedule) return null;
  const db = getDb();
  const panel = await db.panel.findUniqueOrThrow({ where: { id: panelId }, select: { courtId: true } });
  const calendar = await holidayCalendar(clock.now());
  for (let offset = 0; offset < 366; offset += 1) {
    const day = addDays(fromDay, offset);
    if (!schedule.weekdays.includes(isoWeekday(day)) || isHoliday(calendar, day)) continue;
    return (await scheduleDemoHearing(panelId, panel.courtId, schedule, day)).hearingId;
  }
  return null;
}

/** The demo user `key` acting in `role`, as a session of that role would be. */
async function actingAs(key: string, role: UserSubject['role']): Promise<{ subject: UserSubject; actor: EventActor }> {
  const db = getDb();
  const user = await db.user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true, isDemo: true } });
  const assignment = await db.roleAssignment.findFirstOrThrow({ where: { userId: user.id, role, revokedAt: null } });
  const roleCount = await db.roleAssignment.count({ where: { userId: user.id, revokedAt: null } });
  return {
    subject: {
      kind: 'user',
      userId: user.id,
      role: assignment.role,
      roleAssignmentId: assignment.id,
      courtId: assignment.courtId,
      panelId: assignment.panelId,
      organizationId: assignment.organizationId,
      isDemoAccount: user.isDemo,
      roleCount,
      verificationStatus: assignment.verificationStatus,
    },
    actor: { userId: user.id, roleAssignmentId: assignment.id, role: assignment.role, viaDemoSwitch: false },
  };
}

async function act(code: string, caseFileId: string, who: { subject: UserSubject; actor: EventActor }, body: Record<string, unknown>): Promise<void> {
  const outcome = await executeCaseAction(code, caseFileId, who.subject, who.actor, { body, bytes: null, query: {} });
  if (!outcome.ok) throw new Error(`seed-lot4: ${code} refused (${outcome.code})`);
}

/**
 * Stamps and assigns the new files of the demo rapporteur, through the acts themselves: «تأشير» by the
 * registry, then «تعيين» when the rule proposes her, «تغيير» with its reason otherwise, signed by the
 * president with his secret. Returns how many files it assigned.
 */
export async function seedNewFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const judge = await db.user.findUniqueOrThrow({ where: { email: demoEmail(DEMO_NEW_FILES.judge) }, select: { id: true } });
  let assigned = 0;
  for (const number of DEMO_NEW_FILES.numbers) {
    const file = await db.caseFile.findFirst({
      where: { courtId: courtIds.firstInstance, number, isDemo: true },
      select: { id: true, status: true, rapporteurUserId: true, registrationStampedAt: true, _count: { select: { parties: true } } },
    });
    // Not seeded, not filled yet, or assigned already: nothing to do.
    if (!file || file._count.parties === 0 || file.rapporteurUserId !== null || file.status !== 'REGISTERED') continue;
    if (!file.registrationStampedAt) await act('case.registration.stamp', file.id, await actingAs('clerk.registration', 'CLERK_REGISTRATION'), {});
    const president = await actingAs('president.first-instance', 'COURT_PRESIDENT');
    const proposal = await proposalFor(file.id, clock.now());
    if (proposal?.proposal.userId === judge.id) await act('case.rapporteur.confirm', file.id, president, { proposedUserId: judge.id, secret: signingSecret });
    else await act('case.rapporteur.assign-other', file.id, president, { judgeUserId: judge.id, reason: DEMO_NEW_FILES.reason, secret: signingSecret });
    assigned += 1;
  }
  return assigned;
}
