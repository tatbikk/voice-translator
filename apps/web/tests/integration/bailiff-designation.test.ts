// Phase 3, lot 6أ, written before the code: the bailiff designated by the plaintiff (art. 87; decisions 101 and 140),
// his envelope box, and the acts on his envelope (accept, decline, start).
//   - after «تنفيذ» an envelope by the bailiff with no bailiff waits for one (BAILIFF_TO_DESIGNATE, derived);
//   - only the plaintiff's lawyer or the plaintiff designates, a bailiff standing in the district of the file's court;
//     anyone else, or another bailiff, is refused and nothing is written; the designation never touches an envelope
//     that has its bailiff, nor an electronic one;
//   - «تنفيذ» gives a bailiff envelope to the bailiff designated in the file (the current designation, else the one
//     made at filing) while he stands, records who designated him and tells him; never a bailiff disabled, withdrawn
//     or who declined in the file;
//   - only the envelope's bailiff sees it and acts on it (404 to anyone else); accept once, decline before accepting
//     only and with a reason of the closed list (س65), start after accepting; the decline sends the envelope back to
//     whoever designated him, and the file waits for a bailiff again;
//   - the bailiff never opens the file nor its documents: only the printed copy of his envelope's document;
//   - the events carry identifiers and codes only.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, disableUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

const DESIGNATE = 'case.bailiff.designate';
const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const REISSUE = 'case.summons.reissue';

let scenario: CaseScenario;
let rapporteurSecret: string;
let clerkSecret: string;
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

/** A refusal: the act not done, whatever the reason the chain gives (not found, forbidden, condition). */
function expectRefused(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(400);
  expect(res.status, describeResponse(res)).toBeLessThan(500);
}

interface FileOptions {
  /** a bailiff designated at filing, and who filed */
  readonly filingBailiff?: TestUser;
}

/**
 * A file of the rapporteur, its hearing set: the plaintiff represented by the scenario's plaintiff lawyer (electronic),
 * the defendant with no account (the bailiff, art. 83).
 */
async function fileOf(options: FileOptions = {}): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() - interval '10 days', "nextHearingId" = $4, "designatedBailiffUserId" = $5, "filedByUserId" = $6 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, hearingId, options.filingBailiff?.id ?? null, scenario.users.plaintiffLawyer.id],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1), ($2, $3, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`,
    [plaintiff, defendant, f.id],
  );
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', 'casablanca', true, now())`,
    [randomUUID(), defendant],
  );
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, scenario.users.plaintiffLawyer.id]);
  return { id: f.id, plaintiff, defendant };
}

async function summonAndDispatch(fileId: string, code = SUMMONS, body: Record<string, unknown> = {}): Promise<void> {
  const ordered = await (await as(scenario.users.rapporteur)).post(casePath(fileId, code), { ...body, secret: rapporteurSecret });
  expect(ordered.status, describeResponse(ordered)).toBe(200);
  const ready = await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId]);
  const dispatched = await (await as(clerk)).post(casePath(fileId, DISPATCH), { envelopeIds: ready.map((e) => e.id), secret: clerkSecret });
  expect(dispatched.status, describeResponse(dispatched)).toBe(200);
}

interface BailiffEnvelope {
  id: string;
  status: string;
  agentUserId: string | null;
  acceptedAt: Date | null;
  designationId: string | null;
}
/** The file's latest envelope by the bailiff. */
async function bailiffEnvelope(fileId: string): Promise<BailiffEnvelope> {
  return one<BailiffEnvelope>(
    `SELECT id, status::text AS status, "agentUserId", "acceptedAt", "designationId" FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'BAILIFF' ORDER BY "createdAt" DESC, id LIMIT 1`,
    [fileId],
  );
}
const designations = (fileId: string) =>
  sql<{ id: string; bailiffUserId: string; designatedByUserId: string | null; source: string; endedAt: Date | null }>(
    `SELECT id, "bailiffUserId", "designatedByUserId", source, "endedAt" FROM "BailiffDesignation" WHERE "caseFileId" = $1 ORDER BY "designatedAt"`,
    [fileId],
  );
async function waitsForBailiff(fileId: string): Promise<boolean> {
  const snapshot = await caseSnapshot(fileId, clock.now());
  return snapshot?.facts.includes('BAILIFF_TO_DESIGNATE') ?? false;
}
const notices = (userId: string) =>
  sql<{ templateKey: string; targetPath: string | null; caseFileId: string | null }>(`SELECT "templateKey", "targetPath", "caseFileId" FROM "Notification" WHERE "userId" = $1 AND "templateKey" LIKE 'notifications.bailiff.%'`, [userId]);

