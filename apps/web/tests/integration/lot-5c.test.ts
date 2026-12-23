// Phase 5, lot 5ج, written before the code: the minutes of each file of a hearing, signed by its clerk then its president on one
// hash, the annexes that correct them, the withdrawals and settlements they hold, the register of the hearing, what the database keeps
// of a signature circle (IR-28), and the signing secret (P3-PRE-02, IR-29) (docs/phases/phase-5.md, «الشطر 5ج»; arts. 8, 91, 112 and
// 189 to 191; decision 164; س143).
import { randomUUID } from 'node:crypto';
import { actionScope, awaitedScope, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { documentStore } from '@/server/documents/store';
import { minutesAwaiting, minutesOf } from '@/server/hearings/minutes';
import { registerOf } from '@/server/hearings/register';
import { hearingResource } from '@/server/hearings/resource';
import { checkSigningSecret, verifyDocumentSignatures } from '@/server/signature/service';
import { login } from '../helpers/auth';
import { count, one, runtime, sql } from '../helpers/db';
import { createPanel, createUser, theCourt, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { composeAndOpen, earlierToday, HEARING_SECRET as SECRET, markEveryonePresent, NO_TEXT, registerToSign, sittingFile, textToSign, type SittingFile } from '../helpers/hearings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { propsNamed, renderPage } from '../helpers/page-request';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
useFreshDatabase();

const DAY = 86_400_000;
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

let b: SittingFile;
let otherPresident: TestUser;
let secondClerk: TestUser;
let registry: TestUser;
let courtPresident: TestUser;
let plaintiffLawyer: TestUser;
let defenseLawyer: TestUser;
let stranger: TestUser;

/** A file sitting under the bench, both parties present and represented. */
async function file(options: { marked?: boolean; beside?: SittingFile } = {}): Promise<SittingFile> {
  const f = await sittingFile({ marked: options.marked !== false, ...(options.beside ? { beside: options.beside } : { bench: b }) });
  for (const [i, lawyer] of [plaintiffLawyer, defenseLawyer].entries()) await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), f.partyIds[i], lawyer.id]);
  return f;
}
const act = async <T = Record<string, unknown>>(user: TestUser, f: SittingFile, code: string, body: Record<string, unknown>): Promise<ApiResponse<T>> => (await as(user)).post<T>(`/api/v1/cases/${f.caseFileId}/actions/${code}`, body);
const adjourn = async (f: SittingFile) => {
  const res = await act(b.president, f, 'case.hearing.adjourn', { attendanceVersion: 1, hearingId: f.nextHearingId, reason: 'DEFENCE_TIME', secret: SECRET });
  expect(res.status, describeResponse(res)).toBe(200);
};
const PROCEEDINGS = 'نودي على القضية، فأكد الحاضران ما سبق أن أدليا به.';
const write = (f: SittingFile, extra: Record<string, unknown> = {}, user = b.clerk) =>
  act<{ minutesId: string; version: number }>(user, f, 'case.minutes.record', { listingId: f.listingId, expectedVersion: 0, proceedings: PROCEEDINGS, submissions: '', declarations: [], ...extra });
async function written(f: SittingFile, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await write(f, extra);
  expect(res.status, describeResponse(res)).toBe(200);
  return res.data!.minutesId;
}
const clerkSigns = async (f: SittingFile, minutesId: string, extra: Record<string, unknown> = {}, user = b.clerk) =>
  act<{ documentId: string }>(user, f, 'case.minutes.sign', { minutesId, expectedVersion: 1, contentSha256: await textToSign(f.caseFileId, b.clerk), secret: SECRET, ...extra });
