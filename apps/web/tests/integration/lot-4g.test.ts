// Phase 4, lot 4ز, written before the code: the file presented to the prosecution, her time to read it and her written
// conclusions; the plea that the court has no jurisdiction over the subject matter, its eight days and its judgment
// (docs/phases/phase-4.md, «الشطر 4ز»; arts. 18 to 21, 27, 106 and 602; س39, س69, س107, س112, س113).
import { randomUUID } from 'node:crypto';
import { actionScope, addDays, authorize, moroccoDay, PROCEDURE_ACTIONS, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { dashboardFor } from '@/server/dashboard/service';
import { getDb } from '@/server/db';
import { incompetenceTrackOf, presentationOf } from '@/server/prosecution/view';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createCourt, createUser, type TestUser } from '../helpers/factories';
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

let elsewhere: TestUser;

interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
  readonly prosecutor: TestUser;
}
/** A file in preparation registered twenty days ago, referred to the prosecution unless told otherwise. */
async function setup(options: { referred?: boolean; status?: string } = {}): Promise<Setup> {
  const scenario = await caseScenario({ status: options.status ?? 'IN_PREPARATION' });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2, "referredToProsecutionAt" = $3 WHERE id = $1`, [
    scenario.caseFileId,
    new Date(clock.now().getTime() - 20 * 86_400_000),
    options.referred === false ? null : clock.now(),
  ]);
  const { users } = scenario;
  for (const user of [users.rapporteur, users.plaintiffLawyer, users.defenseLawyer, users.prosecutor, users.registrationClerk]) await giveSigningSecret(user.id, SECRET);
  return { scenario, file: scenario.caseFileId, judge: users.rapporteur, prosecutor: users.prosecutor };
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
const act = (user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}, options: { signed?: boolean; key?: string } = {}) =>
  as(user).then((c) =>
    c.post<Record<string, unknown>>(`/api/v1/cases/${s.file}/actions/${code}`, options.signed === false ? body : { secret: SECRET, ...body }, options.key ? { headers: { 'idempotency-key': options.key } } : undefined),
  );
const must = async (user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}, options: { signed?: boolean } = {}) => {
  const res = await act(user, s, code, body, options);
  expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
  return res.data ?? {};
};
const refused = async (statuses: number | number[], user: TestUser, s: Setup, code: string, body: Record<string, unknown> = {}, options: { signed?: boolean } = {}) => {
  const res = await act(user, s, code, body, options);
  expect([statuses].flat(), `${code}: ${describeResponse(res)}`).toContain(res.status);
};
const PRESENT = 'case.prosecution.present';
const RECEIVE = 'case.prosecution.receive';
const ASK = 'case.prosecution.request-time';
const GRANT = 'case.prosecution.grant-time';
const CONFIRM = 'case.incompetence.confirm';
const RAISE = 'case.incompetence.raise';
const JUDGE = 'case.incompetence.record-judgment';
const receive = (s: Setup) => must(s.prosecutor, s, RECEIVE, {}, { signed: false });
const ask = (s: Setup, days = 10) => must(s.prosecutor, s, ASK, { days }, { signed: false });

async function conclude(user: TestUser, s: Setup) {
  return (await as(user)).post<{ documentId: string }>(`/api/v1/cases/${s.file}/uploads/case.prosecution.conclusions`, undefined, {
    query: { name: 'conclusions.pdf' },
    rawBody: Buffer.from(pdfBytes('conclusions')),
    headers: { 'content-type': 'application/octet-stream' },
  });
}
/** A brief of the defendant with an exhibit, not served: electronic, or scanned by the registry. */
async function brief(s: Setup, channel: 'ELECTRONIC' | 'PAPER' = 'ELECTRONIC'): Promise<{ briefId: string; exhibitId: string | null }> {
  const { users, defendantPartyId } = s.scenario;
  const author = channel === 'ELECTRONIC' ? users.defenseLawyer : users.registrationClerk;
  const client = await as(author);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId: defendantPartyId, kind: 'REPLY' });
  expect(draft.status, describeResponse(draft)).toBe(200);
  const draftId = draft.data?.draftId ?? '';
  const upload = (path: string, query: Record<string, string>) => client.post(`/api/v1/brief-drafts/${draftId}/${path}`, undefined, { query, rawBody: Buffer.from(pdfBytes(path)), headers: { 'content-type': 'application/octet-stream' } });
  if (channel === 'ELECTRONIC') {
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: ندفع بعدم الاختصاص النوعي للمحكمة.' });
    await upload('exhibits', { name: 'contract.pdf', title: 'عقد', nature: 'PHOTOCOPY' });
  } else expect((await upload('main', { name: 'scan.pdf' })).status).toBe(200);
  const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${s.file}/actions/${channel === 'ELECTRONIC' ? 'case.brief.file' : 'case.brief.file-paper'}`, {
    draftId,
    secret: SECRET,
    ...(channel === 'PAPER' ? { originalLocation: 'خزانة الملفات' } : {}),
  });
  expect(filed.status, describeResponse(filed)).toBe(200);
  const briefId = filed.data?.briefId ?? '';
  const [exhibit] = await sql<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" = $1`, [briefId]);
  return { briefId, exhibitId: exhibit?.id ?? null };
}
const readsBrief = async (user: TestUser, s: Setup, briefId: string) => (await (await as(user)).get(`/api/v1/cases/${s.file}/briefs/${briefId}`)).status;
const readsFile = async (user: TestUser, s: Setup, documentId: string | null) => (await (await as(user)).get(`/api/v1/cases/${s.file}/documents/${documentId ?? randomUUID()}/file`)).status;
const factsOf = async (s: Setup) => (await caseSnapshot(s.file, clock.now()))?.facts ?? [];
const limits = (s: Setup, code: string) => sql<{ status: string; lastDay: string; startsAt: Date }>(`SELECT status::text AS status, "lastDay", "startsAt" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2 ORDER BY "startsAt", id`, [s.file, code]);
const events = (s: Setup, action: string) => count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = $2`, [s.file, action]);
const told = (user: TestUser, s: Setup, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);
const today = () => moroccoDay(clock.now());
async function daysPass(days: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
  await forgetAppClockCache();
  await clock.refresh();
}
async function viewOf(user: TestUser, s: Setup) {
  const subject = await subjectOf(user);
  const snapshot = await caseSnapshot(s.file, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(s.file, subject, snapshot);
  if (!view) throw new Error('no view');
  return { view, track: await incompetenceTrackOf(subject, snapshot, clock.now()), presentation: await presentationOf(subject, snapshot, clock.now()) };
}

beforeAll(async () => {
  loadRuleTables();
  const court = await createCourt();
  elsewhere = await createUser({ roles: [{ role: 'PUBLIC_PROSECUTOR', courtId: court.id }], label: 'prosecutor-elsewhere' });
});

// ---------------------------------------------------------------------------

describe('lot 4ز: «عرض الملف على النيابة العامة» (art. 20)', () => {
  it('is the rapporteur’s alone, signed, on a file referred to her, never in deliberation', async () => {
    const s = await setup();
    for (const user of [s.prosecutor, s.scenario.users.plaintiffLawyer, s.scenario.users.registrationClerk]) await refused(403, user, s, PRESENT);
    await refused([403, 404], s.scenario.users.otherRapporteur, s, PRESENT);
    await refused(422, s.judge, s, PRESENT, { secret: 'not-the-secret' });
    await refused(422, s.judge, s, PRESENT, { days: 5 });
    const unreferred = await setup({ referred: false });
    await refused(403, unreferred.judge, unreferred, PRESENT);
    const reserved = await setup({ status: 'IN_DELIBERATION' });
    await refused(403, reserved.judge, reserved, PRESENT);
    for (const f of [s, unreferred, reserved]) {
      expect(await events(f, 'case.prosecution.presented')).toBe(0);
      expect(await factsOf(f)).not.toContain('PRESENTED_TO_PROSECUTION');
    }
  });

  it('opens to her every brief and exhibit filed until then, served or not, and to nobody else; nothing filed since', async () => {
    const s = await setup();
    const { briefId, exhibitId } = await brief(s);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(404);
    expect(await readsFile(s.prosecutor, s, exhibitId)).toBe(404);
    await must(s.judge, s, PRESENT);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(200);
    expect(await readsFile(s.prosecutor, s, exhibitId)).toBe(200);
    expect(await readsBrief(s.scenario.users.plaintiffLawyer, s, briefId)).toBe(404);
    expect(await readsFile(s.scenario.users.plaintiffLawyer, s, exhibitId)).toBe(404);
    expect(await readsBrief(elsewhere, s, briefId)).toBe(404);
    expect(await readsFile(elsewhere, s, exhibitId)).toBe(404);
    expect(await told(s.prosecutor, s, 'notifications.case.prosecution-presented')).toBe(1);
    expect(await told(elsewhere, s, 'notifications.case.prosecution-presented')).toBe(0);

    const since = await brief(s);
    expect(await readsBrief(s.prosecutor, s, since.briefId)).toBe(404);
    expect(await readsFile(s.prosecutor, s, since.exhibitId)).toBe(404);
    // Presented again, all of it is hers.
    await must(s.judge, s, PRESENT);
    expect(await readsBrief(s.prosecutor, s, since.briefId)).toBe(200);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(200);
    // Once the case is reserved for deliberation, what was never served is closed to her again.
    await sql(`UPDATE "CaseFile" SET status = 'IN_DELIBERATION' WHERE id = $1`, [s.file]);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(404);
    expect(await readsFile(s.prosecutor, s, exhibitId)).toBe(404);
  });

  it('answers 404 to the prosecution on a file not referred to her, and on one of another court', async () => {
    const s = await setup({ referred: false });
    await refused(404, s.prosecutor, s, RECEIVE, {}, { signed: false });
    const other = await setup();
    await must(other.judge, other, PRESENT);
    await refused(404, elsewhere, other, RECEIVE, {}, { signed: false });
    expect((await conclude(elsewhere, other)).status).toBe(404);
    expect(await events(other, 'case.prosecution.received')).toBe(0);
  });

  it('is printed with the list of what was presented, for the court and for her', async () => {
    const s = await setup();
    await brief(s);
    await must(s.judge, s, PRESENT);
    const { documentId } = await one<{ documentId: string }>(`SELECT "orderDocumentId" AS "documentId" FROM "ProsecutionPresentation" WHERE "caseFileId" = $1`, [s.file]);
    await runJobs();
    const copy = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "attestsDocumentId" = $1`, [documentId]);
    expect(await readsFile(s.prosecutor, s, copy.id)).toBe(200);
    expect(await readsFile(s.judge, s, copy.id)).toBe(200);
    expect(await readsFile(s.scenario.users.plaintiffLawyer, s, copy.id)).toBe(404);
  });
});