const designate = async (user: TestUser, fileId: string, bailiffUserId: string) => (await as(user)).post(casePath(fileId, DESIGNATE), { bailiffUserId });
const onEnvelope = async (user: TestUser, envelopeId: string, code: string, body: Record<string, unknown> = {}) => (await as(user)).post(envelopePath(envelopeId, code), body);

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'bailiff-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  bailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'bailiff-designated' });
  secondBailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'bailiff-second' });
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + interval '120 days')`, [hearingId, scenario.courtId, scenario.panelId]);
}, 120_000);

describe('after «تنفيذ» an envelope by the bailiff with no bailiff waits for one', () => {
  it('dispatched without a bailiff, the file waits for a bailiff (derived), and the plaintiff’s lawyer is awaited', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const envelope = await bailiffEnvelope(f.id);
    expect(envelope).toMatchObject({ status: 'DISPATCHED', agentUserId: null });
    expect(await waitsForBailiff(f.id)).toBe(true);
    const res = await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/cases/${f.id}/available-actions`);
    expect(res.status, describeResponse(res)).toBe(200);
    expect(JSON.stringify(res.data)).toContain(DESIGNATE);
  });
});

describe('who designates, and whom (art. 87)', () => {
  it('anyone but the plaintiff’s lawyer or the plaintiff is refused, nothing written', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const defenseCounsel = scenario.users.defenseLawyer;
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), f.defendant, defenseCounsel.id]);
    for (const user of [defenseCounsel, scenario.users.otherLawyer, clerk, scenario.users.registrationClerk, scenario.users.rapporteur, bailiff]) {
      expectRefused(await designate(user, f.id, bailiff.id));
    }
    expect((await bailiffEnvelope(f.id)).agentUserId).toBeNull();
    expect(await designations(f.id)).toEqual([]);
  });

  it('a bailiff of another court, withdrawn, disabled, or no bailiff at all is refused 422, nothing written', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const otherCourt = await createCourt();
    const elsewhere = await createUser({ roles: [{ role: 'BAILIFF', courtId: otherCourt.id }], label: 'bailiff-elsewhere' });
    const withdrawn = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId, revoked: true }], label: 'bailiff-withdrawn' });
    const disabled = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'bailiff-disabled', disabled: true });
    for (const userId of [elsewhere.id, withdrawn.id, disabled.id, scenario.users.otherLawyer.id, randomUUID()]) {
      const res = await designate(scenario.users.plaintiffLawyer, f.id, userId);
      expect(res.status, describeResponse(res)).toBe(422);
      expect(res.code).toBe('BAILIFF_NOT_ELIGIBLE');
    }
    for (const body of [{}, { bailiffUserId: 'x' }, { bailiffUserId: bailiff.id, extra: 1 }]) {
      const res = await (await as(scenario.users.plaintiffLawyer)).post(casePath(f.id, DESIGNATE), body);
      expect(res.status, describeResponse(res)).toBe(422);
    }
    expect((await bailiffEnvelope(f.id)).agentUserId).toBeNull();
    expect(await designations(f.id)).toEqual([]);
  });

  it('the plaintiff’s lawyer designates: the envelope is the bailiff’s, recorded with who designated him; he and the office are told', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const electronicBefore = await sql(`SELECT id, "agentUserId", status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'ELECTRONIC'`, [f.id]);
    const { result: res, events: written } = await capturingEvents(() => designate(scenario.users.plaintiffLawyer, f.id, bailiff.id));
    expect(res.status, describeResponse(res)).toBe(200);
    const envelope = await bailiffEnvelope(f.id);
    expect(envelope.agentUserId).toBe(bailiff.id);
    const [row] = await designations(f.id);
    expect(row).toMatchObject({ bailiffUserId: bailiff.id, designatedByUserId: scenario.users.plaintiffLawyer.id, source: 'ACT', endedAt: null });
    expect(envelope.designationId).toBe(row?.id);
    expect(await waitsForBailiff(f.id)).toBe(false);
    // The electronic envelope is untouched.
    expect(await sql(`SELECT id, "agentUserId", status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'ELECTRONIC'`, [f.id])).toEqual(electronicBefore);
    // The bailiff is told, pointing at his box, never at the file he may not open.
    const told = await notices(bailiff.id);
    expect(told.length).toBeGreaterThan(0);
    for (const n of told) {
      expect(n.targetPath ?? '').not.toMatch(/^\/cases\//);
      expect(n.caseFileId).toBeNull();
    }
    // Identifiers and codes only.
    const event = written.find((e) => e.action === 'case.bailiff.designated');
    expect(event).toBeDefined();
    for (const value of Object.values(event?.details ?? {})) expect(String(value)).not.toMatch(/[؀-ۿ]/);
    // Designated, the file waits for no bailiff: a second designation is refused.
    expectRefused(await designate(scenario.users.plaintiffLawyer, f.id, secondBailiff.id));
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(bailiff.id);
  });

  it('two designations at the same instant: one bailiff, one current designation', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const [a, b] = await Promise.all([designate(scenario.users.plaintiffLawyer, f.id, bailiff.id), designate(scenario.users.plaintiffLawyer, f.id, secondBailiff.id)]);
    expect([a.status, b.status].filter((s) => s === 200)).toHaveLength(1);
    expect((await designations(f.id)).filter((d) => d.endedAt === null)).toHaveLength(1);
  });
});

