// The demo data of the notification office (Phase 3, شطر 5أ), written as the platform writes them, each through
// the act itself (executeCaseAction: the core's authorization, the signed orders, the applier, the events):
//   - DEMO_SUMMONED_FILES: registered, stamped by the registry, assigned to the demo rapporteur by the president,
//     its hearing set by her to the proposed one of «جدول جلسات الهيئة», and its parties summoned, signed: its
//     envelopes wait «جاهز» in «طيات جاهزة», where the notification office executes them;
//   - the summons envelopes of the Phase 1 demo files still ready without their summons (they were written
//     before summons existed, lot 4و): summoned again by the file's rapporteur («إعادة الاستدعاء»), which
//     supersedes them, so that «تنفيذ» finds a summons to sign for each (art. 84); a new hearing set first by the
//     rapporteur when the file's has passed, scheduled on the panel's schedule when the time to appear runs past
//     the weeks scheduled ahead; and the seed stops rather than leave such an envelope ready (review of شطر 5أ,
//     F3-R-01).
// Idempotent: each step is taken only when the file has not reached it, and a file the office executed is left
// as it is; a second run adds nothing.
import type { UserSubject } from '@mahkama/core';
import { proposalFor } from '@/server/assignment/proposal';
import { executeCaseAction } from '@/server/cases/executors';
import { hearingChoicesOf } from '@/server/cases/hearing';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import type { EventActor } from '@/server/events/append';
import { DEMO_CLERK_SERVED_FILES, DEMO_SUMMONED_FILES } from './seed-data/cases';
import { demoEmail, type DemoCourtKey, type DemoPanelKey } from './seed-data/accounts';
import { demoHearingFrom } from './seed-lot4';

export type Acting = { subject: UserSubject; actor: EventActor };

/** The demo user `key` acting in `role`, as a session of that role would be. */
export async function actingAs(key: string, role: UserSubject['role']): Promise<Acting> {
  const db = getDb();
  const user = await db.user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true, isDemo: true } });
  return actingAsUser(user.id, user.isDemo, role);
}

async function actingAsUser(userId: string, isDemo: boolean, role: UserSubject['role']): Promise<Acting> {
  const db = getDb();
  const assignment = await db.roleAssignment.findFirstOrThrow({ where: { userId, role, revokedAt: null } });
  const roleCount = await db.roleAssignment.count({ where: { userId, revokedAt: null } });
  return {
    subject: {
      kind: 'user',
      userId,
      role: assignment.role,
      roleAssignmentId: assignment.id,
      courtId: assignment.courtId,
      panelId: assignment.panelId,
      organizationId: assignment.organizationId,
      isDemoAccount: isDemo,
      roleCount,
      verificationStatus: assignment.verificationStatus,
    },
    actor: { userId, roleAssignmentId: assignment.id, role: assignment.role, viaDemoSwitch: false },
  };
}

export async function act(code: string, caseFileId: string, who: Acting, body: Record<string, unknown>): Promise<void> {
  const outcome = await executeCaseAction(code, caseFileId, who.subject, who.actor, { body, bytes: null, query: {} });
  if (!outcome.ok) throw new Error(`seed-lot5: ${code} refused (${outcome.code})`);
}

/** Stamps (when not yet), then assigns to the demo rapporteur, the file the registry holds, by the acts themselves. */
export async function assignToDemoRapporteur(caseFileId: string, stamped: boolean, judgeUserId: string, reason: string, signingSecret: string): Promise<void> {
  if (!stamped) await act('case.registration.stamp', caseFileId, await actingAs('clerk.registration', 'CLERK_REGISTRATION'), {});
  const president = await actingAs('president.first-instance', 'COURT_PRESIDENT');
  const proposal = await proposalFor(caseFileId, clock.now());
  if (proposal?.proposal.userId === judgeUserId) await act('case.rapporteur.confirm', caseFileId, president, { proposedUserId: judgeUserId, secret: signingSecret });
  else await act('case.rapporteur.assign-other', caseFileId, president, { judgeUserId, reason, secret: signingSecret });
}