const hashOf = async (minutesId: string) => (await one<{ sha256: string }>(`SELECT d.sha256 FROM "HearingMinutes" m JOIN "Document" d ON d.id = m."documentId" WHERE m.id = $1`, [minutesId])).sha256;
const presidentSigns = async (f: SittingFile, minutesId: string, extra: Record<string, unknown> = {}, user = b.president) => act(user, f, 'case.minutes.sign', { minutesId, sha256: await hashOf(minutesId), secret: SECRET, ...extra });
const giveBack = async (f: SittingFile, minutesId: string, extra: Record<string, unknown> = {}, user = b.president) => act(user, f, 'case.minutes.return', { minutesId, sha256: await hashOf(minutesId), reason: 'لم يدون حضور الوكيل', ...extra });
const correct = (f: SittingFile, minutesId: string, extra: Record<string, unknown> = {}, user = b.clerk) => act<{ minutesId: string }>(user, f, 'case.minutes.correct', { minutesId, text: 'ورد اسم الطرف الثاني خطأ، وصوابه «شركة مدعى عليها للاختبار».', secret: SECRET, ...extra });
/** A file decided on, its minutes signed by its clerk. */
async function submitted(options: { beside?: SittingFile } = {}): Promise<{ f: SittingFile; minutesId: string }> {
  const f = await file(options);
  const minutesId = await written(f);
  await adjourn(f);
  const res = await clerkSigns(f, minutesId);
  expect(res.status, describeResponse(res)).toBe(200);
  return { f, minutesId };
}
async function signed(options: { beside?: SittingFile } = {}): Promise<{ f: SittingFile; minutesId: string }> {
  const done = await submitted(options);
  const res = await presidentSigns(done.f, done.minutesId);
  expect(res.status, describeResponse(res)).toBe(200);
  return done;
}
const signaturesOf = (minutesId: string) => count(`SELECT count(*) FROM "Signature" s JOIN "HearingMinutes" m ON m."circleId" = s."circleId" WHERE m.id = $1`, [minutesId]);
const seen = async (user: TestUser, f: SittingFile) => minutesOf(await subjectOf(user), (await caseSnapshot(f.caseFileId, clock.now()))!, clock.now());
const viewOf = async (user: TestUser, f: SittingFile) => caseView(f.caseFileId, await subjectOf(user), (await caseSnapshot(f.caseFileId, clock.now()))!);
const refusedTo = async (send: (user: TestUser) => Promise<ApiResponse>, users: readonly TestUser[]) => {
  for (const user of users) expect([403, 404], user.email).toContain((await send(user)).status);
};
const register = async (user: TestUser, hearingId: string, extra: Record<string, unknown> = {}) => (await as(user)).post(`/api/v1/court/hearings/${hearingId}/register`, { sha256: await registerToSign(hearingId), secret: SECRET, ...extra });
const raise = async (hearingId: string) => (await as(b.president)).post(`/api/v1/court/hearings/${hearingId}/raise`, {});
async function snapshotOf(hearingId: string) {
  const resource = await hearingResource(hearingId);
  if (resource?.kind !== 'hearing') throw new Error('no hearing');
  return resource.snapshot;
}
/** The hearing the file was adjourned to, held today by the same bench under this clerk, the parties present. */
async function sitAgain(f: SittingFile, clerk: TestUser): Promise<SittingFile> {
  await sql(`UPDATE "Hearing" SET "startsAt" = $2 WHERE id = $1`, [f.nextHearingId, earlierToday()]);
  await composeAndOpen(f.nextHearingId, { president: b.president, members: b.members, clerk });
  await markEveryonePresent(f.caseFileId, clerk);
  const { id } = await one<{ id: string }>(`SELECT id FROM "HearingListing" WHERE "caseFileId" = $1 AND "hearingId" = $2`, [f.caseFileId, f.nextHearingId]);
  return { ...f, clerk, hearingId: f.nextHearingId, listingId: id };
}
/** A brief of a party, filed then, and served then or not at all. */
async function brief(f: SittingFile, partyId: string, filedAt: Date, servedAt: Date | null): Promise<void> {
  const [draftId, orderId] = [randomUUID(), randomUUID()];
  await sql(`INSERT INTO "BriefDraft" (id, "caseFileId", "partyId", "ownerUserId", channel, kind, "createdAt", "updatedAt", "filedAt") VALUES ($1, $2, $3, $4, 'ELECTRONIC', 'REPLY', $5, $5, $5)`, [draftId, f.caseFileId, partyId, defenseLawyer.id, filedAt]);
  if (servedAt) await sql(`INSERT INTO "Document" (id, "caseFileId", "storageKey", sha256, "byteSize", "mediaType", "docType", channel, "depositedAt", generated, visibility) VALUES ($1, $2, $3, $4, 1, 'application/json', 'ORDER', 'ELECTRONIC', $5, true, 'DEPOSITOR_AND_COURT')`, [orderId, f.caseFileId, `cases/${f.caseFileId}/${orderId}`, 'e'.repeat(64), servedAt]);
  await sql(
    `INSERT INTO "Brief" (id, "caseFileId", "partyId", "draftId", kind, channel, paragraphs, "filedByUserId", "filedAt", "servedAt", "serviceDocumentId", "filedAfterReady") VALUES ($1, $2, $3, $4, 'REPLY', 'ELECTRONIC', '["نص"]'::jsonb, $5, $6, $7, $8, false)`,
    [randomUUID(), f.caseFileId, partyId, draftId, defenseLawyer.id, filedAt, servedAt, servedAt ? orderId : null],
  );
}
/** A case act refused by the state of the file or the relation of who asks (endpoint.ts). */
const NOT_NOW = 403;

beforeAll(async () => {
  loadRuleTables();
  b = await sittingFile();
  const court = await theCourt();
  const otherPanel = await createPanel(court.id);
  otherPresident = await createUser({ roles: [{ role: 'PANEL_PRESIDENT', courtId: court.id, panelId: otherPanel }], label: 'other-president' });
  secondClerk = await createUser({ roles: [{ role: 'CLERK_HEARING', courtId: court.id }], label: 'second-clerk' });
  registry = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'registry' });
  courtPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'court-president' });
  plaintiffLawyer = await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' });
  defenseLawyer = await createUser({ roles: ['LAWYER'], label: 'defense-lawyer' });
  stranger = await createUser({ roles: ['LAWYER'], label: 'stranger' });
  for (const user of [otherPresident, secondClerk, registry, courtPresident, b.members[0], b.members[1], plaintiffLawyer]) await giveSigningSecret(user.id, SECRET);
}, 120_000);

beforeEach(async () => {
  await sql(`DELETE FROM "RateLimitHit" WHERE key LIKE 'actions:session:%'`);
  // The wrong secrets of one test do not lock the signers of the next.
  await sql(`DELETE FROM "AuthAttempt" WHERE kind = 'SIGNING_SECRET'`);
});

describe('lot 5ج: «تحرير المحضر»', () => {
  it('is the clerk’s of the composition alone', async () => {
    const f = await file();
    await refusedTo((user) => write(f, {}, user), [secondClerk, b.president, b.members[0], b.members[1], otherPresident, courtPresident, registry, plaintiffLawyer, stranger]);
    expect(await count(`SELECT count(*) FROM "HearingMinutes" WHERE "listingId" = $1`, [f.listingId])).toBe(0);
    await written(f);
  });

  it('waits for the presences, names a listing of the file, and is written over the version its clerk read', async () => {
    const early = await file({ marked: false });
    expect((await write(early)).status).toBe(NOT_NOW);
    const [f, other] = [await file(), await file()];
    expect((await write(f, { listingId: other.listingId })).status).toBe(404);
    const minutesId = await written(f);
    const stale = await write(f);
    expect([stale.status, stale.code]).toEqual([409, 'MINUTES_CHANGED']);
    const again = await write(f, { expectedVersion: 1, proceedings: 'نص ثان' });
    expect([again.status, again.data?.version, again.data?.minutesId]).toEqual([200, 2, minutesId]);
    // The draft of a long hearing goes through its own route, decided and executed as the act is.
    const long = async (user: TestUser, letters: number) => (await as(user)).post(`/api/v1/cases/${f.caseFileId}/minutes`, { listingId: f.listingId, expectedVersion: 2, proceedings: 'أ'.repeat(letters), submissions: 'ب'.repeat(20_000), declarations: [] });
    expect([(await long(b.clerk, 20_001)).status, (await long(b.president, 5)).status, (await long(secondClerk, 5)).status, (await long(stranger, 5)).status]).toEqual([422, 403, 403, 404]);
    expect((await long(b.clerk, 20_000)).status).toBe(200);
  });

  it('is over once its clerk signed', async () => {
    const { f } = await submitted();
    expect((await write(f, { expectedVersion: 1 })).status).toBe(NOT_NOW);
    expect((await one<{ proceedings: string }>(`SELECT proceedings FROM "HearingMinutes" WHERE "listingId" = $1`, [f.listingId])).proceedings).toBe(PROCEEDINGS);
  });
});

