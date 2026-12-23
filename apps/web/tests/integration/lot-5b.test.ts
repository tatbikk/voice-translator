// Phase 5, lot 5ب, written before the code: a hearing opened and closed, the attendance of each party, the one decision its
// president takes on each file, its result shown at once, and the findings it carries, F4-03, F4-29 and F5-01
// (docs/phases/phase-5.md, «الشطر 5ب»; arts. 6, 27, 85, 86, 88, 90, 100, 104, 106, 108 and 630; س128, س131, س141, س142).
import { randomUUID } from 'node:crypto';
import { actionScope, addDays, moroccoDay, startOfMoroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDeemedServices } from '@/server/cases/deemed';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { documentStore } from '@/server/documents/store';
import { runDeadlineReminders } from '@/server/deadlines/reminders';
import { decisionPreview } from '@/server/hearings/decisions';
import { hearingResource } from '@/server/hearings/resource';
import { hearingRollOf } from '@/server/hearings/roll';
import { hearingsOn } from '@/server/public/service';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createPanel, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
useFreshDatabase();

const DAY = 86_400_000;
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
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null; organizationId: string | null }>(`SELECT role::text AS role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: r.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

let s: CaseScenario;
let otherPresident: TestUser;
let secondClerk: TestUser;
let courtPresident: TestUser;
let thirdJudge: TestUser;
let litigant: TestUser;
let notificationClerk: TestUser;

/** Earlier today, on the day of Morocco: a hearing whose hour has come. */
const today = () => new Date(Math.max(startOfMoroccoDay(moroccoDay(clock.now())).getTime(), clock.now().getTime() - 60_000));
const inDays = (days: number) => new Date(clock.now().getTime() + days * DAY);
async function hearing(startsAt: Date, options: { panelId?: string; kind?: string } = {}): Promise<string> {
  const id = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", kind) VALUES ($1, $2, $3, 'القاعة 2', $4, $5::"HearingKind")`, [id, s.courtId, options.panelId ?? s.panelId, startsAt, options.kind ?? 'ORDINARY']);
  return id;
}
const compose = async (hearingId: string, extra: Record<string, unknown> = {}) =>
  (await as(s.users.panelPresident)).post(`/api/v1/court/hearings/${hearingId}/composition`, { expectedVersion: 0, memberUserIds: [s.users.panelMember.id, s.users.rapporteur.id], clerkUserId: s.users.hearingClerk.id, ...extra });
const open = async (hearingId: string, user = s.users.panelPresident) => (await as(user)).post(`/api/v1/court/hearings/${hearingId}/open`, {});
const raise = async (hearingId: string, user = s.users.panelPresident) => (await as(user)).post(`/api/v1/court/hearings/${hearingId}/raise`, {});
/** A hearing sitting now: its composition fixed, opened by its president. */
async function sitting(): Promise<string> {
  const id = await hearing(today());
  expect((await compose(id)).status).toBe(200);
  const opened = await open(id);
  expect(opened.status, describeResponse(opened)).toBe(200);
  return id;
}

interface Listed {
  readonly id: string;
  readonly number: number;
  readonly plaintiff: string;
  readonly defendant: string;
  readonly second: string;
}
/** A file listed in the hearing, its parties called to it, two defendants when asked; the first two have counsel. */
async function listed(hearingId: string, options: { status?: string; two?: boolean; called?: boolean; rapporteurId?: string; organizationId?: string; listedDaysAgo?: number } = {}): Promise<Listed> {
  const f = await createCaseFile({ courtId: s.courtId, status: options.status ?? 'READY' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = $4, "createdAt" = $4 WHERE id = $1`,
    [f.id, s.panelId, options.rapporteurId ?? s.users.rapporteur.id, inDays(-60)],
  );
  const [plaintiff, defendant, second] = [randomUUID(), randomUUID(), randomUUID()];
  const party = (id: string, side: string, name: string, position: number, organizationId: string | null = null) =>
    sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "organizationId") VALUES ($1, $2, $3::"PartySide", 'LEGAL', $4, $5, $6)`, [id, f.id, side, name, position, organizationId]);
  await party(plaintiff, 'PLAINTIFF', 'شركة ألف', 1);
  await party(defendant, 'DEFENDANT', 'شركة باء', 2, options.organizationId ?? null);
  if (options.two) await party(second, 'DEFENDANT', 'السيد جيم', 3);
  for (const id of [plaintiff, defendant, ...(options.two ? [second] : [])]) {
    await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom", locality, "withinCourtDistrict") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9', 'DECLARED', $3, 'الدار البيضاء', true)`, [randomUUID(), id, inDays(-60)]);
  }
  const represent = (partyId: string, lawyer: TestUser) => sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyer.id]);
  await represent(plaintiff, s.users.plaintiffLawyer);
  if (!options.organizationId) await represent(defendant, s.users.defenseLawyer);
  await sql(`WITH l AS (INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, $4)) UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $3`, [randomUUID(), hearingId, f.id, inDays(-(options.listedDaysAgo ?? 40))]);
  if (options.called !== false) for (const id of [plaintiff, defendant, ...(options.two ? [second] : [])]) await summons(f.id, id, hearingId, 'SERVED', { servedAt: inDays(-20) });
  return { id: f.id, number: f.number, plaintiff, defendant, second };
}
async function summons(fileId: string, partyId: string, hearingId: string, status: string, shape: { servedAt?: Date } = {}): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "hearingId", "createdAt", "dispatchedAt", "servedAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', $4::"EnvelopeStatus", $5, $6, $7, $8)`,
    [id, fileId, partyId, status, hearingId, inDays(-31), inDays(-30), shape.servedAt ?? null],
  );
  return id;
}
async function certificate(envelopeId: string): Promise<void> {
  await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", source, "recordedByUserId", "recordedAt") VALUES ($1, $2, 'PAPER', $3, $4)`, [randomUUID(), envelopeId, s.users.registrationClerk.id, clock.now()]);
}

const act = async <T = Record<string, unknown>>(user: TestUser, fileId: string, code: string, body: Record<string, unknown>): Promise<ApiResponse<T>> => (await as(user)).post<T>(`/api/v1/cases/${fileId}/actions/${code}`, body);
type Mark = 'IN_PERSON' | 'BY_COUNSEL' | 'BY_AGENT' | 'ABSENT';
/** The presences marked by the clerk: the plaintiff by counsel, the others as given. */
const presences = (f: Listed, defendant: Mark = 'IN_PERSON', second?: Mark) => [
  { partyId: f.plaintiff, state: 'BY_COUNSEL', counselUserId: s.users.plaintiffLawyer.id },
  { partyId: f.defendant, state: defendant, ...(defendant === 'BY_COUNSEL' ? { counselUserId: s.users.defenseLawyer.id } : {}) },
  ...(second ? [{ partyId: f.second, state: second }] : []),
];
const mark = (f: Listed, parties: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}, user = s.users.hearingClerk) => act<{ version: number }>(user, f.id, 'case.hearing.attendance', { expectedVersion: 0, parties, ...extra });
async function marked(f: Listed, defendant?: Mark, second?: Mark): Promise<void> {
  const res = await mark(f, presences(f, defendant, second));
  expect(res.status, describeResponse(res)).toBe(200);
}
const adjourn = (f: Listed, hearingId: string, extra: Record<string, unknown> = {}, user = s.users.panelPresident) =>
  act<{ envelopeIds: string[] }>(user, f.id, 'case.hearing.adjourn', { attendanceVersion: 1, hearingId, reason: 'DEFENCE_TIME', secret: SECRET, ...extra });
