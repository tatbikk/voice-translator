// Phase 4, lot 4و, written before the code: the expert challenged, replaced, his report returned, his fees fixed and paid
// (docs/phases/phase-4.md, «الشطر 4و»; arts. 83, 86, 106, 118 to 120, 123 to 128 and 195 to 197; س109, س110, س111;
// findings F4-14 to F4-17).
import { randomUUID } from 'node:crypto';
import { actionScope, addDays, authorize, moroccoDay, PROCEDURE_ACTIONS, type RoleCode, type UserSubject } from '@mahkama/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { expertMission } from '@/server/expert/missions';
import { setNationalIdDatabaseForTests } from '@/server/registers/national-id';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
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

let expert: TestUser;
let second: TestUser;
let cashier: TestUser;
let president: TestUser;
let rollEntryId: string;
let secondEntryId: string;

interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
}

async function setup(options: { defendantAccount?: boolean; order?: Record<string, unknown> } = {}): Promise<Setup> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const plaintiff = await createUser({ roles: ['LITIGANT'], label: 'plaintiff' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [plaintiff.id, scenario.plaintiffPartyId]);
  if (options.defendantAccount === false) await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [scenario.defendantPartyId]);
  else {
    const defendant = await createUser({ roles: ['LITIGANT'], label: 'defendant' });
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [defendant.id, scenario.defendantPartyId]);
  }
  for (const user of [scenario.users.rapporteur, scenario.users.plaintiffLawyer, scenario.users.defenseLawyer]) await giveSigningSecret(user.id, SECRET);
  const s = { scenario, file: scenario.caseFileId, judge: scenario.users.rapporteur };
  await must(s.judge, s, 'case.investigation.order', {
    kind: 'EXPERTISE',
    source: 'ORDER',
    requestedByPartyId: scenario.plaintiffPartyId,
    points: ['ما هو مبلغ الرصيد المدين في الحساب الجاري؟'],
    expertEntryId: rollEntryId,
    amountCents: 800_000,
    depositPartyId: scenario.plaintiffPartyId,
    ...options.order,
  });
  return s;
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
const act = (user: TestUser, s: Setup, code: string, body: Record<string, unknown>, options: { key?: string } = {}) =>
  as(user).then((c) => c.post<Record<string, unknown>>(`/api/v1/cases/${s.file}/actions/${code}`, { secret: SECRET, ...body }, options.key ? { headers: { 'idempotency-key': options.key } } : undefined));
const must = async (user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}) => {
  const res = await act(user, s, code, body);
  expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
  return res.data ?? {};
};
const refused = async (statuses: number | number[], user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}) => {
  const res = await act(user, s, code, body);
  expect([statuses].flat(), `${code}: ${describeResponse(res)}`).toContain(res.status);
};
const plaintiffLawyer = (s: Setup) => s.scenario.users.plaintiffLawyer;
const defenseLawyer = (s: Setup) => s.scenario.users.defenseLawyer;
/** The deposit has no signature: its body is the outcome alone. */
const deposit = async (s: Setup) => {
  const res = await (await as(plaintiffLawyer(s))).post(`/api/v1/cases/${s.file}/actions/case.investigation.deposit`, { outcome: 'SUCCEEDED' });
  expect(res.status, describeResponse(res)).toBe(200);
};
async function openFor(s: Setup, who: TestUser, reportDays = 60): Promise<void> {
  await must(who, s, 'case.expert.accept', { noGround: true });
  await must(s.judge, s, 'case.expert.transmit-mission', { documentIds: [s.scenario.applicationDocumentId], briefIds: [], reportDays });
}
async function openMission(options: Parameters<typeof setup>[0] = {}): Promise<Setup> {
  const s = await setup(options);
  await deposit(s);
  await openFor(s, expert);
  return s;
}
const today = () => moroccoDay(clock.now());
const summon = (s: Setup, who = expert, days = 10) => must(who, s, 'case.expert.summon-parties', { date: addDays(today(), days), time: '10:00', place: 'مكتب الخبير' });
const read = async (user: TestUser, s: Setup, documentId: string) => (await (await as(user)).get(`/api/v1/expert/missions/${s.file}/documents/${documentId}`)).status;
const missionOf = async (user: TestUser, s: Setup) => expertMission(await subjectOf(user), s.file, clock.now());
const factsOf = async (s: Setup) => (await caseSnapshot(s.file, clock.now()))?.facts ?? [];
const statusOf = async (s: Setup) => (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [s.file])).status;
const limits = (s: Setup, code: string) => sql<{ status: string; partyId: string | null }>(`SELECT status::text AS status, "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2 ORDER BY "startsAt", id`, [s.file, code]);
const told = (user: TestUser, s: Setup, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);
const latest = (s: Setup) => one<{ id: string; expertUserId: string }>(`SELECT id, "expertUserId" FROM "Investigation" WHERE "caseFileId" = $1 AND latest`, [s.file]);

async function minutes(s: Setup, who = expert) {
  const header = Buffer.from(JSON.stringify({ secret: SECRET, conciliation: 'NOT_RECONCILED', attended: [s.scenario.plaintiffPartyId, s.scenario.defendantPartyId].join(','), attendedCounsel: '' })).toString('base64url');
  const res = await (await as(who)).post(`/api/v1/cases/${s.file}/uploads/case.expert.attendance-minutes`, undefined, { query: { name: 'minutes.pdf' }, rawBody: Buffer.from(pdfBytes('minutes')), headers: { 'content-type': 'application/octet-stream', 'x-certificate': header } });
  return res;
}
async function draft(s: Setup, text: string, who = expert): Promise<string> {
  const client = await as(who);
  const created = await client.post<{ draftId: string }>(`/api/v1/expert/missions/${s.file}/report-drafts`, {});
  expect(created.status, describeResponse(created)).toBe(200);
  const draftId = created.data?.draftId ?? '';
  expect((await client.post(`/api/v1/report-drafts/${draftId}/text`, { text })).status).toBe(200);
  return draftId;
}
async function daysPass(days: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
  await forgetAppClockCache();
  await clock.refresh();
}
/** The defendant served late with the order: its ten days still run (set here, so that no holiday of the calendar decides). */
const stillToChallenge = (s: Setup) =>
  sql(`UPDATE "TimeLimit" SET status = 'RUNNING', "endsAt" = $3 WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" = 'EXPERT_CHALLENGE'`, [s.file, s.scenario.defendantPartyId, new Date(clock.now().getTime() + 3 * 86_400_000)]);
