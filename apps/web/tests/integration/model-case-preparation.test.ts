// Phase 4, lot 4ل, written with the acceptance specification tests/acceptance/model-case-preparation.md: the model case from
// the appearance of the defendants' counsel to «اعتبار القضية جاهزة», the study's stations five and six with the plea of
// incompetence and the public prosecution, each act through its own route as the actor presses it. The set-up (the parties,
// their accounts, the file «في التجهيز», the hearing, the roll of experts) is written as the other lots write it; after it
// no state is written in SQL, except the advance of the platform clock.
//   - condition 1: the briefs are exchanged and none is served but by the rapporteur's «تبليغ المذكرة»;
//   - condition 2: the month counter of art. 104 lapses, is told once, and the file stays open;
//   - condition 3: «اعتبار القضية جاهزة» is not offered before one condition of art. 106, nor with a brief not served and no reason;
//   - condition 4: the expertise from the order to the deposit of its report and the payment of its fees;
//   - condition 5: no mission before the deposit, and no act of the expert records money from the parties;
//   - condition 6: the counter of art. 27 starts only at the judge's confirmation, from the day the plea was made;
//   - condition 7: the prosecution files her conclusions within her time, the rapporteur told.
import { randomUUID } from 'node:crypto';
import { addDays, moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { runMonthCounterLapses } from '@/server/briefs/month-counter';
import { claimsSha256 } from '@/server/briefs/claims';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { expertMission } from '@/server/expert/missions';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const SECRET = ['Signing', 'secret', '2026'].join('-');
const DAY = 86_400_000;
const POWER = 'ينوب الأستاذ عن الطرف بمقتضى نيابة مكتوبة (نص مفترض).';
const PLEA_TEXT = ['أولا: ندفع بعدم الاختصاص النوعي للمحكمة التجارية.', 'ثانيا: واحتياطيا، أدي جزء من الدين.'];
const COUNTER = { nature: 'DAMAGES', amountCents: 6_000_000, description: 'تعويض عن عيوب يدعى وجودها في البضاعة' };
const REPORT_TEXT = 'أولا: أدت المدعى عليها 54.500 درهم.\nثانيا: الرصيد الباقي 431.500 درهم.';

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

let scenario: CaseScenario;
let expert: TestUser;
let cashier: TestUser;
let president: TestUser;
let rollEntryId: string;
let hearingId: string;
let file: { number: number; code: number; year: number };

const state = {
  baa: '',
  jim: '',
  replyBriefId: '',
  counterBriefId: '',
  replyExhibitId: '',
  rejoinderId: '',
  paperBriefId: '',
  postPlaintiffId: '',
  postDefenceId: '',
};

const P = () => scenario.users.plaintiffLawyer;
const D = () => scenario.users.defenseLawyer;
const J = () => scenario.users.rapporteur;
const fileId = () => scenario.caseFileId;

const ok = (res: ApiResponse, what: string): void => {
  expect(res.status, `${what}: ${describeResponse(res)}`).toBe(200);
};
const refusedWith = (statuses: number[], res: ApiResponse, what: string): void => {
  expect(statuses, `${what}: ${describeResponse(res)}`).toContain(res.status);
};
const act = (user: TestUser, code: string, body: Record<string, unknown>) =>
  as(user).then((c) => c.post<Record<string, unknown>>(`/api/v1/cases/${fileId()}/actions/${code}`, body));
const must = async (user: TestUser, code: string, body: Record<string, unknown>) => {
  const res = await act(user, code, body);
  ok(res, code);
  return res.data ?? {};
};
const offered = async (user: TestUser): Promise<string[]> => {
  const res = await (await as(user)).get(`/api/v1/cases/${fileId()}/available-actions`);
  ok(res, 'available actions');
  return (res.data as { actions: { code: string }[] }).actions.map((a) => a.code);
};

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
async function viewOf(user: TestUser) {
  const snapshot = await caseSnapshot(fileId(), clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(fileId(), await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}
const statusOf = async () => (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId()])).status;
const limits = (code: string) => sql<{ status: string; startsAt: Date; lastDay: string }>(`SELECT status::text AS status, "startsAt", "lastDay" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2 ORDER BY "startsAt", id`, [fileId(), code]);
const told = (user: TestUser, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, fileId(), templateKey]);
const readsBrief = async (user: TestUser, briefId: string) => (await (await as(user)).get(`/api/v1/cases/${fileId()}/briefs/${briefId}`)).status;
const readsDocument = async (user: TestUser, documentId: string) => (await (await as(user)).get(`/api/v1/cases/${fileId()}/documents/${documentId}/file`)).status;
const expertReads = async (documentId: string) => (await (await as(expert)).get(`/api/v1/expert/missions/${fileId()}/documents/${documentId}`)).status;