const reserve = (f: Listed, hearingId: string, extra: Record<string, unknown> = {}, user = s.users.panelPresident) => act(user, f.id, 'case.hearing.reserve', { attendanceVersion: 1, hearingId, secret: SECRET, ...extra });
const giveBack = (f: Listed, extra: Record<string, unknown> = {}, user = s.users.panelPresident) => act(user, f.id, 'case.hearing.return-to-rapporteur', { attendanceVersion: 1, reason: 'استكمال التجهيز', secret: SECRET, ...extra });
const reopen = (f: Listed, extra: Record<string, unknown> = {}, user = s.users.panelPresident) => act(user, f.id, 'case.hearing.reopen', { attendanceVersion: 1, ground: 'NEW_FACT', reason: 'طرأ أداء جزئي بعد اعتبار القضية جاهزة', secret: SECRET, ...extra });
const decisions = (fileId: string) => count(`SELECT count(*) FROM "HearingDecision" WHERE "caseFileId" = $1`, [fileId]);
const statusOf = async (fileId: string) => (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId])).status;
/** How a case act is refused by the state of the file or the relation of who asks (endpoint.ts): as a role that may not do it. */
const NOT_NOW = 403;
const codeOf = (res: ApiResponse) => res.code;

beforeAll(async () => {
  loadRuleTables();
  s = await caseScenario({ status: 'IN_PREPARATION' });
  const otherPanel = await createPanel(s.courtId);
  otherPresident = await createUser({ roles: [{ role: 'PANEL_PRESIDENT', courtId: s.courtId, panelId: otherPanel }], label: 'other-president' });
  secondClerk = await createUser({ roles: ['CLERK_HEARING'], label: 'second-clerk' });
  courtPresident = await createUser({ roles: ['COURT_PRESIDENT'], label: 'court-president' });
  thirdJudge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: s.courtId, panelId: s.panelId }], label: 'third-judge' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  notificationClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  for (const user of [s.users.panelPresident, otherPresident, s.users.panelMember, s.users.rapporteur, s.users.registrationClerk, notificationClerk]) await giveSigningSecret(user.id, SECRET);
}, 120_000);

// The acts of one session are limited, and one session of the president does those of every test: each begins with its full count.
beforeEach(async () => {
  await sql(`DELETE FROM "RateLimitHit" WHERE key LIKE 'actions:session:%'`);
});