describe('lot 5ج: «توقيع المحضر»: the clerk, then the president, on one hash (art. 91)', () => {
  it('waits for the decision, for what took place, and for the clerk’s own version and code', async () => {
    const f = await file();
    const minutesId = await written(f, { proceedings: '  ' });
    expect((await clerkSigns(f, minutesId)).status).toBe(NOT_NOW);
    await adjourn(f);
    const empty = await clerkSigns(f, minutesId);
    expect([empty.status, empty.code]).toEqual([422, 'MINUTES_INCOMPLETE']);
    expect((await write(f, { expectedVersion: 1 })).status).toBe(200);
    expect((await clerkSigns(f, minutesId)).code).toBe('MINUTES_CHANGED');
    expect((await clerkSigns(f, minutesId, { expectedVersion: 2, secret: 'wrong-secret-value' })).status).toBe(422);
    expect((await clerkSigns(f, minutesId, { expectedVersion: 2, secret: undefined })).status).toBe(422);
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" LIKE 'HEARING_MINUTES%'`, [f.caseFileId])).toBe(0);
    expect((await clerkSigns(f, minutesId, { expectedVersion: 2 })).status).toBe(200);
    expect(await signaturesOf(minutesId)).toBe(1);
  });

  it('is nobody else’s, in either turn, nor twice the same signer’s', async () => {
    const f = await file();
    const minutesId = await written(f);
    await adjourn(f);
    const others = [secondClerk, b.members[0], b.members[1], otherPresident, courtPresident, registry, plaintiffLawyer, stranger];
    await refusedTo((user) => clerkSigns(f, minutesId, {}, user), [...others, b.president]);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    const sha256 = await hashOf(minutesId);
    await refusedTo((user) => act(user, f, 'case.minutes.sign', { minutesId, sha256, secret: SECRET }), [...others, b.clerk]);
    expect(await signaturesOf(minutesId)).toBe(1);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    await refusedTo((user) => act(user, f, 'case.minutes.sign', { minutesId, sha256, secret: SECRET }), [b.president, b.clerk]);
    expect(await signaturesOf(minutesId)).toBe(2);
  });

  it('is on the text the president read: another hash, another file’s minutes or his missing code sign nothing', async () => {
    const [{ f, minutesId }, other] = [await submitted(), await submitted()];
    const stale = await presidentSigns(f, minutesId, { sha256: 'a'.repeat(64) });
    expect([stale.status, stale.code]).toEqual([409, 'MINUTES_CHANGED']);
    expect((await presidentSigns(f, other.minutesId)).status).toBe(404);
    expect((await presidentSigns(f, minutesId, { secret: undefined })).status).toBe(422);
    expect((await act(b.president, f, 'case.minutes.sign', { minutesId, secret: SECRET })).status).toBe(422);
    expect([await signaturesOf(minutesId), await signaturesOf(other.minutesId)]).toEqual([1, 1]);
  });

  it('refuses the president when the stored text is not the one signed', async () => {
    const { f, minutesId } = await submitted();
    const { storageKey } = await one<{ storageKey: string }>(`SELECT d."storageKey" FROM "HearingMinutes" m JOIN "Document" d ON d.id = m."documentId" WHERE m.id = $1`, [minutesId]);
    await documentStore().put(storageKey, new TextEncoder().encode('{"act":"HEARING_MINUTES"}'), 'application/json');
    expect((await presidentSigns(f, minutesId)).status).toBe(409);
    expect(await signaturesOf(minutesId)).toBe(1);
  });

  it('two signatures of the president at once: one is kept', async () => {
    const { f, minutesId } = await submitted();
    const answers = await Promise.all([presidentSigns(f, minutesId), presidentSigns(f, minutesId)]);
    expect(answers.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await signaturesOf(minutesId)).toBe(2);
  });

  it('closes a document both signed, with the presences, what took place and the decision as they were, and prints it', async () => {
    const { f, minutesId } = await signed();
    const row = await one<{ documentId: string; circle: string; signedAt: Date | null }>(`SELECT m."documentId", c.status::text AS circle, m."signedAt" FROM "HearingMinutes" m JOIN "SignatureCircle" c ON c.id = m."circleId" WHERE m.id = $1`, [minutesId]);
    expect([row.circle, row.signedAt === null]).toEqual(['COMPLETED', false]);
    const verified = await verifyDocumentSignatures(row.documentId);
    expect(verified.map((v) => [v.signerUserId, v.signerRole, v.status])).toEqual([[b.clerk.id, 'CLERK_HEARING', 'VALID'], [b.president.id, 'PANEL_PRESIDENT', 'VALID']]);
    const [minutes] = await seen(plaintiffLawyer, f);
    expect([minutes?.stage, minutes?.record?.proceedings, minutes?.record?.decision.kind, minutes?.record?.attendance.map((a) => a.state)]).toEqual(['SIGNED', PROCEEDINGS, 'ADJOURNED', ['IN_PERSON', 'IN_PERSON']]);
    expect(minutes?.record?.composition.clerk).toBe(b.clerk.fullName);
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'HEARING_MINUTES_COPY' AND visibility = 'CASE'`, [row.documentId])).toBe(1);
    // The log says who did what to which document, never what was said.
    const events = JSON.stringify(await sql(`SELECT details FROM "Event" WHERE "caseFileId" = $1`, [f.caseFileId]));
    expect(events).not.toContain('نودي');
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.minutes.signed'`, [f.caseFileId])).toBe(1);
  });
});