/** Brings each file of DEMO_SUMMONED_FILES to its summons, step by step; returns how many it summoned. */
export async function seedSummonedFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const judge = await db.user.findUniqueOrThrow({ where: { email: demoEmail(DEMO_SUMMONED_FILES.judge) }, select: { id: true } });
  let summoned = 0;
  for (const number of DEMO_SUMMONED_FILES.numbers) {
    const find = () =>
      db.caseFile.findFirst({
        where: { courtId: courtIds.firstInstance, number, isDemo: true },
        select: { id: true, status: true, rapporteurUserId: true, registrationStampedAt: true, nextHearingId: true, _count: { select: { parties: true, envelopes: true } } },
      });
    let file = await find();
    // Not seeded or not filled yet, or summoned already: nothing to do.
    if (!file || file._count.parties === 0 || file._count.envelopes > 0) continue;
    if (file.status === 'REGISTERED') {
      await assignToDemoRapporteur(file.id, !!file.registrationStampedAt, judge.id, DEMO_SUMMONED_FILES.reason, signingSecret);
      file = await find();
    }
    if (file?.status !== 'RAPPORTEUR_ASSIGNED') continue;
    const rapporteur = await actingAs(DEMO_SUMMONED_FILES.judge, 'JUDGE_RAPPORTEUR');
    if (!file.nextHearingId) {
      const snapshot = await caseSnapshot(file.id, clock.now());
      const choices = snapshot ? await hearingChoicesOf(file.id, rapporteur.subject, snapshot, clock.now()) : null;
      const hearingId = choices?.proposal?.hearingId ?? null;
      if (!hearingId) throw new Error('seed-lot5: no hearing to propose for the summoned file');
      await act('case.hearing.set', file.id, rapporteur, { hearingId });
    }
    await act('case.summons.order', file.id, rapporteur, { secret: signingSecret });
    summoned += 1;
  }
  return summoned;
}

/**
 * Summons again, by the act of the file's rapporteur, the parties of the demo files whose summons envelope is
 * still ready without its summons; returns how many files it summoned again.
 */
export async function resummonLegacyEnvelopes(signingSecret: string, panelIds: Record<DemoPanelKey, string>): Promise<number> {
  const db = getDb();
  const legacy = await db.envelope.findMany({
    where: { status: 'READY', purpose: 'SUMMONS', documentId: null, caseFile: { isDemo: true } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { partyId: true, caseFile: { select: { id: true, rapporteurUserId: true } } },
  });
  const byFile = new Map<string, { rapporteurUserId: string | null; partyIds: Set<string> }>();
  for (const e of legacy) {
    const entry = byFile.get(e.caseFile.id) ?? { rapporteurUserId: e.caseFile.rapporteurUserId, partyIds: new Set<string>() };
    entry.partyIds.add(e.partyId);
    byFile.set(e.caseFile.id, entry);
  }
  // An envelope left ready without its summons is refused by «تنفيذ» at every try (SUMMONS_STALE): the seed
  // stops, and says why, rather than publish such a file (review of شطر 5أ, F3-R-01).
  const stuck = (caseFileId: string, reason: string): never => {
    throw new Error(`seed-lot5: a demo summons envelope would stay ready without its summons (${reason}, file ${caseFileId})`);
  };
  let files = 0;
  for (const [caseFileId, entry] of byFile) {
    const rapporteurUserId = entry.rapporteurUserId;
    if (!rapporteurUserId) return stuck(caseFileId, 'NO_RAPPORTEUR');
    const user = await db.user.findUniqueOrThrow({ where: { id: rapporteurUserId }, select: { isDemo: true } });
    const role = (await db.roleAssignment.findFirst({ where: { userId: rapporteurUserId, revokedAt: null, role: { in: ['JUDGE_RAPPORTEUR', 'COUNSELLOR_RAPPORTEUR', 'JUDGE_IN_CHARGE'] } }, select: { role: true } }))?.role;
    if (!role) return stuck(caseFileId, 'NO_RAPPORTEUR_ROLE');
    const rapporteur = await actingAsUser(rapporteurUserId, user.isDemo, role);
    // A summons calls to a hearing still to come (memo row 20): a demo file seeded days ago may have its hearing
    // past, so its rapporteur first sets the proposed hearing of «جدول جلسات الهيئة», by the act itself (review
    // of شطر 5أ, F3-R-01). When the time to appear runs past the weeks scheduled ahead (a party of unknown place
    // is given the longest, three months, art. 89), the panel's schedule gives its first hearing on or after the
    // earliest day, as seed-lot4 schedules the others, and that is the hearing proposed.
    const file = await db.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { panelId: true, nextHearing: { select: { startsAt: true, heldAt: true } } } });
    const now = clock.now();
    if (!file.nextHearing || file.nextHearing.heldAt !== null || file.nextHearing.startsAt.getTime() <= now.getTime()) {
      const choicesNow = async () => {
        const snapshot = await caseSnapshot(caseFileId, now);
        return snapshot ? hearingChoicesOf(caseFileId, rapporteur.subject, snapshot, now) : null;
      };
      let proposal = (await choicesNow())?.proposal ?? null;
      if (!proposal) return stuck(caseFileId, 'NO_PROPOSAL');
      if (!proposal.hearingId) {
        if (!file.panelId || !(await demoHearingFrom(panelIds, file.panelId, proposal.earliestDay))) return stuck(caseFileId, 'NO_DEMO_SCHEDULE');
        proposal = (await choicesNow())?.proposal ?? null;
      }
      if (!proposal?.hearingId) return stuck(caseFileId, 'NO_HEARING_TO_PROPOSE');
      await act('case.hearing.set', caseFileId, rapporteur, { hearingId: proposal.hearingId });
    }
    await act('case.summons.reissue', caseFileId, rapporteur, { partyIds: [...entry.partyIds], secret: signingSecret });
    files += 1;
  }
  return files;
}