describe('lot 5ب: «عقد الجلسة» and «رفع الجلسة»', () => {
  it('are refused to everyone but the president of the hearing’s panel, and nothing is written', async () => {
    const id = await hearing(today());
    expect((await compose(id)).status).toBe(200);
    const { users } = s;
    for (const user of [users.panelMember, users.rapporteur, users.hearingClerk, courtPresident, users.plaintiffLawyer, users.prosecutor, users.admin, litigant]) {
      expect((await open(id, user)).status, user.email).toBe(403);
      expect((await raise(id, user)).status, user.email).toBe(403);
    }
    expect([(await open(id, otherPresident)).status, (await raise(id, otherPresident)).status, (await open(randomUUID())).status]).toEqual([404, 404, 404]);
    expect(await one(`SELECT "openedAt", "heldAt" FROM "Hearing" WHERE id = $1`, [id])).toEqual({ openedAt: null, heldAt: null });
  });

  it('wait for the day and hour, a composition, and each other; and happen once', async () => {
    const bare = await hearing(today());
    const later = await hearing(inDays(2));
    const past = await hearing(inDays(-2));
    expect((await compose(later)).status).toBe(200);
    for (const id of [bare, later, past]) expect([(await open(id)).status, (await raise(id)).status]).toEqual([409, 409]);
    const id = await sitting();
    expect((await open(id)).status).toBe(409);
    expect((await raise(id)).status).toBe(200);
    expect([(await raise(id)).status, (await open(id)).status]).toEqual([409, 409]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action IN ('hearing.session.opened', 'hearing.session.raised') AND details->>'hearingId' = $1`, [id])).toBe(2);
  });

  it('a hearing is not closed over a file left without a decision', async () => {
    const id = await sitting();
    const f = await listed(id);
    const refused = await raise(id);
    expect([refused.status, codeOf(refused)]).toEqual([409, 'HEARING_FILES_UNDECIDED']);
    await marked(f);
    expect((await adjourn(f, await hearing(inDays(30)))).status).toBe(200);
    expect((await raise(id)).status).toBe(200);
  });

  it('nor over a judgment to pronounce in it, not pronounced (R5B-9)', async () => {
    const reservedIn = await sitting();
    const f = await listed(reservedIn);
    await marked(f);
    const pronounce = await hearing(inDays(21));
    expect((await reserve(f, pronounce)).status).toBe(200);
    // Its day comes: the hearing is brought to today and opened.
    await sql(`UPDATE "Hearing" SET "startsAt" = $2 WHERE id = $1`, [pronounce, today()]);
    expect((await compose(pronounce)).status).toBe(200);
    expect((await open(pronounce)).status).toBe(200);
    const refused = await raise(pronounce);
    expect([refused.status, codeOf(refused)]).toEqual([409, 'HEARING_FILES_UNDECIDED']);
  });
});

describe('lot 5ب: «تأشير الحضور»', () => {
  it('is the clerk’s of the composition alone, while the hearing sits', async () => {
    const waiting = await hearing(today());
    expect((await compose(waiting)).status).toBe(200);
    const early = await listed(waiting);
    expect((await mark(early, presences(early))).status).toBe(NOT_NOW);
    const id = await sitting();
    const f = await listed(id);
    for (const user of [s.users.panelPresident, s.users.panelMember, s.users.rapporteur, s.users.plaintiffLawyer, courtPresident]) expect((await mark(f, presences(f), {}, user)).status, user.email).toBe(403);
    expect((await mark(f, presences(f), {}, s.users.prosecutor)).status).toBe(404);
    expect((await mark(f, presences(f), {}, secondClerk)).status).toBe(NOT_NOW);
    expect(await count(`SELECT count(*) FROM "HearingAttendance" a JOIN "HearingListing" l ON l.id = a."listingId" WHERE l."caseFileId" = ANY($1::uuid[])`, [[early.id, f.id]])).toBe(0);
    await marked(f);
  });

  it('names every party once and a counsel who represents it, each version kept until the decision', async () => {
    const id = await sitting();
    const f = await listed(id);
    const other = await listed(id);
    const [first, second] = presences(f);
    for (const parties of [[first], [first, first], [first, { partyId: other.defendant, state: 'ABSENT' }], [first, { partyId: f.defendant, state: 'BY_COUNSEL', counselUserId: s.users.otherLawyer.id }], [first, { partyId: f.defendant, state: 'BY_COUNSEL' }], [first, { partyId: f.defendant, state: 'ABSENT', shortNotice: true }], [first, { partyId: f.defendant, state: 'LATE' }]]) {
      expect((await mark(f, parties as Record<string, unknown>[])).status, JSON.stringify(parties)).toBe(422);
    }
    expect((await mark(f, [first!, second!], { prosecution: 'PRESENT' })).status).toBe(422);
    await marked(f);
    expect((await mark(f, presences(f, 'ABSENT'))).status).toBe(409);
    expect((await mark(f, presences(f, 'ABSENT'), { expectedVersion: 1 })).data?.version).toBe(2);
    // Decided on the presences the president saw, never on others marked since.
    const next = await hearing(inDays(30));
    const stale = await adjourn(f, next);
    expect([stale.status, codeOf(stale)]).toEqual([409, 'ATTENDANCE_CHANGED']);
    expect((await adjourn(f, next, { attendanceVersion: 2 })).status).toBe(200);
    expect((await mark(f, presences(f), { expectedVersion: 2 })).status).toBe(NOT_NOW);
    expect(await count(`SELECT count(*) FROM "HearingAttendance" a JOIN "HearingListing" l ON l.id = a."listingId" WHERE l."caseFileId" = $1`, [f.id])).toBe(2);
  });
});

describe('lot 5ب: the decisions of the president', () => {
  it('are refused to everyone else, before the hearing sits, before the presences and without his code', async () => {
    const next = await hearing(inDays(30));
    const id = await sitting();
    const f = await listed(id);
    const all = [(u?: TestUser) => adjourn(f, next, {}, u), (u?: TestUser) => reserve(f, next, {}, u), (u?: TestUser) => giveBack(f, {}, u), (u?: TestUser) => reopen(f, {}, u)];
    for (const decide of all) expect((await decide()).status).toBe(NOT_NOW);
    await marked(f);
    for (const decide of all) {
      for (const user of [s.users.panelMember, s.users.rapporteur, s.users.hearingClerk, s.users.plaintiffLawyer, courtPresident]) expect((await decide(user)).status, user.email).toBe(403);
      for (const user of [otherPresident, s.users.prosecutor]) expect((await decide(user)).status, user.email).toBe(404);
    }
    expect((await adjourn(f, next, { secret: 'wrong-secret-value' })).status).toBe(422);
    const waiting = await hearing(today());
    expect((await compose(waiting)).status).toBe(200);
    const early = await listed(waiting);
    expect((await adjourn(early, next)).status).toBe(NOT_NOW);
    expect([await decisions(f.id), await decisions(early.id), await statusOf(f.id)]).toEqual([0, 0, 'READY']);
  });

  it('are one for each listing: of two at once the first is kept, and none follows', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    const [a, b] = [await hearing(inDays(30)), await hearing(inDays(37))];
    const answers = await Promise.all([adjourn(f, a), reserve(f, b)]);
    // The second is refused under the lock, or already by the route when the first had ended.
    expect(answers.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await decisions(f.id)).toBe(1);
    expect([(await adjourn(f, a)).status, (await giveBack(f)).status]).toEqual([NOT_NOW, NOT_NOW]);
  });

  it('a decision and a change of the composition at once: the composition of a hearing decided never changes', async () => {
    for (let round = 0; round < 3; round += 1) {
      const id = await sitting();
      const f = await listed(id);
      await marked(f);
      const [decided] = await Promise.all([reserve(f, await hearing(inDays(20 + round))), compose(id, { expectedVersion: 1, memberUserIds: [s.users.rapporteur.id, thirdJudge.id], reason: 'مانع' })]);
      expect(decided.status, describeResponse(decided)).toBe(200);
      const kept = await one<{ version: number; last: number }>(
        `SELECT c.version, (SELECT max(version) FROM "HearingComposition" WHERE "hearingId" = $1) AS last FROM "HearingDecision" d JOIN "HearingComposition" c ON c.id = d."compositionId" WHERE d."caseFileId" = $2`,
        [id, f.id],
      );
      expect(kept.version).toBe(kept.last);
    }
  });

  it('none is taken once the hearing is closed', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    await sql(`UPDATE "Hearing" SET "heldAt" = $2 WHERE id = $1`, [id, clock.now()]);
    expect([(await adjourn(f, await hearing(inDays(30)))).status, (await giveBack(f)).status, (await reopen(f)).status]).toEqual([NOT_NOW, NOT_NOW, NOT_NOW]);
    expect(await decisions(f.id)).toBe(0);
  });
});

describe('lot 5ب: «تأخير» (arts. 88, 90, 100 and 104)', () => {
  it('goes to an ordinary hearing of the panel still to come, with a reason', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    const otherPanel = await createPanel(s.courtId);
    for (const target of [id, await hearing(inDays(-3)), await hearing(inDays(30), { panelId: otherPanel }), await hearing(inDays(30), { kind: 'PRONOUNCEMENT' }), randomUUID()]) expect((await adjourn(f, target)).status).toBe(422);
    const next = await hearing(inDays(30));
    expect((await adjourn(f, next, { reason: 'NO_SUCH' })).status).toBe(422);
    expect((await adjourn(f, next, { reason: 'OTHER' })).status).toBe(422);
    expect(await decisions(f.id)).toBe(0);
    expect((await adjourn(f, next, { reason: 'OTHER', detail: 'سبب مدون' })).status).toBe(200);
    expect(await one(`SELECT "nextHearingId" AS id, status::text AS status FROM "CaseFile" WHERE id = $1`, [f.id])).toEqual({ id: next, status: 'READY' });
    expect(await count(`SELECT count(*) FROM "HearingRoll" WHERE "hearingId" = $1 AND $2 = ANY("caseFileIds")`, [next, f.id])).toBe(1);
  });

  it('informs orally who attended, summons who did not with the warning of the law when several are sued', async () => {
    const id = await sitting();
    const f = await listed(id, { two: true });
    await marked(f, 'BY_COUNSEL', 'ABSENT');
    const next = await hearing(inDays(40));
    const done = await adjourn(f, next, { reason: 'ABSENT_DEFENDANT' });
    expect(done.status, describeResponse(done)).toBe(200);
    const kept = await one<{ parties: { partyId: string; how: string; warnings: string[] }[] }>(`SELECT parties FROM "HearingDecision" WHERE "caseFileId" = $1`, [f.id]);
    expect(kept.parties.map((p) => [p.partyId, p.how, p.warnings])).toEqual([
      [f.plaintiff, 'ORAL', []],
      [f.defendant, 'ORAL', ['ART_104']],
      [f.second, 'SUMMONS', ['ART_100', 'ART_104']],
    ]);
    const envelopes = await sql<{ partyId: string; hearingId: string; status: string }>(`SELECT "partyId", "hearingId", status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'SUMMONS' AND "hearingId" = $2`, [f.id, next]);
    expect(envelopes).toEqual([{ partyId: f.second, hearingId: next, status: 'READY' }]);
    // On the roll of the next hearing: informed, informed, and called by a summons still to leave.
    const resource = await hearingResource(next);
    if (resource?.kind !== 'hearing') throw new Error('no hearing');
    const roll = await hearingRollOf(await subjectOf(s.users.panelPresident), resource.snapshot, clock.now());
    expect(roll.files[0]?.parties.map((p) => p.service.state)).toEqual(['INFORMED', 'INFORMED', 'ON_ITS_WAY']);
  });

  it('a file still in notification is adjourned as it is (س142)', async () => {
    const id = await sitting();
    const f = await listed(id, { status: 'IN_NOTIFICATION', called: false });
    await marked(f, 'ABSENT');
    expect((await reserve(f, await hearing(inDays(30)))).status).toBe(NOT_NOW);
    expect((await adjourn(f, await hearing(inDays(31)), { reason: 'SERVICE_AWAITED' })).status).toBe(200);
    expect(await statusOf(f.id)).toBe('IN_NOTIFICATION');
  });
});

describe('lot 5ب: «إرجاع إلى القاضي المقرر» (art. 104)', () => {
  it('asks for its reason, gives the file back and opens the month anew', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    expect((await giveBack(f, { reason: '  ' })).status).toBe(422);
    const done = await giveBack(f);
    expect(done.status, describeResponse(done)).toBe(200);
    expect(await one(`SELECT status::text AS status, "nextHearingId" AS next FROM "CaseFile" WHERE id = $1`, [f.id])).toEqual({ status: 'IN_PREPARATION', next: null });
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'RETURN_TO_HEARING' AND status = 'RUNNING'`, [f.id])).toBe(1);
  });
});

