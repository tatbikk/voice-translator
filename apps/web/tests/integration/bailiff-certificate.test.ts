// Phase 3, lot 6ب, corrected by lot 6ب-2 (decision 142, the owner's), written before the code: the bailiff files the
// scan of the certificate of delivery signed by him and by whoever received it (art. 85), with the date and hour of his
// act and the note he wrote on it, and confirms with his secret; the judge rapporteur reads it and draws its effect.
//   - only the envelope's bailiff files it (404 to anyone else), once the envelope is in progress, once, signed with
//     his secret, a PDF or an image; the note never reaches the event log;
//   - filing has no effect but the scan joined to the file and whoever designated the bailiff, the registry and the
//     rapporteur told; the envelope leaves the box, its certificate awaiting its effect;
//   - only the file's rapporteur draws the effect, once, signed, at a date between the dispatch and now: «سلم»
//     establishes the service of the summons and opens the time to appear from that date; «رفض التسلم» opens the
//     tenth day; «تعذر التبليغ» establishes the failed service;
//   - the bailiff disabled or withdrawn loses the envelopes he has not accepted (F3-25); the database refuses an
//     envelope whose designation is another bailiff's or another file's (F3-26); the secret is no part of the request
//     kept (6B-R-1).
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
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { jpegBytes, pdfBytes, zipBytes } from '../helpers/samples';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const CERTIFICATE = 'envelope.certificate.file';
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
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`UPDATE "Envelope" SET "dispatchedAt" = "dispatchedAt" - interval '2 days', "acceptedAt" = "acceptedAt" - interval '1 day', "startedAt" = "startedAt" - interval '1 day' WHERE id = $1`, [envelope.id]);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
  return { ...f, envelopeId: envelope.id };
}

const hourAgo = (hours: number) => new Date(clock.now().getTime() - hours * 3_600_000);
const NOTE = 'سلمت الاستدعاء لابن المعني بالأمر رشيد المتسلم';

/** The certificate's fields travel in one header (base64url JSON), never in the URL; the scan is the body. */
const header = (fields: Record<string, unknown>) => Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
function fields(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const all: Record<string, unknown> = { actAt: hourAgo(2).toISOString(), note: NOTE, secret: bailiffSecret, ...overrides };
  return Object.fromEntries(Object.entries(all).filter((e) => e[1] !== undefined));
}
const fileCertificate = async (user: TestUser, envelopeId: string, overrides: Record<string, unknown> = {}, bytes: Uint8Array = pdfBytes('bailiff certificate'), name = 'certificate.pdf', key?: string) =>
  (await as(user)).post(`/api/v1/envelopes/${envelopeId}/uploads/${CERTIFICATE}`, undefined, {
    query: { name },
    rawBody: Buffer.from(bytes),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': header(fields(overrides)), ...(key ? { 'Idempotency-Key': key } : {}) },
  });

/** The rapporteur draws the certificate's effect (case.certificate.assess.*). */
const assess = async (fileId: string, envelopeId: string, outcome: Outcome, overrides: Record<string, unknown> = {}, user: TestUser = scenario.users.rapporteur) =>
  (await as(user)).post(casePath(fileId, `case.certificate.assess.${outcome}`), {
    envelopeId,
    occurredAt: hourAgo(2).toISOString(),
    ...(outcome === 'failed' ? { ground: 'MOVED' } : {}),
    secret: rapporteurSecret,
    ...overrides,
  });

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
  trackSensitive('name', NOTE);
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

