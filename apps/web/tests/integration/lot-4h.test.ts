// Phase 4, lot 4ح, written before the code: the orders of the preparation (docs/phases/phase-4.md, «الشطر 4ح»; arts. 105, 122,
// 602, 619, 628 and 631; س114, س115, س116): a document held by a party or by another, the original of a document filed
// electronically, a court fee to complete, each with its limit, its answer and what the counter records.
import { randomUUID } from 'node:crypto';
import { addDays, moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { limitsReadable } from '@/server/cases/limits-read';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { storeDocument } from '@/server/documents/service';
import { preparationOrdersOf } from '@/server/orders/view';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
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

let cashier: TestUser;
interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
  readonly plaintiff: TestUser;
  readonly defense: TestUser;
  readonly clerk: TestUser;
}
/** A file in preparation registered twenty days ago, whose parties are served in their counsel's accounts. */
async function setup(status = 'IN_PREPARATION'): Promise<Setup> {
  const scenario = await caseScenario({ status });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [scenario.caseFileId, new Date(clock.now().getTime() - 20 * 86_400_000)]);
  const { users } = scenario;
  for (const user of [users.rapporteur, users.otherRapporteur, users.plaintiffLawyer, users.defenseLawyer, users.registrationClerk]) await giveSigningSecret(user.id, SECRET);
  return { scenario, file: scenario.caseFileId, judge: users.rapporteur, plaintiff: users.plaintiffLawyer, defense: users.defenseLawyer, clerk: users.registrationClerk };
}
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

/** The acts of the lot that carry no secret (docs/phases/phase-4.md, «الشطر 4ح»). */
const UNSIGNED = new Set(['case.production.request', 'case.production.impediment', 'case.original.answer', 'case.fee.complete', 'case.preparation-order.serve-again']);
const act = (user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}) =>
  as(user).then((c) => c.post<Record<string, unknown>>(`/api/v1/cases/${s.file}/actions/${code}`, UNSIGNED.has(code) ? body : { secret: SECRET, ...body }));
const must = async (user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}) => {
  const res = await act(user, s, code, body);
  expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
  return res.data ?? {};
};
const refused = async (statuses: number | number[], user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}) => {
  const res = await act(user, s, code, body);
  expect([statuses].flat(), `${code}: ${describeResponse(res)}`).toContain(res.status);
};
async function upload(user: TestUser, s: Setup, code: string, fields: Record<string, string>, bytes: Uint8Array = pdfBytes(code), name = 'document.pdf') {
  const header = Buffer.from(JSON.stringify({ secret: SECRET, nature: 'PHOTOCOPY', ...fields })).toString('base64url');
  return (await as(user)).post<Record<string, unknown>>(`/api/v1/cases/${s.file}/uploads/${code}`, undefined, { query: { name }, rawBody: Buffer.from(bytes), headers: { 'content-type': 'application/octet-stream', 'x-certificate': header } });
}

const REQUEST = 'case.production.request';
const ORDER = 'case.order.produce-document';
const REFUSE = 'case.production.refuse';
const FILE = 'case.production.file';
const IMPEDIMENT = 'case.production.impediment';
const THIRD_SERVICE = 'case.production.record-third-service';
const PAPER = 'case.production.record-paper';
const ORIGINAL = 'case.order.produce-original';
const ANSWER = 'case.original.answer';
const RECEIVE = 'case.original.receive';
const WARN = 'case.order.complete-fee';
const PAY = 'case.fee.complete';
const COUNTER = 'case.fee.record-completion';

const ofDefendant = (s: Setup) => ({ partyId: s.scenario.plaintiffPartyId, holderPartyId: s.scenario.defendantPartyId, documentKind: 'سجل المحاسبة' });
const ofBank = (s: Setup) => ({ partyId: s.scenario.plaintiffPartyId, thirdPartyName: 'بنك مفترض', thirdPartyAddress: 'شارع مفترض، الدار البيضاء', documentKind: 'كشف حساب' });
const request = async (s: Setup, body: Record<string, unknown> = ofDefendant(s)) => (await must(s.plaintiff, s, REQUEST, body)).requestId as string;
const orderDocument = async (s: Setup, days = 10, body?: Record<string, unknown>) => (await must(s.judge, s, ORDER, { requestId: await request(s, body), days })).orderId as string;
const warn = async (s: Setup, amountCents = 25_000, days = 10) => (await must(s.judge, s, WARN, { partyId: s.scenario.plaintiffPartyId, amountCents, reason: 'لم يؤد الرسم عن الفوائد', days })).orderId as string;