describe('lot 5ج: «إعادة المحضر إلى كاتبه»', () => {
  it('is the president’s before he signs, with what he remarks; the signature given to the text returned signs no other', async () => {
    const { f, minutesId } = await submitted();
    await refusedTo((user) => giveBack(f, minutesId, {}, user), [b.clerk, secondClerk, b.members[0], otherPresident, courtPresident, plaintiffLawyer]);
    expect((await giveBack(f, minutesId, { reason: '  ' })).status).toBe(422);
    expect((await giveBack(f, minutesId, { sha256: 'b'.repeat(64) })).status).toBe(409);
    const before = await one<{ circleId: string; documentId: string }>(`SELECT "circleId", "documentId" FROM "HearingMinutes" WHERE id = $1`, [minutesId]);
    const sha256 = await hashOf(minutesId);
    const done = await giveBack(f, minutesId);
    expect(done.status, describeResponse(done)).toBe(200);
    expect(await one(`SELECT c.status::text AS status, d."withdrawnAt" IS NOT NULL AS withdrawn FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE c.id = $1`, [before.circleId])).toEqual({ status: 'VOIDED', withdrawn: true });
    expect([403, 409]).toContain((await act(b.president, f, 'case.minutes.sign', { minutesId, sha256, secret: SECRET })).status);
    // The clerk reads the remark, and may sign his own text again as it is.
    const [draft] = await seen(b.clerk, f);
    expect([draft?.stage, draft?.returned?.reason]).toEqual(['DRAFT', 'لم يدون حضور الوكيل']);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    expect(await signaturesOf(minutesId)).toBe(1);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect(JSON.stringify(await sql(`SELECT details FROM "Event" WHERE "caseFileId" = $1`, [f.caseFileId]))).not.toContain('الوكيل');
  });
});

describe('lot 5ج: once both signed, only an annex (art. 91)', () => {
  it('nothing is written, signed nor given back any more', async () => {
    const { f, minutesId } = await signed();
    expect([(await write(f, { expectedVersion: 1 })).status, (await clerkSigns(f, minutesId)).status, (await giveBack(f, minutesId)).status]).toEqual([NOT_NOW, NOT_NOW, NOT_NOW]);
  });

  it('an annex is the same clerk’s on minutes closed, then the president’s, one at a time; the minutes never change', async () => {
    const waiting = await submitted();
    expect((await correct(waiting.f, waiting.minutesId)).status).toBe(NOT_NOW);
    const { f, minutesId } = await signed();
    const sha256 = await hashOf(minutesId);
    await refusedTo((user) => correct(f, minutesId, {}, user), [secondClerk, b.president, b.members[0], registry, plaintiffLawyer]);
    expect([(await correct(f, minutesId, { text: ' ' })).status, (await correct(f, minutesId, { secret: 'wrong-secret-value' })).status]).toEqual([422, 422]);
    expect((await correct(f, waiting.minutesId)).status).toBe(404);
    const first = await correct(f, minutesId);
    expect(first.status, describeResponse(first)).toBe(200);
    const annex = first.data!.minutesId;
    expect((await correct(f, minutesId)).status).toBe(NOT_NOW);
    // Nobody else knows of it before the president signed.
    expect([(await seen(plaintiffLawyer, f))[0]?.corrections, (await seen(b.president, f))[0]?.corrections.length]).toEqual([[], 1]);
    expect((await clerkSigns(f, annex)).status).toBe(NOT_NOW);
    expect((await giveBack(f, annex)).status).toBe(200);
    const again = await correct(f, minutesId, { text: 'نص الملحق بعد مراجعته' });
    expect([again.status, again.data?.minutesId]).toEqual([200, annex]);
    expect((await presidentSigns(f, annex)).status).toBe(200);
    expect((await seen(plaintiffLawyer, f))[0]?.corrections.map((c) => [c.number, c.text])).toEqual([[1, 'نص الملحق بعد مراجعته']]);
    expect(await hashOf(minutesId)).toBe(sha256);
    const second = await correct(f, minutesId, { text: 'ملحق ثان' });
    expect(second.status).toBe(200);
    expect(second.data?.minutesId).not.toBe(annex);
  });
});