/** A file whose expert reported; every time to challenge him run out unless `soon`. */
async function reported(options: Parameters<typeof setup>[0] & { soon?: boolean } = {}): Promise<Setup> {
  const s = await openMission(options);
  await summon(s, expert, 12);
  await daysPass(13);
  const filed = await minutes(s);
  expect(filed.status, describeResponse(filed)).toBe(200);
  await must(expert, s, 'case.expert.deposit-report', { draftId: await draft(s, 'خلاصة: الرصيد 431.500 درهم.') });
  // Every time to challenge him over, whatever holidays stretched it.
  if (options.soon) await stillToChallenge(s);
  else await daysPass(5);
  return s;
}
const challenge = (s: Setup, extra: Record<string, unknown> = {}) => ({ partyId: s.scenario.defendantPartyId, grounds: ['KINSHIP'], statement: 'قرابة بين الخبير والمدعية', ...extra });
const challengeId = async (s: Setup) => (await one<{ id: string }>(`SELECT id FROM "ExpertChallenge" WHERE "caseFileId" = $1 ORDER BY "filedAt" DESC LIMIT 1`, [s.file])).id;
const ruling = async (s: Setup, extra: Record<string, unknown> = {}) => ({ challengeId: await challengeId(s), rulingDate: today(), operative: 'قررت المحكمة بغرفة المشورة', ...extra });
const replace = (extra: Record<string, unknown> = {}) => ({ ground: 'IMPEDED', expertEntryId: secondEntryId, reason: 'تعذر الإنجاز', ...extra });
const feeOrder = (s: Setup) => one<{ id: string; amountCents: string; finalCents: string; outstandingCents: string }>(`SELECT id, "amountCents"::text, "finalCents"::text, "outstandingCents"::text FROM "ExpertFeeOrder" WHERE "caseFileId" = $1`, [s.file]);
const fix = async (s: Setup, amountCents = 700_000) => must(s.judge, s, 'case.expert.fix-fees', { investigationId: (await latest(s)).id, amountCents, reason: 'بحسب العمل المنجز' });

beforeAll(async () => {
  loadRuleTables();
  expert = await createUser({ roles: ['EXPERT'], label: 'expert-first' });
  second = await createUser({ roles: ['EXPERT'], label: 'expert-second' });
  cashier = await createUser({ roles: ['CLERK_CASHIER'], label: 'cashier' });
  president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  for (const user of [expert, second, cashier, president]) await giveSigningSecret(user.id, SECRET);
  rollEntryId = randomUUID();
  secondEntryId = randomUUID();
  await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبير ألف', 'ACCOUNTING', $2, now()), ($3, 'الخبيرة باء', 'ACCOUNTING', $4, now())`, [rollEntryId, expert.id, secondEntryId, second.id]);
});
afterEach(() => {
  setNationalIdDatabaseForTests(null);
});

// ---------------------------------------------------------------------------

