// Phase 3, lot 6ب, written before the code: the certificate of delivery the bailiff writes and signs in the platform
// (art. 85; arts. 84 and 86; conception, «شهادة التسليم» and «تلقي شواهد التسليم»; decisions 101, 105 and 140; open
// question 97), the warning and the visa of a territorial collectivity (art. 84, third paragraph), and the envelope of a
// bailiff disabled or withdrawn (F3-25), with the guard of the designation (F3-26).
//   - only the envelope's bailiff writes it (404 to anyone else), once the envelope is in progress, once, signed with
//     his secret; a JSON body, never the URL;
//   - it carries what art. 85 requires for its outcome, a date between the acceptance and now, a ground only for
//     impossible service, a visa only and always for the delivery to a territorial collectivity; otherwise nothing is
//     written;
//   - «سلم» establishes the service of the summons and opens the time to appear from the delivery, and the file leaves
//     notification when every defendant is served; «رفض التسلم» opens the tenth day, which the answer gives; «تعذر
//     التبليغ» establishes the failed service; whoever designated the bailiff, the registry and the rapporteur are told;
//   - the worker prints it, a document of the file open to whoever the file is open to, never to the bailiff; the events
//     carry no name nor identity number;
//   - the bailiff disabled or withdrawn loses the envelopes he has not accepted, and the file waits for a bailiff again;
//     one he accepted stays his (open question 98), and the rapporteur and whoever designated him are told;
//   - the database refuses an envelope whose designation is another bailiff's or another file's.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { bailiffBox } from '@/server/envelopes/box';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createCaseFile, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const CERTIFICATE = 'envelope.certificate';
type Outcome = 'served' | 'refused' | 'failed';

const RECIPIENT = 'رشيد المتسلم';
const ID_NUMBER = 'BE445566';

let scenario: CaseScenario;
let admin: AdminSession;
let rapporteurSecret: string;
let clerkSecret: string;
let bailiffSecret: string;
let clerk: TestUser;
let hearingId: string;
let bailiff: TestUser;
let secondBailiff: TestUser;

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
const casePath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const envelopePath = (envelopeId: string, code: string) => `/api/v1/envelopes/${envelopeId}/actions/${code}`;

function expectRefused(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(400);
  expect(res.status, describeResponse(res)).toBeLessThan(500);
}

interface FileOptions {
  /** the defendant is a territorial collectivity (art. 84, third paragraph) */
  readonly localAuthority?: boolean;
  /** the bailiff designated at filing; the scenario's bailiff when not given */
  readonly filingBailiff?: TestUser;
}

/**
 * A file of the rapporteur, its hearing set, the bailiff designated at filing: the plaintiff represented by the
 * scenario's plaintiff lawyer, the defendant with no account, served by the bailiff (art. 83).
 */
async function fileOf(options: FileOptions = {}): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() - interval '10 days', "nextHearingId" = $4, "designatedBailiffUserId" = $5, "filedByUserId" = $6 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, hearingId, (options.filingBailiff ?? bailiff).id, scenario.users.plaintiffLawyer.id],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1)`, [plaintiff, f.id]);
  if (options.localAuthority) {
    await sql(
      `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "publicEntityKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'PUBLIC', 'LOCAL_AUTHORITY', 'جماعة الاختبار', 2)`,
      [defendant, f.id],
    );
  } else {
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`, [defendant, f.id]);
  }
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, $3, 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', 'casablanca', true, now())`,
    [randomUUID(), defendant, options.localAuthority ? 'REGISTERED_OFFICE' : 'DOMICILE'],
  );
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, scenario.users.plaintiffLawyer.id]);
  return { id: f.id, plaintiff, defendant };
}

async function summonAndDispatch(fileId: string): Promise<void> {
  const ordered = await (await as(scenario.users.rapporteur)).post(casePath(fileId, SUMMONS), { secret: rapporteurSecret });
  expect(ordered.status, describeResponse(ordered)).toBe(200);
  const ready = await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId]);
  const dispatched = await (await as(clerk)).post(casePath(fileId, DISPATCH), { envelopeIds: ready.map((e) => e.id), secret: clerkSecret });
  expect(dispatched.status, describeResponse(dispatched)).toBe(200);
}

const bailiffEnvelopeOf = (fileId: string) =>
  one<{ id: string; status: string; agentUserId: string | null; acceptedAt: Date | null; servedAt: Date | null; designationId: string | null }>(
    `SELECT id, status::text AS status, "agentUserId", "acceptedAt", "servedAt", "designationId" FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'BAILIFF' ORDER BY "createdAt" DESC, id LIMIT 1`,
    [fileId],
  );