const limits = (s: Setup, code: string) => sql<{ status: string; lastDay: string; partyId: string | null }>(`SELECT status::text AS status, "lastDay", "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2 ORDER BY "startsAt", id`, [s.file, code]);
const events = (s: Setup, action: string) => count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = $2`, [s.file, action]);
const told = (user: TestUser, s: Setup, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);
const factsOf = async (s: Setup) => (await caseSnapshot(s.file, clock.now()))?.facts ?? [];
const orders = (s: Setup) => count(`SELECT count(*) FROM "PreparationOrder" WHERE "caseFileId" = $1`, [s.file]);
const readsFile = async (user: TestUser, s: Setup, documentId: string) => (await (await as(user)).get(`/api/v1/cases/${s.file}/documents/${documentId}/file`)).status;
const today = () => moroccoDay(clock.now());
async function daysPass(days: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
  await forgetAppClockCache();
  await clock.refresh();
}
/** Past the last day the platform computed, holidays included: never a fixed number of days. */
async function limitPasses(s: Setup, code: string): Promise<void> {
  const last = (await limits(s, code)).map((l) => l.lastDay).sort().at(-1) ?? today();
  await daysPass(Math.round((Date.parse(last) - Date.parse(today())) / 86_400_000) + 1);
}
async function viewOf(user: TestUser, s: Setup) {
  const subject = await subjectOf(user);
  const snapshot = await caseSnapshot(s.file, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(s.file, subject, snapshot);
  if (!view) throw new Error('no view');
  return { view, ...(await preparationOrdersOf(subject, snapshot, clock.now())) };
}
async function briefOfPlaintiff(s: Setup): Promise<string> {
  const client = await as(s.plaintiff);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: s.scenario.plaintiffPartyId, kind: 'REJOINDER' });
  const draftId = draft.data?.draftId ?? '';
  await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: نلتمس أمر المدعى عليها بالإدلاء بسجل محاسبتها.' });
  await client.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, { query: { name: 'unserved.pdf', title: 'مستند لم يبلغ', nature: 'PHOTOCOPY' }, rawBody: Buffer.from(pdfBytes('unserved')), headers: { 'content-type': 'application/octet-stream' } });
  const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/case.brief.file`, { draftId, secret: SECRET });
  expect(filed.status, describeResponse(filed)).toBe(200);
  return filed.data?.briefId ?? '';
}

beforeAll(async () => {
  loadRuleTables();
  cashier = await createUser({ roles: ['CLERK_CASHIER'], label: 'cashier' });
  await giveSigningSecret(cashier.id, SECRET);
});

// ---------------------------------------------------------------------------

describe('lot 4ح: «طلب الإدلاء بمستند» (art. 122)', () => {
  it('is a party’s, for a document another holds, one holder named', async () => {
    const s = await setup();
    for (const user of [s.judge, s.clerk]) await refused(403, user, s, REQUEST, ofDefendant(s));
    await refused(404, s.scenario.users.otherLawyer, s, REQUEST, ofDefendant(s));
    const base = { partyId: s.scenario.plaintiffPartyId, documentKind: 'عقد' };
    for (const body of [
      base,
      { ...base, holderPartyId: s.scenario.plaintiffPartyId },
      { ...base, holderPartyId: randomUUID() },
      { ...ofDefendant(s), thirdPartyName: 'بنك', thirdPartyAddress: 'عنوان' },
      { ...base, thirdPartyName: 'بنك' },
      { ...ofDefendant(s), documentKind: '  ' },
      { ...ofDefendant(s), unknown: 1 },
    ]) await refused(422, s.plaintiff, s, REQUEST, body);
    // Nor for a party he does not stand for.
    await refused([403, 422], s.defense, s, REQUEST, ofDefendant(s));
    expect(await count(`SELECT count(*) FROM "ProductionRequest" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
  });

  it('is known to the court and its author alone until it is ordered: the holder is not told', async () => {
    const s = await setup();
    await request(s);
    expect(await told(s.judge, s, 'notifications.case.production-requested')).toBe(1);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2`, [s.defense.id, s.file])).toBe(0);
    expect((await viewOf(s.judge, s)).requests).toHaveLength(1);
    expect((await viewOf(s.plaintiff, s)).requests).toHaveLength(1);
    const opponent = await viewOf(s.defense, s);
    expect(opponent.requests).toEqual([]);
    expect(opponent.view.timeline.filter((e) => e.action.includes('production') || (e.detailAction ?? '').includes('production'))).toEqual([]);
  });
});