async function daysPass(days: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
  await forgetAppClockCache();
  await clock.refresh();
}

interface DraftOptions {
  readonly kind: string;
  readonly partyId: string;
  readonly paragraphs?: readonly string[];
  readonly exhibit?: string;
  /** a paper brief is filed by the registry from its scan */
  readonly paper?: boolean;
}
/** «إيداع مذكرة» as the screen does it: the draft, its text or its scan, its exhibit. */
async function draftOf(author: TestUser, options: DraftOptions): Promise<string> {
  const client = await as(author);
  const created = await client.post<{ draftId: string }>(`/api/v1/cases/${fileId()}/brief-drafts`, { partyId: options.partyId, kind: options.kind });
  ok(created, `draft ${options.kind}`);
  const draftId = created.data?.draftId ?? '';
  const upload = (path: string, query: Record<string, string>) =>
    client.post(`/api/v1/brief-drafts/${draftId}/${path}`, undefined, { query, rawBody: Buffer.from(pdfBytes(`${path}-${options.kind}`)), headers: { 'content-type': 'application/octet-stream' } });
  if (options.paper) ok(await upload('main', { name: 'scan.pdf' }), 'the scan');
  else ok(await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: (options.paragraphs ?? []).join('\n') }), 'the text');
  if (options.exhibit) ok(await upload('exhibits', { name: 'exhibit.pdf', title: options.exhibit, nature: 'CERTIFIED_COPY' }), 'the exhibit');
  return draftId;
}
/** Files a brief and returns its identifier: signed, electronic by counsel, or on paper by the registry. */
async function fileBrief(author: TestUser, options: DraftOptions): Promise<string> {
  const draftId = await draftOf(author, options);
  const filed = await must(author, options.paper ? 'case.brief.file-paper' : 'case.brief.file', {
    draftId,
    secret: SECRET,
    ...(options.paper ? { originalLocation: 'كتابة الضبط، خزانة المذكرات' } : {}),
  });
  return filed.briefId as string;
}
const serve = (briefId: string, partyIds: readonly string[]) => must(J(), 'case.brief.serve', { briefId, partyIds, secret: SECRET });
const exhibitOf = async (briefId: string) => (await one<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" = $1`, [briefId])).id;
const appear = (user: TestUser, idNumber: string) =>
  as(user).then((c) => c.post<{ caseFileId: string }>('/api/v1/appearances', { courtId: scenario.courtId, ...file, party: { idNumber }, powerText: POWER, secret: SECRET }));

beforeAll(async () => {
  loadRuleTables();
  // The file «في التجهيز» of the model case: the parties, their accounts, the plaintiff's lawyer; the defendants have no counsel yet.
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  state.baa = scenario.defendantPartyId;
  state.jim = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'السيد جيم', 3)`, [state.jim, fileId()]);
  await sql(`UPDATE "CaseParty" SET "idNumber" = 'RC-DEMO-2002' WHERE id = $1`, [state.baa]);
  await sql(`UPDATE "CaseParty" SET "idNumber" = 'DM100301' WHERE id = $1`, [state.jim]);
  await sql(`DELETE FROM "Representation" WHERE "partyId" = $1`, [state.baa]);
  for (const [partyId, label] of [
    [scenario.plaintiffPartyId, 'litigant-alif'],
    [state.baa, 'litigant-baa'],
    [state.jim, 'litigant-jim'],
  ] as const) {
    const litigant = await createUser({ roles: ['LITIGANT'], label });
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [litigant.id, partyId]);
  }
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [fileId(), new Date(clock.now().getTime() - 20 * DAY)]);
  file = await one<{ number: number; code: number; year: number }>(`SELECT number, code, year FROM "CaseFile" WHERE id = $1`, [fileId()]);
  expert = await createUser({ roles: ['EXPERT'], label: 'accounting-expert' });
  cashier = await createUser({ roles: ['CLERK_CASHIER'], label: 'cashier' });
  president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  const { users } = scenario;
  for (const user of [users.plaintiffLawyer, users.defenseLawyer, users.otherLawyer, users.rapporteur, users.otherRapporteur, users.registrationClerk, users.prosecutor, expert, cashier]) {
    await giveSigningSecret(user.id, SECRET);
  }
  rollEntryId = randomUUID();
  await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبير المحاسب', 'ACCOUNTING', $2, now())`, [rollEntryId, expert.id]);
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", "isDemo") VALUES ($1, $2, $3, 'القاعة 2', $4, true)`, [
    hearingId,
    scenario.courtId,
    scenario.panelId,
    new Date(clock.now().getTime() + 300 * DAY),
  ]);
}, 180_000);

