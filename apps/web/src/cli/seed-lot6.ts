// The demo data of the bailiff's box (Phase 3, شطر 6أ; art. 87), written as the platform writes them, each through the act
// itself, like seed-lot5.ts: DEMO_BAILIFF_FILES are registered, stamped, assigned to the demo rapporteur, their hearing
// set to the proposed one and their parties summoned, then dispatched by the notification clerk. The plaintiff stands for
// the lawyer «الأستاذ ثاء ميم», the defendant has no account, so its summons goes by a bailiff:
//   - 1219: no bailiff designated, so its envelope waits and the lawyer finds «تعيين المفوض القضائي» in «ينتظر إجراء مني»;
//   - 1220: the bailiff «السيدة شين» was designated when the file was filed, so «تنفيذ» gives her the envelope;
//   - 1221 (lot 6ب): like 1220, its defendant a territorial collectivity (art. 84).
// Idempotent: each step is taken only when the file has not reached it; a file dispatched is left as it is.
import pg from 'pg';
import { DEMO_BAILIFF_FILES, DEMO_FAILED_SERVICE_FILES } from './seed-data/cases';
import { executeCaseAction } from '@/server/cases/executors';
import { setSigningSecret } from '@/server/signature/service';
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

// Lot 6ج: files whose defendant's service failed. Each is brought, by the acts themselves, to the dispatch of its summons by
// the clerk's channel (like seedClerkServedFiles), then the notification clerk files the paper certificate's scan and the
// rapporteur draws «تعذر التبليغ» from it, so that the party stands SERVICE_FAILED and «الاستعلام عن العنوان» is his to take.
// The entries of the simulated database of the national card are written by the owner (the runtime role only reads them).
const SCAN = new TextEncoder().encode(
  ['%PDF-1.4', '% demo certificate', '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj', '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj', '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj', 'trailer << /Root 1 0 R >>', '%%EOF', ''].join('\n'),
);

/** Writes the entries of the simulated database of the national card; idempotent. */
export async function seedNationalIdEntries(connectionString: string): Promise<void> {
  const owner = new pg.Client({ connectionString });
  await owner.connect();
  try {
    for (const entry of DEMO_FAILED_SERVICE_FILES.cards) {
      await owner.query(
        `INSERT INTO "SimulatedRegistryEntry" (id, registry, key, data) VALUES (gen_random_uuid(), 'NATIONAL_ID', $1, $2::jsonb) ON CONFLICT (registry, key) DO NOTHING`,
        [entry.key, JSON.stringify(entry.data)],
      );
    }
  } finally {
    await owner.end();
  }
}

/** Brings each file to its failed service; returns how many it brought to it. */
export async function seedFailedServiceFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const config = DEMO_FAILED_SERVICE_FILES;
  let failed = 0;
  for (const { number, judge: judgeKey } of config.files) {
    const judge = await db.user.findUniqueOrThrow({ where: { email: demoEmail(judgeKey) }, select: { id: true } });
    if (!(await db.signingCredential.findUnique({ where: { userId: judge.id }, select: { id: true } }))) await setSigningSecret(judge.id, signingSecret);
    const find = () =>
      db.caseFile.findFirst({
        where: { courtId: courtIds.firstInstance, number, isDemo: true },
        select: { id: true, status: true, registrationStampedAt: true, nextHearingId: true, _count: { select: { parties: true, envelopes: true } } },
      });
    let file = await find();
    if (!file || file._count.parties === 0) continue;
    const rapporteur = await actingAs(judgeKey, 'JUDGE_RAPPORTEUR');
    if (file._count.envelopes === 0) {
      if (file.status === 'REGISTERED') {
        await assignToDemoRapporteur(file.id, !!file.registrationStampedAt, judge.id, config.reason, signingSecret);
        file = await find();
      }
      if (file?.status !== 'RAPPORTEUR_ASSIGNED') continue;
      if (!file.nextHearingId) {
        const snapshot = await caseSnapshot(file.id, clock.now());
        const choices = snapshot ? await hearingChoicesOf(file.id, rapporteur.subject, snapshot, clock.now()) : null;
        const hearingId = choices?.proposal?.hearingId ?? null;
        if (!hearingId) throw new Error('seed-lot6: no hearing to propose for the failed-service file');
        await act('case.hearing.set', file.id, rapporteur, { hearingId });
      }
      if ((await db.serviceChannelOrder.count({ where: { caseFileId: file.id } })) === 0) {
        const defendants = await db.caseParty.findMany({ where: { caseFileId: file.id, side: 'DEFENDANT' }, select: { id: true } });
        await act('case.service.order-channel', file.id, rapporteur, { partyIds: defendants.map((d) => d.id), channel: 'CLERK', reason: config.channelReason, secret: signingSecret });
      }
      await act('case.summons.order', file.id, rapporteur, { secret: signingSecret });
    }
    const current = await find();
    if (!current) continue;
    const clerk = await actingAs(config.clerk, 'CLERK_NOTIFICATION');
    let envelopes = await db.envelope.findMany({ where: { caseFileId: current.id, party: { side: 'DEFENDANT' } }, select: { id: true, status: true, dispatchedAt: true } });
    if (envelopes.length > 0 && envelopes.every((e) => e.status === 'READY')) {
      const all = await db.envelope.findMany({ where: { caseFileId: current.id }, select: { id: true, status: true } });
      if (all.every((e) => e.status === 'READY')) await act('case.envelopes.dispatch', current.id, clerk, { envelopeIds: all.map((e) => e.id), secret: signingSecret });
      envelopes = await db.envelope.findMany({ where: { caseFileId: current.id, party: { side: 'DEFENDANT' } }, select: { id: true, status: true, dispatchedAt: true } });
    }
    const envelope = envelopes[0];
    if (!envelope) continue;
    if (envelope.status === 'DISPATCHED') {
      const filed = await executeCaseAction('case.certificate.record-paper', current.id, clerk.subject, clerk.actor, {
        body: null,
        bytes: SCAN,
        query: { name: 'certificate.pdf', envelopeId: envelope.id, secret: signingSecret },
      });
      if (!filed.ok) throw new Error(`seed-lot6: the certificate of ${String(number)} refused (${filed.code})`);
      envelope.status = 'CERTIFICATE_FILED';
    }
    if (envelope.status === 'CERTIFICATE_FILED' && envelope.dispatchedAt) {
      await act('case.certificate.assess.failed', current.id, rapporteur, { envelopeId: envelope.id, occurredAt: envelope.dispatchedAt.toISOString(), ground: 'UNKNOWN_AT_ADDRESS', secret: signingSecret });
      failed += 1;
    }
  }
  return failed;
}