describe('lot 4ح: «الأمر بالإدلاء بمستند» and its refusal (art. 122)', () => {
  it('is the rapporteur’s alone, signed, on a request of the file, in preparation', async () => {
    const s = await setup();
    await refused(404, s.judge, s, ORDER, { requestId: randomUUID(), days: 10 });
    await refused(403, s.judge, s, REFUSE, { requestId: randomUUID(), reason: 'سبب' });
    const requestId = await request(s);
    const foreign = await setup();
    const other = await request(foreign);
    for (const user of [s.plaintiff, s.defense, s.clerk]) await refused(403, user, s, ORDER, { requestId, days: 10 });
    await refused([403, 404], s.scenario.users.otherRapporteur, s, ORDER, { requestId, days: 10 });
    await refused(404, s.judge, s, ORDER, { requestId: other, days: 10 });
    await refused(422, s.judge, s, ORDER, { requestId, days: 10, secret: 'not-the-secret' });
    for (const days of [0, -1, 1.5, 1000]) await refused(422, s.judge, s, ORDER, { requestId, days });
    await refused(422, s.judge, s, ORDER, { days: 10 });
    await sql(`UPDATE "CaseFile" SET status = 'IN_DELIBERATION' WHERE id = $1`, [s.file]);
    await refused(403, s.judge, s, ORDER, { requestId, days: 10 });
    expect(await orders(s)).toBe(0);
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toEqual([]);
  });

  it('is served on its holder, runs from that service, and decides the request once', async () => {
    const s = await setup();
    const requestId = await request(s);
    const second = await request(s, { ...ofDefendant(s), documentKind: 'عقد الكراء' });
    const data = await must(s.judge, s, ORDER, { requestId, days: 10 });
    const [limit] = await limits(s, 'DOCUMENT_PRODUCTION');
    expect(limit).toMatchObject({ status: 'RUNNING', partyId: s.scenario.defendantPartyId });
    expect((limit?.lastDay ?? '') >= addDays(today(), 10)).toBe(true);
    expect(await told(s.defense, s, 'notifications.case.deposited.production-order')).toBe(1);
    await refused(409, s.judge, s, ORDER, { requestId, days: 10 });
    await refused(409, s.judge, s, REFUSE, { requestId, reason: 'سبب' });
    expect((await viewOf(s.defense, s)).orders).toMatchObject([{ id: data.orderId, kind: 'DOCUMENT', limit: { state: 'RUNNING' } }]);
    await runJobs();
    const copy = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`, [data.documentId]);
    expect(await readsFile(s.defense, s, copy.id)).toBe(200);
    // The other request is refused with its reason, told to its author alone.
    await refused(422, s.judge, s, REFUSE, { requestId: second });
    await must(s.judge, s, REFUSE, { requestId: second, reason: 'لا أثر للمستند في النزاع' });
    expect(await told(s.plaintiff, s, 'notifications.case.production-refused')).toBe(1);
    expect(await told(s.defense, s, 'notifications.case.production-refused')).toBe(0);
    expect((await viewOf(s.plaintiff, s)).requests.find((r) => r.id === second)).toMatchObject({ state: 'REFUSED', refusalReason: 'لا أثر للمستند في النزاع' });
    expect(JSON.stringify((await viewOf(s.defense, s)).view, (_key, v: unknown) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('عقد الكراء');
  });

  it('rests on a request made in a brief only once that brief is served', async () => {
    const s = await setup();
    const briefId = await briefOfPlaintiff(s);
    const body = { briefId, holderPartyId: s.scenario.defendantPartyId, documentKind: 'سجل المحاسبة', days: 10 };
    await refused(409, s.judge, s, ORDER, body);
    await must(s.judge, s, 'case.brief.serve', { briefId, partyIds: [s.scenario.defendantPartyId] });
    // Never against the party that asks.
    await refused(422, s.judge, s, ORDER, { ...body, holderPartyId: s.scenario.plaintiffPartyId });
    await must(s.judge, s, ORDER, body);
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toHaveLength(1);
  });
});

describe('lot 4ح: an order to produce of the rapporteur’s own motion (art. 105)', () => {
  it('names a party of the file, never another than the parties, whom a written request alone reaches (art. 122)', async () => {
    const s = await setup();
    const body = { holderPartyId: s.scenario.defendantPartyId, documentKind: 'سندات التسليم', days: 10 };
    for (const wrong of [
      { thirdPartyName: 'بنك مفترض', thirdPartyAddress: 'عنوان', documentKind: 'كشف حساب', days: 10 },
      { ...body, holderPartyId: randomUUID() },
      { documentKind: 'كشف حساب', days: 10 },
      { ...body, requestId: randomUUID() },
    ]) await refused(422, s.judge, s, ORDER, wrong);
    expect(await orders(s)).toBe(0);
    await must(s.judge, s, ORDER, body);
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toMatchObject([{ status: 'RUNNING', partyId: s.scenario.defendantPartyId }]);
    // It rests on art. 105 alone, and the opponent, who asked for nothing, does not follow its answer.
    const { basis } = await one<{ basis: unknown }>(`SELECT "legalBasis" AS basis FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.preparation-order.given'`, [s.file]);
    expect(JSON.stringify(basis)).toContain('[105]');
    expect((await viewOf(s.plaintiff, s)).orders).toEqual([]);
  });
});

