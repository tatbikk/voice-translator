// Phase 4, lot 4ل, written before the code: the findings due at the close of the phase (docs/phases/phase-4.md, «الشطر 4ل»;
// docs/security/findings.md): F4-05, F4-12 and F4-25 kept by the database, F4-13 by events:verify, F4-23, F4-24, F4-27 and F4-28.
import { randomUUID } from 'node:crypto';
import { actionScope, addDays, lawArticles, moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyRecordedTexts } from '@/server/briefs/text-hash';
import { fileCertificate, preparePaperFiling } from '@/server/cases/paper-certificate';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { runDeadlineReminders } from '@/server/deadlines/reminders';
import { eventTransaction } from '@/server/events/append';
import { login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, owner, sql } from '../helpers/db';
import { createCaseFile, createOrganization, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const SECRET = ['Signing', 'secret', '2026'].join('-');
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
  readonly plaintiff: TestUser;
  readonly defense: TestUser;
}
async function setup(): Promise<Setup> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [scenario.caseFileId, new Date(clock.now().getTime() - 20 * 86_400_000)]);
  const { users } = scenario;
  for (const user of [users.rapporteur, users.plaintiffLawyer, users.defenseLawyer]) await giveSigningSecret(user.id, SECRET);
  return { scenario, file: scenario.caseFileId, judge: users.rapporteur, plaintiff: users.plaintiffLawyer, defense: users.defenseLawyer };
}
const act = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) => (await as(user)).post<Record<string, unknown>>(`/api/v1/cases/${fileId}/actions/${code}`, body);
const must = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) => {
  const res = await act(user, fileId, code, body);
  expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
  return res.data ?? {};
};
const expectIs = (res: ApiResponse, status: number, what = '') => { expect(res.status, `${what} ${describeResponse(res)}`).toBe(status); };
const readsFile = async (user: TestUser, fileId: string, documentId: string) => (await (await as(user)).get(`/api/v1/cases/${fileId}/documents/${documentId}/file`)).status;

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
async function viewOf(user: TestUser, fileId: string) {
  const snapshot = await caseSnapshot(fileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(fileId, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}

/** A brief of the defendant, with an exhibit, filed and not served. */
async function brief(s: Setup, text = 'أولا: ندفع بعدم الاختصاص النوعي للمحكمة.'): Promise<{ briefId: string; exhibitId: string }> {
  const client = await as(s.defense);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: s.scenario.defendantPartyId, kind: 'REPLY' });
  const draftId = draft.data?.draftId ?? '';
  await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text });
  await client.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, { query: { name: 'contract.pdf', title: 'عقد', nature: 'PHOTOCOPY' }, rawBody: Buffer.from(pdfBytes('exhibit')), headers: { 'content-type': 'application/octet-stream' } });
  const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/case.brief.file`, { draftId, secret: SECRET });
  expect(filed.status, describeResponse(filed)).toBe(200);
  const briefId = filed.data?.briefId ?? '';
  return { briefId, exhibitId: (await one<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" = $1`, [briefId])).id };
}
const warn = async (s: Setup, partyId: string, amountCents = 25_000) =>
  (await must(s.judge, s.file, 'case.order.complete-fee', { partyId, amountCents, reason: 'لم يؤد الرسم عن الفوائد', days: 10, secret: SECRET })).orderId as string;