describe('lot 4و: «طلب تجريح الخبير» (art. 126)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await openMission();
    await summon(s);
  });

  it('refuses a request without a ground of the article, for another’s party, or by whoever stands for none', async () => {
    for (const body of [challenge(s, { grounds: [] }), challenge(s, { grounds: ['DISLIKE'] }), challenge(s, { statement: ' ' }), challenge(s, { grounds: ['KINSHIP', 'KINSHIP'] }), challenge(s, { partyId: s.scenario.plaintiffPartyId })]) {
      await refused([403, 422], defenseLawyer(s), s, 'case.expert.challenge', body);
    }
    await refused(422, defenseLawyer(s), s, 'case.expert.challenge', challenge(s, { secret: 'not-the-secret' }));
    await refused([403, 404], s.scenario.users.otherLawyer, s, 'case.expert.challenge', challenge(s));
    expect(await count(`SELECT count(*) FROM "ExpertChallenge" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
  });

  it('suspends the expert at once, told of it: no document, no act of the mission; five days run for the ruling', async () => {
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(200);
    await must(defenseLawyer(s), s, 'case.expert.challenge', challenge(s));
    expect(await told(expert, s, 'notifications.expert.challenged')).toBe(1);
    expect(await told(s.judge, s, 'notifications.case.expert-challenged')).toBe(1);
    expect(await limits(s, 'CHALLENGE_RULING')).toEqual([{ status: 'RUNNING', partyId: s.scenario.defendantPartyId }]);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
    expect(await missionOf(expert, s)).toMatchObject({ open: false, suspended: true, documents: [], points: [] });
    await refused([403, 404], expert, s, 'case.expert.summon-parties', { date: addDays(today(), 20), time: '10:00', place: 'مكتب' });
    expect([403, 404]).toContain((await minutes(s)).status);
    expect((await (await as(expert)).post(`/api/v1/expert/missions/${s.file}/report-drafts`, {})).status).toBe(404);
    // Once for each party; another party keeps its own right.
    await refused([403, 409], defenseLawyer(s), s, 'case.expert.challenge', challenge(s));
  });

  it('is ruled on by what the rapporteur enters, dated between the request and today, once', async () => {
    await refused(403, defenseLawyer(s), s, 'case.expert.challenge.dismiss', await ruling(s));
    await refused(422, s.judge, s, 'case.expert.challenge.dismiss', await ruling(s, { rulingDate: addDays(today(), 1) }));
    await refused(422, s.judge, s, 'case.expert.challenge.dismiss', await ruling(s, { rulingDate: addDays(today(), -1) }));
    await refused(422, s.judge, s, 'case.expert.challenge.dismiss', await ruling(s, { operative: '' }));
    await refused([404, 422], s.judge, s, 'case.expert.challenge.dismiss', await ruling(s, { challengeId: randomUUID() }));
    await must(s.judge, s, 'case.expert.challenge.dismiss', await ruling(s));
    await refused([403, 409], s.judge, s, 'case.expert.challenge.uphold', await ruling(s));
    expect((await limits(s, 'CHALLENGE_RULING')).map((l) => l.status)).toEqual(['MET']);
  });

  it('dismissed, gives the expert his mission back', async () => {
    expect(await told(expert, s, 'notifications.expert.challenge-dismissed')).toBe(1);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(200);
  });

  it('is refused once the party’s ten days ran out, and against an expert the parties agreed on', async () => {
    await daysPass(17);
    await refused(403, plaintiffLawyer(s), s, 'case.expert.challenge', challenge(s, { partyId: s.scenario.plaintiffPartyId }));
    const agreed = await setup({ order: { byAgreement: true } });
    await refused(403, defenseLawyer(agreed), agreed, 'case.expert.challenge', challenge(agreed));
    expect(await limits(agreed, 'EXPERT_CHALLENGE')).toEqual([]);
  });
});

describe('lot 4و: a challenge upheld, and «استبدال الخبير» (arts. 125 and 126)', () => {
  it('removes an expert who had reported: the file in expertise again, his report no investigation, the case not ready', async () => {
    const s = await reported({ soon: true });
    expect(await factsOf(s)).toEqual(expect.arrayContaining(['INVESTIGATION_HELD', 'REPORT_DEPOSITED', 'CHALLENGE_WINDOW_OPEN']));
    // F4-15: a party may still challenge him.
    await refused(403, s.judge, s, 'case.declare-ready', { hearingId: randomUUID() });
    await must(defenseLawyer(s), s, 'case.expert.challenge', challenge(s));
    await refused(403, s.judge, s, 'case.expert.fix-fees', { investigationId: (await latest(s)).id, amountCents: 700_000, reason: 'سبب' });
    await must(s.judge, s, 'case.expert.challenge.uphold', await ruling(s));
    expect(await statusOf(s)).toBe('IN_EXPERTISE');
    const facts = await factsOf(s);
    expect(facts).toEqual(expect.arrayContaining(['INVESTIGATION_ONGOING', 'CHALLENGE_UPHELD']));
    for (const gone of ['INVESTIGATION_HELD', 'REPORT_DEPOSITED', 'EXPERT_STANDING', 'CHALLENGE_PENDING', 'FEES_TO_FIX']) expect(facts, gone).not.toContain(gone);
    expect(await told(expert, s, 'notifications.expert.challenge-upheld')).toBe(1);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
    await must(s.judge, s, 'case.expert.replace', replace({ ground: 'CHALLENGED' }));
    expect((await latest(s)).expertUserId).toBe(second.id);
  });

  it('replaces for a ground the file bears out, by an expert of the roll never named in the measure', async () => {
    const s = await openMission();
    for (const ground of ['DECLINED', 'CHALLENGED', 'LATE']) await refused(409, s.judge, s, 'case.expert.replace', replace({ ground }));
    await refused(422, s.judge, s, 'case.expert.replace', replace({ expertEntryId: rollEntryId }));
    await refused(422, s.judge, s, 'case.expert.replace', replace({ expertEntryId: randomUUID() }));
    await refused(422, s.judge, s, 'case.expert.replace', replace({ reason: '' }));
    await refused([403, 404], expert, s, 'case.expert.replace', replace());
    expect(await count(`SELECT count(*) FROM "Investigation" WHERE "caseFileId" = $1`, [s.file])).toBe(1);
  });

  it('gives the new expert the points and the sum already deposited, the parties told and never summoned; the former reads nothing', async () => {
    const s = await openMission();
    await summon(s);
    const before = await latest(s);
    await must(s.judge, s, 'case.expert.replace', replace());
    const now = await latest(s);
    expect(now.id).not.toBe(before.id);
    const row = await one<{ points: string[]; depositedAt: Date | null; missionNotifiedAt: Date | null; replacesId: string }>(`SELECT points, "depositedAt", "missionNotifiedAt", "replacesId" FROM "Investigation" WHERE id = $1`, [now.id]);
    expect(row).toMatchObject({ points: ['ما هو مبلغ الرصيد المدين في الحساب الجاري؟'], missionNotifiedAt: null, replacesId: before.id });
    expect(row.depositedAt).not.toBeNull();
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_DEPOSIT'`, [s.file])).toBe(1);
    expect(await told(second, s, 'notifications.expert.appointed')).toBe(1);
    expect(await told(expert, s, 'notifications.expert.replaced')).toBe(1);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
    expect(await missionOf(expert, s)).toBeNull();
    await refused(404, expert, s, 'case.expert.summon-parties', { date: addDays(today(), 20), time: '10:00', place: 'مكتب' });
    // Each party served with the new appointment: its ten days run against the new expert, the former's closed.
    expect((await limits(s, 'EXPERT_CHALLENGE')).map((l) => l.status).sort()).toEqual(['CLOSED', 'CLOSED', 'RUNNING', 'RUNNING']);
    expect((await limits(s, 'EXPERT_REPORT')).map((l) => l.status)).toEqual(['CLOSED']);
    expect((await limits(s, 'INVESTIGATION_DEPOSIT')).map((l) => l.status)).toEqual(['MET']);
    expect(await count(`SELECT count(*) FROM "ExpertSession" WHERE "caseFileId" = $1 AND "supersededAt" IS NULL`, [s.file])).toBe(0);
    // The new mission is served, accepted and worked as the first was.
    await openFor(s, second);
    expect(await read(second, s, s.scenario.applicationDocumentId)).toBe(200);
  });

  it('reads the lateness of the expert under way alone: a former’s limit that ran out makes no other late', async () => {
    const s = await setup();
    await deposit(s);
    await openFor(s, expert, 5);
    await daysPass(8);
    expect(await factsOf(s)).toContain('EXPERT_LATE');
    await must(s.judge, s, 'case.expert.replace', replace({ ground: 'LATE' }));
    expect(await factsOf(s)).not.toContain('EXPERT_LATE');
    await openFor(s, second, 30);
    expect(await factsOf(s)).not.toContain('EXPERT_LATE');
  });

  it('keeps the deposit limit of the party charged when the expert who declined is replaced before the deposit', async () => {
    const s = await setup();
    await must(expert, s, 'case.expert.decline', { reason: 'علاقة عمل سابقة' });
    await must(s.judge, s, 'case.expert.replace', replace({ ground: 'DECLINED' }));
    expect((await limits(s, 'INVESTIGATION_DEPOSIT')).map((l) => l.status)).toEqual(['RUNNING']);
    await deposit(s);
    expect((await limits(s, 'INVESTIGATION_DEPOSIT')).map((l) => l.status)).toEqual(['MET']);
    await openFor(s, second);
  });

  it('lets an expert withdraw for a ground of art. 126 after he accepted, and no document is his any more', async () => {
    const s = await openMission();
    await refused(422, expert, s, 'case.expert.recuse', { grounds: [], reason: 'سبب' });
    await must(expert, s, 'case.expert.recuse', { grounds: ['DEBT'], reason: 'دين ظهر بعد القبول' });
    expect(await told(s.judge, s, 'notifications.case.expert-recused')).toBe(1);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
    await must(s.judge, s, 'case.expert.replace', replace({ ground: 'DECLINED' }));
  });
});