describe('lot 4ح: the document produced, or the impediment stated (arts. 122 and 631)', () => {
  it('is its addressee’s alone, a PDF, once; it meets its own order and no other', async () => {
    const s = await setup();
    const orderId = await orderDocument(s);
    const other = await orderDocument(s, 20, { ...ofDefendant(s), documentKind: 'عقد الكراء' });
    expect((await upload(s.plaintiff, s, FILE, { orderId })).status).toBe(403);
    expect((await upload(s.judge, s, FILE, { orderId })).status).toBe(403);
    expect((await upload(s.defense, s, FILE, { orderId, secret: 'not-the-secret' })).status).toBe(422);
    expect([415, 422]).toContain((await upload(s.defense, s, FILE, { orderId }, new TextEncoder().encode('not a pdf'))).status);
    expect((await upload(s.defense, s, FILE, { orderId, nature: 'SOMETHING' })).status).toBe(422);
    expect((await upload(s.defense, s, FILE, { orderId: randomUUID() })).status).toBe(404);
    expect((await limits(s, 'DOCUMENT_PRODUCTION')).map((l) => l.status)).toEqual(['RUNNING', 'RUNNING']);

    const filed = await upload(s.defense, s, FILE, { orderId });
    expect(filed.status, describeResponse(filed)).toBe(200);
    expect((await limits(s, 'DOCUMENT_PRODUCTION')).map((l) => l.status).sort()).toEqual(['MET', 'RUNNING']);
    expect(await readsFile(s.plaintiff, s, filed.data?.documentId as string)).toBe(200);
    expect(await told(s.judge, s, 'notifications.case.document-produced')).toBe(1);
    expect(await told(s.plaintiff, s, 'notifications.case.document-produced')).toBe(1);
    expect((await upload(s.defense, s, FILE, { orderId })).status).toBe(409);
    const view = await viewOf(s.judge, s);
    expect(view.orders.find((o) => o.id === orderId)).toMatchObject({ state: 'DONE', late: false });
    expect(view.orders.find((o) => o.id === other)).toMatchObject({ state: 'AWAITED' });
  });

  it('states an impediment once, read by the court, its author and the party that asked', async () => {
    const s = await setup();
    const orderId = await orderDocument(s);
    await refused(403, s.plaintiff, s, IMPEDIMENT, { orderId, reason: 'سر مهني' });
    await refused(422, s.defense, s, IMPEDIMENT, { orderId, reason: ' ' });
    await must(s.defense, s, IMPEDIMENT, { orderId, reason: 'المستند مشمول بالسر المهني' });
    await refused([403, 409], s.defense, s, IMPEDIMENT, { orderId, reason: 'مرة ثانية' });
    // The limit runs on: whether the refusal is justified is the court's to say (art. 122).
    expect((await limits(s, 'DOCUMENT_PRODUCTION')).map((l) => l.status)).toEqual(['RUNNING']);
    expect(await told(s.judge, s, 'notifications.case.production-impediment')).toBe(1);
    for (const user of [s.judge, s.plaintiff, s.defense]) expect((await viewOf(user, s)).orders[0]?.answer?.text).toBe('المستند مشمول بالسر المهني');
  });

  it('marks what comes after the limit, and refuses none before the deliberation', async () => {
    const s = await setup();
    const orderId = await orderDocument(s, 2);
    await limitPasses(s, 'DOCUMENT_PRODUCTION');
    expect((await upload(s.defense, s, FILE, { orderId })).status).toBe(200);
    expect((await viewOf(s.judge, s)).orders[0]).toMatchObject({ state: 'DONE', late: true });
    expect((await limits(s, 'DOCUMENT_PRODUCTION')).map((l) => l.status)).not.toContain('MET');
  });
});

describe('lot 4ح: another than the parties (art. 122; س114)', () => {
  it('has no limit before the rapporteur records its service, on a day from the order to now', async () => {
    const s = await setup();
    const orderId = await orderDocument(s, 10, ofBank(s));
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toEqual([]);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
    await daysPass(3);
    for (const user of [s.clerk, s.plaintiff]) await refused(403, user, s, THIRD_SERVICE, { orderId, servedOn: today() });
    for (const servedOn of [addDays(today(), 1), addDays(today(), -4), 'yesterday']) await refused(422, s.judge, s, THIRD_SERVICE, { orderId, servedOn });
    await must(s.judge, s, THIRD_SERVICE, { orderId, servedOn: addDays(today(), -1) });
    const [limit] = await limits(s, 'DOCUMENT_PRODUCTION');
    expect(limit).toMatchObject({ status: 'RUNNING', partyId: null });
    expect((limit?.lastDay ?? '') >= addDays(today(), 9)).toBe(true);
    await refused([403, 409], s.judge, s, THIRD_SERVICE, { orderId, servedOn: today() });
    // No party answers for him: the registry records what he brings.
    expect((await upload(s.defense, s, FILE, { orderId })).status).toBe(403);
    expect((await upload(s.scenario.users.otherCourtClerk, s, PAPER, { orderId, location: 'الخزانة' })).status).toBe(404);
    expect((await upload(s.judge, s, PAPER, { orderId, location: 'الخزانة' })).status).toBe(403);
    expect((await upload(s.clerk, s, PAPER, { orderId })).status).toBe(422);
    const recorded = await upload(s.clerk, s, PAPER, { orderId, location: 'الخزانة 4' });
    expect(recorded.status, describeResponse(recorded)).toBe(200);
    expect((await limits(s, 'DOCUMENT_PRODUCTION')).map((l) => l.status)).toEqual(['MET']);
    const doc = await one<{ channel: string; paperOriginalLocation: string }>(`SELECT channel::text AS channel, "paperOriginalLocation" FROM "Document" WHERE id = $1`, [recorded.data?.documentId]);
    expect(doc).toEqual({ channel: 'PAPER', paperOriginalLocation: 'الخزانة 4' });
  });
});