describe('the acts on the envelope (conception, «صندوق الطيات المسندة»)', () => {
  async function designatedFile() {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    expect((await designate(scenario.users.plaintiffLawyer, f.id, bailiff.id)).status).toBe(200);
    return { ...f, envelopeId: (await bailiffEnvelope(f.id)).id };
  }

  it('nobody but the envelope’s bailiff sees it or acts on it: 404, nothing written', async () => {
    const f = await designatedFile();
    for (const user of [secondBailiff, scenario.users.plaintiffLawyer, clerk, scenario.users.rapporteur, scenario.users.admin]) {
      for (const code of ['envelope.accept', 'envelope.decline', 'envelope.start']) {
        const res = await onEnvelope(user, f.envelopeId, code, code === 'envelope.decline' ? { reason: 'UNAVAILABLE' } : {});
        expect(res.status, `${code} ${describeResponse(res)}`).toBe(404);
      }
    }
    expect(await bailiffEnvelope(f.id)).toMatchObject({ agentUserId: bailiff.id, acceptedAt: null, status: 'DISPATCHED' });
    // An envelope that does not exist is answered the same.
    expect((await onEnvelope(bailiff, randomUUID(), 'envelope.accept')).status).toBe(404);
  });

  it('start before accepting is refused; accept once; no decline after accepting; then start', async () => {
    const f = await designatedFile();
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.start'));
    const accepted = await onEnvelope(bailiff, f.envelopeId, 'envelope.accept');
    expect(accepted.status, describeResponse(accepted)).toBe(200);
    const at = (await bailiffEnvelope(f.id)).acceptedAt;
    expect(at).not.toBeNull();
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.accept'));
    expect((await bailiffEnvelope(f.id)).acceptedAt?.getTime()).toBe(at?.getTime());
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.decline', { reason: 'UNAVAILABLE' }));
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(bailiff.id);
    // Who designated him is told of the acceptance.
    expect((await notices(scenario.users.plaintiffLawyer.id)).some((n) => n.templateKey === 'notifications.bailiff.accepted')).toBe(true);
    const started = await onEnvelope(bailiff, f.envelopeId, 'envelope.start');
    expect(started.status, describeResponse(started)).toBe(200);
    expect((await bailiffEnvelope(f.id)).status).toBe('IN_PROGRESS');
    expectRefused(await onEnvelope(bailiff, f.envelopeId, 'envelope.start'));
  });

  it('a decline needs a reason of the closed list (س65): otherwise 422, nothing written', async () => {
    const f = await designatedFile();
    for (const body of [{}, { reason: 'TIRED' }, { reason: 'UNAVAILABLE', text: 'نص حر' }]) {
      const res = await onEnvelope(bailiff, f.envelopeId, 'envelope.decline', body);
      expect(res.status, describeResponse(res)).toBe(422);
    }
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(bailiff.id);
  });

  it('the decline sends the envelope back to whoever designated him: the file waits for a bailiff, he no longer sees it', async () => {
    const f = await designatedFile();
    const { result: res, events: written } = await capturingEvents(() => onEnvelope(bailiff, f.envelopeId, 'envelope.decline', { reason: 'CONFLICT' }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await bailiffEnvelope(f.id)).toMatchObject({ agentUserId: null, designationId: null, status: 'DISPATCHED' });
    expect((await designations(f.id)).every((d) => d.endedAt !== null)).toBe(true);
    expect(await waitsForBailiff(f.id)).toBe(true);
    expect((await notices(scenario.users.plaintiffLawyer.id)).some((n) => n.templateKey === 'notifications.bailiff.declined')).toBe(true);
    expect((await notices(scenario.users.rapporteur.id)).some((n) => n.templateKey === 'notifications.bailiff.declined')).toBe(true);
    const event = written.find((e) => e.action === 'envelope.declined');
    expect(event?.details).toMatchObject({ reason: 'CONFLICT' });
    // He sees it no more.
    expect((await onEnvelope(bailiff, f.envelopeId, 'envelope.accept')).status).toBe(404);
    expect((await (await as(bailiff)).get(`/api/v1/envelopes/${f.envelopeId}/document`)).status).toBe(404);
    // The plaintiff’s lawyer designates another.
    expect((await designate(scenario.users.plaintiffLawyer, f.id, secondBailiff.id)).status).toBe(200);
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(secondBailiff.id);
  });

  it('the same key again never acts twice; used for another act it is refused 409 (L4D-C7)', async () => {
    const f = await designatedFile();
    const key = randomUUID();
    const first = await (await as(bailiff)).post(envelopePath(f.envelopeId, 'envelope.accept'), {}, { headers: { 'Idempotency-Key': key } });
    expect(first.status, describeResponse(first)).toBe(200);
    const acceptedAt = (await bailiffEnvelope(f.id)).acceptedAt?.getTime();
    // A retry is never done twice: the first result, or, the act no longer available on the envelope, a refusal (F3-24).
    const again = await (await as(bailiff)).post(envelopePath(f.envelopeId, 'envelope.accept'), {}, { headers: { 'Idempotency-Key': key } });
    if (again.status === 200) expect(again.data).toEqual(first.data);
    else expect(again.status, describeResponse(again)).toBe(403);
    expect((await bailiffEnvelope(f.id)).acceptedAt?.getTime()).toBe(acceptedAt);
    const other = await (await as(bailiff)).post(envelopePath(f.envelopeId, 'envelope.start'), {}, { headers: { 'Idempotency-Key': key } });
    expect(other.status, describeResponse(other)).toBe(409);
    expect(other.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await bailiffEnvelope(f.id)).status).toBe('DISPATCHED');
  });
});