const onEnvelope = async (user: TestUser, envelopeId: string, code: string, body: Record<string, unknown> = {}) => (await as(user)).post(envelopePath(envelopeId, code), body);

/** A file whose bailiff envelope the bailiff accepted (and started, unless told otherwise). */
async function inProgress(options: FileOptions & { start?: boolean } = {}): Promise<{ id: string; plaintiff: string; defendant: string; envelopeId: string }> {
  const f = await fileOf(options);
  await summonAndDispatch(f.id);
  const envelope = await bailiffEnvelopeOf(f.id);
  const who = options.filingBailiff ?? bailiff;
  expect(envelope.agentUserId).toBe(who.id);
  expect((await onEnvelope(who, envelope.id, 'envelope.accept')).status).toBe(200);
  if (options.start ?? true) expect((await onEnvelope(who, envelope.id, 'envelope.start')).status).toBe(200);
  // Accepted (and started) yesterday, as the field work the certificate records happens after it.
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_agent_guard"`);
  await sql(`UPDATE "Envelope" SET "acceptedAt" = "acceptedAt" - interval '1 day', "startedAt" = "startedAt" - interval '1 day' WHERE id = $1`, [envelope.id]);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
  return { ...f, envelopeId: envelope.id };
}

const hourAgo = (hours: number) => new Date(clock.now().getTime() - hours * 3_600_000);

function body(outcome: Outcome, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> =
    outcome === 'served'
      ? { recipientName: RECIPIENT, recipientIdNumber: ID_NUMBER, recipientCapacity: 'SELF', recipientSignature: 'SIGNED' }
      : outcome === 'refused'
        ? { recipientName: RECIPIENT, recipientIdNumber: ID_NUMBER }
        : { ground: 'MOVED' };
  const all: Record<string, unknown> = { occurredAt: hourAgo(0.05).toISOString(), ...base, secret: bailiffSecret, ...overrides };
  return Object.fromEntries(Object.entries(all).filter((e) => e[1] !== undefined));
}

const certify = (user: TestUser, envelopeId: string, outcome: Outcome, overrides: Record<string, unknown> = {}) =>
  onEnvelope(user, envelopeId, `${CERTIFICATE}.${outcome}`, body(outcome, overrides));

/** What a certificate writes, to check that a refusal wrote none of it. */
async function trace(fileId: string, envelopeId: string): Promise<unknown> {
  return {
    envelope: await one(`SELECT status::text, "servedAt" FROM "Envelope" WHERE id = $1`, [envelopeId]),
    certificates: await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [envelopeId]),
    limits: await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [fileId]),
    parties: await sql(`SELECT id, facts FROM "CaseParty" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    status: (await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [fileId])).status,
  };
}

const noticesOf = (userId: string) =>
  sql<{ templateKey: string; targetPath: string | null }>(`SELECT "templateKey", "targetPath" FROM "Notification" WHERE "userId" = $1 AND "templateKey" LIKE 'notifications.bailiff.%'`, [userId]);

/** The bailiff's subject under his role of the scenario's court. */
function bailiffSubject(user: TestUser): UserSubject {
  return {
    kind: 'user',
    userId: user.id,
    role: 'BAILIFF',
    roleAssignmentId: user.roleAssignmentId,
    courtId: scenario.courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

async function waitsForBailiff(fileId: string): Promise<boolean> {
  return (await caseSnapshot(fileId, clock.now()))?.facts.includes('BAILIFF_TO_DESIGNATE') ?? false;
}

beforeAll(async () => {
  loadRuleTables();
  trackSensitive('name', RECIPIENT);
  trackSensitive('reference', ID_NUMBER);
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  admin = await adminSession();
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'certificate-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  bailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'certificate-bailiff' });
  bailiffSecret = await giveSigningSecret(bailiff.id, 'Bailiff-secret-2026');
  secondBailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'certificate-second' });
  await giveSigningSecret(secondBailiff.id, 'Bailiff-secret-2026');
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 6', now() + interval '120 days')`, [hearingId, scenario.courtId, scenario.panelId]);
}, 120_000);