describe('lot 5ب: «حجز للمداولة» (arts. 6, 27, 88, 108 and 110)', () => {
  it('is refused over a party neither called, present nor heard, and names it to the president first', async () => {
    const id = await sitting();
    const f = await listed(id, { called: false });
    await marked(f, 'ABSENT');
    const pronounce = await hearing(inDays(21));
    const refused = await reserve(f, pronounce);
    expect([refused.status, codeOf(refused)]).toEqual([409, 'PARTY_NOT_CALLED']);
    const preview = await decisionPreview(await subjectOf(s.users.panelPresident), (await caseSnapshot(f.id, clock.now()))!, clock.now());
    expect(preview?.obstacles).toEqual([{ code: 'PARTY_NOT_CALLED', partyIds: [f.defendant] }]);
    for (const user of [s.users.panelMember, s.users.hearingClerk, s.users.plaintiffLawyer]) expect(await decisionPreview(await subjectOf(user), (await caseSnapshot(f.id, clock.now()))!, clock.now()), user.email).toBeNull();
    expect((await mark(f, presences(f), { expectedVersion: 1 })).status).toBe(200);
    expect((await reserve(f, pronounce, { attendanceVersion: 2 })).status).toBe(200);
  });

  it('is refused when the time to appear is invoked, or the rapporteur does not sit', async () => {
    const id = await sitting();
    // Called two days before the hearing, under the five of article 88.
    const hurried = await listed(id, { called: false });
    await summons(hurried.id, hurried.defendant, id, 'SERVED', { servedAt: inDays(-2) });
    expect((await mark(hurried, [presences(hurried)[0]!, { partyId: hurried.defendant, state: 'IN_PERSON', shortNotice: true }])).status).toBe(200);
    const away = await listed(id, { rapporteurId: thirdJudge.id });
    await marked(away);
    const pronounce = await hearing(inDays(21));
    expect(codeOf(await reserve(hurried, pronounce))).toBe('SHORT_NOTICE_RAISED');
    expect(codeOf(await reserve(away, pronounce))).toBe('RAPPORTEUR_NOT_SITTING');
    expect([await statusOf(hurried.id), await statusOf(away.id)]).toEqual(['READY', 'READY']);
    // Invoked by one whose time was respected, it holds nothing back (R5B-8).
    const inTime = await listed(id);
    expect((await mark(inTime, [presences(inTime)[0]!, { partyId: inTime.defendant, state: 'IN_PERSON', shortNotice: true }])).status).toBe(200);
    expect((await reserve(inTime, pronounce)).status).toBe(200);
  });

  it('is refused while the prosecution’s time to read runs, unless she concluded orally', async () => {
    const id = await sitting();
    const f = await listed(id);
    await sql(`UPDATE "CaseFile" SET "referredToProsecutionAt" = $2 WHERE id = $1`, [f.id, inDays(-10)]);
    await sql(
      `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "startsAt", "endsAt", "lastDay", status, computation) SELECT $1, $2, 'PROSECUTION_REVIEW', id, $3, $4, $5, 'RUNNING', '{}'::jsonb FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY version DESC LIMIT 1`,
      [randomUUID(), f.id, inDays(-1), inDays(5), addDays(moroccoDay(clock.now()), 4)],
    );
    expect((await mark(f, presences(f))).status).toBe(422);
    expect((await mark(f, presences(f), { prosecution: 'PRESENT' })).status).toBe(200);
    const pronounce = await hearing(inDays(21));
    expect(codeOf(await reserve(f, pronounce))).toBe('PROSECUTION_TIME_RUNNING');
    expect((await mark(f, presences(f), { prosecution: 'PRESENT_CONCLUDED', expectedVersion: 1 })).status).toBe(200);
    expect((await reserve(f, pronounce, { attendanceVersion: 2 })).status).toBe(200);
  });

  it('names a hearing of pronouncement to come, in person, which stays so', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    const electronic = await hearing(inDays(21));
    expect((await (await as(s.users.panelPresident)).post(`/api/v1/court/hearings/${electronic}/mode`, { mode: 'ELECTRONIC' })).status).toBe(200);
    for (const target of [electronic, id, await hearing(inDays(-1))]) expect((await reserve(f, target)).status).toBe(422);
    const pronounce = await hearing(inDays(22));
    const done = await reserve(f, pronounce);
    expect(done.status, describeResponse(done)).toBe(200);
    expect(await one(`SELECT status::text AS status, "nextHearingId" AS next, "pronouncementDate" AS day FROM "CaseFile" WHERE id = $1`, [f.id])).toEqual({ status: 'IN_DELIBERATION', next: pronounce, day: moroccoDay(inDays(22)) });
    expect((await (await as(s.users.panelPresident)).post(`/api/v1/court/hearings/${pronounce}/mode`, { mode: 'ELECTRONIC' })).status).toBe(409);
  });
});