describe('lot 4و: the limit of the report (art. 124)', () => {
  it('is extended by the rapporteur, on request or not, to a later day alone; a request refused leaves it as it was', async () => {
    const s = await openMission();
    await refused(422, expert, s, 'case.expert.request-extension', { days: 0, reason: 'سبب' });
    await must(expert, s, 'case.expert.request-extension', { days: 90, reason: 'وثائق كثيرة' });
    await refused(403, expert, s, 'case.expert.request-extension', { days: 90, reason: 'وثائق كثيرة' });
    await refused([403, 404], expert, s, 'case.expert.extend-deadline', { days: 90, reason: 'وثائق كثيرة' });
    await must(s.judge, s, 'case.expert.refuse-extension', { reason: 'الأجل كاف' });
    expect((await limits(s, 'EXPERT_REPORT')).map((l) => l.status)).toEqual(['RUNNING']);
    await refused(422, s.judge, s, 'case.expert.extend-deadline', { days: 30, reason: 'أقصر من الجاري' });
    await must(s.judge, s, 'case.expert.extend-deadline', { days: 90, reason: 'توقف الخبير أثناء التجريح' });
    expect((await limits(s, 'EXPERT_REPORT')).map((l) => l.status).sort()).toEqual(['CLOSED', 'RUNNING']);
    await daysPass(70);
    expect(await factsOf(s)).not.toContain('EXPERT_LATE');
    expect(await told(expert, s, 'notifications.expert.deadline-extended')).toBe(1);
  });
});

describe('lot 4و: «إرجاع التقرير إلى الخبير» (art. 128)', () => {
  it('puts the file back in expertise until the report is completed, without a new sum; the first report never changes', async () => {
    const s = await reported();
    await refused([403, 404], expert, s, 'case.expert.supplement', { draftId: randomUUID() });
    await refused(422, s.judge, s, 'case.expert.return-report', { reason: ' ', reportDays: 15 });
    await must(s.judge, s, 'case.expert.return-report', { reason: 'لم يجب عن النقطة الأولى', reportDays: 15 });
    expect(await statusOf(s)).toBe('IN_EXPERTISE');
    expect(await factsOf(s)).not.toContain('INVESTIGATION_HELD');
    await refused(403, s.judge, s, 'case.declare-ready', { hearingId: randomUUID() });
    await refused(403, s.judge, s, 'case.expert.return-report', { reason: 'مرة أخرى', reportDays: 15 });
    // The documents of the mission are open to him again, for this work.
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(200);
    expect(await missionOf(expert, s)).toMatchObject({ returned: { reason: 'لم يجب عن النقطة الأولى' } });
    await refused(403, expert, s, 'case.expert.request-fee-raise', { amountCents: 900_000, reason: 'عمل إضافي' });
    const draftId = await draft(s, 'تدارك: الجواب عن النقطة الأولى.');
    await refused([403, 404], second, s, 'case.expert.supplement', { draftId });
    await must(expert, s, 'case.expert.supplement', { draftId });
    expect(await statusOf(s)).toBe('IN_PREPARATION');
    expect(await factsOf(s)).toContain('INVESTIGATION_HELD');
    const reports = await sql<{ supplementsReportId: string | null }>(`SELECT "supplementsReportId" FROM "ExpertReport" WHERE "caseFileId" = $1 ORDER BY "filedAt"`, [s.file]);
    expect(reports.map((r) => r.supplementsReportId !== null)).toEqual([false, true]);
    expect((await limits(s, 'EXPERT_REPORT')).map((l) => l.status)).toEqual(['MET', 'MET']);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
  });
});

