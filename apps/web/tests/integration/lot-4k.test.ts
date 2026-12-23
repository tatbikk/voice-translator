// Phase 4, lot 4ك, written before the code: the tools of the spaces (docs/phases/phase-4.md, «الشطر 4ك»; arts. 102, 105, 119, 602
// and 621; س67, س124, س125, س127).
//   - «ملاحظاتي الخاصة»: read and written by the judge who wrote them, by nobody else, and found nowhere else;
//   - «أمر بصيغة القاضي»: signed, without effect on the file, executed by the office it names;
//   - «تنزيل الملف»: what the requester reads of the file, document by document, and nothing that tells of the rest;
//   - «تقويم الآجال» and its reminder: the limits he may read, told once to whoever stands for their party;
//   - the calculator writes nothing and refuses what is out of bounds; legal aid is told to its beneficiary alone.
import { randomUUID } from 'node:crypto';
import { addDays, moroccoDay, startOfMoroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { archiveOf } from '@/server/archive/download';
import { reprintMissingBriefReceipts } from '@/server/briefs/receipt-print';
import { legalAidOf } from '@/server/cases/legal-aid';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { deadlineCalendar } from '@/server/deadlines/calendar';
import { runDeadlineReminders } from '@/server/deadlines/reminders';
import { storeDocument } from '@/server/documents/service';
import { documentStore } from '@/server/documents/store';
import { receiptsOf } from '@/server/filings/receipts';
import { judgeNotesOf } from '@/server/notes/judge-notes';
import { writtenOrdersOf } from '@/server/orders/written';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createOrganization, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { capturedLogs } from '../helpers/log-capture';
import { propsNamed, renderPage } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import { readZip, type ZipEntry } from '../helpers/zip';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

useFreshDatabase();
/** A signing secret nobody set. */
const WRONG = 'not the secret';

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
const expectIs = (res: ApiResponse, status: number | number[], what = '') => { expect([status].flat(), `${what} ${describeResponse(res)}`).toContain(res.status); };

interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
  readonly member: TestUser;
  readonly plaintiff: TestUser;
  readonly defense: TestUser;
  readonly registry: TestUser;
  readonly office: TestUser;
}
let officeClerk: TestUser;
let president: TestUser;

async function setup(status = 'IN_PREPARATION'): Promise<Setup> {
  const scenario = await caseScenario({ status });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [scenario.caseFileId, new Date(clock.now().getTime() - 20 * 86_400_000)]);
  const { users } = scenario;
  for (const user of [users.rapporteur, users.plaintiffLawyer, users.defenseLawyer, users.registrationClerk, users.hearingClerk]) await giveSigningSecret(user.id, SECRET);
  return { scenario, file: scenario.caseFileId, judge: users.rapporteur, member: users.panelMember, plaintiff: users.plaintiffLawyer, defense: users.defenseLawyer, registry: users.registrationClerk, office: officeClerk };
}
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null; organizationId: string | null }>(`SELECT role::text AS role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: r.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
const snapshotOf = async (s: Setup) => {
  const snapshot = await caseSnapshot(s.file, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  return snapshot;
};
const context = () => ({ mode: 'demo' as const, demoToolsEnabled: false, now: clock.now() });
const act = async (user: TestUser, s: Setup, code: string, body: Record<string, unknown>) => (await as(user)).post<Record<string, unknown>>(`/api/v1/cases/${s.file}/actions/${code}`, body);
const events = (s: Setup, action: string) => count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = $2`, [s.file, action]);
const told = (user: TestUser, s: Setup, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);

/** Another account of its own party, served in it. */
async function litigantOf(s: Setup, partyId: string, accepted = true): Promise<TestUser> {
  const user = await createUser({ roles: ['LITIGANT'], label: 'litigant-4k' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2, "eServiceAcceptedAt" = CASE WHEN $3 THEN now() END WHERE id = $1`, [partyId, user.id, accepted]);
  return user;
}

async function limitOf(s: Setup, code: string, partyId: string | null, lastDay: string): Promise<string> {
  const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY "validFrom" DESC LIMIT 1`);
  const rows = await sql<{ id: string }>(
    `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", electronic, status, computation)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, now() - interval '3 days', $5, $6, true, 'RUNNING', $7::jsonb) RETURNING id`,
    [s.file, code, ruleSet.id, partyId, startOfMoroccoDay(addDays(lastDay, 1)), lastDay, JSON.stringify({ trigger: new Date().toISOString(), fixedDate: null, steps: [{ kind: 'START', day: addDays(lastDay, -10) }, { kind: 'FIXED_BY_JUDGE', day: lastDay }], articles: [6, 602], ruleVersion: 'test', uncertainties: [] })],
  );
  return rows[0]?.id ?? '';
}

beforeAll(async () => {
  loadRuleTables();
  officeClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'court-president' });
  await giveSigningSecret(officeClerk.id, SECRET);
}, 120_000);