describe('lot 5ج: who knows of the minutes', () => {
  it('nobody but its two signers before both signed: not the page, nor its documents, nor its timeline, nor a notice', async () => {
    const { f, minutesId } = await submitted();
    const { documentId } = await one<{ documentId: string }>(`SELECT "documentId" FROM "HearingMinutes" WHERE id = $1`, [minutesId]);
    for (const user of [plaintiffLawyer, defenseLawyer, secondClerk, registry, courtPresident, b.members[0], b.members[1]]) {
      expect(await seen(user, f), user.email).toEqual([]);
      const view = await viewOf(user, f);
      expect(view?.documents.map((d) => d.docType).filter((t) => t.startsWith('HEARING_MINUTES')), user.email).toEqual([]);
      expect(view?.timeline.map((e) => e.action).filter((a) => a.startsWith('case.minutes.')), user.email).toEqual([]);
      expect((await (await as(user)).get(`/api/v1/cases/${f.caseFileId}/documents/${documentId}/file`)).status, user.email).toBe(404);
      expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" LIKE 'notifications.case.minutes%'`, [user.id]), user.email).toBe(0);
    }
    expect([(await seen(b.clerk, f))[0]?.stage, (await seen(b.president, f))[0]?.record?.proceedings]).toEqual(['SUBMITTED', PROCEEDINGS]);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.minutes-to-sign'`, [b.president.id, f.caseFileId])).toBe(1);
    // The president knows nothing of a draft its clerk still writes.
    const drafted = await file();
    await written(drafted);
    expect([await seen(b.president, drafted), (await seen(b.clerk, drafted)).length]).toEqual([[], 1]);
  });

  it('whoever opens the file once both signed, and nobody else', async () => {
    const { f, minutesId } = await signed();
    await runJobs();
    for (const user of [plaintiffLawyer, defenseLawyer, secondClerk, b.members[0]]) expect((await seen(user, f)).map((m) => m.stage), user.email).toEqual(['SIGNED']);
    expect(await seen(stranger, f)).toEqual([]);
    const { copyId } = await one<{ copyId: string }>(`SELECT d.id AS "copyId" FROM "HearingMinutes" m JOIN "Document" d ON d."attestsDocumentId" = m."documentId" WHERE m.id = $1`, [minutesId]);
    const get = async (user: TestUser) => (await (await as(user)).get(`/api/v1/cases/${f.caseFileId}/documents/${copyId}/file`)).status;
    expect([await get(plaintiffLawyer), await get(stranger)]).toEqual([200, 404]);
  });

  it('a brief not served is not told of in what was submitted (س74)', async () => {
    const f = await file();
    const at = (days: number) => new Date(clock.now().getTime() - days * DAY);
    await brief(f, f.partyIds[1], at(2), at(1));
    await brief(f, f.partyIds[0], at(2), null);
    const minutesId = await written(f);
    await adjourn(f);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect((await seen(plaintiffLawyer, f))[0]?.record?.briefs.map((x) => x.party)).toEqual(['شركة مدعى عليها للاختبار']);
  });

  it('awaits its clerk, then its president, in the list of each, and nobody else', async () => {
    const f = await file();
    const listed = async (user: TestUser, code: string | null) => {
      const subject = await subjectOf(user);
      const where = scopesWhere(subject, clock.now(), code === null ? awaitedScope(subject) : actionScope(subject, code));
      return (await getDb().caseFile.count({ where: { AND: [where, { id: f.caseFileId }] } })) === 1;
    };
    expect([await listed(b.clerk, 'case.minutes.record'), await listed(secondClerk, 'case.minutes.record'), await listed(b.clerk, null)]).toEqual([true, false, false]);
    await adjourn(f);
    expect([await listed(b.clerk, null), await listed(secondClerk, null)]).toEqual([true, false]);
    const minutesId = await written(f);
    expect([await listed(b.clerk, 'case.minutes.sign'), await listed(b.president, 'case.minutes.sign')]).toEqual([true, false]);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    expect([await listed(b.clerk, 'case.minutes.sign'), await listed(b.clerk, 'case.minutes.record'), await listed(b.president, 'case.minutes.sign'), await listed(b.president, 'case.minutes.return')]).toEqual([false, false, true, true]);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect([await listed(b.president, 'case.minutes.sign'), await listed(b.clerk, 'case.minutes.correct'), await listed(secondClerk, 'case.minutes.correct')]).toEqual([false, true, false]);
  });
});

describe('lot 5ج: a withdrawal or a settlement stated in the hearing (arts. 8 and 189)', () => {
  it('is a party’s who attended, of what is its own; it changes nothing of the file', async () => {
    const f = await file();
    const other = await file();
    const claimId = randomUUID();
    await sql(`INSERT INTO "Claim" (id, "caseFileId", "partyId", category, nature, "amountCents", "filedAt") VALUES ($1, $2, $3, 'PRINCIPAL', 'DEBT', 100000, now())`, [claimId, f.caseFileId, f.partyIds[0]]);
    await sql(`INSERT INTO "ClaimParty" ("claimId", "partyId") VALUES ($1, $2)`, [claimId, f.partyIds[0]]);
    const [p, d] = f.partyIds;
    const said = (shape: Record<string, unknown>) => ({ kind: 'ACTION_WITHDRAWN', partyIds: [p], origin: 'ORIGINAL', ...shape });
    for (const declaration of [said({ partyIds: [d] }), said({ partyIds: [other.partyIds[0]] }), said({ origin: undefined }), said({ kind: 'CLAIM_WITHDRAWN', origin: undefined }), said({ kind: 'CLAIM_WITHDRAWN', origin: undefined, claimId: randomUUID() }), said({ kind: 'CONCILIATION', origin: undefined, partyIds: [p, d] }), said({ specialPowerPartyIds: [p] }), said({ kind: 'JUDGED' })]) {
      const res = await write(f, { declarations: [declaration] });
      expect(res.status, JSON.stringify(declaration)).toBe(422);
    }
    const before = await one(`SELECT status::text AS status, facts FROM "CaseFile" WHERE id = $1`, [f.caseFileId]);
    const minutesId = await written(f, { declarations: [said({}), said({ kind: 'CLAIM_WITHDRAWN', origin: undefined, claimId }), said({ kind: 'CONCILIATION', origin: undefined, partyIds: [p, d], text: 'أداء المبلغ على ثلاثة أقساط' })] });
    await adjourn(f);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect((await seen(defenseLawyer, f))[0]?.record?.declarations.map((x) => [x.kind, x.parties.length])).toEqual([['ACTION_WITHDRAWN', 1], ['CLAIM_WITHDRAWN', 1], ['CONCILIATION', 2]]);
    expect(await one(`SELECT status::text AS status, facts FROM "CaseFile" WHERE id = $1`, [f.caseFileId])).toEqual(before);
  });

  it('is asked again on the presences the decision was taken on', async () => {
    const f = await file();
    const minutesId = await written(f, { declarations: [{ kind: 'ACTION_WITHDRAWN', partyIds: [f.partyIds[0]], origin: 'ORIGINAL' }] });
    const absent = [{ partyId: f.partyIds[0], state: 'ABSENT' }, { partyId: f.partyIds[1], state: 'IN_PERSON' }];
    expect((await act(b.clerk, f, 'case.hearing.attendance', { expectedVersion: 1, parties: absent })).status).toBe(200);
    expect((await act(b.president, f, 'case.hearing.return-to-rapporteur', { attendanceVersion: 2, reason: 'استكمال التجهيز', secret: SECRET })).status).toBe(200);
    const res = await clerkSigns(f, minutesId);
    expect([res.status, res.code]).toEqual([422, 'DECLARATION_INVALID']);
  });
});