describe('lot 4و: the fees (arts. 119, 120 and 195 to 197)', () => {
  it('are fixed once, within the sum ordered unless a raise was granted, and served to the parties and the expert', async () => {
    const s = await openMission();
    await refused(403, s.judge, s, 'case.expert.fix-fees', { investigationId: (await latest(s)).id, amountCents: 700_000, reason: 'سبب' });
    await must(expert, s, 'case.expert.request-fee-raise', { amountCents: 1_000_000, reason: 'فروع كثيرة' });
    await summon(s, expert, 12);
    await daysPass(13);
    expect((await minutes(s)).status).toBe(200);
    await must(expert, s, 'case.expert.deposit-report', { draftId: await draft(s, 'خلاصة.') });
    await daysPass(5); // the time to challenge him runs out (art. 114)
    const investigationId = (await latest(s)).id;
    const body = (amountCents: number) => ({ investigationId, amountCents, reason: 'بحسب العمل المنجز' });
    // The request for more is decided first (art. 119).
    await refused(409, s.judge, s, 'case.expert.fix-fees', body(700_000));
    await refused(422, s.judge, s, 'case.expert.decide-fee-raise', { investigationId, grantedCents: 1_100_000, reason: 'أكثر مما طلب' });
    await refused(422, s.judge, s, 'case.expert.decide-fee-raise', { investigationId, grantedCents: 800_000, reason: 'ليس رفعا' });
    await must(s.judge, s, 'case.expert.decide-fee-raise', { investigationId, grantedCents: 950_000, reason: 'فروع كثيرة' });
    await refused(422, s.judge, s, 'case.expert.fix-fees', body(950_001));
    await refused(422, s.judge, s, 'case.expert.fix-fees', { ...body(900_000), paidCents: 1 });
    await must(s.judge, s, 'case.expert.fix-fees', body(900_000));
    // What the advance does not cover is stated (art. 196).
    expect(await feeOrder(s)).toMatchObject({ amountCents: '900000', finalCents: '900000', outstandingCents: '100000' });
    await refused([403, 409], s.judge, s, 'case.expert.fix-fees', body(900_000));
    expect(await count(`SELECT count(*) FROM "ExpertFeeOrder" WHERE "caseFileId" = $1`, [s.file])).toBe(1);
    expect((await limits(s, 'FEE_OBJECTION')).map((l) => l.status)).toEqual(['RUNNING', 'RUNNING', 'RUNNING']);
    expect(await told(expert, s, 'notifications.expert.fees-ordered')).toBe(1);
  });

  it('are paid only on the judge’s leave, once settled, once, and never beyond what the court holds', async () => {
    const s = await reported();
    await fix(s);
    const { id: feeOrderId } = await feeOrder(s);
    await refused(403, s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
    await refused(403, cashier, s, 'case.expert.pay-fees', { feeOrderId });
    await daysPass(17);
    await refused(403, cashier, s, 'case.expert.pay-fees', { feeOrderId });
    await must(s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
    expect(await told(expert, s, 'notifications.expert.fees-ready')).toBe(1);
    for (const user of [s.judge, expert, plaintiffLawyer(s)]) await refused([403, 404], user, s, 'case.expert.pay-fees', { feeOrderId });
    await refused(422, cashier, s, 'case.expert.pay-fees', { feeOrderId, amountCents: 1 });
    // Twice at once, one entry; and the database refuses another.
    const paid = await Promise.all([act(cashier, s, 'case.expert.pay-fees', { feeOrderId }), act(cashier, s, 'case.expert.pay-fees', { feeOrderId })]);
    expect(paid.map((r) => r.status).filter((x) => x === 200)).toHaveLength(1);
    await refused([403, 409], cashier, s, 'case.expert.pay-fees', { feeOrderId });
    expect(await sql(`SELECT "amountCents"::text AS amount FROM "TreasuryEntry" WHERE "caseFileId" = $1 AND direction = 'OUT'`, [s.file])).toEqual([{ amount: '700000' }]);
    const { id: investigationId } = await latest(s);
    const court = await one<{ courtId: string }>(`SELECT "courtId" FROM "CaseFile" WHERE id = $1`, [s.file]);
    const out = (order: string | null, amount: number) =>
      sql(`INSERT INTO "TreasuryEntry" (id, "caseFileId", "courtId", direction, "amountCents", purpose, "investigationId", "feeOrderId", at) VALUES (gen_random_uuid(), $1, $2, 'OUT', $3, 'EXPERT_FEES', $4, $5, now())`, [s.file, court.courtId, amount, investigationId, order]);
    await expect(out(feeOrderId, 1)).rejects.toThrow();
    await expect(out(null, 1)).rejects.toThrow();
    expect(await missionOf(expert, s)).toMatchObject({ fees: { paidCents: 700_000 } });
  });

  it('wait for the objections: within ten days of each one’s own service, ruled on by the president', async () => {
    const s = await reported();
    await fix(s);
    const { id: feeOrderId } = await feeOrder(s);
    await refused([403, 422], defenseLawyer(s), s, 'case.expert.object-fees', { feeOrderId, partyId: s.scenario.plaintiffPartyId, reason: 'سبب' });
    await refused(422, defenseLawyer(s), s, 'case.expert.object-fees', { feeOrderId, partyId: s.scenario.defendantPartyId, reason: '' });
    await must(defenseLawyer(s), s, 'case.expert.object-fees', { feeOrderId, partyId: s.scenario.defendantPartyId, reason: 'مبالغ فيها' });
    await refused([403, 409], defenseLawyer(s), s, 'case.expert.object-fees', { feeOrderId, partyId: s.scenario.defendantPartyId, reason: 'مرة أخرى' });
    await must(expert, s, 'case.expert.object-own-fees', { feeOrderId, reason: 'أقل من العمل' });
    await refused([403, 404], second, s, 'case.expert.object-own-fees', { feeOrderId, reason: 'سبب' });
    await daysPass(17);
    await refused(403, plaintiffLawyer(s), s, 'case.expert.object-fees', { feeOrderId, partyId: s.scenario.plaintiffPartyId, reason: 'خارج الأجل' });
    await refused(403, s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
    await refused(403, s.judge, s, 'case.expert.rule-fee-objection', { feeOrderId, amountCents: 600_000, reason: 'سبب' });
    await refused(422, president, s, 'case.expert.rule-fee-objection', { feeOrderId, amountCents: 900_000, reason: 'فوق المبلغ المحدد' });
    await must(president, s, 'case.expert.rule-fee-objection', { feeOrderId, amountCents: 600_000, reason: 'تخفيض' });
    expect(await feeOrder(s)).toMatchObject({ amountCents: '700000', finalCents: '600000', outstandingCents: '0' });
    await must(s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
    await must(cashier, s, 'case.expert.pay-fees', { feeOrderId });
    expect(await sql(`SELECT "amountCents"::text AS amount FROM "TreasuryEntry" WHERE "caseFileId" = $1 AND direction = 'OUT'`, [s.file])).toEqual([{ amount: '600000' }]);
  });

  it('are fixed and paid for a first expert under a later measure too, who keeps his own report alone (F4-17)', async () => {
    const s = await reported();
    const first = await latest(s);
    await must(s.judge, s, 'case.investigation.order', { kind: 'EXPERTISE', source: 'ORDER', requestedByPartyId: null, points: ['نقطة أخرى'], expertEntryId: secondEntryId, amountCents: 500_000, depositPartyId: s.scenario.plaintiffPartyId });
    const own = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'EXPERT_MINUTES'`, [s.file]);
    expect(await read(expert, s, own.id)).toBe(200);
    expect(await read(second, s, own.id)).toBe(404);
    expect(await read(expert, s, s.scenario.applicationDocumentId)).toBe(404);
    await must(s.judge, s, 'case.expert.fix-fees', { investigationId: first.id, amountCents: 700_000, reason: 'بحسب العمل' });
    const { id: feeOrderId } = await feeOrder(s);
    await must(expert, s, 'case.expert.object-own-fees', { feeOrderId, reason: 'أقل من العمل' });
  });
});

describe('lot 4و: «تقييد أداء بصندوق المحكمة» (art. 119; F4-14; س109)', () => {
  const record = (s: Setup, extra: Record<string, unknown> = {}) => ({ partyId: s.scenario.plaintiffPartyId, receiptReference: `R-${randomUUID().slice(0, 8)}`, paidOn: today(), ...extra });

  it('records the sum of the order, by the cashier alone, for the party charged, a reference once', async () => {
    const s = await setup();
    await refused([403, 404], plaintiffLawyer(s), s, 'case.investigation.record-deposit', record(s));
    await refused(403, s.judge, s, 'case.investigation.record-deposit', record(s));
    await refused(422, cashier, s, 'case.investigation.record-deposit', record(s, { amountCents: 1 }));
    await refused(422, cashier, s, 'case.investigation.record-deposit', record(s, { partyId: s.scenario.defendantPartyId }));
    await refused(422, cashier, s, 'case.investigation.record-deposit', record(s, { paidOn: addDays(today(), 1) }));
    await refused(422, cashier, s, 'case.investigation.record-deposit', record(s, { paidOn: addDays(today(), -1) }));
    await must(cashier, s, 'case.investigation.record-deposit', record(s, { receiptReference: 'SD-77' }));
    expect(await factsOf(s)).toContain('DEPOSIT_MADE');
    expect((await limits(s, 'INVESTIGATION_DEPOSIT')).map((l) => l.status)).toEqual(['MET']);
    expect(await sql(`SELECT method::text AS method, "amountCents"::text AS amount FROM "Payment" WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_DEPOSIT'`, [s.file])).toEqual([{ method: 'COUNTER', amount: '800000' }]);
    expect(await told(expert, s, 'notifications.expert.deposited')).toBe(1);
    await refused(403, cashier, s, 'case.investigation.record-deposit', record(s));
    const other = await setup();
    await refused(409, cashier, other, 'case.investigation.record-deposit', record(other, { receiptReference: 'SD-77' }));
  });

  it('takes a payment made within the limit and recorded after it, never one made after it', async () => {
    const s = await setup();
    const inTime = addDays(today(), 10);
    // The day after the last one the platform computed: a weekend or a holiday moves it (art. 602), so no fixed count of days.
    const { lastDay } = await one<{ lastDay: string }>(`SELECT "lastDay" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'INVESTIGATION_DEPOSIT'`, [s.file]);
    await daysPass((Date.parse(lastDay) - Date.parse(today())) / 86_400_000 + 1);
    expect(today()).toBe(addDays(lastDay, 1));
    await refused(422, cashier, s, 'case.investigation.record-deposit', record(s));
    await must(cashier, s, 'case.investigation.record-deposit', record(s, { paidOn: inTime }));
  });
});

describe('lot 4و: a service that fails during the expertise (art. 86; F4-16; س110)', () => {
  const fail = (s: Setup) =>
    sql(`UPDATE "Envelope" SET status = 'FAILED_MOVED', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_ORDER' AND "partyId" = $2 AND status = 'READY'`, [s.file, s.scenario.defendantPartyId]);
  const party = (s: Setup) => ({ partyId: s.scenario.defendantPartyId });
  const look = async (s: Setup) => {
    const res = await (await as(s.judge)).post(`/api/v1/cases/${s.file}/actions/case.address.lookup`, party(s));
    expect(res.status, describeResponse(res)).toBe(200);
  };
  async function legalAid(): Promise<Setup> {
    // The grant is registered for the party in the case before the order: the order is given here, after it.
    const scenario = await caseScenario({ status: 'IN_PREPARATION' });
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [scenario.defendantPartyId]);
    await giveSigningSecret(scenario.users.rapporteur.id, SECRET);
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES (gen_random_uuid(), $1, $2, 'AJ-1', current_date, now())`, [scenario.caseFileId, scenario.plaintiffPartyId]);
    const s = { scenario, file: scenario.caseFileId, judge: scenario.users.rapporteur };
    await must(s.judge, s, 'case.investigation.order', { kind: 'EXPERTISE', source: 'ORDER', requestedByPartyId: null, points: ['نقطة'], expertEntryId: rollEntryId, depositPartyId: scenario.plaintiffPartyId, legalAidReference: 'AJ-1' });
    return s;
  }

  it('opens no mission under legal aid while a party’s order failed, until the rapporteur establishes it exhausted', async () => {
    const s = await legalAid();
    await fail(s);
    await sql(`UPDATE "Envelope" SET status = 'SERVED', "servedAt" = now(), "dispatchedAt" = now() WHERE "caseFileId" = $1 AND "partyId" = $2 AND status = 'READY'`, [s.file, s.scenario.plaintiffPartyId]);
    await daysPass(17);
    expect(await factsOf(s)).not.toContain('MISSION_READY');
    await refused(403, s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'سبب' });
    await look(s);
    await refused([403, 409], s.judge, s, 'case.expert.service-exhausted', { partyId: s.scenario.plaintiffPartyId, reason: 'بلغ' });
    await refused([403, 404], expert, s, 'case.expert.service-exhausted', { ...party(s), reason: 'سبب' });
    await must(s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'انتقل ولا عنوان آخر' });
    expect(await factsOf(s)).toContain('MISSION_READY');
    expect(await factsOf(s)).not.toContain('CHALLENGE_WINDOW_OPEN');
  });

  it('has the order served again at an address the look-up found, before it is ever established exhausted', async () => {
    const s = await setup({ defendantAccount: false });
    await sql(`UPDATE "CaseParty" SET "personKind" = 'NATURAL', "idNumber" = 'CS445566' WHERE id = $1`, [s.scenario.defendantPartyId]);
    await fail(s);
    setNationalIdDatabaseForTests({ component: { id: 'test', nameKey: 'x', descriptionKey: 'x', replacementKey: 'x', implementation: 'simulated' }, lookup: () => Promise.resolve({ address: 'عنوان آخر', locality: null }) });
    await look(s);
    await refused(409, s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'سبب' });
    const again = await (await as(s.judge)).post(`/api/v1/cases/${s.file}/actions/case.investigation.serve-again`, party(s));
    expect(again.status, describeResponse(again)).toBe(200);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'INVESTIGATION_ORDER' AND status = 'READY'`, [s.file, s.scenario.defendantPartyId])).toBe(1);
    // On its way again: nothing failed any more, and nothing to establish.
    await refused([403, 409], s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'سبب' });
    await fail(s);
    await must(s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'فشل العنوانان' });
  });

  it('lets the minutes be filed of a meeting a party could never be told of, once established exhausted', async () => {
    const s = await openMission({ defendantAccount: false });
    await summon(s);
    await sql(`UPDATE "Envelope" SET status = 'FAILED_UNKNOWN', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND "partyId" = $2 AND status = 'READY'`, [s.file, s.scenario.defendantPartyId]);
    await daysPass(11);
    const header = Buffer.from(JSON.stringify({ secret: SECRET, conciliation: 'NOT_RECONCILED', attended: '', attendedCounsel: '' })).toString('base64url');
    const file = async () => (await as(expert)).post(`/api/v1/cases/${s.file}/uploads/case.expert.attendance-minutes`, undefined, { query: { name: 'minutes.pdf' }, rawBody: Buffer.from(pdfBytes('minutes')), headers: { 'content-type': 'application/octet-stream', 'x-certificate': header } });
    expect((await file()).status).toBe(409);
    await look(s);
    await must(s.judge, s, 'case.expert.service-exhausted', { ...party(s), reason: 'مجهول بالعنوان' });
    const ok = await file();
    expect(ok.status, describeResponse(ok)).toBe(200);
  });
});