describe('lot 4ز: her time to read the file, from her receipt of it (art. 20, para. 2; س39)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });

  it('is asked for only once the file is presented and received, each once', async () => {
    await refused(403, s.prosecutor, s, RECEIVE, {}, { signed: false });
    await must(s.judge, s, PRESENT);
    await refused(403, s.prosecutor, s, ASK, { days: 10 }, { signed: false });
    await refused(403, s.judge, s, RECEIVE, {}, { signed: false });
    await receive(s);
    expect(await told(s.judge, s, 'notifications.case.prosecution-received')).toBe(1);
    await refused(403, s.prosecutor, s, RECEIVE, {}, { signed: false });
    await refused(403, s.judge, s, GRANT, { days: 10 });
    for (const body of [{ days: 0 }, { days: 1.5 }, { days: 10_000 }, {}]) await refused(422, s.prosecutor, s, ASK, body, { signed: false });
    await ask(s);
    await refused(403, s.prosecutor, s, ASK, { days: 5 }, { signed: false });
    expect(await limits(s, 'PROSECUTION_REVIEW')).toEqual([]);
  });

  it('is fixed by the rapporteur, signed, and counted from the day she received the file, never one already gone', async () => {
    const received = today();
    await daysPass(4);
    await refused(403, s.prosecutor, s, GRANT, { days: 10 });
    await refused(422, s.judge, s, GRANT, { days: 10, secret: 'not-the-secret' });
    for (const days of [0, 3, 4]) await refused(422, s.judge, s, GRANT, { days });
    expect(await limits(s, 'PROSECUTION_REVIEW')).toEqual([]);
    await must(s.judge, s, GRANT, { days: 10 });
    const [limit] = await limits(s, 'PROSECUTION_REVIEW');
    expect(limit).toMatchObject({ status: 'RUNNING' });
    expect(moroccoDay(limit?.startsAt ?? new Date(0)) <= received).toBe(true);
    expect((limit?.lastDay ?? '') >= addDays(received, 10)).toBe(true);
    expect(await told(s.prosecutor, s, 'notifications.case.prosecution-time-fixed')).toBe(1);
    await refused(403, s.judge, s, GRANT, { days: 20 });
    // Her limit and what she asked are the court's and hers, never a party's.
    expect((await viewOf(s.scenario.users.plaintiffLawyer, s)).view.deadlines.map((d) => d.ruleCode)).not.toContain('PROSECUTION_REVIEW');
    expect((await viewOf(s.scenario.users.plaintiffLawyer, s)).presentation).toBeNull();
    expect((await viewOf(s.prosecutor, s)).view.deadlines.map((d) => d.ruleCode)).toContain('PROSECUTION_REVIEW');
    expect((await viewOf(s.prosecutor, s)).presentation).toMatchObject({ requestedDays: 10, grantedDays: 10, late: false });
  });

  it('is met by her conclusions, told to the rapporteur and to the president of the panel', async () => {
    expect((await conclude(s.judge, s)).status).toBe(403);
    const filed = await conclude(s.prosecutor, s);
    expect(filed.status, describeResponse(filed)).toBe(200);
    expect((await limits(s, 'PROSECUTION_REVIEW')).map((l) => l.status)).toEqual(['MET']);
    expect(await told(s.judge, s, 'notifications.case.document-filed')).toBe(1);
    expect(await told(s.scenario.users.panelPresident, s, 'notifications.case.document-filed')).toBe(1);
    expect(await told(s.scenario.users.panelMember, s, 'notifications.case.document-filed')).toBe(0);
    expect((await viewOf(s.judge, s)).presentation).toMatchObject({ late: false, conclusionsDocumentId: filed.data?.documentId });
  });

  it('marks conclusions filed after it, and refuses none before the case is reserved for deliberation', async () => {
    const late = await setup();
    await must(late.judge, late, PRESENT);
    await receive(late);
    await ask(late, 2);
    await must(late.judge, late, GRANT, { days: 2 });
    await daysPass(12);
    expect((await conclude(late.prosecutor, late)).status).toBe(200);
    expect((await viewOf(late.judge, late)).presentation).toMatchObject({ late: true });
    expect((await limits(late, 'PROSECUTION_REVIEW')).map((l) => l.status)).not.toContain('MET');
    await sql(`UPDATE "CaseFile" SET status = 'IN_DELIBERATION' WHERE id = $1`, [late.file]);
    expect((await conclude(late.prosecutor, late)).status).toBe(403);
  });

  it('starts anew with a new presentation: the time running ends, and she receives the file again', async () => {
    const again = await setup();
    await must(again.judge, again, PRESENT);
    await receive(again);
    await ask(again);
    await must(again.judge, again, GRANT, { days: 10 });
    await must(again.judge, again, PRESENT);
    expect((await limits(again, 'PROSECUTION_REVIEW')).map((l) => l.status)).toEqual(['CLOSED']);
    await refused(403, again.judge, again, GRANT, { days: 10 });
    await receive(again);
    expect(await count(`SELECT count(*) FROM "ProsecutionPresentation" WHERE "caseFileId" = $1 AND "supersededAt" IS NULL`, [again.file])).toBe(1);
  });
});