describe('who writes the certificate, and when', () => {
  it('nobody but the envelope’s bailiff: 404, nothing written', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    for (const user of [secondBailiff, scenario.users.plaintiffLawyer, clerk, scenario.users.rapporteur, scenario.users.admin]) {
      for (const outcome of ['served', 'refused', 'failed'] as const) {
        const res = await certify(user, f.envelopeId, outcome);
        expect(res.status, `${outcome} ${describeResponse(res)}`).toBe(404);
      }
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('not before «بدء الإنجاز»: refused, nothing written', async () => {
    const f = await inProgress({ start: false });
    const before = await trace(f.id, f.envelopeId);
    for (const outcome of ['served', 'refused', 'failed'] as const) expectRefused(await certify(bailiff, f.envelopeId, outcome));
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('signed with his secret: none or a wrong one is refused 422, nothing written', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    for (const secret of [undefined, 'Wrong-secret-2026']) {
      const res = await certify(bailiff, f.envelopeId, 'served', { secret });
      expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('refuses a certificate missing what art. 85 requires, a date out of bounds, a ground of another outcome: 422, nothing written', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    const future = new Date(clock.now().getTime() + 3_600_000).toISOString();
    const beforeAccepted = hourAgo(48).toISOString();
    const cases: [Outcome, Record<string, unknown>][] = [
      ['served', { recipientName: undefined }],
      ['served', { recipientName: ' ' }],
      ['served', { recipientCapacity: undefined }],
      ['served', { recipientCapacity: 'NEIGHBOUR' }],
      ['served', { recipientSignature: undefined }],
      ['served', { recipientSignature: 'MAYBE' }],
      ['served', { occurredAt: undefined }],
      ['served', { occurredAt: 'yesterday' }],
      ['served', { occurredAt: future }],
      ['served', { occurredAt: beforeAccepted }],
      ['served', { ground: 'MOVED' }],
      ['served', { localAuthorityVisa: 'COUNCIL_PRESIDENT' }],
      ['served', { note: 'نص حر' }],
      ['refused', { recipientName: undefined }],
      ['refused', { recipientIdNumber: undefined }],
      ['refused', { recipientIdNumber: 'BE 44/55' }],
      ['refused', { identityRefused: 'yes' }],
      ['failed', { ground: undefined }],
      ['failed', { ground: 'ABSENT' }],
    ];
    for (const [outcome, overrides] of cases) {
      const res = await certify(bailiff, f.envelopeId, outcome, overrides);
      expect({ outcome, overrides, status: res.status, code: res.code }, describeResponse(res)).toMatchObject({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('a second certificate of the same envelope, even two at once, is refused', async () => {
    const f = await inProgress();
    const results = await Promise.all([certify(bailiff, f.envelopeId, 'served'), certify(bailiff, f.envelopeId, 'failed')]);
    expect(results.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).toBe(1);
    expectRefused(await certify(bailiff, f.envelopeId, 'refused'));
  });
});

describe('the three outcomes (arts. 85 and 86; decision 105)', () => {
  it('«سلم»: the summons served from the delivery, the file to preparation, the bailiff’s certificate recorded; told; the events name no one', async () => {
    const f = await inProgress();
    const deliveredAt = hourAgo(0.1);
    const { result, events } = await capturingEvents(() => certify(bailiff, f.envelopeId, 'served', { occurredAt: deliveredAt.toISOString() }));
    expect(result.status, describeResponse(result)).toBe(200);
    const envelope = await bailiffEnvelopeOf(f.id);
    expect(envelope.status).toBe('SERVED');
    expect(envelope.servedAt?.getTime()).toBe(deliveredAt.getTime());
    const certificate = await one<{ source: string; outcome: string; recordedByUserId: string; recipientCapacity: string; signature: string }>(
      `SELECT source, outcome, "recordedByUserId", "recipientCapacity", signature FROM "DeliveryCertificate" WHERE "envelopeId" = $1`,
      [f.envelopeId],
    );
    expect(certificate).toEqual({ source: 'BAILIFF', outcome: 'SERVED', recordedByUserId: bailiff.id, recipientCapacity: 'SELF', signature: 'SIGNED' });
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVED');
    // The time to appear runs from the delivery, not from the recording.
    const limit = await one<{ startsAt: Date }>(`SELECT "startsAt" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' ORDER BY "startsAt" DESC LIMIT 1`, [f.id, f.defendant]);
    expect(moroccoDay(limit.startsAt)).toBe(moroccoDay(deliveredAt));
    expect((await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('IN_PREPARATION');
    expect(JSON.stringify(events)).not.toContain(RECIPIENT);
    expect(JSON.stringify(events)).not.toContain(ID_NUMBER);
    // Whoever designated him (decision 101) and the rapporteur are told.
    expect((await noticesOf(scenario.users.plaintiffLawyer.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.certificate');
    expect((await noticesOf(scenario.users.rapporteur.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.certificate');
    // Done, the envelope leaves his box.
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.start'));
  });

  it('the worker prints it: a document of the file, open to the plaintiff’s lawyer, never to the bailiff', async () => {
    const f = await inProgress();
    expect((await certify(bailiff, f.envelopeId, 'served')).status).toBe(200);
    for (let round = 0; round < 20 && (await runJobs()) > 0; round += 1);
    const certificate = await one<{ documentId: string | null }>(`SELECT "documentId" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId]);
    expect(certificate.documentId).not.toBeNull();
    const doc = await one<{ docType: string; visibility: string; generated: boolean }>(`SELECT "docType", visibility::text, generated FROM "Document" WHERE id = $1`, [certificate.documentId]);
    expect(doc).toEqual({ docType: 'DELIVERY_CERTIFICATE', visibility: 'CASE', generated: true });
    const read = await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/cases/${f.id}/documents/${certificate.documentId}/file`);
    expect(read.status, describeResponse(read)).toBe(200);
    expect((await (await as(bailiff)).get(`/api/v1/cases/${f.id}/documents/${certificate.documentId}/file`)).status).toBe(404);
    // Printed once, whatever runs again.
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'DELIVERY_CERTIFICATE'`, [f.id])).toBe(1);
  });

  it('«رفض التسلم»: the tenth day after the refusal opens (art. 85) and is answered; the party is not served', async () => {
    const f = await inProgress();
    const refusedAt = hourAgo(0.1);
    const res = await certify(bailiff, f.envelopeId, 'refused', { occurredAt: refusedAt.toISOString() });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).status).toBe('REFUSED');
    const limit = await one<{ lastDay: string; partyId: string }>(`SELECT "lastDay", "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'DEEMED_SERVICE_AFTER_REFUSAL'`, [f.id]);
    expect(limit).toEqual({ lastDay: addDays(moroccoDay(refusedAt), 10), partyId: f.defendant });
    expect((res.data as { tenthDay?: string }).tenthDay).toBe(limit.lastDay);
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).not.toContain('SERVED');
  });

  it('a refusal to state one’s identity is noted instead of the identity (art. 85, fourth paragraph)', async () => {
    const f = await inProgress();
    const res = await certify(bailiff, f.envelopeId, 'refused', { recipientName: undefined, recipientIdNumber: undefined, identityRefused: true });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await one(`SELECT "identityRefused", "recipientName" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).toEqual({ identityRefused: true, recipientName: null });
  });

  it('«تعذر التبليغ»: the party’s service failed, on its ground', async () => {
    const f = await inProgress();
    const res = await certify(bailiff, f.envelopeId, 'failed', { ground: 'MOVED' });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).status).toBe('FAILED_MOVED');
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVICE_FAILED');
  });
});

describe('a territorial collectivity (art. 84, third paragraph)', () => {
  it('«سلم» needs the visa: without it 422, nothing written; with it, recorded', async () => {
    const f = await inProgress({ localAuthority: true });
    const before = await trace(f.id, f.envelopeId);
    for (const localAuthorityVisa of [undefined, 'MAYOR']) {
      const res = await certify(bailiff, f.envelopeId, 'served', { recipientCapacity: 'LEGAL_REPRESENTATIVE', localAuthorityVisa });
      expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
    const res = await certify(bailiff, f.envelopeId, 'served', { recipientCapacity: 'REGISTRY_OFFICE', localAuthorityVisa: 'REGISTRY_OFFICE' });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await one<{ localAuthorityVisa: string }>(`SELECT "localAuthorityVisa" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).localAuthorityVisa).toBe('REGISTRY_OFFICE');
  });

  it('the box warns the bailiff of art. 84 for its envelope, and of no other', async () => {
    const f = await inProgress({ localAuthority: true, start: false });
    const g = await inProgress({ start: false });
    const box = await bailiffBox(bailiffSubject(bailiff), clock.now());
    expect(box.find((e) => e.id === f.envelopeId)?.localAuthority).toBe(true);
    expect(box.find((e) => e.id === g.envelopeId)?.localAuthority).toBe(false);
  });
});

describe('the bailiff disabled or withdrawn (F3-25; open question 98)', () => {
  it('disabled: his envelope not accepted is released and the file waits for a bailiff; the plaintiff designates another', async () => {
    const gone = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'certificate-gone', isDemo: false });
    const f = await fileOf({ filingBailiff: gone });
    await summonAndDispatch(f.id);
    expect((await bailiffEnvelopeOf(f.id)).agentUserId).toBe(gone.id);
    const res = await admin.client.post(`/api/v1/admin/accounts/${gone.id}/disable`, { reason: 'END_OF_DUTIES', requestReference: `REQ-6B-${randomUUID().slice(0, 8)}` });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await bailiffEnvelopeOf(f.id)).toMatchObject({ agentUserId: null, designationId: null, status: 'DISPATCHED' });
    expect(await count(`SELECT count(*) FROM "BailiffDesignation" WHERE "caseFileId" = $1 AND "endedAt" IS NULL`, [f.id])).toBe(0);
    expect(await waitsForBailiff(f.id)).toBe(true);
    expect((await noticesOf(scenario.users.plaintiffLawyer.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.released');
    const designated = await (await as(scenario.users.plaintiffLawyer)).post(casePath(f.id, 'case.bailiff.designate'), { bailiffUserId: secondBailiff.id });
    expect(designated.status, describeResponse(designated)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).agentUserId).toBe(secondBailiff.id);
  });

  it('withdrawn: the same; an envelope he accepted stays his, and the rapporteur is told', async () => {
    const gone = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'certificate-withdrawn', isDemo: false });
    const kept = await inProgress({ filingBailiff: gone, start: false });
    const released = await fileOf({ filingBailiff: gone });
    await summonAndDispatch(released.id);
    const res = await admin.client.post(`/api/v1/admin/roles/${gone.roleAssignmentId}/revoke`, { reason: 'END_OF_DUTIES', requestReference: `REQ-6B-${randomUUID().slice(0, 8)}` });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelopeOf(released.id)).agentUserId).toBeNull();
    expect(await waitsForBailiff(released.id)).toBe(true);
    expect((await bailiffEnvelopeOf(kept.id)).agentUserId).toBe(gone.id);
    expect((await noticesOf(scenario.users.rapporteur.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.unavailable');
  });
});

describe('the database keeps the designation of the envelope (F3-26)', () => {
  it('refuses an envelope given with the designation of another bailiff or another file, and on insertion too', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const envelope = await bailiffEnvelopeOf(f.id);
    expect(envelope.agentUserId).toBe(bailiff.id);
    const designation = envelope.designationId;
    expect((await onEnvelope(bailiff, envelope.id, 'envelope.decline', { reason: 'UNAVAILABLE' })).status).toBe(200);
    // Released: given again with the ended designation of another bailiff.
    await expect(sql(`UPDATE "Envelope" SET "agentUserId" = $2, "designationId" = $3 WHERE id = $1`, [envelope.id, secondBailiff.id, designation])).rejects.toThrow(/Envelope_agent_guard/);
    // With the designation of another file.
    const g = await fileOf({ filingBailiff: secondBailiff });
    await summonAndDispatch(g.id);
    const other = await bailiffEnvelopeOf(g.id);
    await expect(sql(`UPDATE "Envelope" SET "agentUserId" = $2, "designationId" = $3 WHERE id = $1`, [envelope.id, secondBailiff.id, other.designationId])).rejects.toThrow(/Envelope_agent_guard/);
    // Inserted with a designation that is not its bailiff's.
    const row = await one<{ partyId: string; documentId: string }>(`SELECT "partyId", "documentId" FROM "Envelope" WHERE id = $1`, [envelope.id]);
    await expect(
      sql(
        `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "agentUserId", "designationId", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'DISPATCHED', now(), $4, $5, $6, now())`,
        [randomUUID(), f.id, row.partyId, row.documentId, bailiff.id, other.designationId],
      ),
    ).rejects.toThrow(/Envelope_agent_guard/);
  });
});

describe('review of lot 6ب: the secret is never part of the request kept (6B-R-1)', () => {
  it('the hash kept with the key of a certificate is the same whatever the secret, so it holds nothing of it', async () => {
    const f = await inProgress();
    const key = randomUUID();
    const sent = body('failed');
    const res = await (await as(bailiff)).post(envelopePath(f.envelopeId, `${CERTIFICATE}.failed`), sent, { headers: { 'Idempotency-Key': key } });
    expect(res.status, describeResponse(res)).toBe(200);
    const kept = await one<{ bodyHash: string }>(`SELECT "bodyHash" FROM "ActRequest" WHERE key = $1`, [key]);
    const { requestBodyHash } = await import('@/server/cases/executors');
    const withoutSecret = Object.fromEntries(Object.entries(sent).filter(([k]) => k !== 'secret'));
    expect(kept.bodyHash).toBe(requestBodyHash({ envelopeId: f.envelopeId, body: withoutSecret }));
  });
});