describe('lot 5ب: «إعادة إلى المناقشة» (art. 106)', () => {
  it('states one of the two grounds and its reason, and undoes the reservation alone', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    const pronounce = await hearing(inDays(21));
    expect((await reserve(f, pronounce)).status).toBe(200);
    for (const extra of [{ reason: ' ' }, { reason: undefined }, { ground: undefined }, { ground: 'LATE_BRIEF' }]) expect((await reopen(f, extra)).status, JSON.stringify(extra)).toBe(422);
    const done = await reopen(f);
    expect(done.status, describeResponse(done)).toBe(200);
    expect(await one(`SELECT status::text AS status, "nextHearingId" AS next, "pronouncementDate" AS day, "reservationId" AS reservation FROM "CaseFile" WHERE id = $1`, [f.id])).toEqual({ status: 'IN_PREPARATION', next: null, day: null, reservation: null });
    expect(await decisions(f.id)).toBe(2);
    // Taken off the hearing of pronouncement, in which nothing was decided: its composition may still be fixed.
    expect((await compose(pronounce)).status).toBe(200);
  });

  it('is refused to a president who was not in the composition that reserved', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    expect((await reserve(f, await hearing(inDays(21)))).status).toBe(200);
    const successor = await createUser({ roles: [{ role: 'PANEL_PRESIDENT', courtId: s.courtId, panelId: s.panelId }], label: 'successor' });
    await giveSigningSecret(successor.id, SECRET);
    expect((await reopen(f, {}, successor)).status).toBe(NOT_NOW);
    expect((await reopen(f, {}, otherPresident)).status).toBe(404);
  });
});

describe('lot 5ب: what the database keeps', () => {
  it('no presence nor decision changes or goes, by any role; none is written in a hearing not sitting, nor twice', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    expect((await adjourn(f, await hearing(inDays(30)))).status).toBe(200);
    for (const table of ['HearingAttendance', 'HearingDecision']) {
      for (const run of [sql, (text: string) => runtime().query(text)]) {
        await expect(run(`UPDATE "${table}" SET id = id`), table).rejects.toThrow();
        await expect(run(`DELETE FROM "${table}"`), table).rejects.toThrow();
      }
    }
    const copy = `INSERT INTO "HearingDecision" SELECT (jsonb_populate_record(d, jsonb_build_object('id', $1::text))).* FROM "HearingDecision" d WHERE "caseFileId" = $2`;
    await expect(sql(copy, [randomUUID(), f.id])).rejects.toThrow();
    const waiting = await hearing(today());
    const early = await listed(waiting);
    await expect(
      sql(`INSERT INTO "HearingAttendance" (id, "listingId", version, parties, "recordedByUserId", "recordedAt") SELECT $1, l.id, 1, '[]'::jsonb, $2, now() FROM "HearingListing" l WHERE l."caseFileId" = $3`, [randomUUID(), s.users.hearingClerk.id, early.id]),
    ).rejects.toThrow(/HearingAttendance_guard/);
    await expect(sql(`UPDATE "Hearing" SET "heldAt" = now() WHERE id = $1`, [waiting])).rejects.toThrow(/Hearing_session_guard/);
    await expect(sql(`UPDATE "Hearing" SET "openedAt" = NULL WHERE id = $1`, [id])).rejects.toThrow(/Hearing_session_guard/);
  });
});

describe('lot 5ب: the result shown at once (art. 630)', () => {
  it('to the parties in the file and by a notice, to the public without a reason nor a name, and in the log by codes alone', async () => {
    const id = await sitting();
    const f = await listed(id, { two: true });
    await marked(f, 'BY_COUNSEL', 'ABSENT');
    const secret = 'تفصيل خاص بهذا التأخير';
    expect((await adjourn(f, await hearing(inDays(30)), { reason: 'OTHER', detail: secret })).status).toBe(200);
    for (const user of [s.users.plaintiffLawyer, s.users.defenseLawyer]) {
      expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.hearing-adjourned'`, [user.id, f.id]), user.email).toBe(1);
      const view = await caseView(f.id, await subjectOf(user), (await caseSnapshot(f.id, clock.now()))!);
      expect(view?.hearings.map((h) => [h.outcome, h.reason])).toEqual([['ADJOURNED', secret]]);
    }
    // Each side reads the warning given to its own party alone.
    const warningsOf = async (user: TestUser) => (await caseView(f.id, await subjectOf(user), (await caseSnapshot(f.id, clock.now()))!))?.hearings[0]?.warned.map((w) => w.party);
    expect(await warningsOf(s.users.plaintiffLawyer)).toEqual([]);
    expect(await warningsOf(s.users.defenseLawyer)).toEqual(['شركة باء']);
    expect(await warningsOf(s.users.rapporteur)).toEqual(['شركة باء', 'السيد جيم']);
    const ref = await one<{ number: number; code: number; year: number }>(`SELECT number, code, year FROM "CaseFile" WHERE id = $1`, [f.id]);
    const tracked = await (await as(litigant)).get<{ lastHearing: { outcome: string } | null }>('/api/v1/public/case-status', { query: { courtId: s.courtId, number: String(ref.number), code: String(ref.code), year: String(ref.year) } });
    expect(tracked.data?.lastHearing?.outcome, describeResponse(tracked)).toBe('ADJOURNED');
    const shown = JSON.stringify(tracked.data ?? tracked.error);
    expect(shown).not.toContain('تفصيل');
    expect(shown).not.toContain('شركة');
    const events = JSON.stringify(await sql(`SELECT details FROM "Event" WHERE "caseFileId" = $1`, [f.id]));
    expect(events).not.toContain('تفصيل');
  });
});