describe('lot 5ج: «توقيع سجل الجلسة» (arts. 91 and 112)', () => {
  const read = async (user: TestUser, hearingId: string) => {
    return registerOf(await subjectOf(user), await snapshotOf(hearingId));
  };

  it('waits for the closing and for every minutes, then is its clerk’s and its president’s, once each', async () => {
    const { f } = await signed();
    const { hearingId } = f;
    const second = await submitted({ beside: f });
    expect((await register(b.clerk, hearingId)).status).toBe(409);
    expect((await raise(hearingId)).status).toBe(200);
    const pending = await register(b.clerk, hearingId);
    expect([pending.status, pending.code]).toEqual([409, 'HEARING_MINUTES_PENDING']);
    expect((await presidentSigns(second.f, second.minutesId)).status).toBe(200);
    await refusedTo((user) => register(user, hearingId), [secondClerk, otherPresident, b.members[0], b.members[1], courtPresident, registry, plaintiffLawyer]);
    expect((await register(b.president, hearingId)).status).toBe(409);
    expect([(await register(b.clerk, hearingId, { secret: 'wrong-secret-value' })).status, (await register(b.clerk, hearingId, { secret: undefined })).status]).toEqual([422, 422]);
    expect(await count(`SELECT count(*) FROM "HearingRegister" WHERE "hearingId" = $1`, [hearingId])).toBe(0);
    expect((await register(b.clerk, hearingId)).status).toBe(200);
    expect((await register(b.clerk, hearingId)).status).toBe(409);
    expect((await register(b.president, hearingId)).status).toBe(200);
    expect((await register(b.president, hearingId)).status).toBe(409);
    const kept = await read(b.members[0], hearingId);
    expect([kept?.entries.length, kept?.entries.every((e) => e.minutesSha256.length === 64), kept?.signatures.map((x) => [x.userId, x.valid])]).toEqual([2, true, [[b.clerk.id, true], [b.president.id, true]]]);
    expect(kept?.entries.map((e) => e.outcome)).toEqual(['ADJOURNED', 'ADJOURNED']);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'hearing.register.signed' AND details->>'hearingId' = $1`, [hearingId])).toBe(2);
    await expect(read(plaintiffLawyer, hearingId)).rejects.toThrow();
  });

  it('never changes, by any role', async () => {
    const [{ id }] = await sql<{ id: string }>(`SELECT id FROM "HearingRegister" LIMIT 1`) as [{ id: string }];
    for (const run of [sql, (text: string) => runtime().query(text)]) {
      await expect(run(`UPDATE "HearingRegister" SET content = '{}' WHERE id = '${id}'`)).rejects.toThrow();
      await expect(run(`DELETE FROM "HearingRegister"`)).rejects.toThrow();
      await expect(run(`UPDATE "HearingRegisterSignature" SET position = position`)).rejects.toThrow();
      await expect(run(`DELETE FROM "HearingRegisterSignature"`)).rejects.toThrow();
    }
  });
});

describe('lot 5ج: what its review found', () => {
  const RETURNED = { attendanceVersion: 1, reason: 'استكمال التجهيز', secret: SECRET };

  it('R5C-1: the file gone to another panel, its minutes and their annexes stay the president’s of the hearing, who reads nothing else of it', async () => {
    const { f, minutesId } = await submitted();
    const { panelId } = await one<{ panelId: string }>(`SELECT "panelId" FROM "RoleAssignment" WHERE id = $1`, [otherPresident.roleAssignmentId]);
    await sql(`UPDATE "CaseFile" SET "panelId" = $2 WHERE id = $1`, [f.caseFileId, panelId]);
    const awaiting = async (user: TestUser) => minutesAwaiting(await subjectOf(user), await snapshotOf(f.hearingId), clock.now());
    await refusedTo((user) => presidentSigns(f, minutesId, {}, user), [otherPresident, b.members[0], secondClerk]);
    expect((await (await as(b.president)).get(`/api/v1/cases/${f.caseFileId}`)).status).toBe(404);
    // He reads the text on the page of his hearing, and nobody else does.
    expect((await awaiting(b.president)).map((x) => [x.caseFileId, x.views.map((v) => [v.stage, v.may.sign, v.may.giveBack, v.record?.proceedings])])).toEqual([[f.caseFileId, [['SUBMITTED', true, true, PROCEEDINGS]]]]);
    for (const user of [otherPresident, b.clerk, b.members[0]]) expect(await awaiting(user), user.email).toEqual([]);
    const page = async (user: TestUser) => {
      const shown = await renderPage(() => import('@/app/(app)/court/hearings/[hearingId]/page'), await as(user), `/court/hearings/${f.hearingId}`, { hearingId: f.hearingId });
      return shown.kind === 'rendered' ? propsNamed(shown.tree, 'elsewhere').length : shown.kind;
    };
    expect([await page(b.president), await page(b.clerk), await page(otherPresident)]).toEqual([1, 0, 'not-found']);
    expect(await seen(otherPresident, f)).toEqual([]);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect(await awaiting(b.president)).toEqual([]);
    const annex = await correct(f, minutesId);
    expect(annex.status, describeResponse(annex)).toBe(200);
    expect((await one<{ targetPath: string }>(`SELECT "targetPath" FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.minutes-annex-to-sign'`, [b.president.id, f.caseFileId])).targetPath).toBe(`/court/hearings/${f.hearingId}`);
    expect((await awaiting(b.president))[0]?.views[0]?.corrections.map((c) => c.stage)).toEqual(['SUBMITTED']);
    await refusedTo((user) => presidentSigns(f, annex.data!.minutesId, {}, user), [otherPresident]);
    expect((await presidentSigns(f, annex.data!.minutesId)).status).toBe(200);
    expect((await raise(f.hearingId)).status).toBe(200);
    expect([(await register(b.clerk, f.hearingId)).status, (await register(b.president, f.hearingId)).status]).toEqual([200, 200]);
  });

  it('R5C-2: a brief is told of in the minutes of the first hearing decided on after its service, once', async () => {
    const f = await file();
    const now = clock.now().getTime();
    const [p, d] = f.partyIds;
    // Filed and served once the first hearing had begun, before what was decided in it.
    await brief(f, p, new Date(now - 20_000), new Date(now - 10_000));
    await adjourn(f);
    // Filed long before the first hearing, served after it.
    await brief(f, d, new Date(now - 2 * DAY), clock.now());
    const again = await sitAgain(f, b.clerk);
    expect((await act(b.president, again, 'case.hearing.return-to-rapporteur', RETURNED)).status).toBe(200);
    for (const [sitting, party] of [[f, 'شركة مدعية للاختبار'], [again, 'شركة مدعى عليها للاختبار']] as const) {
      await written(sitting);
      const view = (await seen(b.clerk, f)).find((v) => v.listingId === sitting.listingId);
      expect(view?.preview?.record.briefs.map((x) => x.party)).toEqual([party]);
    }
  });

  it('R5C-3: the clerk signs the whole text he read, the minutes and the register', async () => {
    const f = await file();
    const minutesId = await written(f);
    expect((await seen(b.clerk, f))[0]?.preview).toBeNull();
    await adjourn(f);
    const [shown] = await seen(b.clerk, f);
    expect([shown?.preview?.record.proceedings, shown?.preview?.record.decision.kind, shown?.preview?.record.decision.reasonCode]).toEqual([PROCEEDINGS, 'ADJOURNED', 'DEFENCE_TIME']);
    const sha = shown?.preview?.sha256;
    // Something he did not read came in since: a brief served before the decision, as the rows now have it.
    await brief(f, f.partyIds[1], new Date(clock.now().getTime() - 2 * DAY), new Date(clock.now().getTime() - DAY));
    const stale = await clerkSigns(f, minutesId, { contentSha256: sha });
    expect([stale.status, stale.code]).toEqual([409, 'MINUTES_CHANGED']);
    expect((await clerkSigns(f, minutesId, { contentSha256: undefined })).status).toBe(422);
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'HEARING_MINUTES'`, [f.caseFileId])).toBe(0);
    expect((await clerkSigns(f, minutesId)).status).toBe(200);
    const [signedView] = await seen(b.president, f);
    expect([signedView?.record?.briefs.length, signedView?.preview]).toEqual([1, null]);
    expect((await presidentSigns(f, minutesId)).status).toBe(200);
    expect((await raise(f.hearingId)).status).toBe(200);
    for (const user of [b.clerk, b.president]) {
      const wrong = await register(user, f.hearingId, { sha256: NO_TEXT });
      expect([wrong.status, wrong.code]).toEqual([409, 'REGISTER_CHANGED']);
      expect((await register(user, f.hearingId, { sha256: undefined })).status).toBe(422);
      expect((await register(user, f.hearingId)).status).toBe(200);
    }
  });

  it('R5C-4: minutes nobody began await the clerk of their hearing, not the one of the next', async () => {
    const f = await file();
    await adjourn(f);
    await sitAgain(f, secondClerk);
    const awaits = async (user: TestUser) => {
      const subject = await subjectOf(user);
      return (await getDb().caseFile.count({ where: { AND: [scopesWhere(subject, clock.now(), awaitedScope(subject)), { id: f.caseFileId }] } })) === 1;
    };
    expect([await awaits(b.clerk), await awaits(secondClerk)]).toEqual([true, false]);
  });

  it('R5C-5: a register refused for its secret leaves its trace, and nothing of the secret', async () => {
    const { f } = await signed();
    expect((await raise(f.hearingId)).status).toBe(200);
    expect((await register(b.clerk, f.hearingId, { secret: 'wrong-secret-value' })).status).toBe(422);
    const traces = await sql<{ outcome: string; details: Record<string, unknown> }>(`SELECT outcome::text AS outcome, details FROM "Event" WHERE action = 'hearing.register.refused' AND details->>'hearingId' = $1`, [f.hearingId]);
    expect(traces).toEqual([{ outcome: 'DENIED', details: { hearingId: f.hearingId, reason: 'SIGNING_SECRET_INVALID' } }]);
  });
});

describe('lot 5ج: what the database keeps', () => {
  it('no minutes signed change or go, by any role; none change under a signature, nor start on a listing nobody attended', async () => {
    const { minutesId } = await signed();
    const pending = await submitted();
    for (const run of [sql, (text: string) => runtime().query(text)]) {
      await expect(run(`UPDATE "HearingMinutes" SET proceedings = 'آخر' WHERE id = '${minutesId}'`)).rejects.toThrow(/HearingMinutes_guard/);
      await expect(run(`UPDATE "HearingMinutes" SET "signedAt" = NULL WHERE id = '${minutesId}'`)).rejects.toThrow(/HearingMinutes_guard/);
      await expect(run(`UPDATE "HearingMinutes" SET proceedings = 'آخر' WHERE id = '${pending.minutesId}'`)).rejects.toThrow(/HearingMinutes_guard/);
      await expect(run(`UPDATE "HearingMinutes" SET "documentId" = NULL, "circleId" = NULL, "submittedAt" = NULL WHERE id = '${pending.minutesId}'`)).rejects.toThrow(/HearingMinutes_guard/);
      await expect(run(`UPDATE "HearingMinutes" SET "signedAt" = now() WHERE id = '${pending.minutesId}'`)).rejects.toThrow(/HearingMinutes_guard/);
      await expect(run(`DELETE FROM "HearingMinutes"`)).rejects.toThrow();
      await expect(run(`UPDATE "HearingMinutesReturn" SET reason = 'x'`)).rejects.toThrow();
      await expect(run(`DELETE FROM "HearingMinutesReturn"`)).rejects.toThrow();
    }
    const bare = await file({ marked: false });
    const insert = (listing: SittingFile, clerk: string) =>
      sql(`INSERT INTO "HearingMinutes" (id, "caseFileId", "listingId", position, version, "writtenByUserId", "writtenAt") VALUES ($1, $2, $3, 0, 1, $4, now())`, [randomUUID(), listing.caseFileId, listing.listingId, clerk]);
    await expect(insert(bare, b.clerk.id)).rejects.toThrow(/HearingMinutes_guard/);
    await expect(insert(await file(), secondClerk.id)).rejects.toThrow(/HearingMinutes_guard/);
  });

  it('a signature is of the signer whose turn it is, in his role, on the hash of an open circle (IR-28)', async () => {
    const { minutesId } = await submitted();
    const c = await one<{ circleId: string; sha: string; documentId: string }>(`SELECT c.id AS "circleId", c."documentSha256" AS sha, c."documentId" FROM "HearingMinutes" m JOIN "SignatureCircle" c ON c.id = m."circleId" WHERE m.id = $1`, [minutesId]);
    const good = { circleId: c.circleId, position: 1, user: b.president.id, assignment: b.president.roleAssignmentId, role: 'PANEL_PRESIDENT', sha: c.sha };
    const insert = (x: Partial<typeof good>) => {
      const v = { ...good, ...x };
      return sql(`INSERT INTO "Signature" (id, "circleId", position, "signerUserId", "signerRoleAssignmentId", "signerRole", "documentSha256", "signedAt", provider, "providerRef") VALUES ($1, $2, $3, $4, $5, $6, $7, now(), 'SIMULATED', 'ref')`, [randomUUID(), v.circleId, v.position, v.user, v.assignment, v.role, v.sha]);
    };
    for (const wrong of [{ position: 2 }, { position: 0 }, { user: b.members[0].id }, { user: b.clerk.id, assignment: b.clerk.roleAssignmentId, role: 'CLERK_HEARING' }, { assignment: b.members[0].roleAssignmentId }, { role: 'PANEL_MEMBER' }, { sha: 'c'.repeat(64) }]) {
      await expect(insert(wrong), JSON.stringify(wrong)).rejects.toThrow();
    }
    const circle = (shape: { sha?: string; signers?: string; status?: string }) =>
      sql(`INSERT INTO "SignatureCircle" (id, "documentId", purpose, signers, "documentSha256", status, "openedAt") VALUES ($1, $2, 'TEST', $3::jsonb, $4, $5::"CircleStatus", now())`, [
        randomUUID(),
        c.documentId,
        shape.signers ?? JSON.stringify([{ userId: b.clerk.id, roleAssignmentId: b.clerk.roleAssignmentId, role: 'CLERK_HEARING' }]),
        shape.sha ?? c.sha,
        shape.status ?? 'OPEN',
      ]);
    for (const wrong of [{ sha: 'd'.repeat(64) }, { signers: '[]' }, { signers: '{}' }, { status: 'COMPLETED' }]) await expect(circle(wrong), JSON.stringify(wrong)).rejects.toThrow();
    await circle({});
    await expect(sql(`UPDATE "SignatureCircle" SET "completedAt" = now() WHERE id = $1`, [c.circleId])).rejects.toThrow();
    // A circle voided takes no signature.
    await sql(`UPDATE "SignatureCircle" SET status = 'VOIDED', "voidReason" = 'TEST' WHERE id = $1`, [c.circleId]);
    await expect(insert({})).rejects.toThrow();
  });
});

describe('lot 5ج: the signing secret (P3-PRE-02, IR-29)', () => {
  const failures = async (userId: string) => {
    const { createHash } = await import('node:crypto');
    const key = createHash('sha256').update(`signing-secret:${userId}`).digest('hex');
    return count(`SELECT count(*) FROM "AuthAttempt" WHERE kind = 'SIGNING_SECRET' AND "identifierHash" = $1 AND NOT ok`, [key]);
  };

  it('an attempt answered before its secret is checked leaves no failure behind (P3-PRE-02)', async () => {
    const user = await createUser({ roles: ['LAWYER'], label: 'many-tabs' });
    await giveSigningSecret(user.id, SECRET);
    const answers = await Promise.all(Array.from({ length: 8 }, () => checkSigningSecret(user.id, SECRET)));
    expect(answers.every((a) => a === 'OK' || a === 'LOCKED')).toBe(true);
    expect(await failures(user.id)).toBe(0);
    // Two wrong ones later still lock nothing, and the right one signs.
    for (let i = 0; i < 2; i += 1) expect(await checkSigningSecret(user.id, 'wrong-secret-value')).toBe('INVALID_SECRET');
    expect(await checkSigningSecret(user.id, SECRET)).toBe('OK');
  });

  it('never checks more than three wrong secrets, however many come at once, and says once that it locked (IR-29)', async () => {
    const user = await createUser({ roles: ['LAWYER'], label: 'guessed' });
    await giveSigningSecret(user.id, SECRET);
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => checkSigningSecret(user.id, `guess-number-${String(i)}`)));
    expect(answers.filter((a) => a === 'INVALID_SECRET').length).toBeLessThanOrEqual(3);
    for (let i = 0; i < 4; i += 1) await checkSigningSecret(user.id, 'wrong-secret-value');
    expect(await checkSigningSecret(user.id, SECRET)).toBe('LOCKED');
    expect(await failures(user.id)).toBeLessThanOrEqual(3);
    const events = await sql<{ details: Record<string, unknown> }>(`SELECT details FROM "Event" WHERE action = 'signature.secret.locked' AND details->>'userId' = $1`, [user.id]);
    expect(events).toHaveLength(1);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.signature.locked'`, [user.id])).toBe(1);
  });
});