// ---------------------------------------------------------------------------
describe('lot 4ك: «ملاحظاتي الخاصة» (س67)', () => {
  const NOTE = 'رأي أولي في الدفع، لا يطلع عليه غيري 4K-PRIVATE';
  const write = async (user: TestUser, s: Setup, text: string, revision = 0) => (await as(user)).post<{ revision: number }>(`/api/v1/cases/${s.file}/judge-notes`, { text, revision });
  const read = async (user: TestUser, s: Setup) => judgeNotesOf(await subjectOf(user), await snapshotOf(s), context());

  it('each judge reads his own notes and nobody else’s; whoever is no judge of the file meets nothing', async () => {
    const s = await setup();
    expectIs(await write(s.judge, s, NOTE), 200);
    expect((await read(s.judge, s))?.text).toBe(NOTE);
    // A judge of the panel has a space of his own, empty.
    expect(await read(s.member, s)).toMatchObject({ text: '', revision: 0 });
    expectIs(await write(s.member, s, 'ملاحظة عضو الهيئة'), 200);
    expect((await read(s.judge, s))?.text).toBe(NOTE);
    const { users } = s.scenario;
    for (const user of [users.otherRapporteur, president, s.registry, users.hearingClerk, s.plaintiff, s.defense, users.admin, users.validator, users.prosecutor]) {
      expect(await read(user, s), user.email).toBeNull();
      expectIs(await write(user, s, 'دخيل'), 404, user.email);
    }
    expect(await count(`SELECT count(*) FROM "JudgeNote" WHERE "caseFileId" = $1`, [s.file])).toBe(2);
  });

  it('are bound to their judge, their file and their last writing; a row that does not open says so, and the page of the file stands (R4K-5)', async () => {
    const s = await setup();
    expectIs(await write(s.judge, s, NOTE), 200);
    const [first] = await sql<{ id: string; ciphertext: Buffer; iv: Buffer; tag: Buffer }>(`SELECT id, ciphertext, iv, tag FROM "JudgeNote" WHERE "caseFileId" = $1`, [s.file]);
    if (!first) throw new Error('no notes');
    await expect(sql(`UPDATE "JudgeNote" SET "judgeUserId" = $2 WHERE id = $1`, [first.id, s.member.id])).rejects.toThrow(/JudgeNote_guard/);
    await expect(sql(`UPDATE "JudgeNote" SET "caseFileId" = $2 WHERE id = $1`, [first.id, (await setup()).file])).rejects.toThrow(/JudgeNote_guard/);
    expectIs(await write(s.judge, s, 'رأي نهائي', 1), 200);
    // The first writing put back over the second is not taken for it.
    await sql(`UPDATE "JudgeNote" SET ciphertext = $2, iv = $3, tag = $4, revision = 3 WHERE id = $1`, [first.id, first.ciphertext, first.iv, first.tag]);
    expect(await read(s.judge, s)).toMatchObject({ text: '', revision: 3, unreadable: true });
    const page = await renderPage(() => import('@/app/(app)/cases/[caseId]/page'), await as(s.judge), `/cases/${s.file}`, { caseId: s.file });
    expect(page.kind).toBe('rendered');
  });

  it('are kept from the rapporteur replaced and from the one who takes his place', async () => {
    const s = await setup();
    expectIs(await write(s.judge, s, NOTE), 200);
    const next = s.scenario.users.otherRapporteur;
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2, "panelId" = NULL WHERE id = $1`, [s.file, next.id]);
    expect(await read(s.judge, s)).toBeNull();
    expectIs(await write(s.judge, s, 'بعد خروج الملف', 1), 404);
    expect(await read(next, s)).toMatchObject({ text: '', revision: 0 });
  });

  it('leave no word in the database, in an event, in the log nor on the file’s page of another', async () => {
    const s = await setup();
    expectIs(await write(s.judge, s, NOTE), 200);
    const stored = await sql<{ row: string }>(`SELECT row_to_json(n)::text AS row FROM "JudgeNote" n WHERE "caseFileId" = $1`, [s.file]);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.row).not.toContain('4K-PRIVATE');
    expect(stored[0]?.row).not.toContain(Buffer.from(NOTE, 'utf8').toString('hex'));
    const logged = await sql<{ details: string }>(`SELECT details::text AS details FROM "Event" WHERE "caseFileId" = $1`, [s.file]);
    expect(logged.map((e) => e.details).join()).not.toContain('4K-PRIVATE');
    expect(await events(s, 'case.judge-notes.saved')).toBe(1);
    expect(capturedLogs()).not.toContain('4K-PRIVATE');
    // Nor does the timeline of the court's side tell that a judge keeps notes.
    const view = await caseView(s.file, await subjectOf(s.registry), await snapshotOf(s));
    expect(view?.timeline.map((e) => e.action)).not.toContain('case.judge-notes.saved');
    expect(JSON.stringify(view, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain('4K-PRIVATE');
  });

  it('a row copied to another judge or to another file does not open', async () => {
    const s = await setup();
    const other = await setup();
    expectIs(await write(s.judge, s, NOTE), 200);
    const copy = (file: string, judge: TestUser) =>
      sql(`INSERT INTO "JudgeNote" (id, "caseFileId", "judgeUserId", ciphertext, iv, tag, "keyVersion", revision, "updatedAt") SELECT gen_random_uuid(), $2, $3, ciphertext, iv, tag, "keyVersion", revision, now() FROM "JudgeNote" WHERE "caseFileId" = $1 AND "judgeUserId" = $4`, [s.file, file, judge.id, s.judge.id]);
    await copy(s.file, s.member);
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [other.file, s.judge.id]);
    await copy(other.file, s.judge);
    expect(await read(s.member, s)).toMatchObject({ text: '', unreadable: true });
    expect(await read(s.judge, other)).toMatchObject({ text: '', unreadable: true });
  });

  it('are not overwritten from an older page, and are emptied by their judge', async () => {
    const s = await setup();
    const first = await write(s.judge, s, 'النسخة الأولى');
    expect(first.data?.revision).toBe(1);
    expectIs(await write(s.judge, s, 'من نافذة قديمة', 0), 409);
    expectIs(await write(s.judge, s, 'النسخة الثانية', 1), 200);
    expect((await read(s.judge, s))?.text).toBe('النسخة الثانية');
    expectIs(await write(s.judge, s, '', 2), 200);
    expect((await read(s.judge, s))?.text).toBe('');
    expectIs(await write(s.judge, s, 'ا'.repeat(20_001), 3), 422);
    expectIs((await (await as(s.judge)).post(`/api/v1/cases/${s.file}/judge-notes`, { text: 'x', revision: 3, judgeUserId: s.member.id })), 422);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ك: «أمر بصيغة القاضي» (art. 105; س124)', () => {
  const ORDER = 'case.order.written';
  const RECORD = 'case.order.record-execution';
  const body = (extra: Record<string, unknown> = {}) => ({ template: 'BLANK', text: 'نأمر بإعادة تبليغ المذكرة إلى الطرف في محل عمله.', office: 'CLERK_NOTIFICATION', openToParties: false, secret: SECRET, ...extra });
  const order = async (s: Setup, extra: Record<string, unknown> = {}) => {
    const res = await act(s.judge, s, ORDER, body(extra));
    expectIs(res, 200, 'order');
    return res.data as { orderId: string; documentId: string };
  };
  const ordersOf = async (user: TestUser, s: Setup) => writtenOrdersOf(await subjectOf(user), await snapshotOf(s));
  const today = () => moroccoDay(clock.now());

  it('is refused to whoever is not the rapporteur, without his secret, or without a text, an office or a party of the file', async () => {
    const s = await setup();
    const other = await setup();
    for (const user of [s.registry, s.office, s.plaintiff, president]) expectIs(await act(user, s, ORDER, body()), 403, user.email);
    expectIs(await act(s.scenario.users.otherRapporteur, s, ORDER, body()), 404);
    expectIs(await act(s.judge, s, ORDER, body({ secret: WRONG })), 422);
    for (const extra of [{ text: '   ' }, { text: 'ا'.repeat(5_001) }, { office: 'CHIEF_CLERK' }, { office: 'LAWYER' }, { template: 'UNKNOWN' }, { nextStatus: 'READY' }]) expectIs(await act(s.judge, s, ORDER, body(extra)), 422, JSON.stringify(extra).slice(0, 60));
    expectIs(await act(s.judge, s, ORDER, body({ partyId: other.scenario.plaintiffPartyId })), 404);
    expect(await count(`SELECT count(*) FROM "WrittenOrder" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
    expect(await events(s, 'case.written-order.given')).toBe(0);
  });

  it('opens no limit, moves nothing, serves nobody; its office is told', async () => {
    const s = await setup();
    const before = await one<{ status: string; facts: string[] }>(`SELECT status::text AS status, facts FROM "CaseFile" WHERE id = $1`, [s.file]);
    await order(s, { partyId: s.scenario.defendantPartyId });
    expect(await one(`SELECT status::text AS status, facts FROM "CaseFile" WHERE id = $1`, [s.file])).toEqual(before);
    for (const table of ['TimeLimit', 'Envelope']) expect(await count(`SELECT count(*) FROM "${table}" WHERE "caseFileId" = $1`, [s.file]), table).toBe(0);
    expect(await told(s.office, s, 'notifications.case.written-order')).toBe(1);
    expect(await told(s.registry, s, 'notifications.case.written-order')).toBe(0);
    expect(await told(s.defense, s, 'notifications.case.written-order-opened')).toBe(0);
  });

  it('is the court’s side’s alone, document, list and timeline, unless the judge opens it to the parties', async () => {
    const s = await setup();
    const kept = await order(s);
    const opened = await order(s, { openToParties: true });
    await runJobs();
    const copies = await sql<{ id: string; of: string }>(`SELECT id, "attestsDocumentId" AS of FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER_COPY'`, [s.file]);
    expect(copies).toHaveLength(2);
    const reads = async (user: TestUser, id: string) => (await (await as(user)).get(`/api/v1/cases/${s.file}/documents/${id}/file`)).status;
    for (const c of copies) {
      expect(await reads(s.registry, c.id)).toBe(200);
      expect(await reads(s.defense, c.id)).toBe(c.of === opened.documentId ? 200 : 404);
    }
    expect((await ordersOf(s.registry, s)).map((o) => o.id).sort()).toEqual([kept.orderId, opened.orderId].sort());
    expect((await ordersOf(s.defense, s)).map((o) => o.id)).toEqual([opened.orderId]);
    expect(await told(s.defense, s, 'notifications.case.written-order-opened')).toBe(1);
    const view = await caseView(s.file, await subjectOf(s.defense), await snapshotOf(s));
    expect(view?.timeline.filter((e) => e.action === 'case.written-order.given')).toHaveLength(1);
    // The act's own line names no document: it would tell of the order kept from him.
    expect(view?.timeline.filter((e) => e.detailAction === ORDER)).toEqual([]);
  });

  it('is executed by the office it names, once, between its day and today', async () => {
    const s = await setup();
    const { orderId } = await order(s);
    const done = { orderId, outcome: 'EXECUTED', on: today(), note: 'بلغ في محل العمل', secret: SECRET };
    for (const user of [s.registry, s.scenario.users.hearingClerk, s.plaintiff, s.judge]) expectIs(await act(user, s, RECORD, done), 403, user.email);
    expectIs(await act(s.office, s, RECORD, { ...done, on: addDays(today(), 1) }), 422);
    expectIs(await act(s.office, s, RECORD, { ...done, on: addDays(today(), -1) }), 422);
    expectIs(await act(s.office, s, RECORD, { ...done, note: '' }), 422);
    expectIs(await act(s.office, s, RECORD, { ...done, orderId: randomUUID() }), 404);
    expectIs(await act(s.office, s, RECORD, { ...done, secret: WRONG }), 422);
    expectIs(await act(s.office, s, RECORD, done), 200);
    expectIs(await act(s.office, s, RECORD, done), [403, 409], 'twice');
    expect(await told(s.judge, s, 'notifications.case.written-order-executed')).toBe(1);
    expect((await ordersOf(s.judge, s))[0]).toMatchObject({ id: orderId, state: 'EXECUTED', executedOn: today() });
  });

  it('an order of one office does not open the other’s, nor one of another file', async () => {
    const s = await setup();
    const other = await setup();
    const mine = await order(s);
    await order(s, { office: 'CLERK_REGISTRATION' });
    await order(other);
    const done = { orderId: mine.orderId, outcome: 'IMPOSSIBLE', on: today(), note: 'تعذر', secret: SECRET };
    // The registry holds an order of its own on the file: the act is its, this order is not.
    expectIs(await act(s.registry, s, RECORD, done), 404);
    expectIs(await act(s.office, other, RECORD, done), 404);
    expectIs(await act(s.office, s, RECORD, done), 200);
    expect((await ordersOf(s.judge, s)).find((o) => o.id === mine.orderId)).toMatchObject({ state: 'IMPOSSIBLE' });
  });

  it('not to serve a brief is never opened to the parties, whom it would tell of the brief (R4K-8; س74)', async () => {
    const s = await setup();
    const body = { template: 'KEEP_BRIEF', text: 'نأمر بعدم تبليغ المذكرة', office: 'CLERK_NOTIFICATION', secret: SECRET };
    expectIs(await act(s.judge, s, 'case.order.written', { ...body, openToParties: true }), 422);
    expectIs(await act(s.judge, s, 'case.order.written', { ...body, openToParties: false }), 200);
  });

  it('an order still awaited when the judgment is given is recorded after it (R4K-9)', async () => {
    const s = await setup();
    const { orderId } = await order(s);
    await sql(`UPDATE "CaseFile" SET status = 'JUDGMENT_ISSUED' WHERE id = $1`, [s.file]);
    expectIs(await act(s.office, s, RECORD, { orderId, outcome: 'IMPOSSIBLE', on: today(), note: 'صدر الحكم قبل التنفيذ', secret: SECRET }), 200);
  });

  it('a written order and its execution are written once in the database', async () => {
    const s = await setup();
    const { orderId } = await order(s);
    await expect(sql(`UPDATE "WrittenOrder" SET text = 'غير' WHERE id = $1`, [orderId])).rejects.toThrow();
    await expect(sql(`DELETE FROM "WrittenOrder" WHERE id = $1`, [orderId])).rejects.toThrow();
    expectIs(await act(s.office, s, RECORD, { orderId, outcome: 'EXECUTED', on: today(), note: 'تم', secret: SECRET }), 200);
    await expect(sql(`UPDATE "WrittenOrder" SET "executionNote" = 'غير' WHERE id = $1`, [orderId])).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ك: «تنزيل الملف» (arts. 102 and 621)', () => {
  const download = async (user: TestUser, s: Setup) => (await as(user)).get(`/api/v1/cases/${s.file}/archive`);
  const text = (entries: readonly ZipEntry[]) => entries.map((e) => `${e.name}\n${new TextDecoder().decode(e.bytes)}`).join('\n');
  const of = async (user: TestUser, s: Setup) => {
    const res = await download(user, s);
    expectIs(res, 200, 'archive');
    return { res, entries: readZip(res.bytes) };
  };
  const doc = (s: Setup, marker: string, extra: Partial<Parameters<typeof storeDocument>[0]> = {}) =>
    storeDocument({ caseFileId: s.file, bytes: pdfBytes(marker), mediaType: 'application/pdf', docType: 'EXHIBIT', title: marker, visibility: 'CASE', channel: 'ELECTRONIC', declaredNature: 'PHOTOCOPY', generated: false, depositedByUserId: s.plaintiff.id, depositedByPartyId: s.scenario.plaintiffPartyId, ...extra });
  async function briefOf(s: Setup, marker: string): Promise<string> {
    const client = await as(s.plaintiff);
    const draftId = (await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: s.scenario.plaintiffPartyId, kind: 'REJOINDER' })).data?.draftId ?? '';
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: `أولا: ${marker}` });
    const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/case.brief.file`, { draftId, secret: SECRET });
    expectIs(filed, 200, 'brief');
    return filed.data?.briefId ?? '';
  }

  it('is refused to whoever is not a party nor represents one', async () => {
    const s = await setup();
    const { users } = s.scenario;
    for (const user of [users.otherLawyer, s.judge, s.member, s.registry, president, users.prosecutor, users.admin, users.validator, users.expert, users.bailiff]) expectIs(await download(user, s), 404, user.email);
    const firm = await createOrganization('LAW_FIRM');
    const assistant = await createUser({ roles: [{ role: 'LAWYER_ASSISTANT', organizationId: firm }], label: 'archive-assistant' });
    await sql(`UPDATE "RoleAssignment" SET "organizationId" = $2 WHERE id = $1`, [s.plaintiff.roleAssignmentId, firm]);
    await sql(`INSERT INTO "AssistantDelegation" (id, "organizationId", "lawyerAssignmentId", "lawyerUserId", "assistantAssignmentId", "assistantUserId", "grantedAt") VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [firm, s.plaintiff.roleAssignmentId, s.plaintiff.id, assistant.roleAssignmentId, assistant.id]);
    expect((await (await as(assistant)).get(`/api/v1/cases/${s.file}/available-actions`)).status).toBe(200);
    expectIs(await download(assistant, s), 404, 'assistant');
    expect(await events(s, 'case.file.downloaded')).toBe(0);
  });

  it('holds what the requester reads, and no document, name nor number of what he does not', async () => {
    const s = await setup();
    await doc(s, 'مستند مفتوح 4K-OPEN');
    const hidden = [
      await doc(s, 'استدعاء المدعي 4K-ADDRESSEE', { visibility: 'ADDRESSEE', addresseePartyId: s.scenario.plaintiffPartyId, docType: 'SUMMONS', generated: true, depositedByPartyId: null }),
      await doc(s, 'وثيقة الهيئة 4K-PANEL', { visibility: 'PANEL' }),
      await doc(s, 'وثيقة القاضي 4K-JUDGE', { visibility: 'JUDGE' }),
      await doc(s, 'أمر للمحكمة 4K-COURT', { visibility: 'DEPOSITOR_AND_COURT', depositedByUserId: s.judge.id, depositedByPartyId: null }),
      await doc(s, 'مستند لم يبلغ 4K-UNSERVED', { visibility: 'PARTY_AND_COURT' }),
    ];
    await briefOf(s, '4K-BRIEF-UNSERVED');
    expectIs(await act(s.judge, s, 'case.order.written', { template: 'BLANK', text: '4K-WRITTEN', office: 'CLERK_REGISTRATION', openToParties: false, secret: SECRET }), 200);
    expectIs(await (await as(s.judge)).post(`/api/v1/cases/${s.file}/judge-notes`, { text: '4K-NOTE', revision: 0 }), 200);
    await sql(`INSERT INTO "CaseNote" (id, "caseFileId", "authorUserId", "authorRole", reason, text, "createdAt") VALUES (gen_random_uuid(), $1, $2, 'CLERK_REGISTRATION', 'OTHER', '4K-REGISTRY-NOTE', now())`, [s.file, s.registry.id]);
    await runJobs();
    const defense = text((await of(s.defense, s)).entries);
    expect(defense).toContain('4K-OPEN');
    for (const marker of ['4K-ADDRESSEE', '4K-PANEL', '4K-JUDGE', '4K-COURT', '4K-UNSERVED', '4K-BRIEF-UNSERVED', '4K-WRITTEN', '4K-NOTE', '4K-REGISTRY-NOTE']) expect(defense, marker).not.toContain(marker);
    for (const h of hidden) {
      expect(defense).not.toContain(h.id);
      expect(defense).not.toContain(h.sha256);
    }
    // The side that filed them reads its own.
    const plaintiff = text((await of(s.plaintiff, s)).entries);
    for (const marker of ['4K-OPEN', '4K-ADDRESSEE', '4K-UNSERVED', '4K-BRIEF-UNSERVED']) expect(plaintiff, marker).toContain(marker);
    for (const marker of ['4K-PANEL', '4K-JUDGE', '4K-COURT', '4K-WRITTEN', '4K-NOTE', '4K-REGISTRY-NOTE']) expect(plaintiff, marker).not.toContain(marker);
  });

  it('gives a party no identity number nor private contact of another', async () => {
    const s = await setup();
    const litigant = await litigantOf(s, s.scenario.defendantPartyId);
    await sql(`UPDATE "CaseParty" SET "idNumber" = 'RC-4K-SECRET' WHERE id = $1`, [s.scenario.plaintiffPartyId]);
    await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES (gen_random_uuid(), $1, 'ELECTRONIC', 'secret-4k@example.test', 'DECLARED', now())`, [s.scenario.plaintiffPartyId]);
    const mine = text((await of(litigant, s)).entries);
    expect(mine).not.toContain('RC-4K-SECRET');
    expect(mine).not.toContain('secret-4k@example.test');
  });

  it('is an attachment no cache keeps, its names bound to their folder, logged once with what it held', async () => {
    const s = await setup();
    await doc(s, '../../../etc/passwd');
    await doc(s, 'C:\\windows\\تقرير‮fdp.exe');
    await doc(s, '   ');
    const { res, entries } = await of(s.plaintiff, s);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Set(entries.map((e) => e.name)).size).toBe(entries.length);
    for (const { name } of entries) {
      expect(name).not.toMatch(/(^|\/)\.\.?(\/|$)|^\/|\\|:|\p{Cc}|[\u200e\u200f\u202a-\u202e\u2066-\u2069]/u);
      expect(name.split('/').length).toBeLessThanOrEqual(2);
    }
    const logged = await sql<{ details: { documents: number } }>(`SELECT details FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.file.downloaded'`, [s.file]);
    expect(logged).toHaveLength(1);
    // The application of the file and the three above; the judgment's draft is the panel's.
    expect(logged[0]?.details.documents).toBe(4);
  });

  it('leaves out a document whose bytes changed, says so, and records it', async () => {
    const s = await setup();
    const altered = await doc(s, 'مستند تغير 4K-ALTERED');
    const { storageKey } = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [altered.id]);
    await documentStore().put(storageKey, pdfBytes('4K-FORGED-CONTENT'), 'application/pdf');
    const all = text((await of(s.plaintiff, s)).entries);
    expect(all).not.toContain('4K-FORGED-CONTENT');
    expect(all).toContain('مستند تغير 4K-ALTERED');
    expect(await events(s, 'document.integrity.failed')).toBe(1);
  });

  it('counts as an opening of what was served on an organisation (art. 626)', async () => {
    const s = await setup();
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    const supervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'archive-supervisor' });
    await sql(`UPDATE "CaseParty" SET "organizationId" = $2 WHERE id = $1`, [s.scenario.defendantPartyId, organizationId]);
    const served = await doc(s, 'استدعاء الإدارة', { visibility: 'ADDRESSEE', addresseePartyId: s.scenario.defendantPartyId, docType: 'SUMMONS', generated: true, depositedByPartyId: null });
    await of(supervisor, s);
    expect(await count(`SELECT count(*) FROM "DocumentOpening" WHERE "documentId" = $1 AND "userId" = $2`, [served.id, supervisor.id])).toBe(1);
  });

  it('holds no more than two downloads at once for an account, and lets go of one nobody reads (R4K-3)', async () => {
    const s = await setup();
    const actor = { userId: s.plaintiff.id, roleAssignmentId: s.plaintiff.roleAssignmentId, role: 'LAWYER', viaDemoSwitch: false };
    const open = async (stallMs?: number) => archiveOf(await subjectOf(s.plaintiff), await snapshotOf(s), actor, clock.now(), ...(stallMs === undefined ? [] : [{ stallMs }]));
    const first = await open();
    const second = await open();
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(await open()).toEqual({ ok: false, reason: 'BUSY' });
    expectIs(await download(s.plaintiff, s), 429, 'a third at once');
    // Given up, then read to its end: each leaves its place.
    if (first.ok) await first.stream.cancel();
    if (second.ok) expect((await new Response(second.stream).arrayBuffer()).byteLength).toBeGreaterThan(0);
    const stalled = await open(50);
    expect(stalled.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (stalled.ok) await expect(new Response(stalled.stream).arrayBuffer()).rejects.toThrow();
    for (let i = 0; i < 4; i += 1) expectIs(await download(s.plaintiff, s), 200, 'every place is free again');
  });

  it('counts as opened what it gave, never a document it left out (R4K-4)', async () => {
    const s = await setup();
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    const supervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'archive-supervisor-2' });
    await sql(`UPDATE "CaseParty" SET "organizationId" = $2 WHERE id = $1`, [s.scenario.defendantPartyId, organizationId]);
    const served = (marker: string) => doc(s, marker, { visibility: 'ADDRESSEE', addresseePartyId: s.scenario.defendantPartyId, docType: 'SUMMONS', generated: true, depositedByPartyId: null });
    const altered = await served('استدعاء تغير');
    const whole = await served('استدعاء سليم');
    await documentStore().put((await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [altered.id])).storageKey, pdfBytes('4K-FORGED'), 'application/pdf');
    await of(supervisor, s);
    const opened = async (id: string) => count(`SELECT count(*) FROM "DocumentOpening" WHERE "documentId" = $1`, [id]);
    expect([await opened(altered.id), await opened(whole.id)]).toEqual([0, 1]);
  });

  it('is bounded for a session', async () => {
    const s = await setup();
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'greedy-lawyer' });
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES (gen_random_uuid(), $1, $2, now())`, [s.scenario.plaintiffPartyId, lawyer.id]);
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i += 1) last = (await download(lawyer, s)).status;
    expect(last).toBe(429);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ك: «تقويم الآجال» and its reminder (arts. 602 and 639; س127)', () => {
  const day = (n: number) => addDays(moroccoDay(clock.now()), n);
  const reminders = (user: TestUser, s: Setup) => told(user, s, 'notifications.case.deadline-near');

  it('shows the running limits the lawyer may read, the nearest first, each with what it was counted from', async () => {
    const s = await setup();
    const stranger = await setup();
    const own = await limitOf(s, 'REPLY', s.scenario.defendantPartyId, day(8));
    const nearer = await limitOf(s, 'INVESTIGATION_DEPOSIT', s.scenario.defendantPartyId, day(5));
    await limitOf(s, 'REPLY', s.scenario.plaintiffPartyId, day(6));
    await limitOf(s, 'RETURN_TO_HEARING', null, day(7));
    await limitOf(stranger, 'REPLY', stranger.scenario.defendantPartyId, day(6));
    const page = await deadlineCalendar(await subjectOf(s.defense), context(), 1);
    expect(page.rows.map((r) => r.id)).toEqual([nearer, own]);
    expect(page.total).toBe(2);
    expect(page.rows[1]).toMatchObject({ ruleCode: 'REPLY', lastDay: day(8), explanation: { steps: [{ kind: 'START', day: day(-2) }, { kind: 'FIXED_BY_JUDGE', day: day(8) }], electronic: true } });
    for (const user of [s.judge, s.registry, president]) expect((await deadlineCalendar(await subjectOf(user), context(), 1)).total, user.email).toBe(0);
  });

  it('shows the assistant of two opposed lawyers the limit of neither, as the file’s page does (R4K-2)', async () => {
    const s = await setup();
    await limitOf(s, 'REPLY', s.scenario.plaintiffPartyId, day(8));
    await limitOf(s, 'REPLY', s.scenario.defendantPartyId, day(9));
    const base = await subjectOf(await createUser({ roles: ['LAWYER_ASSISTANT'], label: 'assistant-4k' }));
    const assistant = (...lawyers: TestUser[]): UserSubject => ({ ...base, delegatingLawyerUserIds: lawyers.map((l) => l.id) });
    expect((await deadlineCalendar(assistant(s.plaintiff), context(), 1)).total).toBe(1);
    expect((await deadlineCalendar(assistant(s.plaintiff, s.defense), context(), 1)).total).toBe(0);
    const both = assistant(s.plaintiff, s.defense);
    expect((await caseView(s.file, both, await snapshotOf(s)))?.deadlines).toEqual([]);
    // One lawyer for the two sides reads for both, and his assistant with him.
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES (gen_random_uuid(), $1, $2, now())`, [s.scenario.defendantPartyId, s.plaintiff.id]);
    expect((await deadlineCalendar(both, context(), 1)).total).toBe((await caseView(s.file, both, await snapshotOf(s)))?.deadlines.length);
  });

  it('reminds whoever stands for the party three days before, once for a last day, and nobody else', async () => {
    const s = await setup();
    const litigant = await litigantOf(s, s.scenario.defendantPartyId);
    const near = await limitOf(s, 'REPLY', s.scenario.defendantPartyId, day(3));
    await limitOf(s, 'FEE_COMPLETION', s.scenario.plaintiffPartyId, day(4));
    await limitOf(s, 'RETURN_TO_HEARING', null, day(1));
    const lapsed = await limitOf(s, 'REPLY', s.scenario.plaintiffPartyId, day(-1));
    await sql(`UPDATE "TimeLimit" SET status = 'ELAPSED' WHERE id = $1`, [lapsed]);
    await runDeadlineReminders(clock.now());
    await runDeadlineReminders(clock.now());
    expect(await reminders(s.defense, s)).toBe(1);
    expect(await reminders(litigant, s)).toBe(1);
    for (const user of [s.plaintiff, s.judge, s.registry, president]) expect(await reminders(user, s), user.email).toBe(0);
    expect((await one<{ kind: string }>(`SELECT kind::text AS kind FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.case.deadline-near'`, [s.defense.id])).kind).toBe('REMINDER');
    // Extended by an outage (art. 639), its new last day is told in its turn.
    await sql(`UPDATE "TimeLimit" SET "lastDay" = $2, "endsAt" = $3 WHERE id = $1`, [near, day(2), startOfMoroccoDay(day(3))]);
    await runDeadlineReminders(clock.now());
    expect(await reminders(s.defense, s)).toBe(2);
  });

  it('reminds no account that may not open the file, nor counsel whose representation ended', async () => {
    const s = await setup();
    const litigant = await litigantOf(s, s.scenario.defendantPartyId, false);
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "lawyerUserId" = $1`, [s.defense.id]);
    await limitOf(s, 'REPLY', s.scenario.defendantPartyId, day(2));
    await runDeadlineReminders(clock.now());
    expect(await reminders(litigant, s)).toBe(0);
    expect(await reminders(s.defense, s)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ك: «سجل الوصولات» counts and pages in the database (F4-01), with the receipts of the briefs', () => {
  it('counts every receipt the user reads and no other, whatever their number, on the snapshots of its page alone', async () => {
    const s = await setup();
    const rows = 60;
    await sql(
      `INSERT INTO "Document" (id, "caseFileId", "docType", title, "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt", "addresseePartyId")
       SELECT gen_random_uuid(), $1, 'RECEIPT_NOTICE', 'إشعار ' || i, 'application/pdf', 1, repeat('a', 64), 'test/receipt-4k-' || i, 'ADDRESSEE', 'ELECTRONIC', true, now() - i * interval '1 minute', CASE WHEN i % 2 = 0 THEN $2::uuid ELSE $3::uuid END
       FROM generate_series(1, $4) AS i`,
      [s.file, s.scenario.plaintiffPartyId, s.scenario.defendantPartyId, rows],
    );
    const page = await receiptsOf(await subjectOf(s.defense), context());
    expect(page.total).toBe(rows / 2);
    const last = await receiptsOf(await subjectOf(s.defense), context(), Math.ceil(rows / 2 / page.pageSize));
    expect(last.rows.length).toBeGreaterThan(0);
    expect([...page.rows, ...last.rows].every((r) => r.caseFileId === s.file)).toBe(true);
  });

  it('lists the receipt of a brief to the side that filed it, never to the opponent, even once it is served', async () => {
    const s = await setup();
    const client = await as(s.plaintiff);
    const draftId = (await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: s.scenario.plaintiffPartyId, kind: 'REJOINDER' })).data?.draftId ?? '';
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: نلتمس الحكم وفق المقال.' });
    const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/case.brief.file`, { draftId, secret: SECRET });
    expectIs(filed, 200);
    await runJobs();
    const kinds = async (user: TestUser) => (await receiptsOf(await subjectOf(user), context())).rows.filter((r) => r.caseFileId === s.file).map((r) => r.docType);
    expect(await kinds(s.plaintiff)).toEqual(['BRIEF_RECEIPT']);
    expect(await kinds(s.defense)).toEqual([]);
    expectIs(await act(s.judge, s, 'case.brief.serve', { briefId: filed.data?.briefId, partyIds: [s.scenario.defendantPartyId], secret: SECRET }), 200, 'serve');
    expect(await kinds(s.defense)).toEqual([]);
  });
});