describe('F4-03, F5-01: a certificate that comes after the hearing (art. 88, para. 3; س128)', () => {
  const assess = (fileId: string, envelopeId: string, outcome: string, occurredAt: Date) => act(s.users.rapporteur, fileId, `case.certificate.assess.${outcome}`, { envelopeId, occurredAt: occurredAt.toISOString(), secret: SECRET });
  const limits = (fileId: string) => count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" LIKE 'APPEARANCE%'`, [fileId]);
  async function lapsed(options: { listAgain?: boolean } = {}): Promise<{ f: Listed; envelopeId: string; next: string }> {
    const past = await hearing(inDays(-3));
    const f = await listed(past, { status: 'IN_NOTIFICATION', called: false });
    const envelopeId = await summons(f.id, f.defendant, past, 'CERTIFICATE_FILED');
    await certificate(envelopeId);
    const next = await hearing(inDays(40));
    if (options.listAgain) expect((await act(s.users.rapporteur, f.id, 'case.hearing.set', { hearingId: next })).status).toBe(200);
    return { f, envelopeId, next };
  }

  it('served before it: its effect is drawn, the party reads as lawfully called, and no time to appear opens', async () => {
    const { f, envelopeId, next } = await lapsed({ listAgain: true });
    expect((await caseSnapshot(f.id, clock.now()))?.facts).toContain('CERTIFICATE_TO_ASSESS');
    const done = await assess(f.id, envelopeId, 'served', inDays(-20));
    expect(done.status, describeResponse(done)).toBe(200);
    expect(await limits(f.id)).toBe(0);
    const resource = await hearingResource(next);
    if (resource?.kind !== 'hearing') throw new Error('no hearing');
    const roll = await hearingRollOf(await subjectOf(s.users.panelPresident), resource.snapshot, clock.now());
    // The hearing it was called to never sat, so that nobody told it of the next: it is summoned to it (arts. 6 and 106; R5B-1).
    expect(roll.files[0]?.parties.map((p) => p.service.state)).toEqual(['NOT_CALLED', 'NOT_CALLED']);
  });

  it('served after it, or refused so late that the tenth day comes after it: recorded without any effect, and it holds nothing pending (R5B-3)', async () => {
    for (const listAgain of [true, false]) {
      for (const [outcome, at] of [['served', inDays(-1)], ['refused', inDays(-8)]] as const) {
        const { f, envelopeId } = await lapsed({ listAgain });
        const res = await assess(f.id, envelopeId, outcome, at);
        expect(res.status, `${outcome} ${String(listAgain)}: ${describeResponse(res)}`).toBe(200);
        expect(res.data).toMatchObject({ effective: false });
        expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [f.id])).toBe(0);
        expect(await one(`SELECT "servedAt" AS served, "deemedServedAt" AS deemed, "supersededAt" IS NOT NULL AS spent FROM "Envelope" WHERE id = $1`, [envelopeId])).toEqual({ served: null, deemed: null, spent: true });
        const after = await caseSnapshot(f.id, clock.now());
        expect(after?.facts).not.toContain('CERTIFICATE_TO_ASSESS');
        expect(after?.parties.find((p) => p.partyId === f.defendant)?.facts).toEqual([]);
        expect((await assess(f.id, envelopeId, outcome, at)).status, 'once').not.toBe(200);
      }
    }
  });

  it('a refusal whose tenth day came after the hearing holds its party pending no more (R5B-3)', async () => {
    const past = await hearing(inDays(-3));
    const f = await listed(past, { status: 'IN_NOTIFICATION', called: false });
    await summons(f.id, f.defendant, past, 'REFUSED');
    expect((await caseSnapshot(f.id, clock.now()))?.parties.find((p) => p.partyId === f.defendant)?.facts).toEqual([]);
    const toCome = await listed(await hearing(inDays(5)), { status: 'IN_NOTIFICATION', called: false });
    await summons(toCome.id, toCome.defendant, (await one<{ id: string }>(`SELECT "nextHearingId" AS id FROM "CaseFile" WHERE id = $1`, [toCome.id])).id, 'REFUSED');
    expect((await caseSnapshot(toCome.id, clock.now()))?.parties.find((p) => p.partyId === toCome.defendant)?.facts).toEqual(['SERVICE_PENDING']);
  });

  it('the worker deems nobody served for a hearing that came before the tenth day', async () => {
    const past = await hearing(inDays(-3));
    const f = await listed(past, { status: 'IN_NOTIFICATION', called: false });
    const envelopeId = await summons(f.id, f.defendant, past, 'REFUSED');
    await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", source, outcome, "occurredAt", "recordedByUserId", "recordedAt") VALUES ($1, $2, 'PAPER', 'REFUSED', $3, $4, $3)`, [randomUUID(), envelopeId, inDays(-11), s.users.registrationClerk.id]);
    await runDeemedServices(clock.now());
    expect(await one(`SELECT "deemedServedAt" AS at FROM "Envelope" WHERE id = $1`, [envelopeId])).toEqual({ at: null });
    expect(await limits(f.id)).toBe(0);
  });

  it('a summons on its way to a hearing that came is not superseded by the one to the next (art. 88)', async () => {
    const id = await sitting();
    const f = await listed(id, { called: false });
    const envelopeId = await summons(f.id, f.defendant, id, 'DISPATCHED');
    await marked(f, 'ABSENT');
    expect((await adjourn(f, await hearing(inDays(40)), { reason: 'SERVICE_AWAITED' })).status).toBe(200);
    expect(await one(`SELECT "supersededAt" AS at, "hearingLeft" AS left FROM "Envelope" WHERE id = $1`, [envelopeId])).toEqual({ at: null, left: false });
  });
});