describe('lot 4و: an expert’s summons left at the office past its meeting', () => {
  it('is dispatched no more, and holds back no other envelope of the file', async () => {
    const s = await openMission({ defendantAccount: false });
    await summon(s);
    await daysPass(11);
    const { supersedePastMeetings } = await import('@/server/expert/acts');
    expect(await supersedePastMeetings(clock.now())).toBeGreaterThanOrEqual(1);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND status = 'READY'`, [s.file])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_ORDER' AND status = 'READY'`, [s.file])).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Independent review of the lot, written before the repairs (docs/security/phase-4-review.md, «الشطر 4و»).

describe('lot 4و, review: another measure, and the fees, wait for the challenge of the expert who reported (R4F-1, R4F-2)', () => {
  const visit = (s: Setup) => ({ kind: 'SITE_VISIT', source: 'ORDER', requestedByPartyId: null, points: ['معاينة المحل'], amountCents: 100_000, depositPartyId: s.scenario.plaintiffPartyId });

  it('orders no other measure and fixes no fees while a party may still challenge him, or its challenge waits', async () => {
    const s = await reported({ soon: true });
    const investigationId = (await latest(s)).id;
    await refused(403, s.judge, s, 'case.investigation.order', visit(s));
    await refused([403, 409], s.judge, s, 'case.expert.fix-fees', { investigationId, amountCents: 700_000, reason: 'سبب' });
    await must(defenseLawyer(s), s, 'case.expert.challenge', challenge(s));
    await refused(403, s.judge, s, 'case.investigation.order', visit(s));
    await must(s.judge, s, 'case.expert.challenge.dismiss', await ruling(s));
    await daysPass(17);
    await must(s.judge, s, 'case.expert.fix-fees', { investigationId, amountCents: 700_000, reason: 'سبب' });
    await must(s.judge, s, 'case.investigation.order', visit(s));
  });

  it('pays nothing for a report returned and not completed, even authorized before; nor does the database', async () => {
    const s = await reported();
    await fix(s);
    const { id: feeOrderId } = await feeOrder(s);
    await daysPass(17);
    await must(s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
    await must(s.judge, s, 'case.expert.return-report', { reason: 'لم يجب عن النقطة الأولى', reportDays: 15 });
    await refused(403, cashier, s, 'case.expert.pay-fees', { feeOrderId });
    const { id: investigationId } = await latest(s);
    const out = () =>
      sql(`INSERT INTO "TreasuryEntry" (id, "caseFileId", "courtId", direction, "amountCents", purpose, "investigationId", "feeOrderId", at) SELECT gen_random_uuid(), id, "courtId", 'OUT', 700000, 'EXPERT_FEES', $2, $3, now() FROM "CaseFile" WHERE id = $1`, [s.file, investigationId, feeOrderId]);
    await expect(out()).rejects.toThrow(/report/);
    await must(expert, s, 'case.expert.supplement', { draftId: await draft(s, 'تدارك.') });
    await must(cashier, s, 'case.expert.pay-fees', { feeOrderId });
  });

  it('authorizes no payment for a report returned after its fees were fixed', async () => {
    const s = await reported();
    await fix(s);
    const { id: feeOrderId } = await feeOrder(s);
    await daysPass(17);
    await must(s.judge, s, 'case.expert.return-report', { reason: 'لم يجب عن النقطة الأولى', reportDays: 15 });
    expect(await factsOf(s)).not.toContain('FEES_SETTLED');
    await refused([403, 409], s.judge, s, 'case.expert.authorize-payment', { feeOrderId });
  });
});

describe('lot 4و, review: a meeting and its services (R4F-3, R4F-5)', () => {
  it('sees the failure of the summons to the meeting that stands, though an earlier one was served', async () => {
    const s = await openMission({ defendantAccount: false });
    const envelopes = (status: string, extra = '') => sql(`UPDATE "Envelope" SET status = '${status}', "dispatchedAt" = now()${extra} WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND "partyId" = $2 AND status = 'READY'`, [s.file, s.scenario.defendantPartyId]);
    await sql(`UPDATE "Envelope" SET status = 'SERVED', "dispatchedAt" = now(), "servedAt" = now() WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_ORDER' AND status = 'READY'`, [s.file]);
    await summon(s);
    await envelopes('SERVED', ', "servedAt" = now()');
    await summon(s, expert, 20);
    await envelopes('FAILED_MOVED');
    const failedOn = async () => (await caseSnapshot(s.file, clock.now()))?.parties.find((p) => p.partyId === s.scenario.defendantPartyId)?.facts ?? [];
    expect(await failedOn()).toContain('MEASURE_SERVICE_FAILED');
    // The meeting replaced by a third takes its failure with it.
    await summon(s, expert, 30);
    expect(await failedOn()).not.toContain('MEASURE_SERVICE_FAILED');
  });

  it('calls off a meeting to come when the expert is challenged, and keeps one already held', async () => {
    const s = await openMission();
    await summon(s, expert, 12);
    await must(defenseLawyer(s), s, 'case.expert.challenge', challenge(s));
    expect(await told(plaintiffLawyer(s), s, 'notifications.case.expert-challenged')).toBe(1);
    await daysPass(13);
    await must(s.judge, s, 'case.expert.challenge.dismiss', await ruling(s));
    // The meeting fell while he was asked to stop: he summons the parties again.
    expect([403, 409]).toContain((await minutes(s)).status);
    const held = await openMission();
    await summon(held, expert, 12);
    await daysPass(13);
    await stillToChallenge(held);
    await must(defenseLawyer(held), held, 'case.expert.challenge', challenge(held));
    await must(held.judge, held, 'case.expert.challenge.dismiss', await ruling(held));
    const filed = await minutes(held);
    expect(filed.status, describeResponse(filed)).toBe(200);
  });
});

describe('lot 4و, review: the services and the limits of the fees (R4F-4, R4F-6, R4F-7, R4F-8)', () => {
  it('waits for no tenth day that never comes: a refusal of a party whose service was established exhausted', async () => {
    const s = await reported();
    await fix(s);
    await sql(`UPDATE "CaseParty" SET facts = array_append(facts, 'SERVICE_EXHAUSTED') WHERE id = $1`, [s.scenario.defendantPartyId]);
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "investigationId", "createdAt")
               SELECT gen_random_uuid(), "caseFileId", $2, 'FEE_ORDER', 'BAILIFF', 'REFUSED', now(), "documentId", "investigationId", now() FROM "ExpertFeeOrder" WHERE "caseFileId" = $1`, [s.file, s.scenario.defendantPartyId]);
    await daysPass(17);
    expect(await factsOf(s)).toContain('FEES_SETTLED');
  });

  it('ties a limit and an envelope written without their measure to it (the version running during the release, the seed)', async () => {
    const s = await setup();
    const { id } = await latest(s);
    const row = await one<{ investigationId: string | null }>(
      `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", status, computation)
       VALUES (gen_random_uuid(), $1, 'EXPERT_CHALLENGE', gen_random_uuid(), $2, $3, $3::timestamptz + interval '10 days', '2030-01-01', 'RUNNING', '{}'::jsonb) RETURNING "investigationId"`,
      [s.file, s.scenario.defendantPartyId, clock.now()],
    );
    expect(row.investigationId).toBe(id);
    const envelope = await one<{ investigationId: string | null }>(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "documentId", "createdAt")
       SELECT gen_random_uuid(), "caseFileId", $2, 'INVESTIGATION_ORDER', 'BAILIFF', 'READY', "orderDocumentId", now() FROM "Investigation" WHERE id = $1 RETURNING "investigationId"`,
      [id, s.scenario.defendantPartyId],
    );
    expect(envelope.investigationId).toBe(id);
  });

  it('tells a party without counsel what became of its request', async () => {
    const s = await openMission();
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [s.scenario.defendantPartyId]);
    const { litigantUserId } = await one<{ litigantUserId: string }>(`SELECT "litigantUserId" FROM "CaseParty" WHERE id = $1`, [s.scenario.defendantPartyId]);
    await must(plaintiffLawyer(s), s, 'case.expert.challenge', challenge(s, { partyId: s.scenario.plaintiffPartyId }));
    await must(s.judge, s, 'case.expert.challenge.dismiss', await ruling(s));
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.expert-challenge-dismissed'`, [litigantUserId, s.file])).toBe(1);
  });

  it('shows each party its own time to object alone', async () => {
    const { exchangeLimitVisible } = await import('@/server/cases/view');
    const mine = (id: string) => id === 'mine';
    expect(exchangeLimitVisible({ ruleCode: 'FEE_OBJECTION', partyId: 'mine' }, mine)).toBe(true);
    for (const partyId of ['other', null]) expect(exchangeLimitVisible({ ruleCode: 'FEE_OBJECTION', partyId }, mine)).toBe(false);
  });
});