describe('who files the certificate, and when', () => {
  it('nobody but the envelope’s bailiff: 404, nothing written', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    for (const user of [secondBailiff, scenario.users.plaintiffLawyer, clerk, scenario.users.rapporteur, scenario.users.admin]) {
      const res = await fileCertificate(user, f.envelopeId);
      expect(res.status, describeResponse(res)).toBe(404);
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('not before «بدء الإنجاز»: refused, nothing written', async () => {
    const f = await inProgress({ start: false });
    const before = await trace(f.id, f.envelopeId);
    expectRefused(await fileCertificate(bailiff, f.envelopeId));
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('signed with his secret: none or a wrong one is refused 422, nothing written', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    for (const secret of [undefined, 'Wrong-secret-2026']) {
      const res = await fileCertificate(bailiff, f.envelopeId, { secret });
      expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('refuses no scan, a scan that is neither a PDF nor an image, a date out of bounds, an empty or overlong note, an unknown field', async () => {
    const f = await inProgress();
    const before = await trace(f.id, f.envelopeId);
    const future = new Date(clock.now().getTime() + 3_600_000).toISOString();
    for (const overrides of [{ actAt: undefined }, { actAt: 'yesterday' }, { actAt: future }, { actAt: hourAgo(48).toISOString() }, { note: undefined }, { note: '  ' }, { note: 'م'.repeat(1001) }, { recipientName: 'x' }]) {
      const res = await fileCertificate(bailiff, f.envelopeId, overrides);
      expect({ overrides, status: res.status }, describeResponse(res)).toMatchObject({ status: 422 });
    }
    expectRefused(await fileCertificate(bailiff, f.envelopeId, {}, new Uint8Array()));
    expectRefused(await fileCertificate(bailiff, f.envelopeId, {}, zipBytes([{ name: 'a.txt', data: new TextEncoder().encode('x') }])));
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
    const image = await fileCertificate(bailiff, f.envelopeId, {}, jpegBytes(), 'certificate.jpg');
    expect(image.status, describeResponse(image)).toBe(200);
  });

  it('a second certificate of the same envelope, even two at once, is refused', async () => {
    const f = await inProgress();
    const results = await Promise.all([fileCertificate(bailiff, f.envelopeId), fileCertificate(bailiff, f.envelopeId)]);
    expect(results.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).toBe(1);
    expectRefused(await fileCertificate(bailiff, f.envelopeId));
  });

  it('filed: the scan joins the file, the envelope leaves the box awaiting its effect, nothing established; told; the note is not in the events', async () => {
    const f = await inProgress();
    const actAt = hourAgo(3);
    const before = await trace(f.id, f.envelopeId);
    const { result, events } = await capturingEvents(() => fileCertificate(bailiff, f.envelopeId, { actAt: actAt.toISOString() }));
    expect(result.status, describeResponse(result)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).status).toBe('CERTIFICATE_FILED');
    const certificate = await one<{ source: string; outcome: string | null; note: string; actAt: Date; documentId: string; recordedByUserId: string }>(
      `SELECT source, outcome, note, "actAt", "documentId", "recordedByUserId" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`,
      [f.envelopeId],
    );
    expect(certificate).toMatchObject({ source: 'BAILIFF', outcome: null, note: NOTE, recordedByUserId: bailiff.id });
    expect(certificate.actAt.getTime()).toBe(actAt.getTime());
    const doc = await one<{ docType: string; visibility: string }>(`SELECT "docType", visibility::text FROM "Document" WHERE id = $1`, [certificate.documentId]);
    expect(doc).toEqual({ docType: 'DELIVERY_CERTIFICATE', visibility: 'CASE' });
    expect((await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/cases/${f.id}/documents/${certificate.documentId}/file`)).status).toBe(200);
    expect((await (await as(bailiff)).get(`/api/v1/cases/${f.id}/documents/${certificate.documentId}/file`)).status).toBe(404);
    // No effect before the rapporteur draws it.
    const after = (await trace(f.id, f.envelopeId)) as { parties: unknown; limits: number; status: string };
    const was = before as { parties: unknown; limits: number; status: string };
    expect({ parties: after.parties, limits: after.limits, status: after.status }).toEqual({ parties: was.parties, limits: was.limits, status: was.status });
    expect((await caseSnapshot(f.id, clock.now()))?.facts).toContain('CERTIFICATE_TO_ASSESS');
    expect(JSON.stringify(events)).not.toContain(NOTE);
    expect((await noticesOf(scenario.users.plaintiffLawyer.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.certificate');
    expect((await noticesOf(scenario.users.rapporteur.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.certificate');
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.start'));
  });
});

describe('the rapporteur draws the effect of the certificate (decision 142)', () => {
  async function filed() {
    const f = await inProgress();
    expect((await fileCertificate(bailiff, f.envelopeId)).status).toBe(200);
    return f;
  }

  it('nobody but the file’s rapporteur, and only with his secret; nothing written', async () => {
    const f = await filed();
    const before = await trace(f.id, f.envelopeId);
    for (const user of [scenario.users.otherRapporteur, clerk, bailiff, scenario.users.plaintiffLawyer]) expectRefused(await assess(f.id, f.envelopeId, 'served', {}, user));
    for (const secret of [undefined, 'Wrong-secret-2026']) expectRefused(await assess(f.id, f.envelopeId, 'served', { secret }));
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('refuses a date in the future or before the dispatch, a ground of another outcome, none for a failure, another envelope', async () => {
    const f = await filed();
    const before = await trace(f.id, f.envelopeId);
    const future = new Date(clock.now().getTime() + 3_600_000).toISOString();
    for (const [outcome, overrides] of [['served', { occurredAt: future }], ['served', { occurredAt: hourAgo(24 * 30).toISOString() }], ['served', { ground: 'MOVED' }], ['failed', { ground: undefined }], ['served', { envelopeId: randomUUID() }]] as const) {
      expectRefused(await assess(f.id, f.envelopeId, outcome, overrides));
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('refuses a date after the certificate was filed, or before the bailiff accepted the envelope (6B2-R-1)', async () => {
    const f = await filed();
    const before = await trace(f.id, f.envelopeId);
    await sql(`ALTER TABLE "DeliveryCertificate" DISABLE TRIGGER "DeliveryCertificate_guard"`);
    await sql(`UPDATE "DeliveryCertificate" SET "recordedAt" = now() - interval '1 hour' WHERE "envelopeId" = $1`, [f.envelopeId]);
    await sql(`ALTER TABLE "DeliveryCertificate" ENABLE TRIGGER "DeliveryCertificate_guard"`);
    for (const occurredAt of [hourAgo(0.5).toISOString(), hourAgo(36).toISOString()]) {
      expect((await assess(f.id, f.envelopeId, 'served', { occurredAt })).status).toBe(422);
    }
    expect(await trace(f.id, f.envelopeId)).toEqual(before);
  });

  it('«سلم»: the summons served from the date read, the time to appear from it, the file to preparation; once', async () => {
    const f = await filed();
    const deliveredAt = hourAgo(2);
    const res = await assess(f.id, f.envelopeId, 'served', { occurredAt: deliveredAt.toISOString() });
    expect(res.status, describeResponse(res)).toBe(200);
    const envelope = await bailiffEnvelopeOf(f.id);
    expect(envelope.status).toBe('SERVED');
    expect(envelope.servedAt?.getTime()).toBe(deliveredAt.getTime());
    expect(await one(`SELECT outcome, "assessedByUserId" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).toEqual({ outcome: 'SERVED', assessedByUserId: scenario.users.rapporteur.id });
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVED');
    const limit = await one<{ startsAt: Date }>(`SELECT "startsAt" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' ORDER BY "startsAt" DESC LIMIT 1`, [f.id, f.defendant]);
    expect(moroccoDay(limit.startsAt)).toBe(moroccoDay(deliveredAt));
    expect((await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('IN_PREPARATION');
    expectRefused(await assess(f.id, f.envelopeId, 'failed'));
  });

  it('«رفض التسلم»: the tenth day after the refusal opens (art. 85); the party is not served', async () => {
    const f = await filed();
    const refusedAt = hourAgo(2);
    const res = await assess(f.id, f.envelopeId, 'refused', { occurredAt: refusedAt.toISOString() });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).status).toBe('REFUSED');
    const limit = await one<{ lastDay: string; partyId: string }>(`SELECT "lastDay", "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'DEEMED_SERVICE_AFTER_REFUSAL'`, [f.id]);
    expect(limit).toEqual({ lastDay: addDays(moroccoDay(refusedAt), 10), partyId: f.defendant });
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).not.toContain('SERVED');
  });

  it('«تعذر التبليغ»: the party’s service failed, on its ground', async () => {
    const f = await filed();
    const res = await assess(f.id, f.envelopeId, 'failed', { ground: 'UNKNOWN_AT_ADDRESS' });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelopeOf(f.id)).status).toBe('FAILED_UNKNOWN');
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVICE_FAILED');
  });

  it('the database writes the effect once and keeps the rest of the certificate', async () => {
    const f = await filed();
    expect((await assess(f.id, f.envelopeId, 'served')).status).toBe(200);
    await expect(sql(`UPDATE "DeliveryCertificate" SET outcome = 'REFUSED' WHERE "envelopeId" = $1`, [f.envelopeId])).rejects.toThrow(/DeliveryCertificate_guard/);
    await expect(sql(`UPDATE "DeliveryCertificate" SET note = 'x' WHERE "envelopeId" = $1`, [f.envelopeId])).rejects.toThrow(/DeliveryCertificate_guard/);
  });
});

describe('the box of a territorial collectivity (art. 84)', () => {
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
    const res = await fileCertificate(bailiff, f.envelopeId, {}, pdfBytes('bailiff certificate'), 'certificate.pdf', key);
    expect(res.status, describeResponse(res)).toBe(200);
    const kept = await one<{ bodyHash: string }>(`SELECT "bodyHash" FROM "ActRequest" WHERE key = $1`, [key]);
    expect(kept.bodyHash).not.toContain(bailiffSecret);
    const again = await one<{ n: string }>(`SELECT count(*)::text AS n FROM "ActRequest" WHERE key = $1 AND "bodyHash" = $2`, [key, kept.bodyHash]);
    expect(again.n).toBe('1');
  });
});