/** The scan of a paper certificate, filed by its module as the notification office files it, on an envelope served by a clerk. */
async function scanOf(s: Setup, envelopeId: string) {
  await sql(`UPDATE "Envelope" SET channel = 'CLERK' WHERE id = $1`, [envelopeId]);
  await sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = now() WHERE id = $1`, [envelopeId]);
  const now = clock.now();
  const prepared = await preparePaperFiling({ envelopeId, name: 'certificate.pdf' }, pdfBytes('certificate'), s.file);
  if (!prepared.ok) throw new Error(prepared.reason);
  const filed = await eventTransaction((tx) => fileCertificate(tx, { caseFileId: s.file, source: 'PAPER', value: prepared.value, userId: s.scenario.users.registrationClerk.id, actor: { userId: s.scenario.users.registrationClerk.id, roleAssignmentId: s.scenario.users.registrationClerk.roleAssignmentId, role: 'CLERK_REGISTRATION', viaDemoSwitch: false }, now, legalBasis: lawArticles(85) }));
  if (!filed.ok) throw new Error(filed.reason);
  const fileScan = await one<{ visibility: string; addresseePartyId: string }>(`SELECT visibility::text AS visibility, "addresseePartyId" FROM "Document" WHERE id = $1`, [filed.documentId]);
  return { fileScan, documentId: filed.documentId };
}

beforeAll(() => {
  loadRuleTables();
});

// ---------------------------------------------------------------------------

describe('lot 4ل: what the database keeps', () => {
  it('F4-05: a superseded envelope is never served, deemed served nor given an outcome', async () => {
    const s = await setup();
    const envelope = async (status: string) => {
      const id = randomUUID();
      await sql(
        `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt", "dispatchedAt") VALUES ($1, $2, $3, 'SUMMONS', 'CLERK', $4::"EnvelopeStatus", now() - interval '3 days', now() - interval '2 days')`,
        [id, s.file, s.scenario.defendantPartyId, status],
      );
      await sql(`UPDATE "Envelope" SET "supersededAt" = now() WHERE id = $1`, [id]);
      return id;
    };
    const filed = await envelope('CERTIFICATE_FILED');
    for (const status of ['SERVED', 'REFUSED', 'FAILED_UNKNOWN', 'FAILED_MOVED']) {
      await expect(sql(`UPDATE "Envelope" SET status = $2::"EnvelopeStatus" WHERE id = $1`, [filed, status]), status).rejects.toThrow(/superseded/i);
    }
    await expect(sql(`UPDATE "Envelope" SET "servedAt" = now() WHERE id = $1`, [filed])).rejects.toThrow(/superseded/i);
    const refused = await envelope('REFUSED');
    await expect(sql(`UPDATE "Envelope" SET "deemedServedAt" = now() WHERE id = $1`, [refused])).rejects.toThrow(/superseded/i);
    // The bailiff who holds it still reports what he did: his certificate has no effect.
    const held = await envelope('IN_PROGRESS');
    await sql(`UPDATE "Envelope" SET status = 'CERTIFICATE_FILED' WHERE id = $1`, [held]);
  });

  it('F4-12: the documents of a brief open to the whole file only once it is served, never one filed after the case was ready', async () => {
    const s = await setup();
    const { briefId, exhibitId } = await brief(s);
    await expect(sql(`UPDATE "Document" SET visibility = 'CASE' WHERE id = $1`, [exhibitId])).rejects.toThrow(/Document_brief_guard/);
    expect(await readsFile(s.plaintiff, s.file, exhibitId)).toBe(404);
    await must(s.judge, s.file, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId], secret: SECRET });
    expect(await readsFile(s.plaintiff, s.file, exhibitId)).toBe(200);
  });

  it('F4-25: an order to complete a fee is met by a payment of its file, its party, its sum and its purpose, and no other', async () => {
    const s = await setup();
    const foreign = await setup();
    const orderId = await warn(s, s.scenario.plaintiffPartyId);
    const pay = async (over: Record<string, unknown> = {}) => {
      const row = { caseFileId: s.file, payerPartyId: s.scenario.plaintiffPartyId, amountCents: 25_000, purpose: 'COURT_FEE_COMPLETION', status: 'SUCCEEDED', ...over };
      const id = randomUUID();
      await owner().query(`INSERT INTO "Payment" (id, "caseFileId", method, purpose, "amountCents", "payerPartyId", status, "operationRef", "paidAt") VALUES ($1, $2, 'COUNTER', $3, $4, $5, $6::"PaymentStatus", $7, now())`, [
        id, row.caseFileId, row.purpose, row.amountCents, row.payerPartyId, row.status, `TEST-${id}`,
      ]);
      return id;
    };
    const meet = (paymentId: string) => sql(`UPDATE "PreparationOrder" SET "completedAt" = now(), "completedByUserId" = $3, "completedOn" = current_date, "paymentId" = $2 WHERE id = $1`, [orderId, paymentId, s.plaintiff.id]);
    for (const wrong of [
      { caseFileId: foreign.file, payerPartyId: foreign.scenario.plaintiffPartyId },
      { amountCents: 24_999 },
      { payerPartyId: s.scenario.defendantPartyId },
      { purpose: 'COURT_FEE' },
      { status: 'FAILED' },
    ]) await expect(meet(await pay(wrong)), JSON.stringify(wrong)).rejects.toThrow(/PreparationOrder_payment/);
    await meet(await pay());
  });
});