/**
 * Brings each file of DEMO_CLERK_SERVED_FILES to its dispatch: assigned, the defendant's service ordered by the
 * clerk (art. 83), the hearing set, the parties summoned, and the envelopes executed by the notification clerk
 * with his secret, so that the file awaits its paper certificate. Each step is taken only when the file has not
 * reached it, and the dispatch only for a file whose envelopes are all still ready; returns how many files it dispatched.
 */
export async function seedClerkServedFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const judge = await db.user.findUniqueOrThrow({ where: { email: demoEmail(DEMO_CLERK_SERVED_FILES.judge) }, select: { id: true } });
  let dispatched = 0;
  for (const number of DEMO_CLERK_SERVED_FILES.numbers) {
    const find = () =>
      db.caseFile.findFirst({
        where: { courtId: courtIds.firstInstance, number, isDemo: true },
        select: { id: true, status: true, registrationStampedAt: true, nextHearingId: true, _count: { select: { parties: true, envelopes: true } } },
      });
    let file = await find();
    if (!file || file._count.parties === 0) continue;
    if (file._count.envelopes === 0) {
      if (file.status === 'REGISTERED') {
        await assignToDemoRapporteur(file.id, !!file.registrationStampedAt, judge.id, DEMO_CLERK_SERVED_FILES.reason, signingSecret);
        file = await find();
      }
      if (file?.status !== 'RAPPORTEUR_ASSIGNED') continue;
      const rapporteur = await actingAs(DEMO_CLERK_SERVED_FILES.judge, 'JUDGE_RAPPORTEUR');
      if (!file.nextHearingId) {
        const snapshot = await caseSnapshot(file.id, clock.now());
        const choices = snapshot ? await hearingChoicesOf(file.id, rapporteur.subject, snapshot, clock.now()) : null;
        const hearingId = choices?.proposal?.hearingId ?? null;
        if (!hearingId) throw new Error('seed-lot5: no hearing to propose for the clerk-served file');
        await act('case.hearing.set', file.id, rapporteur, { hearingId });
      }
      // The order of the channel needs the hearing set (HEARING_SET, art. 83), and precedes the summons that reads it.
      if ((await db.serviceChannelOrder.count({ where: { caseFileId: file.id } })) === 0) {
        const defendants = await db.caseParty.findMany({ where: { caseFileId: file.id, side: 'DEFENDANT' }, select: { id: true } });
        await act('case.service.order-channel', file.id, rapporteur, { partyIds: defendants.map((d) => d.id), channel: 'CLERK', reason: DEMO_CLERK_SERVED_FILES.channelReason, secret: signingSecret });
      }
      await act('case.summons.order', file.id, rapporteur, { secret: signingSecret });
    }
    // «تنفيذ»: only a file none of whose envelopes has left «جاهز» (a file the office executed is left as it is).
    const current = await find();
    if (!current) continue;
    const envelopes = await db.envelope.findMany({ where: { caseFileId: current.id }, select: { id: true, status: true } });
    if (envelopes.length === 0 || envelopes.some((e) => e.status !== 'READY')) continue;
    const clerk = await actingAs(DEMO_CLERK_SERVED_FILES.clerk, 'CLERK_NOTIFICATION');
    await act('case.envelopes.dispatch', current.id, clerk, { envelopeIds: envelopes.map((e) => e.id), secret: signingSecret });
    dispatched += 1;
  }
  return dispatched;
}