describe('review of lot 5ب: no party is judged that was not called to the hearing (art. 6; R5B-1)', () => {
  const RELIST = (f: Listed, next: string) => act(s.users.rapporteur, f.id, 'case.hearing.set', { hearingId: next });
  /** The file put in a hearing that sits now, as a listing of its own, after what the test did before it. */
  async function moveTo(f: Listed, hearingId: string): Promise<void> {
    await sql(`UPDATE "HearingListing" SET outcome = 'MOVED', "outcomeAt" = $3, "movedToHearingId" = $2 WHERE "caseFileId" = $1 AND outcome IS NULL`, [f.id, hearingId, clock.now()]);
    await sql(`WITH l AS (INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, $4)) UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $3`, [randomUUID(), hearingId, f.id, clock.now()]);
  }
  const refusedOver = async (f: Listed) => {
    await marked(f, 'ABSENT');
    const res = await reserve(f, await hearing(inDays(21)));
    expect([res.status, codeOf(res)], describeResponse(res)).toEqual([409, 'PARTY_NOT_CALLED']);
    expect(await statusOf(f.id)).toBe('READY');
  };

  it('served in time for a hearing that never sat: the case is not reserved over its absence at the next', async () => {
    const missed = await hearing(inDays(-10));
    const f = await listed(missed, { called: false });
    await summons(f.id, f.defendant, missed, 'SERVED', { servedAt: inDays(-25) });
    await moveTo(f, await sitting());
    await refusedOver(f);
  });

  it('told orally of a hearing the file then left for another: nor there', async () => {
    const f = await listed(await sitting());
    await marked(f, 'IN_PERSON');
    expect((await adjourn(f, await hearing(inDays(5)))).status).toBe(200);
    await moveTo(f, await sitting());
    await refusedOver(f);
  });

  it('served in time for the hearing that sat and adjourned the case to this very one: lawfully called (art. 88, para. 3)', async () => {
    const f = await listed(await sitting());
    await marked(f, 'ABSENT');
    const now = await hearing(inDays(5));
    expect((await adjourn(f, now, { reason: 'SERVICE_AWAITED' })).status).toBe(200);
    // The new summons did not reach it, and the day of the next hearing comes.
    await sql(`UPDATE "Envelope" SET status = 'FAILED_UNKNOWN', "dispatchedAt" = "createdAt" WHERE "caseFileId" = $1 AND "hearingId" = $2`, [f.id, now]);
    await sql(`UPDATE "Hearing" SET "startsAt" = $2 WHERE id = $1`, [now, clock.now()]);
    expect([(await compose(now)).status, (await open(now)).status]).toEqual([200, 200]);
    const resource = await hearingResource(now);
    if (resource?.kind !== 'hearing') throw new Error('no hearing');
    const roll = await hearingRollOf(await subjectOf(s.users.panelPresident), resource.snapshot, clock.now());
    expect(roll.files.find((x) => x.caseFileId === f.id)?.parties.map((p) => p.service.state)).toEqual(['INFORMED', 'SERVED_EARLIER']);
    await marked(f, 'ABSENT');
    expect((await reserve(f, await hearing(inDays(21)))).status).toBe(200);
  });

  it('a file relisted after a hearing that never sat shows its party as not called, so that its rapporteur summons it', async () => {
    const missed = await hearing(inDays(-2));
    const f = await listed(missed);
    const next = await hearing(inDays(40));
    expect((await RELIST(f, next)).status).toBe(200);
    const resource = await hearingResource(next);
    if (resource?.kind !== 'hearing') throw new Error('no hearing');
    const roll = await hearingRollOf(await subjectOf(s.users.panelPresident), resource.snapshot, clock.now());
    expect(roll.files[0]?.parties.map((p) => p.service.state)).toEqual(['NOT_CALLED', 'NOT_CALLED']);
  });
});

describe('review of lot 5ب: the summonses of an adjournment (R5B-2, R5B-4 to R5B-6)', () => {
  const ready = (fileId: string) => sql<{ partyId: string; hearingId: string }>(`SELECT "partyId", "hearingId" FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'SUMMONS' AND status = 'READY' ORDER BY "createdAt"`, [fileId]);
  const warningsOf = async (envelopeId: string) => {
    const row = await one<{ key: string }>(`SELECT d."storageKey" AS key FROM "Envelope" e JOIN "Document" d ON d.id = e."documentId" WHERE e.id = $1`, [envelopeId]);
    return (JSON.parse(Buffer.from((await documentStore().get(row.key)) ?? []).toString('utf8')) as { warnings?: string[] }).warnings ?? [];
  };

  it('a summons issued again to the hearing the case was adjourned to keeps the warning of its party (R5B-2)', async () => {
    const id = await sitting();
    const f = await listed(id, { two: true });
    await marked(f, 'BY_COUNSEL', 'ABSENT');
    const next = await hearing(inDays(40));
    const done = await adjourn(f, next, { reason: 'ABSENT_DEFENDANT' });
    expect(await warningsOf(done.data?.envelopeIds[0] ?? '')).toEqual(['ART_100', 'ART_104']);
    const again = await act<{ envelopeIds: string[] }>(s.users.rapporteur, f.id, 'case.summons.reissue', { partyIds: [f.second], secret: SECRET });
    expect(again.status, describeResponse(again)).toBe(200);
    expect(await warningsOf(again.data?.envelopeIds[0] ?? '')).toEqual(['ART_100', 'ART_104']);
  });

  it('a party whose new summons fails on a ready file goes through article 86 to its end, and the case is then reserved (R5B-4)', async () => {
    const id = await sitting();
    const f = await listed(id, { called: false });
    await sql(`UPDATE "CaseParty" SET facts = ARRAY['SERVICE_FAILED', 'SERVED'] WHERE id = $1`, [f.defendant]);
    await marked(f, 'ABSENT');
    const next = await hearing(inDays(40));
    const done = await adjourn(f, next, { reason: 'ABSENT_DEFENDANT' });
    expect(done.status, describeResponse(done)).toBe(200);
    const facts = async () => (await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts;
    expect(await facts(), 'its service begins anew').toEqual([]);
    const envelopeId = (await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "hearingId" = $3`, [f.id, f.defendant, next])).id;
    await sql(`UPDATE "Envelope" SET status = 'CERTIFICATE_FILED', "dispatchedAt" = $2, "createdAt" = $2 WHERE id = $1`, [envelopeId, inDays(-0.01)]);
    await certificate(envelopeId);
    const failed = await act(s.users.rapporteur, f.id, 'case.certificate.assess.failed', { envelopeId, occurredAt: inDays(-0.005).toISOString(), ground: 'UNKNOWN_AT_ADDRESS', secret: SECRET });
    expect(failed.status, describeResponse(failed)).toBe(200);
    for (const [user, code] of [[s.users.rapporteur, 'case.address.lookup'], [notificationClerk, 'case.service.failure-minutes'], [s.users.rapporteur, 'case.service.exhausted']] as const) {
      const res = await act(user, f.id, code, { partyId: f.defendant, ...(code === 'case.address.lookup' ? {} : { secret: SECRET }) });
      expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
    }
    expect(await statusOf(f.id)).toBe('READY');
    const reached = (await caseSnapshot(f.id, clock.now()))?.parties.find((p) => p.partyId === f.defendant)?.facts;
    expect(reached).toContain('SERVICE_EXHAUSTED');
    // The day of the next hearing comes, and the court rules (art. 86, para. 4).
    await sql(`UPDATE "Hearing" SET "startsAt" = $2 WHERE id = $1`, [next, clock.now()]);
    expect([(await compose(next)).status, (await open(next)).status]).toEqual([200, 200]);
    await marked(f, 'ABSENT');
    const reserved = await reserve(f, await hearing(inDays(21)));
    expect(reserved.status, describeResponse(reserved)).toBe(200);
  });

  it('one summons stands for a party when the first summonses are ordered after an adjournment (R5B-5)', async () => {
    const id = await sitting();
    const f = await listed(id, { status: 'RAPPORTEUR_ASSIGNED', called: false });
    await marked(f, 'ABSENT');
    expect((await adjourn(f, await hearing(inDays(40)), { reason: 'SERVICE_AWAITED' })).status).toBe(200);
    const ordered = await act(s.users.rapporteur, f.id, 'case.summons.order', { secret: SECRET });
    expect(ordered.status, describeResponse(ordered)).toBe(200);
    expect((await ready(f.id)).map((e) => e.partyId).sort()).toEqual([f.plaintiff, f.defendant].sort());
  });

  it('no decision leaves ready a summons to the hearing that sat, which would hold back the next dispatch (R5B-6)', async () => {
    const id = await sitting();
    const next = await hearing(inDays(40));
    const [adjourned, returned] = [await listed(id, { called: false }), await listed(id, { called: false })];
    for (const f of [adjourned, returned]) {
      await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "hearingId", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', $4, $5)`, [randomUUID(), f.id, f.plaintiff, id, inDays(-1)]);
      await marked(f, 'ABSENT');
    }
    expect((await adjourn(adjourned, next, { reason: 'SERVICE_AWAITED' })).status).toBe(200);
    expect((await giveBack(returned)).status).toBe(200);
    expect(await ready(adjourned.id)).toEqual([{ partyId: adjourned.defendant, hearingId: next }]);
    expect(await ready(returned.id)).toEqual([]);
  });
});

