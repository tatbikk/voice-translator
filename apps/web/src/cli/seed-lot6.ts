// The demo data of the bailiff's box (Phase 3, شطر 6أ; art. 87), written as the platform writes them, each through the act
// itself, like seed-lot5.ts: DEMO_BAILIFF_FILES are registered, stamped, assigned to the demo rapporteur, their hearing
// set to the proposed one and their parties summoned, then dispatched by the notification clerk. The plaintiff stands for
// the lawyer «الأستاذ ثاء ميم», the defendant has no account, so its summons goes by a bailiff:
//   - 1219: no bailiff designated, so its envelope waits and the lawyer finds «تعيين المفوض القضائي» in «ينتظر إجراء مني»;
//   - 1220: the bailiff «السيدة شين» was designated when the file was filed, so «تنفيذ» gives her the envelope;
//   - 1221 (lot 6ب): like 1220, its defendant a territorial collectivity (art. 84).
// Idempotent: each step is taken only when the file has not reached it; a file dispatched is left as it is.
import { DEMO_BAILIFF_FILES } from './seed-data/cases';
import { demoEmail, type DemoCourtKey } from './seed-data/accounts';
import { hearingChoicesOf } from '@/server/cases/hearing';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { act, actingAs, assignToDemoRapporteur } from './seed-lot5';

/** Brings the two files to their dispatch; returns how many it dispatched. */
export async function seedBailiffFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const config = DEMO_BAILIFF_FILES;
  const judge = await db.user.findUniqueOrThrow({ where: { email: demoEmail(config.judge) }, select: { id: true } });
  let dispatched = 0;
  const designated = new Map<number, { bailiff: string; filedBy: string }>([
    [config.designatedAtFiling.number, config.designatedAtFiling],
    [config.localAuthority.number, config.localAuthority],
  ]);
  for (const number of [config.undesignated, ...designated.keys()]) {
    const find = () =>
      db.caseFile.findFirst({
        where: { courtId: courtIds.firstInstance, number, isDemo: true },
        select: { id: true, status: true, registrationStampedAt: true, nextHearingId: true, designatedBailiffUserId: true, filedByUserId: true, _count: { select: { parties: true, envelopes: true } } },
      });
    let file = await find();
    if (!file || file._count.parties === 0) continue;
    if (file._count.envelopes === 0) {
      if (file.status === 'REGISTERED') {
        await assignToDemoRapporteur(file.id, !!file.registrationStampedAt, judge.id, config.reason, signingSecret);
        file = await find();
      }
      if (file?.status !== 'RAPPORTEUR_ASSIGNED') continue;
      const rapporteur = await actingAs(config.judge, 'JUDGE_RAPPORTEUR');
      if (!file.nextHearingId) {
        const snapshot = await caseSnapshot(file.id, clock.now());
        const choices = snapshot ? await hearingChoicesOf(file.id, rapporteur.subject, snapshot, clock.now()) : null;
        const hearingId = choices?.proposal?.hearingId ?? null;
        if (!hearingId) throw new Error('seed-lot6: no hearing to propose for the bailiff file');
        await act('case.hearing.set', file.id, rapporteur, { hearingId });
      }
      await act('case.summons.order', file.id, rapporteur, { secret: signingSecret });
    }
    const current = await find();
    if (!current) continue;
    const envelopes = await db.envelope.findMany({ where: { caseFileId: current.id }, select: { id: true, status: true } });
    // «تنفيذ»: only a file none of whose envelopes has left «جاهز» (a file the office executed is left as it is).
    if (envelopes.length === 0 || envelopes.some((e) => e.status !== 'READY')) continue;
    // The bailiff designated when the file was filed, as the filing records him on the file (decision 140).
    const filing = designated.get(number);
    if (filing && !current.designatedBailiffUserId) {
      const bailiff = await db.user.findUniqueOrThrow({ where: { email: demoEmail(filing.bailiff) }, select: { id: true } });
      const filer = await db.user.findUniqueOrThrow({ where: { email: demoEmail(filing.filedBy) }, select: { id: true } });
      await db.caseFile.update({ where: { id: current.id }, data: { designatedBailiffUserId: bailiff.id, filedByUserId: current.filedByUserId ?? filer.id } });
    }
    const clerk = await actingAs(config.clerk, 'CLERK_NOTIFICATION');
    await act('case.envelopes.dispatch', current.id, clerk, { envelopeIds: envelopes.map((e) => e.id), secret: signingSecret });
    dispatched += 1;
  }
  return dispatched;
}