describe('lot 4ز: the plea confirmed by the rapporteur (art. 27; س107)', () => {
  it('is his alone, on a brief of the file: no limit, no referral and no event of a refusal', async () => {
    const s = await setup({ referred: false });
    await refused(403, s.judge, s, CONFIRM, { briefId: randomUUID() });
    const { briefId } = await brief(s);
    const foreign = await setup();
    const other = await brief(foreign);
    for (const user of [s.scenario.users.defenseLawyer, s.scenario.users.plaintiffLawyer, s.scenario.users.registrationClerk]) await refused(403, user, s, CONFIRM, { briefId });
    await refused(404, s.judge, s, CONFIRM, { briefId: other.briefId });
    await refused(404, s.judge, s, CONFIRM, { briefId: randomUUID() });
    await refused(422, s.judge, s, CONFIRM, { briefId, secret: 'not-the-secret' });
    // The day of an electronic brief is the day it was filed: nobody states another.
    await refused(422, s.judge, s, CONFIRM, { briefId, stampedOn: today() });
    await refused(422, s.judge, s, CONFIRM, { briefId, raisedOn: addDays(today(), -3) });
    expect(await limits(s, 'INCOMPETENCE_RULING')).toEqual([]);
    expect(await events(s, 'case.incompetence.confirmed')).toBe(0);
    expect(await count(`SELECT count(*) FROM "CaseReferral" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
    expect(await factsOf(s)).not.toContain('REFERRED_TO_PROSECUTION');
  });

  it('runs eight days from the day the brief was filed, whenever he confirms it, and presents the file to the prosecution', async () => {
    const s = await setup({ referred: false });
    const { briefId, exhibitId } = await brief(s);
    const filed = await one<{ filedAt: Date }>(`SELECT "filedAt" FROM "Brief" WHERE id = $1`, [briefId]);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(404);
    await daysPass(3);
    await must(s.judge, s, CONFIRM, { briefId });
    const [limit] = await limits(s, 'INCOMPETENCE_RULING');
    expect(limit?.startsAt.getTime()).toBeLessThanOrEqual(clock.now().getTime() - 2 * 86_400_000);
    const plea = await one<{ raisedOn: string; mode: string }>(`SELECT "raisedOn"::text AS "raisedOn", mode::text AS mode FROM "IncompetencePlea" WHERE "caseFileId" = $1`, [s.file]);
    expect(plea).toEqual({ raisedOn: moroccoDay(filed.filedAt), mode: 'PLEA' });
    // Art. 602: neither the day it was made nor the last day counts.
    expect((limit?.lastDay ?? '') >= addDays(plea.raisedOn, 8)).toBe(true);
    expect((limit?.lastDay ?? '') <= addDays(plea.raisedOn, 14)).toBe(true);
    const referral = await one<{ article: number; item: number; ground: string; reasonCode: string }>(`SELECT article, item, ground::text AS ground, "reasonCode" FROM "CaseReferral" WHERE "caseFileId" = $1`, [s.file]);
    expect(referral).toEqual({ article: 20, item: 2, ground: 'COMMUNICATION', reasonCode: 'INCOMPETENCE' });
    expect(await told(s.prosecutor, s, 'notifications.case.incompetence-confirmed')).toBe(1);
    expect(await readsBrief(s.prosecutor, s, briefId)).toBe(200);
    expect(await readsFile(s.prosecutor, s, exhibitId)).toBe(200);
    // Once for the file: neither again, nor of the court's own motion.
    await refused(403, s.judge, s, CONFIRM, { briefId });
    await refused(403, s.judge, s, RAISE, { raisedOn: today(), reason: 'سبب' });
    expect(await limits(s, 'INCOMPETENCE_RULING')).toHaveLength(1);
  });

  it('on a paper brief, runs from the day of the registry’s stamp the rapporteur reads on its scan', async () => {
    const s = await setup({ referred: false });
    const { briefId } = await brief(s, 'PAPER');
    await refused(422, s.judge, s, CONFIRM, { briefId });
    await refused(422, s.judge, s, CONFIRM, { briefId, stampedOn: addDays(today(), 1) });
    const registered = await one<{ at: Date }>(`SELECT "registeredAt" AS at FROM "CaseFile" WHERE id = $1`, [s.file]);
    await refused(422, s.judge, s, CONFIRM, { briefId, stampedOn: addDays(moroccoDay(registered.at), -1) });
    expect(await limits(s, 'INCOMPETENCE_RULING')).toEqual([]);
    const stampedOn = addDays(today(), -2);
    await must(s.judge, s, CONFIRM, { briefId, stampedOn });
    expect((await one<{ raisedOn: string }>(`SELECT "raisedOn"::text AS "raisedOn" FROM "IncompetencePlea" WHERE "caseFileId" = $1`, [s.file])).raisedOn).toBe(stampedOn);
    const [limit] = await limits(s, 'INCOMPETENCE_RULING');
    expect(limit?.startsAt.getTime()).toBeLessThan(clock.now().getTime() - 86_400_000);
  });

  it('is told to no party that may not read the brief yet: neither the track, nor its limit, nor the timeline', async () => {
    const s = await setup({ referred: false });
    const { briefId } = await brief(s);
    await must(s.judge, s, CONFIRM, { briefId });
    const { plaintiffLawyer, defenseLawyer } = s.scenario.users;
    const opponent = await viewOf(plaintiffLawyer, s);
    expect(opponent.track).toBeNull();
    expect(opponent.view.deadlines.map((d) => d.ruleCode)).not.toContain('INCOMPETENCE_RULING');
    expect(opponent.view.timeline.filter((e) => /incompetence|prosecution/.test(`${e.action} ${e.detailAction ?? ''}`))).toEqual([]);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2`, [plaintiffLawyer.id, s.file])).toBe(0);
    for (const user of [defenseLawyer, s.judge, s.prosecutor]) {
      const own = await viewOf(user, s);
      expect(own.track, user.id).toMatchObject({ mode: 'PLEA', judgment: null });
      expect(own.view.deadlines.map((d) => d.ruleCode), user.id).toContain('INCOMPETENCE_RULING');
    }
    // Nor by the approaching limits of his dashboard, where the month counter of that brief stays the court's too (R4C-1).
    const near = async (user: TestUser) => (await dashboardFor(await subjectOf(user), null, { mode: 'demo', demoToolsEnabled: true, now: clock.now() })).deadlines.rows.filter((d) => d.caseFileId === s.file).map((d) => d.ruleCode);
    await sql(`UPDATE "TimeLimit" SET "endsAt" = $2 WHERE "caseFileId" = $1 AND status = 'RUNNING'`, [s.file, new Date(clock.now().getTime() + 86_400_000)]);
    expect(await near(plaintiffLawyer)).toEqual([]);
    expect(await near(defenseLawyer)).toEqual(['INCOMPETENCE_RULING']);
    expect(await near(s.prosecutor)).toEqual(['INCOMPETENCE_RULING']);
    expect((await near(s.judge)).sort()).toEqual(['INCOMPETENCE_RULING', 'RETURN_TO_HEARING']);
    await must(s.judge, s, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId] });
    expect(await near(plaintiffLawyer)).toEqual(['INCOMPETENCE_RULING']);
    expect((await viewOf(plaintiffLawyer, s)).track).toMatchObject({ mode: 'PLEA' });
  });
});