describe('س142: a ready file whose hearing never sat', () => {
  it('is listed again by its rapporteur, and by nobody while its hearing is to come', async () => {
    const f = await listed(await hearing(inDays(-2)));
    const toCome = await listed(await hearing(inDays(12)));
    const next = await hearing(inDays(40));
    expect((await act(s.users.rapporteur, toCome.id, 'case.hearing.set', { hearingId: next })).status).toBe(NOT_NOW);
    expect((await act(s.users.panelPresident, f.id, 'case.hearing.set', { hearingId: next })).status).toBe(403);
    expect((await act(s.users.rapporteur, f.id, 'case.hearing.set', { hearingId: next })).status).toBe(200);
    expect(await statusOf(f.id)).toBe('READY');
    expect((await act(s.users.rapporteur, f.id, 'case.summons.reissue', { partyIds: [f.defendant], secret: SECRET })).status).toBe(200);
  });
});

describe('F4-29: the staff of an administration that acts without counsel', () => {
  it('is told of what its party is told, within its scope, and reminded of its limits', async () => {
    const organizationId = randomUUID();
    await sql(`INSERT INTO "Organization" (id, name, kind) VALUES ($1, 'إدارة الاختبار', 'PUBLIC_ADMINISTRATION')`, [organizationId]);
    const supervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'supervisor' });
    const staff = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId }], label: 'unattached-staff' });
    const id = await sitting();
    const f = await listed(id, { organizationId });
    await marked(f, 'BY_AGENT');
    expect((await adjourn(f, await hearing(inDays(30)))).status).toBe(200);
    await sql(
      `INSERT INTO "TimeLimit" (id, "caseFileId", "partyId", "ruleCode", "ruleSetId", "startsAt", "endsAt", "lastDay", status, computation) SELECT $1, $2, $3, 'REPLY', id, $4, $5, $6, 'RUNNING', '{}'::jsonb FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY version DESC LIMIT 1`,
      [randomUUID(), f.id, f.defendant, inDays(-5), startOfMoroccoDay(addDays(moroccoDay(clock.now()), 2)), addDays(moroccoDay(clock.now()), 1)],
    );
    await runDeadlineReminders(clock.now());
    const told = (user: TestUser) => sql<{ key: string }>(`SELECT "templateKey" AS key FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 ORDER BY "templateKey"`, [user.id, f.id]).then((rows) => rows.map((r) => r.key));
    expect(await told(supervisor)).toEqual(['notifications.case.deadline-near', 'notifications.case.hearing-adjourned']);
    expect(await told(staff)).toEqual([]);
  });
});

describe('lot 5ب: a file listed in a hearing that sits', () => {
  it('is taken out of it by nobody but its president: neither by «تعيين الجلسة» nor by «اعتبار القضية جاهزة»', async () => {
    const id = await sitting();
    const f = await listed(id, { status: 'IN_PREPARATION' });
    expect((await act(s.users.rapporteur, f.id, 'case.hearing.set', { hearingId: await hearing(inDays(30)) })).status).toBe(NOT_NOW);
    await sql(`INSERT INTO "TimeLimit" (id, "caseFileId", "partyId", "ruleCode", "ruleSetId", "startsAt", "endsAt", "lastDay", status, computation) SELECT $1, $2, $3, 'REPLY', id, $4, $5, $6, 'ELAPSED', '{}'::jsonb FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY version DESC LIMIT 1`, [randomUUID(), f.id, f.defendant, inDays(-20), inDays(-10), addDays(moroccoDay(clock.now()), -11)]);
    const ready = await act(s.users.rapporteur, f.id, 'case.declare-ready', { hearingId: await hearing(inDays(31)), unservedBriefIds: [], secret: SECRET });
    expect([ready.status, codeOf(ready)], describeResponse(ready)).toEqual([422, 'HEARING_NOT_AVAILABLE']);
    expect(await one(`SELECT "nextHearingId" AS id FROM "CaseFile" WHERE id = $1`, [f.id])).toEqual({ id });
  });

  it('is published where it sat, whatever hearing it goes to (art. 90)', async () => {
    const id = await sitting();
    const f = await listed(id);
    await marked(f);
    expect((await adjourn(f, await hearing(inDays(30)))).status).toBe(200);
    const day = await hearingsOn(randomUUID(), s.courtId, moroccoDay(clock.now()));
    expect(day.kind === 'ok' && day.value.some((h) => h.caseNumbers.some((n) => n.startsWith(`${String(f.number)}/`)))).toBe(true);
  });
});

describe('lot 5ب: the lists', () => {
  it('select for the clerk and the president the files the core grants them, and no other', async () => {
    const id = await sitting();
    const f = await listed(id);
    const selected = async (user: TestUser, code: string) => {
      const subject = await subjectOf(user);
      return (await getDb().caseFile.count({ where: { AND: [{ id: f.id }, scopesWhere(subject, clock.now(), actionScope(subject, code))] } })) === 1;
    };
    expect([await selected(s.users.hearingClerk, 'case.hearing.attendance'), await selected(secondClerk, 'case.hearing.attendance'), await selected(s.users.panelPresident, 'case.hearing.adjourn')]).toEqual([true, false, false]);
    await marked(f);
    expect([await selected(s.users.panelPresident, 'case.hearing.adjourn'), await selected(s.users.panelMember, 'case.hearing.adjourn'), await selected(otherPresident, 'case.hearing.adjourn')]).toEqual([true, false, false]);
    expect((await reserve(f, await hearing(inDays(21)))).status).toBe(200);
    expect([await selected(s.users.panelPresident, 'case.hearing.reopen'), await selected(s.users.panelPresident, 'case.hearing.adjourn')]).toEqual([true, false]);
  });
});