describe('lot 4ل: events:verify reads the texts by pages (F4-13)', () => {
  it('finds a text changed whatever page it is on, and counts each once', async () => {
    const s = await setup();
    const filed: string[] = [];
    for (let i = 0; i < 5; i += 1) filed.push((await brief(s, `أولا: دفع رقم ${String(i + 1)}.`)).briefId);
    const whole = await verifyRecordedTexts();
    for (const pageSize of [1, 2, 3]) expect(await verifyRecordedTexts({ pageSize }), String(pageSize)).toEqual(whole);
    expect(whole.checked).toBeGreaterThanOrEqual(5);
    await owner().query('ALTER TABLE "Brief" DISABLE TRIGGER USER');
    try {
      for (const id of [filed[0], filed[4]]) await owner().query(`UPDATE "Brief" SET paragraphs = '["نص آخر"]'::jsonb WHERE id = $1`, [id]);
    } finally {
      await owner().query('ALTER TABLE "Brief" ENABLE TRIGGER USER');
    }
    expect([...(await verifyRecordedTexts({ pageSize: 2 })).mismatches].sort()).toEqual([filed[0], filed[4]].sort());
  });
});

describe('lot 4ل: who reads what', () => {
  it('F4-23: conclusions opened by the service of the brief, or by the judgment on the plea, are told to whom they open', async () => {
    const templateKey = 'notifications.case.document-filed';
    const told = (user: TestUser, s: Setup) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);
    const conclude = async (s: Setup) => {
      const res = await (await as(s.scenario.users.prosecutor)).post<{ documentId: string }>(`/api/v1/cases/${s.file}/uploads/case.prosecution.conclusions`, undefined, { query: { name: 'conclusions.pdf' }, rawBody: Buffer.from(pdfBytes('conclusions')), headers: { 'content-type': 'application/octet-stream' } });
      expectIs(res, 200, 'conclusions');
    };
    for (const opening of ['SERVICE', 'JUDGMENT'] as const) {
      const s = await setup();
      const { briefId } = await brief(s);
      await must(s.judge, s.file, 'case.incompetence.confirm', { briefId, secret: SECRET });
      await conclude(s);
      expect([await told(s.plaintiff, s), await told(s.defense, s)], opening).toEqual([0, 1]);
      if (opening === 'SERVICE') await must(s.judge, s.file, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId], secret: SECRET });
      else await must(s.judge, s.file, 'case.incompetence.record-judgment', { judgmentDate: moroccoDay(clock.now()), competent: true, operative: 'منطوق', unservedReason: 'سبب مدون', secret: SECRET });
      expect([await told(s.plaintiff, s), await told(s.defense, s)], opening).toEqual([1, 1]);
      // Told once: what comes after opens nothing more.
      if (opening === 'SERVICE') await must(s.judge, s.file, 'case.incompetence.record-judgment', { judgmentDate: moroccoDay(clock.now()), competent: true, operative: 'منطوق', secret: SECRET });
      else await must(s.judge, s.file, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId], secret: SECRET });
      expect([await told(s.plaintiff, s), await told(s.defense, s)], opening).toEqual([1, 1]);
    }
  });

  it('F4-24: the service of an order of the preparation, its receipt notice and its events are its party’s and the court’s', async () => {
    const s = await setup();
    await warn(s, s.scenario.defendantPartyId);
    await runJobs();
    const receipt = await one<{ id: string }>(
      `SELECT r."documentId" AS id FROM "ReceiptNotice" r JOIN "Envelope" e ON e.id = r."envelopeId" WHERE e."caseFileId" = $1 AND e.purpose = 'FEE_WARNING'`,
      [s.file],
    );
    expect(receipt.id).toBeTruthy();
    for (const user of [s.judge, s.defense]) expect(await readsFile(user, s.file, receipt.id)).toBe(200);
    expect(await readsFile(s.plaintiff, s.file, receipt.id)).toBe(404);
    const ofService = await sql<{ seq: string }>(
      `SELECT v.seq::text AS seq FROM "Event" v JOIN "Envelope" e ON v.details->>'envelopeId' = e.id::text WHERE e."caseFileId" = $1 AND e.purpose = 'FEE_WARNING'`,
      [s.file],
    );
    expect(ofService.length).toBeGreaterThan(0);
    const seqs = new Set(ofService.map((e) => e.seq));
    const shown = async (user: TestUser) => (await viewOf(user, s.file)).timeline.filter((e) => seqs.has(e.seq)).length;
    expect(await shown(s.plaintiff)).toBe(0);
    expect(await shown(s.defense)).toBeGreaterThan(0);
    expect(await shown(s.judge)).toBeGreaterThan(0);
    // Nor by the event of its printing.
    expect((await viewOf(s.plaintiff, s.file)).documents.map((d) => d.id)).not.toContain(receipt.id);
  });
});