describe('lot 4ز: raised by the court of its own motion (art. 27, para. 1; ت-047)', () => {
  it('needs a reason and a day between the registration and today', async () => {
    const s = await setup({ referred: false, status: 'RAPPORTEUR_ASSIGNED' });
    for (const body of [{ raisedOn: today() }, { raisedOn: today(), reason: ' ' }, { raisedOn: addDays(today(), 1), reason: 'سبب' }, { raisedOn: addDays(today(), -40), reason: 'سبب' }, { reason: 'سبب' }]) await refused(422, s.judge, s, RAISE, body);
    for (const user of [s.scenario.users.plaintiffLawyer, s.scenario.users.registrationClerk]) await refused(403, user, s, RAISE, { raisedOn: today(), reason: 'سبب' });
    expect(await limits(s, 'INCOMPETENCE_RULING')).toEqual([]);
    expect(await count(`SELECT count(*) FROM "IncompetencePlea" WHERE "caseFileId" = $1`, [s.file])).toBe(0);
  });

  it('appears in the file at the day he fixed, told to the parties and to the prosecution', async () => {
    const s = await setup({ referred: false, status: 'RAPPORTEUR_ASSIGNED' });
    const raisedOn = addDays(today(), -1);
    await must(s.judge, s, RAISE, { raisedOn, reason: 'النزاع إداري' });
    for (const user of [s.scenario.users.plaintiffLawyer, s.scenario.users.defenseLawyer, s.prosecutor]) {
      expect(await told(user, s, 'notifications.case.incompetence-raised'), user.id).toBe(1);
      expect((await viewOf(user, s)).track, user.id).toMatchObject({ mode: 'EX_OFFICIO', raisedOn });
    }
    expect(await limits(s, 'INCOMPETENCE_RULING')).toHaveLength(1);
  });
});