describe('lot 4و: a list holds the files the core grants, and no other', () => {
  it('for each act of a measure, of whoever holds it, on every file the tests above left', async () => {
    const files = await getDb().caseFile.findMany({ select: { id: true, rapporteurUserId: true } });
    const now = clock.now();
    const snapshots = await Promise.all(files.map(async (f) => ({ id: f.id, snapshot: await caseSnapshot(f.id, now) })));
    const acts = PROCEDURE_ACTIONS.filter((a) => a.resource === 'case' && a.station === 6).map((a) => a.code);
    const lawyers = await sql<{ id: string; assignment: string; role: string; court: string | null }>(
      `SELECT DISTINCT ON (u.id) u.id, r.id AS assignment, r.role::text AS role, r."courtId" AS court FROM "User" u JOIN "RoleAssignment" r ON r."userId" = u.id
        WHERE r.role IN ('LAWYER', 'JUDGE_RAPPORTEUR', 'EXPERT', 'CLERK_CASHIER', 'COURT_PRESIDENT', 'LITIGANT') ORDER BY u.id`,
    );
    const granted = new Set<string>();
    for (const u of lawyers) {
      const subject: UserSubject = { kind: 'user', userId: u.id, role: u.role as RoleCode, roleAssignmentId: u.assignment, courtId: u.court, panelId: null, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
      for (const code of acts.filter((c) => PROCEDURE_ACTIONS.find((a) => a.code === c)?.holders.some((h) => h.roles.includes(subject.role)))) {
        // The lists keep to the files whose page the subject opens: the expert has his own space, never a list of files.
        if (subject.role === 'EXPERT') continue;
        const listed = (await getDb().caseFile.findMany({ where: scopesWhere(subject, now, actionScope(subject, code)), select: { id: true } })).map((f) => f.id).sort();
        const decided = snapshots.flatMap(({ id, snapshot }) => (snapshot && authorize(subject, code, { kind: 'case', snapshot }, { mode: 'demo', demoToolsEnabled: true, now }).allowed ? [id] : [])).sort();
        expect(listed, `${code} for ${subject.role}`).toEqual(decided);
        if (decided.length > 0) granted.add(code);
      }
    }
    // Not an empty comparison: acts of each kind were granted somewhere.
    for (const code of ['case.expert.challenge', 'case.expert.replace', 'case.expert.fix-fees', 'case.investigation.record-deposit']) expect([...granted], code).toContain(code);
  });
});