describe('lot 4ل: the consolidated review of the phase (docs/security/phase-4-review.md)', () => {
  const READY = 'case.declare-ready';
  const daysPass = async (days: number) => {
    await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
    await forgetAppClockCache();
    await clock.refresh();
  };
  /** A site visit held: the case was investigated (art. 106). */
  async function held(s: Setup): Promise<void> {
    const { investigationId } = await must(s.judge, s.file, 'case.investigation.order', { kind: 'SITE_VISIT', source: 'ORDER', requestedByPartyId: null, points: ['وصف المحل'], amountCents: 100_000, depositPartyId: s.scenario.plaintiffPartyId, secret: SECRET });
    expect(investigationId).toBeTruthy();
    await must(s.plaintiff, s.file, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    const header = Buffer.from(JSON.stringify({ heldOn: moroccoDay(clock.now()), secret: SECRET })).toString('base64url');
    const res = await (await as(s.judge)).post(`/api/v1/cases/${s.file}/uploads/case.investigation.held`, undefined, { query: { name: 'minutes.pdf' }, rawBody: Buffer.from(pdfBytes('minutes')), headers: { 'content-type': 'application/octet-stream', 'x-certificate': header } });
    expectIs(res, 200, 'held');
  }
  const offered = async (user: TestUser, fileId: string) => ((await (await as(user)).get<{ actions: { code: string }[] }>(`/api/v1/cases/${fileId}/available-actions`)).data?.actions ?? []).map((a) => a.code);

  it('PH4-R-1: a case investigated is not ready while a party still has time to reply', async () => {
    const s = await setup();
    await held(s);
    expect(await offered(s.judge, s.file)).toContain(READY);
    await must(s.judge, s.file, 'case.order.reply-deadline', { partyIds: [s.scenario.defendantPartyId], days: 5, secret: SECRET });
    expect(await offered(s.judge, s.file)).not.toContain(READY);
    const { panelId, courtId } = await one<{ panelId: string; courtId: string }>(`SELECT "panelId", "courtId" FROM "CaseFile" WHERE id = $1`, [s.file]);
    const hearing = await one<{ id: string }>(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES (gen_random_uuid(), $1, $2, 'القاعة 3', now() + interval '90 days') RETURNING id`, [courtId, panelId]);
    const early = await act(s.judge, s.file, READY, { hearingId: hearing.id, secret: SECRET });
    expect([403, 409], describeResponse(early)).toContain(early.status);
    // The lists of the judge read the same rule (scope.ts).
    const subject = await subjectOf(s.judge);
    const listed = async () => getDb().caseFile.count({ where: { id: s.file, AND: [scopesWhere(subject, clock.now(), actionScope(subject, READY))] } });
    expect(await listed()).toBe(0);
    await daysPass(12);
    expect(await listed()).toBe(1);
    await must(s.judge, s.file, READY, { hearingId: hearing.id, secret: SECRET });
  });

  it('PH4-R-2: the certificate of an order of the preparation is its party’s, and no text message shows to the parties', async () => {
    const s = await setup();
    await sql(`UPDATE "Representation" SET "endedAt" = now(), "endReason" = 'سبب', "endedByUserId" = $2 WHERE "partyId" = $1`, [s.scenario.defendantPartyId, s.judge.id]);
    await warn(s, s.scenario.defendantPartyId);
    const envelope = await one<{ id: string; channel: string }>(`SELECT id, channel::text AS channel FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'FEE_WARNING'`, [s.file]);
    expect(envelope.channel).not.toBe('ELECTRONIC');
    const { fileScan, documentId } = await scanOf(s, envelope.id);
    expect(fileScan).toEqual({ visibility: 'ADDRESSEE', addresseePartyId: s.scenario.defendantPartyId });
    expect(await readsFile(s.plaintiff, s.file, documentId)).toBe(404);
    expect(await readsFile(s.judge, s.file, documentId)).toBe(200);
    const other = await setup();
    await warn(other, other.scenario.defendantPartyId);
    await runJobs();
    const lines = async (user: TestUser) => (await viewOf(user, other.file)).timeline.filter((e) => e.action.startsWith('case.deposit.sms')).length;
    expect(await lines(other.plaintiff)).toBe(0);
    expect(await lines(other.judge)).toBeGreaterThan(0);
  });

  it('PH4-R-3: nobody is reminded of a limit that is not his to meet', async () => {
    const s = await setup();
    const ruleSetId = (await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY "validFrom" DESC LIMIT 1`)).id;
    const limit = async (code: string) => {
      await sql(
        `INSERT INTO "TimeLimit" (id, "caseFileId", "partyId", "ruleCode", "ruleSetId", "startsAt", "endsAt", "lastDay", status, computation) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, 'RUNNING', '{}'::jsonb)`,
        [s.file, s.scenario.plaintiffPartyId, code, ruleSetId, clock.now(), new Date(clock.now().getTime() + 86_400_000), addDays(moroccoDay(clock.now()), 1)],
      );
    };
    for (const code of ['CHALLENGE_RULING', 'DEEMED_SERVICE_AFTER_REFUSAL']) await limit(code);
    const reminded = () => count(`SELECT count(*) FROM "Notification" WHERE "caseFileId" = $1 AND kind = 'REMINDER'`, [s.file]);
    await runDeadlineReminders(clock.now());
    expect(await reminded()).toBe(0);
    await limit('REPLY');
    await runDeadlineReminders(clock.now());
    expect(await reminded()).toBe(1);
  });
});