describe('lot 4ز: the separate judgment entered by the rapporteur (art. 27, para. 3; س113)', () => {
  const ruling = (extra: Record<string, unknown> = {}) => ({ judgmentDate: today(), competent: true, operative: 'حكمت المحكمة باختصاصها النوعي', unservedReason: 'تعذر تبليغ المذكرة قبل البت', ...extra });

  it('waits for a plea, is dated between it and today, and is entered once', async () => {
    const s = await setup({ referred: false });
    await refused(403, s.judge, s, JUDGE, ruling());
    const { briefId } = await brief(s);
    await daysPass(1);
    await must(s.judge, s, CONFIRM, { briefId });
    await refused(403, s.scenario.users.defenseLawyer, s, JUDGE, ruling());
    await refused(403, s.prosecutor, s, JUDGE, ruling());
    for (const extra of [{ judgmentDate: addDays(today(), 1) }, { judgmentDate: addDays(today(), -2) }, { operative: '' }, { competent: undefined }, { secret: 'not-the-secret' }]) await refused(422, s.judge, s, JUDGE, ruling(extra));
    expect(await events(s, 'case.incompetence.judged')).toBe(0);
    await must(s.judge, s, JUDGE, ruling());
    expect((await limits(s, 'INCOMPETENCE_RULING')).map((l) => l.status)).toEqual(['MET']);
    for (const user of [s.scenario.users.plaintiffLawyer, s.scenario.users.defenseLawyer, s.prosecutor]) expect(await told(user, s, 'notifications.case.incompetence-judged'), user.id).toBe(1);
    expect((await viewOf(s.scenario.users.plaintiffLawyer, s)).track).toMatchObject({ judgment: { competent: true, date: today(), copyDocumentId: null } });
    // Its link is its printed copy, never the signed record it was printed from.
    await runJobs();
    const copyId = (await viewOf(s.scenario.users.plaintiffLawyer, s)).track?.judgment?.copyDocumentId ?? null;
    expect(await one<{ docType: string; mediaType: string }>(`SELECT "docType", "mediaType" FROM "Document" WHERE id = $1`, [copyId])).toEqual({ docType: 'ORDER_COPY', mediaType: 'application/pdf' });
    expect(await readsFile(s.scenario.users.plaintiffLawyer, s, copyId)).toBe(200);
    await refused(403, s.judge, s, JUDGE, ruling({ competent: false }));
    await refused(403, s.judge, s, CONFIRM, { briefId });
  });

  it('holds «اعتبار القضية جاهزة» back until then, and for good when the court has no jurisdiction', async () => {
    const s = await setup({ referred: false });
    await sql(`INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", status, computation)
      SELECT gen_random_uuid(), $1, 'REPLY', id, $2, now() - interval '9 days', now() - interval '2 days', '2026-01-01', 'ELAPSED', '{}'::jsonb FROM "RuleSet" WHERE kind = 'TIME_LIMITS' LIMIT 1`, [s.file, s.scenario.defendantPartyId]);
    const hearingId = randomUUID();
    await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", "isDemo") VALUES ($1, $2, $3, 'القاعة 2', $4, true)`, [hearingId, s.scenario.courtId, s.scenario.panelId, new Date(clock.now().getTime() + 20 * 86_400_000)]);
    const ready = 'case.declare-ready';
    const allowed = async () => {
      const snapshot = await caseSnapshot(s.file, clock.now());
      if (!snapshot) throw new Error('no snapshot');
      return authorize(await subjectOf(s.judge), ready, { kind: 'case', snapshot }, { mode: 'demo', demoToolsEnabled: true, now: clock.now() }).allowed;
    };
    expect(await allowed()).toBe(true);
    await must(s.judge, s, RAISE, { raisedOn: today(), reason: 'النزاع إداري' });
    await refused(403, s.judge, s, ready, { hearingId, unservedReason: null });
    await must(s.judge, s, JUDGE, ruling({ competent: false, operative: 'حكمت المحكمة بعدم اختصاصها النوعي' }));
    await refused(403, s.judge, s, ready, { hearingId, unservedReason: null });
    expect(await factsOf(s)).toContain('COURT_INCOMPETENT');
  });
});