describe('lot 4ح: «طلب الإدلاء بالأصل» (art. 631)', () => {
  it('names documents one party filed electronically and the file may read', async () => {
    const s = await setup();
    const mine = s.scenario.applicationDocumentId;
    const foreign = await setup();
    const store = (over: Partial<Parameters<typeof storeDocument>[0]>) =>
      storeDocument({ caseFileId: s.file, bytes: pdfBytes(randomUUID()), mediaType: 'application/pdf', docType: 'EXHIBIT', visibility: 'CASE', channel: 'ELECTRONIC', declaredNature: 'PHOTOCOPY', generated: false, depositedByUserId: s.defense.id, depositedByPartyId: s.scenario.defendantPartyId, ...over });
    const theirs = await store({});
    const paper = await store({ channel: 'PAPER' });
    await briefOfPlaintiff(s);
    const unserved = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND "briefId" IS NOT NULL`, [s.file]);
    for (const documentIds of [[], [mine, mine], [mine, theirs.id], [paper.id], [s.scenario.draftDocumentId], [foreign.scenario.applicationDocumentId], [unserved.id], [randomUUID()]]) {
      await refused(422, s.judge, s, ORIGINAL, { documentIds, days: 10 });
    }
    for (const user of [s.plaintiff, s.clerk]) await refused(403, user, s, ORIGINAL, { documentIds: [mine], days: 10 });
    await refused(422, s.judge, s, ORIGINAL, { documentIds: [mine], days: 10, secret: 'not-the-secret' });
    expect(await orders(s)).toBe(0);
  });

  it('is answered by its party with the way it is brought, and met by the registry that receives it', async () => {
    const s = await setup();
    const orderId = (await must(s.judge, s, ORIGINAL, { documentIds: [s.scenario.applicationDocumentId], days: 10 })).orderId as string;
    expect(await limits(s, 'ORIGINAL_PRODUCTION')).toMatchObject([{ status: 'RUNNING', partyId: s.scenario.plaintiffPartyId }]);
    // Asked for already, and not received.
    await refused(409, s.judge, s, ORIGINAL, { documentIds: [s.scenario.applicationDocumentId], days: 10 });
    await refused(403, s.defense, s, ANSWER, { orderId, mode: 'REGISTRY', on: addDays(today(), 2) });
    for (const body of [{ mode: 'REGISTRY' }, { mode: 'REGISTRY', on: addDays(today(), -1) }, { mode: 'UNAVAILABLE' }, { mode: 'FAX', on: today() }]) await refused(422, s.plaintiff, s, ANSWER, { orderId, ...body });
    await must(s.plaintiff, s, ANSWER, { orderId, mode: 'REGISTRY', on: addDays(today(), 2) });
    await refused([403, 409], s.plaintiff, s, ANSWER, { orderId, mode: 'REGISTERED_MAIL', on: addDays(today(), 3) });
    expect((await limits(s, 'ORIGINAL_PRODUCTION')).map((l) => l.status)).toEqual(['RUNNING']);
    expect(await told(s.clerk, s, 'notifications.case.original-answered')).toBe(1);
    // The opponent did not ask for it, and is not shown the exchange.
    expect((await viewOf(s.defense, s)).orders).toEqual([]);

    for (const user of [s.judge, s.plaintiff]) await refused(403, user, s, RECEIVE, { orderId, location: 'الخزانة 2' });
    await refused(404, s.scenario.users.otherCourtClerk, s, RECEIVE, { orderId, location: 'الخزانة 2' });
    await refused(422, s.clerk, s, RECEIVE, { orderId });
    await must(s.clerk, s, RECEIVE, { orderId, location: 'الخزانة 2' });
    expect((await limits(s, 'ORIGINAL_PRODUCTION')).map((l) => l.status)).toEqual(['MET']);
    await refused([403, 409], s.clerk, s, RECEIVE, { orderId, location: 'الخزانة 2' });
    expect(await told(s.judge, s, 'notifications.case.original-received')).toBe(1);
  });
});

describe('lot 4ح: «الإنذار باستكمال الرسم» and its payment (arts. 619 and 628; س116)', () => {
  it('is the rapporteur’s alone, signed, of a sum above zero', async () => {
    const s = await setup('RAPPORTEUR_ASSIGNED');
    const body = { partyId: s.scenario.plaintiffPartyId, amountCents: 25_000, reason: 'سبب', days: 10 };
    for (const user of [s.plaintiff, s.clerk, cashier]) await refused(403, user, s, WARN, body);
    for (const wrong of [{ amountCents: 0 }, { amountCents: -5 }, { amountCents: 10.5 }, { partyId: randomUUID() }, { reason: '' }, { days: 0 }, { secret: 'not-the-secret' }]) await refused(422, s.judge, s, WARN, { ...body, ...wrong });
    expect(await orders(s)).toBe(0);
    await must(s.judge, s, WARN, body);
    expect(await limits(s, 'FEE_COMPLETION')).toHaveLength(1);
  });

  it('is paid by the party warned alone, the sum of the warning, once; a failed payment books nothing', async () => {
    const s = await setup();
    const orderId = await warn(s);
    const booked = () => count(`SELECT count(*) FROM "TreasuryEntry" WHERE "caseFileId" = $1 AND purpose = 'COURT_FEE_COMPLETION'`, [s.file]);
    await refused(403, s.defense, s, PAY, { orderId, outcome: 'SUCCEEDED' });
    await refused(422, s.plaintiff, s, PAY, { orderId, outcome: 'SUCCEEDED', amountCents: 1 });
    for (const outcome of ['FAILED', 'CANCELLED']) await refused(402, s.plaintiff, s, PAY, { orderId, outcome });
    expect(await booked()).toBe(0);
    expect(await events(s, 'case.fee.completion-failed')).toBe(2);
    expect((await limits(s, 'FEE_COMPLETION')).map((l) => l.status)).toEqual(['RUNNING']);
    await must(s.plaintiff, s, PAY, { orderId, outcome: 'SUCCEEDED' });
    const payment = await one<{ amountCents: string; status: string }>(`SELECT "amountCents"::text AS "amountCents", status::text AS status FROM "Payment" WHERE "caseFileId" = $1 AND purpose = 'COURT_FEE_COMPLETION'`, [s.file]);
    expect(payment).toEqual({ amountCents: '25000', status: 'SUCCEEDED' });
    expect(await booked()).toBe(1);
    expect((await limits(s, 'FEE_COMPLETION')).map((l) => l.status)).toEqual(['MET']);
    await refused([403, 409], s.plaintiff, s, PAY, { orderId, outcome: 'SUCCEEDED' });
    expect(await booked()).toBe(1);
  });

  it('is recorded at the counter by the cashier, by a receipt used once, on the day it was paid', async () => {
    const s = await setup();
    const orderId = await warn(s, 25_000, 3);
    const receiptReference = `R-${randomUUID().slice(0, 8)}`;
    for (const user of [s.clerk, s.judge, s.plaintiff]) await refused(403, user, s, COUNTER, { orderId, receiptReference, paidOn: today() });
    for (const paidOn of [addDays(today(), 1), addDays(today(), -1)]) await refused(422, cashier, s, COUNTER, { orderId, receiptReference, paidOn });
    const paidOn = today();
    await limitPasses(s, 'FEE_COMPLETION');
    // Recorded after the limit, paid within it: not late.
    await must(cashier, s, COUNTER, { orderId, receiptReference, paidOn });
    expect((await viewOf(s.judge, s)).orders[0]).toMatchObject({ state: 'DONE', late: false });
    const again = await warn(s, 10_000, 3);
    await refused(409, cashier, s, COUNTER, { orderId: again, receiptReference, paidOn: today() });
    await limitPasses(s, 'FEE_COMPLETION');
    // Paid after it: accepted, marked (س116).
    await must(s.plaintiff, s, PAY, { orderId: again, outcome: 'SUCCEEDED' });
    expect((await viewOf(s.judge, s)).orders.find((o) => o.id === again)).toMatchObject({ state: 'DONE', late: true });
  });
});

describe('lot 4ح: what the database and the lists keep', () => {
  it('shows a party the limits of its own orders alone', async () => {
    const s = await setup();
    await orderDocument(s);
    await orderDocument(s, 10, ofBank(s));
    await warn(s);
    const listed = async (user: TestUser) =>
      (await getDb().timeLimit.findMany({ where: { AND: [{ caseFileId: s.file }, await limitsReadable(await subjectOf(user))] }, select: { ruleCode: true } })).map((l) => l.ruleCode).sort();
    expect(await listed(s.defense)).toEqual(['DOCUMENT_PRODUCTION']);
    expect(await listed(s.plaintiff)).toEqual(['FEE_COMPLETION']);
    expect(await listed(s.judge)).toEqual(['DOCUMENT_PRODUCTION', 'FEE_COMPLETION']);
    expect((await viewOf(s.plaintiff, s)).view.deadlines.map((d) => d.ruleCode)).toEqual(['FEE_COMPLETION']);
  });

  it('writes each step of an order once, and erases none', async () => {
    const s = await setup();
    const orderId = await orderDocument(s);
    await expect(sql(`UPDATE "PreparationOrder" SET days = 99 WHERE id = $1`, [orderId])).rejects.toThrow();
    await expect(sql(`DELETE FROM "PreparationOrder" WHERE id = $1`, [orderId])).rejects.toThrow();
    expect((await upload(s.defense, s, FILE, { orderId })).status).toBe(200);
    await expect(sql(`UPDATE "PreparationOrder" SET "completedAt" = NULL WHERE id = $1`, [orderId])).rejects.toThrow();
    await expect(sql(`UPDATE "ProductionRequest" SET "documentKind" = 'آخر' WHERE "caseFileId" = $1`, [s.file])).rejects.toThrow();
  });
});

describe('lot 4ح: the independent review (docs/security/phase-4-review.md, R4H-1 to R4H-6)', () => {
  const AGAIN = 'case.preparation-order.serve-again';
  /** The defendant without counsel: served by an envelope, never in an account. */
  const withoutCounsel = (s: Setup) => sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [s.scenario.defendantPartyId]);
  const withCounsel = (s: Setup) => sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt", "accountServiceConsentAt") VALUES (gen_random_uuid(), $1, $2, now(), now())`, [s.scenario.defendantPartyId, s.defense.id]);
  const serviceFails = (s: Setup) => sql(`UPDATE "Envelope" SET status = 'FAILED_MOVED', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND status = 'READY'`, [s.file]);

  it('R4H-1: an order whose service failed is served again as it is, by the rapporteur alone, and one limit runs', async () => {
    const s = await setup();
    await withoutCounsel(s);
    const orderId = await orderDocument(s);
    await refused(403, s.judge, s, AGAIN, { orderId });
    await serviceFails(s);
    expect(await factsOf(s)).toContain('PREPARATION_SERVICE_FAILED');
    expect((await viewOf(s.judge, s)).orders[0]).toMatchObject({ serviceFailed: true });
    const foreign = await setup();
    const other = await orderDocument(foreign);
    for (const user of [s.plaintiff, s.clerk]) await refused(403, user, s, AGAIN, { orderId });
    await refused(404, s.judge, s, AGAIN, { orderId: other });
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toEqual([]);
    await withCounsel(s);
    await must(s.judge, s, AGAIN, { orderId });
    expect(await limits(s, 'DOCUMENT_PRODUCTION')).toMatchObject([{ status: 'RUNNING', partyId: s.scenario.defendantPartyId }]);
    expect(await factsOf(s)).not.toContain('PREPARATION_SERVICE_FAILED');
    await refused(403, s.judge, s, AGAIN, { orderId });
    expect(await orders(s)).toBe(1);
  });

  it('R4H-1: another warning of a party takes the place of the one before: one sum is owed, once', async () => {
    const s = await setup();
    const first = await warn(s, 25_000);
    const second = await warn(s, 30_000);
    expect((await limits(s, 'FEE_COMPLETION')).map((l) => l.status).sort()).toEqual(['CLOSED', 'RUNNING']);
    await refused(409, s.plaintiff, s, PAY, { orderId: first, outcome: 'SUCCEEDED' });
    await refused(409, cashier, s, COUNTER, { orderId: first, receiptReference: 'OLD-1', paidOn: today() });
    await must(s.plaintiff, s, PAY, { orderId: second, outcome: 'SUCCEEDED' });
    expect(await count(`SELECT count(*) FROM "TreasuryEntry" WHERE "caseFileId" = $1`, [s.file])).toBe(1);
    expect(await factsOf(s)).not.toContain('FEE_AWAITED');
    expect((await viewOf(s.judge, s)).orders.map((o) => o.state)).toEqual(['SUPERSEDED', 'DONE']);
  });

  it('R4H-1: a warning replaced while on its way serves nothing more', async () => {
    const s = await setup();
    await withoutCounsel(s);
    const body = { partyId: s.scenario.defendantPartyId, amountCents: 25_000, reason: 'سبب', days: 10 };
    await must(s.judge, s, WARN, body);
    await must(s.judge, s, WARN, body);
    await sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND status = 'READY'`, [s.file]);
    await must(s.judge, s, WARN, body);
    const envelopes = await sql<{ status: string; ended: boolean }>(`SELECT status::text AS status, "supersededAt" IS NOT NULL AS ended FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY "createdAt"`, [s.file]);
    expect(envelopes).toEqual([{ status: 'SUPERSEDED', ended: false }, { status: 'DISPATCHED', ended: true }, { status: 'READY', ended: false }]);
  });

  it('R4H-2: an order, its service and what paid it are the court’s and its party’s, everywhere on the file', async () => {
    const s = await setup();
    const warned = await must(s.judge, s, WARN, { partyId: s.scenario.plaintiffPartyId, amountCents: 25_000, reason: 'سبب', days: 10 });
    const third = await must(s.judge, s, ORDER, { requestId: await request(s, ofBank(s)), days: 10 });
    await must(s.plaintiff, s, PAY, { orderId: warned.orderId, outcome: 'SUCCEEDED' });
    while ((await runJobs()) > 0); // the queue of the whole file, not its first batches
    const copies = await sql<{ id: string }>(`SELECT id FROM "Document" WHERE "attestsDocumentId" = ANY($1::uuid[]) AND "docType" = 'ORDER_COPY'`, [[warned.documentId, third.documentId]]);
    expect(copies).toHaveLength(2);
    for (const id of [warned.documentId as string, third.documentId as string, ...copies.map((c) => c.id)]) {
      expect(await readsFile(s.defense, s, id), id).toBe(404);
      expect(await readsFile(s.plaintiff, s, id), id).toBe(200);
      expect(await readsFile(s.judge, s, id), id).toBe(200);
    }
    const opponent = await viewOf(s.defense, s);
    expect(opponent.orders).toEqual([]);
    expect(opponent.view.timeline.filter((e) => /preparation-order|case\.fee|complete-fee/.test(`${e.action} ${e.detailAction ?? ''}`))).toEqual([]);
    expect(opponent.view.services.filter((e) => e.purpose === 'FEE_WARNING')).toEqual([]);
    expect(opponent.view.payments.payments).toEqual([]);
    expect(opponent.view.payments.treasury).toEqual([]);
    const own = await viewOf(s.plaintiff, s);
    expect(own.view.services.map((e) => e.purpose)).toContain('FEE_WARNING');
    expect(own.view.payments.payments).toHaveLength(1);
    expect(own.orders.map((o) => o.copyDocumentId === null)).toEqual([false, false]);
  }, 90_000); // it prints every order of the file before it, a second or more each on a busy machine

  it('R4H-3: a fee paid in time meets its limit whenever the cashier records it, in deliberation too', async () => {
    const s = await setup();
    const orderId = await warn(s, 25_000, 1);
    const paidOn = today();
    await limitPasses(s, 'FEE_COMPLETION');
    await sql(`UPDATE "TimeLimit" SET status = 'ELAPSED' WHERE "caseFileId" = $1`, [s.file]);
    await sql(`UPDATE "CaseFile" SET status = 'IN_DELIBERATION' WHERE id = $1`, [s.file]);
    await must(cashier, s, COUNTER, { orderId, receiptReference: `T-${randomUUID().slice(0, 8)}`, paidOn });
    expect((await limits(s, 'FEE_COMPLETION')).map((l) => l.status)).toEqual(['MET']);
    const late = await setup();
    const lateOrder = await warn(late, 25_000, 1);
    await limitPasses(late, 'FEE_COMPLETION');
    await must(cashier, late, COUNTER, { orderId: lateOrder, receiptReference: `T-${randomUUID().slice(0, 8)}`, paidOn: today() });
    expect((await limits(late, 'FEE_COMPLETION')).map((l) => l.status)).not.toContain('MET');
  });

  it('R4H-4: what met an order leaves its party a receipt: its moment, and the reference or the hash', async () => {
    const s = await setup();
    const orderId = await orderDocument(s);
    expect((await upload(s.defense, s, FILE, { orderId })).status).toBe(200);
    const stored = await one<{ sha256: string; at: Date }>(`SELECT sha256, "depositedAt" AS at FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'PRODUCED_DOCUMENT'`, [s.file]);
    expect((await viewOf(s.defense, s)).orders[0]?.receipt).toEqual({ at: stored.at, operationRef: null, sha256: stored.sha256 });
    // The party that asked follows the answer, not the receipt of another.
    expect((await viewOf(s.plaintiff, s)).orders[0]?.receipt).toBeNull();
    const paid = await must(s.plaintiff, s, PAY, { orderId: await warn(s), outcome: 'SUCCEEDED' });
    expect((await viewOf(s.plaintiff, s)).orders.find((o) => o.kind === 'FEE')?.receipt).toMatchObject({ operationRef: paid.operationRef });
  });

  it('R4H-5 and R4H-6: a request is refused once the case is ready too; an original is not promised beyond ninety days', async () => {
    const s = await setup();
    const requestId = await request(s);
    const orderId = (await must(s.judge, s, ORIGINAL, { documentIds: [s.scenario.applicationDocumentId], days: 10 })).orderId as string;
    for (const on of ['9999-12-31', addDays(today(), 91)]) await refused(422, s.plaintiff, s, ANSWER, { orderId, mode: 'REGISTRY', on });
    await sql(`UPDATE "CaseFile" SET status = 'READY' WHERE id = $1`, [s.file]);
    await refused(403, s.judge, s, ORDER, { requestId, days: 10 });
    await must(s.judge, s, REFUSE, { requestId, reason: 'اعتبرت القضية جاهزة' });
    expect(await factsOf(s)).not.toContain('PRODUCTION_REQUESTED');
  });
});