describe('«تنفيذ» gives the envelope to the bailiff designated in the file (art. 87: «وجميع إجراءات الملف»)', () => {
  it('the bailiff designated at filing receives it at «تنفيذ», recorded with who filed; he is told', async () => {
    const f = await fileOf({ filingBailiff: bailiff });
    await summonAndDispatch(f.id);
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(bailiff.id);
    expect(await designations(f.id)).toMatchObject([{ bailiffUserId: bailiff.id, designatedByUserId: scenario.users.plaintiffLawyer.id, source: 'FILING', endedAt: null }]);
    expect(await waitsForBailiff(f.id)).toBe(false);
    expect((await notices(bailiff.id)).length).toBeGreaterThan(0);
  });

  it('a bailiff designated at filing and since disabled or withdrawn receives nothing: the envelope waits', async () => {
    const gone = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'bailiff-gone' });
    const f = await fileOf({ filingBailiff: gone });
    await disableUser(gone.id);
    await summonAndDispatch(f.id);
    expect((await bailiffEnvelope(f.id)).agentUserId).toBeNull();
    expect(await waitsForBailiff(f.id)).toBe(true);
  });

  it('a later envelope goes to the current designation; never to a bailiff who declined in the file', async () => {
    const f = await fileOf({ filingBailiff: bailiff });
    await summonAndDispatch(f.id);
    const first = await bailiffEnvelope(f.id);
    expect((await onEnvelope(bailiff, first.id, 'envelope.decline', { reason: 'UNAVAILABLE' })).status).toBe(200);
    // Summoned again, the defendant's new envelope is not his.
    await summonAndDispatch(f.id, REISSUE, { partyIds: [f.defendant] });
    const second = await bailiffEnvelope(f.id);
    expect(second.id).not.toBe(first.id);
    expect(second.agentUserId).toBeNull();
    // Designated now, the envelope waiting goes to the new bailiff, and the next one too. The first, superseded by
    // «إعادة الاستدعاء», waits for nobody and goes to nobody (lot 4أ, F3-47; decision 146).
    expect((await designate(scenario.users.plaintiffLawyer, f.id, secondBailiff.id)).status).toBe(200);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'BAILIFF' AND status = 'DISPATCHED' AND "agentUserId" IS NULL AND "supersededAt" IS NULL`, [f.id])).toBe(0);
    expect(await one(`SELECT "agentUserId", "supersededAt" IS NOT NULL AS superseded FROM "Envelope" WHERE id = $1`, [first.id])).toEqual({ agentUserId: null, superseded: true });
    await summonAndDispatch(f.id, REISSUE, { partyIds: [f.defendant] });
    expect((await bailiffEnvelope(f.id)).agentUserId).toBe(secondBailiff.id);
  });
});

describe('what the bailiff sees (conception: «فلا يطلع على باقي الملف»)', () => {
  it('the printed copy of his envelope’s document only; never the file, its documents, nor another envelope', async () => {
    const f = await fileOf({ filingBailiff: bailiff });
    await summonAndDispatch(f.id);
    // Every job the earlier tests left too, until the summons is printed.
    for (let round = 0; round < 20 && (await runJobs()) > 0; round += 1);
    const envelope = await bailiffEnvelope(f.id);
    const copy = await (await as(bailiff)).get(`/api/v1/envelopes/${envelope.id}/document`);
    expect(copy.status, describeResponse(copy)).toBe(200);
    expect(copy.headers.get('content-type')).toBe('application/pdf');
    // Not another bailiff.
    expect((await (await as(secondBailiff)).get(`/api/v1/envelopes/${envelope.id}/document`)).status).toBe(404);
    // Not the file, nor any of its documents.
    const docs = await sql<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1`, [f.id]);
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      expect((await (await as(bailiff)).get(`/api/v1/cases/${f.id}/documents/${doc.id}/file`)).status).toBe(404);
    }
    expect((await (await as(bailiff)).get(`/api/v1/cases/${f.id}/available-actions`)).status).toBe(404);
  });
});