describe('lot 4ز: what the database keeps, and what the lists select', () => {
  it('keeps the day of a plea, its brief and what was presented as they were written, and one plea a file', async () => {
    const s = await setup({ referred: false });
    const { briefId } = await brief(s);
    await must(s.judge, s, CONFIRM, { briefId });
    await expect(sql(`UPDATE "IncompetencePlea" SET "raisedOn" = "raisedOn" - 3 WHERE "caseFileId" = $1`, [s.file])).rejects.toThrow();
    await expect(sql(`UPDATE "ProsecutionPresentation" SET "briefIds" = '{}' WHERE "caseFileId" = $1`, [s.file])).rejects.toThrow();
    await receive(s);
    await expect(sql(`UPDATE "ProsecutionPresentation" SET "receivedAt" = now() - interval '5 days' WHERE "caseFileId" = $1`, [s.file])).rejects.toThrow();
    await must(s.judge, s, JUDGE, { judgmentDate: today(), competent: true, operative: 'منطوق', unservedReason: 'سبب' });
    await expect(sql(`UPDATE "IncompetencePlea" SET competent = false WHERE "caseFileId" = $1`, [s.file])).rejects.toThrow();
    await expect(getDb().incompetencePlea.deleteMany({ where: { caseFileId: s.file } })).rejects.toThrow();
  });

  it('selects, for each act of the lot, the files the core grants and no other', async () => {
    const files: Setup[] = [];
    const at = async (steps: readonly ((s: Setup) => Promise<unknown>)[], options: Parameters<typeof setup>[0] = {}) => {
      const s = await setup(options);
      for (const step of steps) await step(s);
      files.push(s);
    };
    const present = (s: Setup) => must(s.judge, s, PRESENT);
    const confirm = async (s: Setup) => must(s.judge, s, CONFIRM, { briefId: (await brief(s)).briefId });
    await at([], { referred: false });
    await at([(s) => brief(s)]);
    await at([present]);
    await at([present, receive]);
    await at([present, receive, (s) => ask(s)]);
    await at([present, receive, (s) => ask(s), (s) => must(s.judge, s, GRANT, { days: 10 })]);
    await at([present, receive, async (s) => {
      expect((await conclude(s.prosecutor, s)).status).toBe(200);
    }]);
    await at([confirm], { referred: false });
    await at([confirm, (s) => must(s.judge, s, JUDGE, { judgmentDate: today(), competent: false, operative: 'منطوق', unservedReason: 'سبب' })], { referred: false });
    const codes = [PRESENT, RECEIVE, ASK, GRANT, CONFIRM, RAISE, JUDGE, 'case.declare-ready', 'case.investigation.order'];
    expect(codes.filter((c) => !PROCEDURE_ACTIONS.some((a) => a.code === c))).toEqual([]);
    const granted = new Set<string>();
    for (const s of files) {
      const snapshot = await caseSnapshot(s.file, clock.now());
      if (!snapshot) throw new Error('no snapshot');
      for (const user of [s.judge, s.prosecutor]) {
        const subject = await subjectOf(user);
        for (const code of codes) {
          const core = authorize(subject, code, { kind: 'case', snapshot }, { mode: 'demo', demoToolsEnabled: true, now: clock.now() }).allowed;
          const listed = (await getDb().caseFile.count({ where: { AND: [{ id: s.file }, scopesWhere(subject, clock.now(), actionScope(subject, code))] } })) > 0;
          expect(listed, `${code} on ${String(files.indexOf(s))}`).toBe(core);
          if (core) granted.add(code);
        }
      }
    }
    for (const code of codes.slice(0, 7)) expect([...granted], code).toContain(code);
  });
});