describe('the model case, from the appearance of the defendants’ counsel to a case ready (Phase 4, lot 4ل)', () => {
  it('a. «الإدلاء بالنيابة»: counsel appears for شركة باء and for السيد جيم, and the file opens to him', async () => {
    expect((await (await as(D())).get(`/api/v1/cases/${fileId()}/available-actions`)).status).toBe(404);
    ok(await appear(D(), 'RC-DEMO-2002'), 'appearance for شركة باء');
    ok(await appear(D(), 'DM100301'), 'appearance for السيد جيم');
    expect(await count(`SELECT count(*) FROM "Representation" WHERE "lawyerUserId" = $1 AND "endedAt" IS NULL`, [D().id])).toBe(2);
    expect(await offered(D())).toContain('case.brief.file');
    expect(await readsDocument(D(), scenario.applicationDocumentId)).toBe(200);
    for (const user of [J(), P()]) expect(await told(user, 'notifications.case.counsel-appeared')).toBeGreaterThan(0);
  });

  it('b. «إيداع مذكرة»: the reply with its exhibit and the plea, then the counter claim with its fee; hidden from the plaintiff until served', async () => {
    state.replyBriefId = await fileBrief(D(), { kind: 'REPLY', partyId: state.baa, paragraphs: PLEA_TEXT, exhibit: 'سند تسليم' });
    state.replyExhibitId = await exhibitOf(state.replyBriefId);

    const counter = await draftOf(D(), { kind: 'COUNTER_CLAIM', partyId: state.baa, paragraphs: ['نطلب تعويضا عن عيوب البضاعة.'] });
    const stated = await (await as(D())).post<{ fee: { totalCents: number } | null }>(`/api/v1/brief-drafts/${counter}/claims`, { claims: [COUNTER] });
    ok(stated, 'the claims of the draft');
    const fee = stated.data?.fee?.totalCents ?? 0;
    expect(fee).toBeGreaterThan(0);
    // Nothing is filed unpaid.
    refusedWith([422, 402], await act(D(), 'case.brief.file', { draftId: counter, secret: SECRET }), 'unpaid counter claim');
    const filed = await must(D(), 'case.brief.file', { draftId: counter, secret: SECRET, payment: { outcome: 'SUCCEEDED', amountCents: fee, claimsSha256: claimsSha256([COUNTER]) } });
    state.counterBriefId = filed.briefId as string;
    expect(filed.fee).toMatchObject({ amountCents: fee });

    // Condition 1: before «تبليغ المذكرة» the plaintiff's lawyer finds no trace of either.
    for (const briefId of [state.replyBriefId, state.counterBriefId]) expect(await readsBrief(P(), briefId)).toBe(404);
    expect(await readsDocument(P(), state.replyExhibitId)).toBe(404);
    const hers = JSON.stringify(await viewOf(P()), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
    for (const id of [state.replyBriefId, state.counterBriefId, state.replyExhibitId]) expect(hers).not.toContain(id);
    expect(hers).not.toContain(COUNTER.description);
    // A lawyer who does not represent files nothing.
    const stranger = await (await as(scenario.users.otherLawyer)).post(`/api/v1/cases/${fileId()}/brief-drafts`, { partyId: state.baa, kind: 'REPLY' });
    refusedWith([403, 404], stranger, 'a lawyer who does not represent');
    // The month counter of art. 104 opens, for the court only.
    expect((await limits('RETURN_TO_HEARING')).map((l) => l.status)).toEqual(['RUNNING']);
    expect((await viewOf(J())).deadlines.map((d) => d.ruleCode)).toContain('RETURN_TO_HEARING');
    expect((await viewOf(P())).deadlines.map((d) => d.ruleCode)).not.toContain('RETURN_TO_HEARING');
  });

  it('c. condition 3 and 6: «اعتبار القضية جاهزة» is not offered and is refused; no counter of art. 27 runs yet', async () => {
    expect(await offered(J())).not.toContain('case.declare-ready');
    refusedWith([403], await act(J(), 'case.declare-ready', { hearingId, unservedReason: 'سبب', secret: SECRET }), 'declare ready too early');
    expect(await statusOf()).toBe('IN_PREPARATION');
    expect(await limits('INCOMPETENCE_RULING')).toEqual([]);
  });

  it('d. «تبليغ المذكرة» by the rapporteur, and only then the plaintiff’s lawyer reads (condition 1)', async () => {
    for (const user of [P(), D(), scenario.users.otherRapporteur, scenario.users.registrationClerk]) {
      refusedWith([403, 404], await act(user, 'case.brief.serve', { briefId: state.replyBriefId, partyIds: [scenario.plaintiffPartyId], secret: SECRET }), 'service by another');
    }
    expect(await readsBrief(P(), state.replyBriefId)).toBe(404);
    await serve(state.replyBriefId, [scenario.plaintiffPartyId]);
    expect(await readsBrief(P(), state.replyBriefId)).toBe(200);
    expect(await readsDocument(P(), state.replyExhibitId)).toBe(200);
    // Still not the counter claim, until it too is served.
    expect(await readsBrief(P(), state.counterBriefId)).toBe(404);
    await serve(state.counterBriefId, [scenario.plaintiffPartyId]);
    expect(await readsBrief(P(), state.counterBriefId)).toBe(200);
  });

  it('e. the plea: confirmed (eight days from the filing), the prosecution’s time and conclusions, the judgment (conditions 6 and 7)', async () => {
    const filedOn = moroccoDay((await one<{ filedAt: Date }>(`SELECT "filedAt" FROM "Brief" WHERE id = $1`, [state.replyBriefId])).filedAt);
    await daysPass(2);
    await must(J(), 'case.incompetence.confirm', { briefId: state.replyBriefId, secret: SECRET });
    const [limit] = await limits('INCOMPETENCE_RULING');
    expect(limit?.status).toBe('RUNNING');
    expect((await one<{ raisedOn: string }>(`SELECT "raisedOn"::text AS "raisedOn" FROM "IncompetencePlea" WHERE "caseFileId" = $1`, [fileId()])).raisedOn).toBe(filedOn);
    expect((limit?.lastDay ?? '') >= addDays(filedOn, 8)).toBe(true);
    expect((limit?.lastDay ?? '') <= addDays(filedOn, 14)).toBe(true);
    // The confirmation presents the file to the prosecution (lot 4ز): her time runs from her receipt of it.
    const { prosecutor } = scenario.users;
    expect(await offered(prosecutor)).toContain('case.prosecution.receive');
    await must(prosecutor, 'case.prosecution.receive', {});
    await must(prosecutor, 'case.prosecution.request-time', { days: 10 });
    await must(J(), 'case.prosecution.grant-time', { days: 10, secret: SECRET });
    expect((await limits('PROSECUTION_REVIEW')).map((l) => l.status)).toEqual(['RUNNING']);
    await daysPass(3);
    const concluded = await (await as(prosecutor)).post(`/api/v1/cases/${fileId()}/uploads/case.prosecution.conclusions`, undefined, {
      query: { name: 'conclusions.pdf' },
      rawBody: Buffer.from(pdfBytes('conclusions')),
      headers: { 'content-type': 'application/octet-stream' },
    });
    ok(concluded, '«إيداع مستنتجات كتابية»');
    expect((await limits('PROSECUTION_REVIEW')).map((l) => l.status)).toEqual(['MET']);
    expect(await told(J(), 'notifications.case.document-filed')).toBe(1);
    // Not ready while the court has not ruled on its jurisdiction.
    expect(await offered(J())).not.toContain('case.declare-ready');
    await must(J(), 'case.incompetence.record-judgment', { judgmentDate: moroccoDay(clock.now()), competent: true, operative: 'رد الدفع بعدم الاختصاص النوعي.', secret: SECRET });
    expect((await limits('INCOMPETENCE_RULING')).map((l) => l.status)).toEqual(['MET']);
    expect((await caseSnapshot(fileId(), clock.now()))?.facts).not.toContain('INCOMPETENCE_PENDING');
  });

  it('f. «منح أجل للتعقيب», the plaintiff’s reply, then the second brief of the defence on paper («إيداع ورقي»)', async () => {
    await must(J(), 'case.order.reply-deadline', { partyIds: [scenario.plaintiffPartyId], days: 15, secret: SECRET });
    expect((await limits('REPLY')).map((l) => l.status)).toEqual(['RUNNING']);
    await daysPass(2);
    state.rejoinderId = await fileBrief(P(), { kind: 'REJOINDER', partyId: scenario.plaintiffPartyId, paragraphs: ['ننازع في ما تدعيه المدعى عليها من أداء.'] });
    expect((await limits('REPLY')).map((l) => l.status)).toEqual(['MET']);
    expect(await readsBrief(D(), state.rejoinderId)).toBe(404);
    await serve(state.rejoinderId, [state.baa, state.jim]);
    expect(await readsBrief(D(), state.rejoinderId)).toBe(200);

    state.paperBriefId = await fileBrief(scenario.users.registrationClerk, { kind: 'REJOINDER', partyId: state.baa, paper: true, exhibit: 'أصل سند تسليم بتحفظات' });
    expect((await one<{ channel: string; location: string | null }>(`SELECT channel::text AS channel, "paperOriginalLocation" AS location FROM "Brief" WHERE id = $1`, [state.paperBriefId]))).toEqual({ channel: 'PAPER', location: 'كتابة الضبط، خزانة المذكرات' });
    // Counsel of the party reads his own; the plaintiff's lawyer only once served.
    expect(await readsBrief(D(), state.paperBriefId)).toBe(200);
    expect(await readsBrief(P(), state.paperBriefId)).toBe(404);
    await serve(state.paperBriefId, [scenario.plaintiffPartyId]);
    expect(await readsBrief(P(), state.paperBriefId)).toBe(200);
  });

  it('g. the expertise: ordered, no mission before the deposit (condition 5), deposited, accepted, served, the meeting and the report', async () => {
    await must(J(), 'case.investigation.order', {
      kind: 'EXPERTISE',
      source: 'ORDER',
      requestedByPartyId: scenario.plaintiffPartyId,
      points: ['تحديد المبالغ المؤداة فعلا عن الفواتير الست.', 'تحديد رصيد الحساب الباقي عنها.'],
      expertEntryId: rollEntryId,
      amountCents: 800_000,
      depositPartyId: scenario.plaintiffPartyId,
      secret: SECRET,
    });
    expect(await statusOf()).toBe('IN_EXPERTISE');
    expect(await told(expert, 'notifications.expert.appointed')).toBe(1);

    // Condition 5, before the deposit.
    expect(await expertReads(scenario.applicationDocumentId)).toBe(404);
    const mission = { documentIds: [scenario.applicationDocumentId], briefIds: [state.replyBriefId], reportDays: 60, secret: SECRET };
    refusedWith([403], await act(J(), 'case.expert.transmit-mission', mission), 'mission before the deposit');
    const paid = { partyId: scenario.plaintiffPartyId, receiptReference: 'R-1', paidOn: moroccoDay(clock.now()), secret: SECRET };
    for (const [code, body] of [
      ['case.investigation.deposit', { outcome: 'SUCCEEDED' }],
      ['case.investigation.record-deposit', paid],
      ['case.expert.pay-fees', { feeOrderId: randomUUID(), secret: SECRET }],
    ] as const) {
      refusedWith([403, 404], await act(expert, code, body), `the expert records money (${code})`);
    }
    refusedWith([422], await act(expert, 'case.expert.accept', { noGround: true, secret: SECRET, amountCents: 100 }), 'a sum added to the acceptance');
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_DEPOSIT'`, [fileId()])).toBe(0);

    await must(P(), 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    await must(expert, 'case.expert.accept', { noGround: true, secret: SECRET });
    for (const code of ['case.investigation.deposit', 'case.investigation.record-deposit']) expect(await offered(expert).catch(() => [])).not.toContain(code);
    await must(J(), 'case.expert.transmit-mission', mission);
    expect(await expertReads(scenario.applicationDocumentId)).toBe(200);
    for (const other of [state.replyExhibitId, scenario.draftDocumentId, randomUUID()]) expect(await expertReads(other)).toBe(404);
    expect((await (await as(expert)).get(`/api/v1/cases/${fileId()}/documents/${scenario.applicationDocumentId}/file`)).status).toBe(404);

    // The ten days to challenge the expert run from the service of the order: they run out before the meeting.
    await daysPass(15);
    const summons = (days: number) => ({ date: addDays(moroccoDay(clock.now()), days), time: '10:00', place: 'مكتب الخبير، الدار البيضاء', secret: SECRET });
    refusedWith([409], await act(expert, 'case.expert.summon-parties', summons(5)), 'less than five clear days');
    await must(expert, 'case.expert.summon-parties', summons(8));
    await daysPass(9);
    const parties = [scenario.plaintiffPartyId, state.baa, state.jim].join(',');
    const header = Buffer.from(JSON.stringify({ secret: SECRET, conciliation: 'NOT_RECONCILED', attended: parties, attendedCounsel: parties })).toString('base64url');
    const minutes = await (await as(expert)).post(`/api/v1/cases/${fileId()}/uploads/case.expert.attendance-minutes`, undefined, {
      query: { name: 'minutes.pdf' },
      rawBody: Buffer.from(pdfBytes('minutes')),
      headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
    });
    ok(minutes, '«محضر الخبرة»');

    const client = await as(expert);
    const draft = await client.post<{ draftId: string }>(`/api/v1/expert/missions/${fileId()}/report-drafts`, {});
    ok(draft, 'report draft');
    const draftId = draft.data?.draftId ?? '';
    ok(await client.post(`/api/v1/report-drafts/${draftId}/text`, { text: REPORT_TEXT }), 'report text');
    const receipt = await must(expert, 'case.expert.deposit-report', { draftId, secret: SECRET });
    expect(receipt).toMatchObject({ late: false });
    expect(await statusOf()).toBe('IN_PREPARATION');
    expect((await caseSnapshot(fileId(), clock.now()))?.facts).toContain('INVESTIGATION_HELD');
    expect(await told(J(), 'notifications.case.expert-report')).toBe(1);
    const { investigationRegister } = await import('@/server/investigations/view');
    const snapshot = await caseSnapshot(fileId(), clock.now());
    if (!snapshot) throw new Error('no snapshot');
    const rows = await investigationRegister(fileId(), await subjectOf(D()), snapshot, { mode: 'demo', demoToolsEnabled: true, now: clock.now() });
    expect(rows?.[0]?.reports[0]?.paragraphs).toHaveLength(2);
    expect(JSON.stringify(rows?.[0]?.reports[0]?.paragraphs)).toContain('431.500');
    expect((await expertMission(await subjectOf(expert), fileId(), clock.now()))?.fees ?? null).toBeNull();
  });

  it('h. conclusions after the expertise from both sides; not ready while one is not served and no reason given (condition 3)', async () => {
    state.postPlaintiffId = await fileBrief(P(), { kind: 'POST_EXPERTISE', partyId: scenario.plaintiffPartyId, paragraphs: ['نلتمس الحكم بالمبلغ الباقي كما أثبته الخبير.'] });
    state.postDefenceId = await fileBrief(D(), { kind: 'POST_EXPERTISE', partyId: state.baa, paragraphs: ['ننازع في تقدير الخبير.'] });
    expect(await readsBrief(D(), state.postPlaintiffId)).toBe(404);
    expect(await readsBrief(P(), state.postDefenceId)).toBe(404);
    expect(await offered(J())).toContain('case.declare-ready');
    refusedWith([422], await act(J(), 'case.declare-ready', { hearingId, secret: SECRET }), 'ready with a brief not served and no reason');
    expect(await statusOf()).toBe('IN_PREPARATION');
    await serve(state.postPlaintiffId, [state.baa, state.jim]);
    await serve(state.postDefenceId, [scenario.plaintiffPartyId]);
    expect(await readsBrief(D(), state.postPlaintiffId)).toBe(200);
    expect(await readsBrief(P(), state.postDefenceId)).toBe(200);
  });

  it('i. the fees: «بيان الأتعاب», «الأمر بتقدير الأتعاب», the ten days, «الإذن بصرف الأتعاب», «صرف أتعاب الخبير» once (condition 4)', async () => {
    await must(expert, 'case.expert.fee-statement', { amountCents: 650_000, detail: 'دراسة الدفاتر والفواتير واجتماع الأطراف.', secret: SECRET });
    const { id: investigationId } = await one<{ id: string }>(`SELECT id FROM "Investigation" WHERE "caseFileId" = $1 AND latest`, [fileId()]);
    await must(J(), 'case.expert.fix-fees', { investigationId, amountCents: 600_000, reason: 'بحسب العمل المنجز.', secret: SECRET });
    const { id: feeOrderId } = await one<{ id: string }>(`SELECT id FROM "ExpertFeeOrder" WHERE "caseFileId" = $1`, [fileId()]);
    refusedWith([403], await act(J(), 'case.expert.authorize-payment', { feeOrderId, secret: SECRET }), 'leave before the ten days');
    refusedWith([403], await act(cashier, 'case.expert.pay-fees', { feeOrderId, secret: SECRET }), 'payment before the leave');
    await daysPass(17);
    await must(J(), 'case.expert.authorize-payment', { feeOrderId, secret: SECRET });
    await must(cashier, 'case.expert.pay-fees', { feeOrderId, secret: SECRET });
    refusedWith([403, 409], await act(cashier, 'case.expert.pay-fees', { feeOrderId, secret: SECRET }), 'a second payment');
    expect(await sql(`SELECT "amountCents"::text AS amount FROM "TreasuryEntry" WHERE "caseFileId" = $1 AND direction = 'OUT'`, [fileId()])).toEqual([{ amount: '600000' }]);
  });

  it('j. condition 2: the month lapsed, the rapporteur and the president are told once, and the file stays open', async () => {
    const [month] = await limits('RETURN_TO_HEARING');
    expect(month && month.lastDay < moroccoDay(clock.now())).toBe(true);
    expect(await runMonthCounterLapses(clock.now())).toBe(1);
    expect(await runMonthCounterLapses(clock.now())).toBe(0);
    for (const user of [J(), president]) expect(await told(user, 'notifications.case.month-lapsed')).toBe(1);
    expect(await statusOf()).toBe('IN_PREPARATION');
  });

  it('k. «اعتبار القضية جاهزة» with a hearing; a brief filed afterwards is set apart (condition 3)', async () => {
    expect(await offered(J())).toContain('case.declare-ready');
    await must(J(), 'case.declare-ready', { hearingId, secret: SECRET });
    expect(await statusOf()).toBe('READY');
    expect((await one<{ hearing: string }>(`SELECT "nextHearingId" AS hearing FROM "CaseFile" WHERE id = $1`, [fileId()])).hearing).toBe(hearingId);
    expect(await offered(J())).not.toContain('case.declare-ready');
    const late = await fileBrief(D(), { kind: 'POST_EXPERTISE', partyId: state.baa, paragraphs: ['مذكرة أدلي بها بعد الجاهزية.'] });
    expect((await one<{ afterReady: boolean }>(`SELECT "filedAfterReady" AS "afterReady" FROM "Brief" WHERE id = $1`, [late])).afterReady).toBe(true);
    refusedWith([403, 409], await act(J(), 'case.brief.serve', { briefId: late, partyIds: [scenario.plaintiffPartyId], secret: SECRET }), 'service once the case is ready');
    expect(await readsBrief(P(), late)).toBe(404);
    await runJobs();
  });
});