describe('the database keeps what the acts wrote (migration 20261209220000_bailiff_designation)', () => {
  it('an accepted envelope keeps its bailiff; a designation is never erased nor rewritten; nor given to an envelope not by the bailiff', async () => {
    const f = await fileOf({ filingBailiff: bailiff });
    await summonAndDispatch(f.id);
    const envelope = await bailiffEnvelope(f.id);
    expect((await onEnvelope(bailiff, envelope.id, 'envelope.accept')).status).toBe(200);
    await expect(sql(`UPDATE "Envelope" SET "agentUserId" = NULL, "designationId" = NULL WHERE id = $1`, [envelope.id])).rejects.toThrow(/Envelope_agent_guard/);
    await expect(sql(`UPDATE "Envelope" SET "acceptedAt" = now() WHERE id = $1`, [envelope.id])).rejects.toThrow(/Envelope_agent_guard/);
    const [designation] = await designations(f.id);
    await expect(sql(`DELETE FROM "BailiffDesignation" WHERE id = $1`, [designation?.id])).rejects.toThrow();
    await expect(sql(`UPDATE "BailiffDesignation" SET "bailiffUserId" = $2 WHERE id = $1`, [designation?.id, secondBailiff.id])).rejects.toThrow(/BailiffDesignation_guard/);
    const electronic = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'ELECTRONIC' LIMIT 1`, [f.id]);
    await expect(sql(`UPDATE "Envelope" SET "agentUserId" = $2, "designationId" = $3 WHERE id = $1`, [electronic.id, bailiff.id, designation?.id])).rejects.toThrow(/Envelope_agent_guard/);
  });
});

describe('the envelope under the bailiff’s role of the file’s court only (review of lot 6أ, 6A-R-1)', () => {
  it('a bailiff of two courts whose role in the file’s court is withdrawn sees and does nothing on it under the other', async () => {
    const otherCourt = await createCourt();
    const twoCourts = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }, { role: 'BAILIFF', courtId: otherCourt.id }], label: 'bailiff-two-courts' });
    const f = await fileOf({ filingBailiff: twoCourts });
    await summonAndDispatch(f.id);
    const envelope = await bailiffEnvelope(f.id);
    expect(envelope.agentUserId).toBe(twoCourts.id);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now() WHERE id = $1`, [twoCourts.roles[0]?.id]);
    // Signed in under his other court's role.
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = NULL WHERE id = $1`, [twoCourts.roles[1]?.id]);
    const client = await login(twoCourts);
    const roleSet = await client.post('/api/v1/auth/role', { roleAssignmentId: twoCourts.roles[1]?.id });
    expect([200, 403]).toContain(roleSet.status);
    expect((await client.post(envelopePath(envelope.id, 'envelope.accept'), {})).status).toBe(404);
    expect((await client.get(`/api/v1/envelopes/${envelope.id}/document`)).status).toBe(404);
    expect((await bailiffEnvelope(f.id)).acceptedAt).toBeNull();
  });
});

describe('review of lot 6أ: who is told, and the key per envelope', () => {
  it('the notification office of the file’s court is told of the designation, the acceptance and the decline (6A-R-3)', async () => {
    const office = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: scenario.courtId }], label: 'bailiff-office' });
    const f = await fileOf();
    await summonAndDispatch(f.id);
    expect((await designate(scenario.users.plaintiffLawyer, f.id, bailiff.id)).status).toBe(200);
    const envelopeId = (await bailiffEnvelope(f.id)).id;
    expect((await onEnvelope(bailiff, envelopeId, 'envelope.decline', { reason: 'OTHER' })).status).toBe(200);
    const keys = (await notices(office.id)).map((n) => n.templateKey);
    expect(keys).toContain('notifications.bailiff.designated-office');
    expect(keys).toContain('notifications.bailiff.declined');
  });

  it('who designated him and is no longer the plaintiff’s lawyer is not told; the current lawyer is (6A-R-4)', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    expect((await designate(scenario.users.plaintiffLawyer, f.id, bailiff.id)).status).toBe(200);
    const successor = await createUser({ roles: ['LAWYER'], label: 'bailiff-successor' });
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1 AND "lawyerUserId" = $2`, [f.plaintiff, scenario.users.plaintiffLawyer.id]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), f.plaintiff, successor.id]);
    const before = (await notices(scenario.users.plaintiffLawyer.id)).filter((n) => n.templateKey === 'notifications.bailiff.accepted').length;
    expect((await onEnvelope(bailiff, (await bailiffEnvelope(f.id)).id, 'envelope.accept')).status).toBe(200);
    expect((await notices(scenario.users.plaintiffLawyer.id)).filter((n) => n.templateKey === 'notifications.bailiff.accepted')).toHaveLength(before);
    expect((await notices(successor.id)).map((n) => n.templateKey)).toContain('notifications.bailiff.accepted');
  });

  it('the same key on another envelope of the same file is refused 409, nothing written (6A-R-5)', async () => {
    const f = await fileOf({ filingBailiff: bailiff });
    await summonAndDispatch(f.id);
    const first = await bailiffEnvelope(f.id);
    const key = randomUUID();
    // Accepted before «إعادة الاستدعاء», it stays his (an envelope not accepted is released: lot 4أ, review R4A-1).
    expect((await (await as(bailiff)).post(envelopePath(first.id, 'envelope.accept'), {}, { headers: { 'Idempotency-Key': key } })).status).toBe(200);
    await summonAndDispatch(f.id, REISSUE, { partyIds: [f.defendant] });
    const second = await bailiffEnvelope(f.id);
    expect(second.id).not.toBe(first.id);
    expect(second.agentUserId).toBe(bailiff.id);
    const other = await (await as(bailiff)).post(envelopePath(second.id, 'envelope.accept'), {}, { headers: { 'Idempotency-Key': key } });
    expect(other.status, describeResponse(other)).toBe(409);
    expect((await one<{ acceptedAt: Date | null }>(`SELECT "acceptedAt" FROM "Envelope" WHERE id = $1`, [second.id])).acceptedAt).toBeNull();
  });

  it('an envelope seeded with its bailiff and no designation is declined, never a fault (6A-R-6)', async () => {
    const f = await fileOf();
    await summonAndDispatch(f.id);
    const envelopeId = (await bailiffEnvelope(f.id)).id;
    await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_agent_guard"`);
    await sql(`UPDATE "Envelope" SET "agentUserId" = $2, "designationId" = NULL WHERE id = $1`, [envelopeId, bailiff.id]);
    await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
    const res = await onEnvelope(bailiff, envelopeId, 'envelope.decline', { reason: 'UNAVAILABLE' });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await bailiffEnvelope(f.id)).agentUserId).toBeNull();
  });
});