// ---------------------------------------------------------------------------
// The independent review of the lot (docs/security/phase-4-review.md, «الشطر 4ز»), each written before its repair.

describe('lot 4ز, review: a plea ruled on before its brief was served (R4G-1), and what the prosecution wrote of it (R4G-2)', () => {
  it('asks the rapporteur why the brief was not served, and records it with the judgment', async () => {
    const s = await setup({ referred: false });
    const { briefId } = await brief(s);
    await must(s.judge, s, CONFIRM, { briefId });
    const judgment = { judgmentDate: today(), competent: true, operative: 'منطوق' };
    const res = await act(s.judge, s, JUDGE, judgment);
    expect([res.status, res.error?.code], describeResponse(res)).toEqual([422, 'PLEA_UNSERVED_REASON_REQUIRED']);
    await must(s.judge, s, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId] });
    await must(s.judge, s, JUDGE, judgment);
  });

  it('keeps conclusions filed on it from the opponent until the brief is served or the plea ruled on', async () => {
    const s = await setup({ referred: false });
    const { briefId } = await brief(s);
    await must(s.judge, s, CONFIRM, { briefId });
    const { plaintiffLawyer, defenseLawyer, panelPresident } = s.scenario.users;
    const documentId = (await conclude(s.prosecutor, s)).data?.documentId ?? '';
    expect(await readsFile(plaintiffLawyer, s, documentId)).toBe(404);
    expect((await viewOf(plaintiffLawyer, s)).view.documents.map((d) => d.id)).not.toContain(documentId);
    expect(await told(plaintiffLawyer, s, 'notifications.case.document-filed')).toBe(0);
    for (const user of [defenseLawyer, s.judge, s.prosecutor, panelPresident]) expect(await readsFile(user, s, documentId), user.id).toBe(200);
    expect(await told(defenseLawyer, s, 'notifications.case.document-filed')).toBe(1);
    await must(s.judge, s, 'case.brief.serve', { briefId, partyIds: [s.scenario.plaintiffPartyId] });
    expect(await readsFile(plaintiffLawyer, s, documentId)).toBe(200);
  });
});