describe('lot 4ل: the change of address (F4-27, F4-28)', () => {
  let lawyer: TestUser;
  let assistant: TestUser;
  let base: Setup;
  const CHANGE = 'case.address.change-notice';
  const client = { name: 'شركة الملاحظات المؤجلة', idNumber: 'RC-4L-1' };

  async function fileOf(): Promise<{ id: string; partyId: string }> {
    const file = await createCaseFile({ courtId: base.scenario.courtId, status: 'IN_PREPARATION' });
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [file.id, base.judge.id]);
    const partyId = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', $3, $4, 1)`, [partyId, file.id, client.name, client.idNumber]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyer.id]);
    return { id: file.id, partyId };
  }
  const changed = (fileId: string) => count(`SELECT count(*) FROM "AddressNotice" WHERE "caseFileId" = $1`, [fileId]);

  beforeAll(async () => {
    base = await setup();
    await makeModelCourt(base.scenario.courtId);
    const firm = await createOrganization('LAW_FIRM');
    lawyer = await createUser({ roles: [{ role: 'LAWYER', organizationId: firm }], label: 'lot-4l-lawyer' });
    assistant = await createUser({ roles: [{ role: 'LAWYER_ASSISTANT', organizationId: firm }], label: 'lot-4l-assistant' });
    await giveSigningSecret(lawyer.id, SECRET);
    const sure = await as(lawyer);
    await reauthenticate(sure, lawyer.password ?? '');
    expectIs(await sure.post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId }), 200, 'delegate');
  });

  it('F4-28: one file needs no signing secret; more than one does, and nothing is written without it', async () => {
    const first = await fileOf();
    const change = (value: string) => ({ kind: 'PLACE', place: 'REGISTERED_OFFICE', value, locality: 'casablanca' });
    await must(lawyer, first.id, CHANGE, { partyId: first.partyId, change: change('شارع أول، رقم 1') });
    const second = await fileOf();
    const without = await act(lawyer, first.id, CHANGE, { partyId: first.partyId, change: change('شارع ثان، رقم 2') });
    expect([without.status, without.error?.code], describeResponse(without)).toEqual([422, 'SIGNING_SECRET_INVALID']);
    expectIs(await act(lawyer, first.id, CHANGE, { partyId: first.partyId, change: change('شارع ثان، رقم 2'), secret: 'not-the-secret' }), 422);
    expect([await changed(first.id), await changed(second.id)]).toEqual([1, 0]);
    expect(await must(lawyer, first.id, CHANGE, { partyId: first.partyId, change: change('شارع ثان، رقم 2'), secret: SECRET })).toMatchObject({ files: 2 });
    expect([await changed(first.id), await changed(second.id)]).toEqual([2, 1]);
  });

  it('F4-27: the assistant does not open the receipt that prints the client’s e-mail, and opens the one of a place', async () => {
    const file = await fileOf();
    await must(lawyer, file.id, CHANGE, { partyId: file.partyId, change: { kind: 'EMAIL', value: 'client-4l@example.test' }, secret: SECRET });
    await runJobs();
    const receipt = async (change: string) => (await one<{ id: string }>(`SELECT "documentId" AS id FROM "AddressNotice" WHERE "caseFileId" = $1 AND change = $2`, [file.id, change])).id;
    const email = await receipt('EMAIL');
    expect(await readsFile(lawyer, file.id, email)).toBe(200);
    expect(await readsFile(base.judge, file.id, email)).toBe(200);
    expect(await readsFile(assistant, file.id, email)).toBe(404);
    await must(lawyer, file.id, CHANGE, { partyId: file.partyId, change: { kind: 'PLACE', place: 'REGISTERED_OFFICE', value: 'شارع ثالث، رقم 3', locality: 'casablanca' }, secret: SECRET });
    await runJobs();
    expect(await readsFile(assistant, file.id, await receipt('PLACE'))).toBe(200);
  });
});