describe('lot 4ك: the receipt of a brief never printed (R4K-9)', () => {
  it('is put back in the queue, once, until it is printed', async () => {
    const s = await setup();
    const client = await as(s.plaintiff);
    const draftId = (await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: s.scenario.plaintiffPartyId, kind: 'REJOINDER' })).data?.draftId ?? '';
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: مذكرة بلا وصل' });
    const briefId = (await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/case.brief.file`, { draftId, secret: SECRET })).data?.briefId ?? '';
    const waiting = async () => count(`SELECT count(*) FROM "Job" WHERE type = 'case.brief-receipt.print' AND payload->>'briefId' = $1 AND status = 'PENDING'`, [briefId]);
    // Just filed: its own job is there still.
    await sql(`DELETE FROM "Job" WHERE type = 'case.brief-receipt.print'`);
    await reprintMissingBriefReceipts(clock.now());
    expect(await waiting()).toBe(0);
    const later = new Date(clock.now().getTime() + 3_600_000);
    await reprintMissingBriefReceipts(later);
    await reprintMissingBriefReceipts(later);
    expect(await waiting()).toBe(1);
    await runJobs();
    await reprintMissingBriefReceipts(later);
    expect(await waiting()).toBe(0);
    expect(await count(`SELECT count(*) FROM "BriefReceipt" WHERE "briefId" = $1`, [briefId])).toBe(1);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ك: the calculator and the legal aid', () => {
  const PAGE = () => import('@/app/(app)/cases/[caseId]/calculator/page');
  const open = async (user: TestUser, s: Setup, query: Record<string, string> = {}) => renderPage(PAGE, await as(user), `/cases/${s.file}/calculator`, { caseId: s.file }, query);

  it('is a page for the judges of the file alone', async () => {
    const s = await setup();
    expect((await open(s.judge, s)).kind).toBe('rendered');
    expect((await open(s.member, s)).kind).toBe('rendered');
    for (const user of [s.plaintiff, s.registry, president, s.scenario.users.otherRapporteur, s.scenario.users.admin]) expect((await open(user, s)).kind, user.email).toBe('not-found');
  });

  it('computes what is within bounds, answers the rest without computing, and writes nothing of it', async () => {
    const s = await setup();
    const results = async (query: Record<string, string>) => {
      const page = await open(s.judge, s, query);
      if (page.kind !== 'rendered') throw new Error(page.kind);
      return propsNamed(page.tree, 'result');
    };
    const before = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [s.file]);
    expect(await results({ tool: 'interest', principal: '486000', rate: '3', from: '2026-09-01', to: '2026-11-30' })).toEqual([expect.objectContaining({ kind: 'interest', cents: 359_507, days: 90 })]);
    expect(await results({ tool: 'limit', amount: '10', unit: 'DAYS', from: '2026-12-01' })).toEqual([expect.objectContaining({ kind: 'limit', lastDay: expect.stringMatching(/^2026-12-1\d$/) as string })]);
    for (const wrong of [
      { tool: 'interest', principal: '-5', rate: '3', from: '2026-09-01', to: '2026-11-30' },
      { tool: 'interest', principal: '1e30', rate: '3', from: '2026-09-01', to: '2026-11-30' },
      { tool: 'interest', principal: '486000', rate: '3', from: '2026-11-30', to: '2026-09-01' },
      { tool: 'limit', amount: '999999999', unit: 'DAYS', from: '2026-12-01' },
      { tool: 'limit', amount: '10', unit: 'DAYS', from: '2026-02-31' },
      { tool: 'limit', amount: '10', unit: 'CENTURIES', from: '2026-12-01' },
      // R4K-1: a year at the end of the calendar turned without end; one below 100 was read in the twentieth century.
      { tool: 'limit', amount: '3', unit: 'DAYS', from: '9999-12-30' },
      { tool: 'limit', amount: '3', unit: 'DAYS', from: '9999-12-31' },
      { tool: 'limit', amount: '100', unit: 'YEARS', from: '9950-01-01' },
      { tool: 'limit', amount: '3', unit: 'DAYS', from: '0099-01-01' },
      { tool: 'daily', daily: '10', from: '9999-12-01', to: '9999-12-31' },
      { tool: '__proto__' },
    ]) expect(await results(wrong), JSON.stringify(wrong)).toEqual([]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [s.file])).toBe(before);
  });

  it('tells of the legal aid whoever stands for its beneficiary, never his opponent (art. 119)', async () => {
    const s = await setup();
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES (gen_random_uuid(), $1, $2, 'AID-4K/2026', '2026-11-20', now())`, [s.file, s.scenario.defendantPartyId]);
    const litigant = await litigantOf(s, s.scenario.defendantPartyId);
    const aid = async (user: TestUser) => legalAidOf(await subjectOf(user), await snapshotOf(s));
    expect(await aid(litigant)).toEqual([expect.objectContaining({ partyId: s.scenario.defendantPartyId, reference: 'AID-4K/2026', grantedOn: '2026-11-20' })]);
    expect(await aid(s.defense)).toHaveLength(1);
    expect(await aid(s.plaintiff)).toEqual([]);
    expect(await aid(s.scenario.users.otherLawyer)).toEqual([]);
  });
});