describe('lot 4ز, review: what is late, and what is in time (R4G-4, R4G-5), and what the log keeps (R4G-8)', () => {
  it('marks each conclusions by its own day and time, whatever presentation or outage came after', async () => {
    const s = await setup();
    await must(s.judge, s, PRESENT);
    await receive(s);
    await ask(s, 2);
    await must(s.judge, s, GRANT, { days: 2 });
    const first = (await conclude(s.prosecutor, s)).data?.documentId;
    await daysPass(12);
    const second = (await conclude(s.prosecutor, s)).data?.documentId;
    const marks = async () => (await viewOf(s.judge, s)).presentation?.conclusions.map((c) => [c.documentId, c.late]);
    expect(await marks()).toEqual([[first, false], [second, true]]);
    await must(s.judge, s, PRESENT);
    expect(await marks()).toEqual([[first, false], [second, true]]);
    // An outage recorded since extends the last day past the second (art. 639): late no more.
    await sql(`UPDATE "TimeLimit" SET "endsAt" = $2 WHERE "caseFileId" = $1 AND "ruleCode" = 'PROSECUTION_REVIEW'`, [s.file, new Date(clock.now().getTime() + 86_400_000)]);
    expect(await marks()).toEqual([[first, false], [second, false]]);
  });

  it('counts the judgment by its own date, not by the day it was entered', async () => {
    const s = await setup({ referred: false });
    const raisedOn = today();
    await must(s.judge, s, RAISE, { raisedOn, reason: 'سبب' });
    await daysPass(20);
    await must(s.judge, s, JUDGE, { judgmentDate: addDays(raisedOn, 3), competent: true, operative: 'منطوق' });
    expect((await viewOf(s.judge, s)).track?.limit).toMatchObject({ state: 'MET' });
    const late = await setup({ referred: false });
    await must(late.judge, late, RAISE, { raisedOn: today(), reason: 'سبب' });
    await daysPass(20);
    await must(late.judge, late, JUDGE, { judgmentDate: today(), competent: true, operative: 'منطوق' });
    expect((await viewOf(late.judge, late)).track?.limit).toMatchObject({ state: 'LAPSED' });
  });

  it('records the referral of the plea with its rule, and presents the file by a signed list, kept from the parties', async () => {
    const s = await setup({ referred: false });
    await must(s.judge, s, RAISE, { raisedOn: today(), reason: 'سبب' });
    const [referred] = await sql<{ details: { ruleVersion: string; article: number; item: number } }>(`SELECT details FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.prosecution.referred'`, [s.file]);
    expect(referred?.details).toMatchObject({ article: 20, item: 2, ruleVersion: '2026-12-22.1' });
    const row = await one<{ list: string; plea: string }>(`SELECT p."orderDocumentId" AS list, i."orderDocumentId" AS plea FROM "ProsecutionPresentation" p JOIN "IncompetencePlea" i USING ("caseFileId") WHERE p."caseFileId" = $1`, [s.file]);
    expect(row.list).not.toBe(row.plea);
    const documents = (await viewOf(s.scenario.users.plaintiffLawyer, s)).view.documents.map((d) => d.id);
    expect(documents).toContain(row.plea);
    expect(documents).not.toContain(row.list);
  });
});
