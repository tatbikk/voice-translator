// Phase 5, lot 5أ, written before the code: the composition of the panel fixed for each hearing and how it is held, the roll of
// a hearing with its indicators, «ورقة الجلسة», and the findings it carries, F4-02, F4-22 and IR-22 (docs/phases/phase-5.md,
// «الشطر 5أ»; arts. 20, 21, 81, 85 to 91, 108 to 110, 119, 602 and 630; س62, س69, س141).
import { createHash, randomUUID } from 'node:crypto';
import { actionScope, addDays, moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { calculate, calculatorData } from '@/server/calculator/service';
import { certificatesOfFormerHearing, certificatesToAssess } from '@/server/cases/certificates-to-assess';
import { scopesWhere } from '@/server/cases/scope';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { hearingResource } from '@/server/hearings/resource';
import { hearingRollOf } from '@/server/hearings/roll';
import { hearingSheetOf } from '@/server/hearings/sheet';
import { hearingsOn } from '@/server/public/service';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { renderPage } from '../helpers/page-request';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import { readZip } from '../helpers/zip';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const HEARING_PAGE = () => import('@/app/(app)/court/hearings/[hearingId]/page');
const SHEET_PAGE = () => import('@/app/(app)/cases/[caseId]/hearing-sheet/page');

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
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

let s: CaseScenario;
let otherPresident: TestUser;
let foreignPresident: TestUser;
let foreignClerk: TestUser;
let courtPresident: TestUser;
let thirdJudge: TestUser;
let notificationClerk: TestUser;
let litigant: TestUser;

async function hearing(options: { days?: number; hours?: number; panelId?: string; courtId?: string; held?: boolean; kind?: string } = {}): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", "heldAt", kind) VALUES ($1, $2, $3, 'القاعة 2', $4, $5, $6::"HearingKind")`,
    [id, options.courtId ?? s.courtId, options.panelId ?? s.panelId, new Date(clock.now().getTime() + (options.days ?? 30) * 86_400_000 + (options.hours ?? 0) * 3_600_000), options.held ? clock.now() : null, options.kind ?? 'ORDINARY'],
  );
  return id;
}
const judge = async (label: string, shape: { role?: RoleCode; panelId?: string; courtId?: string; revoked?: boolean; disabled?: boolean } = {}) =>
  createUser({ roles: [{ role: shape.role ?? 'PANEL_MEMBER', courtId: shape.courtId ?? s.courtId, panelId: shape.panelId ?? s.panelId, revoked: shape.revoked ?? false }], label, disabled: shape.disabled ?? false });

const body = (extra: Record<string, unknown> = {}) => ({ expectedVersion: 0, memberUserIds: [s.users.panelMember.id, s.users.rapporteur.id], clerkUserId: s.users.hearingClerk.id, ...extra });
const fix = async (user: TestUser, hearingId: string, extra: Record<string, unknown> = {}) => (await as(user)).post<{ version: number }>(`/api/v1/court/hearings/${hearingId}/composition`, body(extra));
const decideMode = async (user: TestUser, hearingId: string, mode: string) => (await as(user)).post(`/api/v1/court/hearings/${hearingId}/mode`, { mode });
const compositions = (hearingId: string) => count(`SELECT count(*) FROM "HearingComposition" WHERE "hearingId" = $1`, [hearingId]);
const modes = (hearingId: string) => count(`SELECT count(*) FROM "HearingModeDecision" WHERE "hearingId" = $1`, [hearingId]);

/** A brief of the party filed by its counsel, as the platform files one; served to the other party when asked. */
async function brief(fileId: string, partyId: string, author: TestUser, options: { text?: string; servedTo?: string } = {}): Promise<string> {
  const client = await as(author);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${fileId}/brief-drafts`, { partyId, kind: 'REPLY' });
  expect(draft.status, describeResponse(draft)).toBe(200);
  const draftId = draft.data?.draftId ?? '';
  await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: options.text ?? 'أولا: نؤكد ما سبق.' });
  const filed = await client.post<{ briefId: string }>(`/api/v1/cases/${fileId}/actions/case.brief.file`, { draftId, secret: SECRET });
  expect(filed.status, describeResponse(filed)).toBe(200);
  const briefId = filed.data?.briefId ?? '';
  if (options.servedTo) expect((await serveBrief(fileId, briefId, options.servedTo)).status).toBe(200);
  return briefId;
}
const serveBrief = async (fileId: string, briefId: string, partyId: string) =>
  (await as(s.users.rapporteur)).post(`/api/v1/cases/${fileId}/actions/case.brief.serve`, { briefId, partyIds: [partyId], secret: SECRET });

/** A file of the panel listed in the hearing, its two parties and their counsel. */
async function listedFile(hearingId: string, options: { status?: string; panelId?: string; rapporteurId?: string } = {}): Promise<{ id: string; number: number; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: s.courtId, status: options.status ?? 'READY' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = $4, "createdAt" = $4 WHERE id = $1`,
    [f.id, options.panelId ?? s.panelId, options.rapporteurId ?? s.users.rapporteur.id, new Date(clock.now().getTime() - 40 * 86_400_000)],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة ألف', 1), ($2, $3, 'DEFENDANT', 'LEGAL', 'شركة باء', 2)`,
    [plaintiff, defendant, f.id],
  );
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now()), ($4, $5, $6, now())`, [randomUUID(), plaintiff, s.users.plaintiffLawyer.id, randomUUID(), defendant, s.users.defenseLawyer.id]);
  await list(f.id, hearingId);
  return { id: f.id, number: f.number, plaintiff, defendant };
}
async function list(fileId: string, hearingId: string): Promise<void> {
  await sql(`WITH l AS (INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, $4)) UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $3`, [randomUUID(), hearingId, fileId, new Date(clock.now().getTime() - 20 * 86_400_000)]);
}
async function summons(fileId: string, partyId: string, hearingId: string | null, status: string, shape: { purpose?: string; servedDaysAgo?: number } = {}): Promise<string> {
  const id = randomUUID();
  const at = (days: number) => new Date(clock.now().getTime() - days * 86_400_000);
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "hearingId", "createdAt", "dispatchedAt", "servedAt")
     VALUES ($1, $2, $3, $4, 'BAILIFF', $5::"EnvelopeStatus", $6, $7, $8, $9)`,
    [id, fileId, partyId, shape.purpose ?? 'SUMMONS', status, hearingId, at(15), status === 'READY' ? null : at(14), shape.servedDaysAgo === undefined ? null : at(shape.servedDaysAgo)],
  );
  return id;
}
const rollOf = async (user: TestUser, hearingId: string) => {
  const resource = await hearingResource(hearingId);
  if (resource?.kind !== 'hearing') throw new Error('no hearing');
  return hearingRollOf(await subjectOf(user), resource.snapshot, clock.now());
};
const sheetOf = async (user: TestUser, fileId: string) => {
  const snapshot = await caseSnapshot(fileId, clock.now());
  if (!snapshot) throw new Error('no file');
  return hearingSheetOf(await subjectOf(user), snapshot, clock.now());
};

beforeAll(async () => {
  loadRuleTables();
  s = await caseScenario({ status: 'IN_PREPARATION' });
  const otherPanel = await createPanel(s.courtId);
  const elsewhere = await createCourt();
  otherPresident = await judge('other-president', { role: 'PANEL_PRESIDENT', panelId: otherPanel });
  foreignPresident = await judge('foreign-president', { role: 'PANEL_PRESIDENT', courtId: elsewhere.id, panelId: await createPanel(elsewhere.id) });
  foreignClerk = await createUser({ roles: [{ role: 'CLERK_HEARING', courtId: elsewhere.id }], label: 'foreign-clerk' });
  courtPresident = await createUser({ roles: ['COURT_PRESIDENT'], label: 'court-president' });
  thirdJudge = await judge('third-judge', { role: 'JUDGE_RAPPORTEUR' });
  notificationClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  for (const user of [s.users.rapporteur, s.users.prosecutor, s.users.plaintiffLawyer, s.users.defenseLawyer, s.users.registrationClerk]) await giveSigningSecret(user.id, SECRET);
}, 120_000);

describe('lot 5أ: «تثبيت تشكيلة الهيئة» (arts. 108 to 110; س141)', () => {
  it('is refused to everyone but the president of the hearing’s own panel, and nothing is written', async () => {
    const id = await hearing();
    const { users } = s;
    for (const user of [users.panelMember, users.rapporteur, users.hearingClerk, courtPresident, users.plaintiffLawyer, users.prosecutor, users.admin, notificationClerk, litigant]) {
      const res = await fix(user, id);
      expect(res.status, `${user.email}: ${describeResponse(res)}`).toBe(403);
      expect((await decideMode(user, id, 'ELECTRONIC')).status, user.email).toBe(403);
    }
    for (const user of [otherPresident, foreignPresident]) {
      expect((await fix(user, id)).status, user.email).toBe(404);
      expect((await decideMode(user, id, 'ELECTRONIC')).status, user.email).toBe(404);
    }
    expect((await fix(users.panelPresident, randomUUID())).status).toBe(404);
    expect([await compositions(id), await modes(id)]).toEqual([0, 0]);
  });

  it('refuses a judge of another panel, of no standing, disabled, repeated, the president himself, and any number but two', async () => {
    const id = await hearing();
    const president = s.users.panelPresident;
    const member = s.users.panelMember.id;
    const revoked = await judge('revoked-judge', { revoked: true });
    const disabled = await judge('disabled-judge', { disabled: true });
    const cases: Record<string, unknown>[] = [
      { memberUserIds: [member, otherPresident.id] },
      { memberUserIds: [member, foreignPresident.id] },
      { memberUserIds: [member, revoked.id] },
      { memberUserIds: [member, disabled.id] },
      { memberUserIds: [member, member] },
      { memberUserIds: [member, president.id] },
      { memberUserIds: [member, s.users.hearingClerk.id] },
      { memberUserIds: [member] },
      { memberUserIds: [] },
      { memberUserIds: [member, s.users.rapporteur.id, thirdJudge.id] },
      { memberUserIds: [member, randomUUID()] },
      { clerkUserId: foreignClerk.id },
      { clerkUserId: s.users.registrationClerk.id },
      { clerkUserId: s.users.rapporteur.id },
      { presidentUserId: courtPresident.id },
    ];
    for (const extra of cases) {
      const res = await fix(president, id, extra);
      expect(res.status, `${JSON.stringify(extra)}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await compositions(id)).toBe(0);
  });

  it('is fixed, recorded by identifiers, told to who sits; changed only with its reason, each version kept', async () => {
    const id = await hearing();
    const president = s.users.panelPresident;
    const first = await fix(president, id);
    expect(first.status, describeResponse(first)).toBe(200);
    expect(first.data?.version).toBe(1);
    expect(await one(`SELECT version, "presidentUserId", "memberUserIds", "clerkUserId", reason FROM "HearingComposition" WHERE "hearingId" = $1`, [id])).toEqual({
      version: 1,
      presidentUserId: president.id,
      memberUserIds: [s.users.panelMember.id, s.users.rapporteur.id],
      clerkUserId: s.users.hearingClerk.id,
      reason: null,
    });
    for (const user of [s.users.panelMember, s.users.rapporteur, s.users.hearingClerk]) {
      expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.hearing.composition' AND "targetPath" = $2`, [user.id, `/court/hearings/${id}`]), user.email).toBe(1);
    }
    // The same again changes nothing; another without a reason, or upon a version that is no longer the last, is refused.
    expect((await fix(president, id, { expectedVersion: 1, reason: 'سبب' })).status).toBe(409);
    const other = { memberUserIds: [s.users.panelMember.id, thirdJudge.id] };
    expect((await fix(president, id, { expectedVersion: 1, ...other })).status).toBe(422);
    expect((await fix(president, id, { expectedVersion: 1, ...other, reason: '   ' })).status).toBe(422);
    expect((await fix(president, id, { expectedVersion: 0, ...other, reason: 'مانع' })).status).toBe(409);
    const reason = 'تعذر حضور العضو الثاني لسبب صحي';
    const second = await fix(president, id, { expectedVersion: 1, ...other, reason });
    expect(second.data?.version, describeResponse(second)).toBe(2);
    expect(await compositions(id)).toBe(2);
    // The reason stays with the composition, never in the event log.
    const events = JSON.stringify(await sql(`SELECT details FROM "Event" WHERE action = 'hearing.composition.fixed' AND details->>'hearingId' = $1`, [id]));
    expect(events).toContain(thirdJudge.id);
    expect(events).not.toContain('صحي');
    // The order of the two members is their seniority, which the president states: another order is another composition.
    const reversed = await fix(president, id, { expectedVersion: 2, memberUserIds: [thirdJudge.id, s.users.panelMember.id], reason: 'تصحيح ترتيب الأقدمية' });
    expect(reversed.data?.version, describeResponse(reversed)).toBe(3);
  });

  it('two at once upon the same version: one is kept', async () => {
    const id = await hearing();
    const answers = await Promise.all([fix(s.users.panelPresident, id), fix(s.users.panelPresident, id, { memberUserIds: [s.users.panelMember.id, thirdJudge.id] })]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await compositions(id)).toBe(1);
  });

  it('is closed once the hearing was held, its day is past, or a decision was taken in it', async () => {
    const decided = await hearing();
    const f = await listedFile(decided);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = NULL WHERE id = $1`, [f.id]).catch(() => undefined);
    await sql(`UPDATE "HearingListing" SET outcome = 'ADJOURNED', "outcomeAt" = now() WHERE "hearingId" = $1`, [decided]);
    for (const id of [await hearing({ held: true }), await hearing({ days: -2 }), decided]) {
      const res = await fix(s.users.panelPresident, id);
      expect(res.status, describeResponse(res)).toBe(409);
      expect((await decideMode(s.users.panelPresident, id, 'ELECTRONIC')).status).toBe(409);
      expect([await compositions(id), await modes(id)]).toEqual([0, 0]);
    }
  });

  it('a file moved out of the hearing is no decision taken in it', async () => {
    const id = await hearing();
    const f = await listedFile(id);
    const next = await hearing({ days: 40 });
    await sql(`UPDATE "HearingListing" SET outcome = 'MOVED', "outcomeAt" = now(), "movedToHearingId" = $2 WHERE "caseFileId" = $1`, [f.id, next]);
    expect((await fix(s.users.panelPresident, id)).status).toBe(200);
  });

  it('is kept by the database: never changed nor erased, by any role, never written for a hearing held or out of turn', async () => {
    const id = await hearing();
    expect((await fix(s.users.panelPresident, id)).status).toBe(200);
    expect((await decideMode(s.users.panelPresident, id, 'ELECTRONIC')).status).toBe(200);
    for (const table of ['HearingComposition', 'HearingModeDecision']) {
      const change = table === 'HearingComposition' ? `UPDATE "HearingComposition" SET "clerkUserId" = "presidentUserId" WHERE "hearingId" = $1` : `UPDATE "HearingModeDecision" SET mode = 'IN_PERSON' WHERE "hearingId" = $1`;
      await expect(sql(change, [id]), table).rejects.toThrow(/_guard/);
      await expect(sql(`DELETE FROM "${table}" WHERE "hearingId" = $1`, [id]), table).rejects.toThrow(/_guard/);
      await expect(runtime().query(change, [id]), table).rejects.toThrow(/permission denied/);
      await expect(runtime().query(`DELETE FROM "${table}" WHERE "hearingId" = $1`, [id]), table).rejects.toThrow(/permission denied/);
    }
    const insert = (hearingId: string, version: number, members: string[], clerkId = s.users.hearingClerk.id) =>
      sql(`INSERT INTO "HearingComposition" (id, "hearingId", version, "presidentUserId", "memberUserIds", "clerkUserId", reason, "fixedByRoleAssignmentId", "fixedAt") VALUES ($1, $2, $3, $4, $5, $6, 'سبب', $7, now())`, [
        randomUUID(), hearingId, version, s.users.panelPresident.id, members, clerkId, s.users.panelPresident.roleAssignmentId,
      ]);
    const two = [s.users.panelMember.id, s.users.rapporteur.id];
    await expect(insert(await hearing({ held: true }), 1, two)).rejects.toThrow(/_guard/);
    // Nor once its day is past, nor with who is not a standing judge of the panel, or a hearing clerk of the court (review R5A-3).
    await expect(insert(await hearing({ days: -2 }), 1, two)).rejects.toThrow(/_guard/);
    const revoked = await judge('revoked-by-database', { revoked: true });
    const disabled = await judge('disabled-by-database', { disabled: true });
    for (const stranger of [otherPresident, revoked, disabled, s.users.plaintiffLawyer, litigant]) await expect(insert(id, 2, [s.users.panelMember.id, stranger.id]), stranger.email).rejects.toThrow(/_guard/);
    for (const stranger of [foreignClerk, s.users.registrationClerk, s.users.admin]) await expect(insert(id, 2, two, stranger.id), stranger.email).rejects.toThrow(/_guard/);
    await expect(insert(id, 3, two)).rejects.toThrow(/_guard/);
    await expect(insert(id, 2, [s.users.panelMember.id, s.users.panelMember.id])).rejects.toThrow(/_guard|_check/);
    await expect(insert(id, 2, [s.users.panelPresident.id, s.users.rapporteur.id])).rejects.toThrow(/_guard|_check/);
    await expect(insert(id, 2, two, s.users.rapporteur.id)).rejects.toThrow(/_guard|_check/);
  });
});

describe('lot 5أ: «نمط انعقاد الجلسة» (art. 630; ت-168)', () => {
  it('is in person until the president decides otherwise, before the hearing begins, and shows on every roll', async () => {
    const id = await hearing({ days: 5 });
    const f = await listedFile(id);
    const publicModes = async () => {
      const row = await one<{ startsAt: Date }>(`SELECT "startsAt" FROM "Hearing" WHERE id = $1`, [id]);
      return JSON.stringify(await hearingsOn('f'.repeat(64), s.courtId, moroccoDay(row.startsAt)));
    };
    expect((await rollOf(s.users.panelPresident, id)).mode).toBe('IN_PERSON');
    expect(await publicModes()).toContain('IN_PERSON');
    expect((await decideMode(s.users.panelPresident, id, 'IN_PERSON')).status).toBe(409);
    expect((await decideMode(s.users.panelPresident, id, 'BY_MAIL')).status).toBe(422);
    expect((await decideMode(s.users.panelPresident, id, 'ELECTRONIC')).status).toBe(200);
    expect((await rollOf(s.users.panelPresident, id)).mode).toBe('ELECTRONIC');
    expect(await publicModes()).toContain('ELECTRONIC');
    expect(await publicModes()).not.toContain(f.plaintiff);
    expect((await decideMode(s.users.panelPresident, id, 'IN_PERSON')).status).toBe(200);
    expect(await modes(id)).toBe(2);
    // The last one is the last written, even when the platform's clock was set back in between; and never out of turn.
    const decide = (version: number, at: Date, mode: string) =>
      sql(`INSERT INTO "HearingModeDecision" (id, "hearingId", version, mode, "decidedByUserId", "decidedAt") VALUES ($1, $2, $3, $4, $5, $6)`, [randomUUID(), id, version, mode, s.users.panelPresident.id, at]);
    await expect(decide(2, clock.now(), 'ELECTRONIC')).rejects.toThrow(/_guard/);
    await decide(3, new Date(clock.now().getTime() - 86_400_000), 'ELECTRONIC');
    expect((await rollOf(s.users.panelPresident, id)).mode).toBe('ELECTRONIC');
  });

  it('is decided no more once the hearing began, and a judgment is always pronounced in person', async () => {
    const begun = await hearing({ days: 0, hours: -1 });
    expect((await decideMode(s.users.panelPresident, begun, 'ELECTRONIC')).status).toBe(409);
    expect(await modes(begun)).toBe(0);
    const pronouncement = await hearing({ kind: 'PRONOUNCEMENT' });
    expect((await decideMode(s.users.panelPresident, pronouncement, 'ELECTRONIC')).status).toBe(409);
    expect(await modes(pronouncement)).toBe(0);
    await expect(
      sql(`INSERT INTO "HearingModeDecision" (id, "hearingId", version, mode, "decidedByUserId", "decidedAt") VALUES ($1, $2, 1, 'ELECTRONIC', $3, now())`, [randomUUID(), pronouncement, s.users.panelPresident.id]),
    ).rejects.toThrow(/_guard/);
  });
});

describe('lot 5أ: «جدول الجلسة» with its indicators', () => {
  it('is not there for another panel, another court, counsel, a party, the prosecution or the administrator', async () => {
    const id = await hearing();
    await listedFile(id);
    const page = async (user: TestUser, hearingId = id) => (await renderPage(HEARING_PAGE, await as(user), `/court/hearings/${hearingId}`, { hearingId })).kind;
    for (const user of [s.users.panelPresident, s.users.panelMember, s.users.rapporteur, s.users.hearingClerk]) expect(await page(user), user.email).toBe('rendered');
    for (const user of [otherPresident, foreignPresident, foreignClerk, courtPresident, s.users.registrationClerk, s.users.plaintiffLawyer, s.users.prosecutor, s.users.admin, s.users.expert, litigant]) expect(await page(user), user.email).toBe('not-found');
    expect(await page(s.users.panelPresident, randomUUID())).toBe('not-found');
    expect(await page(s.users.panelPresident, 'not-an-id')).toBe('not-found');
  });

  it('lists the files of the hearing in the order of its roll, never one that left it, nor one of another panel', async () => {
    const id = await hearing();
    const [a, b, gone] = [await listedFile(id), await listedFile(id), await listedFile(id)];
    await sql(`UPDATE "HearingListing" SET "listedAt" = "listedAt" - interval '1 day' WHERE "caseFileId" = $1`, [b.id]);
    const next = await hearing({ days: 40 });
    await sql(`WITH l AS (UPDATE "HearingListing" SET outcome = 'MOVED', "outcomeAt" = now(), "movedToHearingId" = $2 WHERE "caseFileId" = $1) UPDATE "CaseFile" SET "nextHearingId" = NULL WHERE id = $1`, [gone.id, next]);
    // The panel of a file changed since it was listed: its judges no longer read it, and the roll says nothing of it to them.
    const strayed = await listedFile(id);
    await sql(`UPDATE "CaseFile" SET "panelId" = $2 WHERE id = $1`, [strayed.id, await createPanel(s.courtId)]);
    const { files } = await rollOf(s.users.panelMember, id);
    expect(files.map((f) => f.caseFileId)).toEqual([b.id, a.id]);
  });

  it('shows the service of each party for this very hearing, and never an earlier one for it', async () => {
    const id = await hearing();
    const former = await hearing({ days: 10 });
    const f = await listedFile(id);
    await summons(f.id, f.plaintiff, id, 'SERVED', { servedDaysAgo: 9 });
    await summons(f.id, f.defendant, former, 'SERVED', { servedDaysAgo: 12 });
    const service = async () => Object.fromEntries((await rollOf(s.users.panelPresident, id)).files[0]?.parties.map((p) => [p.partyId, p.service.state]) ?? []);
    expect(await service()).toEqual({ [f.plaintiff]: 'SERVED', [f.defendant]: 'NOT_CALLED' });
    // Told that the case is ready, for the hearing it is listed in (art. 106), it is called to it too.
    await summons(f.id, f.defendant, null, 'DISPATCHED', { purpose: 'READY_NOTICE' });
    expect((await service())[f.defendant]).toBe('ON_ITS_WAY');
  });

  it('marks a time to appear that does not run out before the hearing (art. 88)', async () => {
    // Served yesterday: the time to appear, counted from the service by the table's rule, leaves a day in thirty, none in three.
    const short = async (days: number) => {
      const id = await hearing({ days });
      const f = await listedFile(id, { status: 'IN_PREPARATION' });
      await summons(f.id, f.defendant, id, 'SERVED', { servedDaysAgo: 1 });
      const from = new Date(clock.now().getTime() - 86_400_000);
      const ends = new Date(clock.now().getTime() + 9 * 86_400_000);
      await sql(
        `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", "baseLastDay", "baseEndsAt", electronic, status, computation)
         VALUES ($1, $2, 'APPEARANCE_IN_DISTRICT', (SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' LIMIT 1), $3, $4, $5, $6, $6, $5, false, 'RUNNING', '{}'::jsonb)`,
        [randomUUID(), f.id, f.defendant, from, ends, moroccoDay(ends)],
      );
      return (await rollOf(s.users.panelPresident, id)).files[0]?.parties.find((p) => p.partyId === f.defendant)?.appearanceShort;
    };
    expect(await short(30)).toBe(false);
    expect(await short(3)).toBe(true);
  });

  it('counts what was deposited since the previous hearing alone, else since the file was registered', async () => {
    const previous = await hearing({ days: -10, held: true });
    const id = await hearing();
    const f = await listedFile(id);
    const deposit = (daysAgo: number, docType = 'EXHIBIT') =>
      sql(`INSERT INTO "Document" (id, "caseFileId", "docType", "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt", "depositedByPartyId") VALUES ($1::uuid, $2, $5, 'application/pdf', 2, repeat('a', 64), ($1::uuid)::text, 'CASE', 'ELECTRONIC', false, $3, $4)`, [
        randomUUID(), f.id, new Date(clock.now().getTime() - daysAgo * 86_400_000), f.defendant, docType,
      ]);
    await deposit(39, 'APPLICATION');
    await deposit(20);
    await deposit(3);
    const row = async () => (await rollOf(s.users.panelPresident, id)).files[0];
    expect((await row())?.previousHearingAt).toBeNull();
    expect((await row())?.deposits).toHaveLength(2);
    await sql(`INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt", outcome, "outcomeAt") VALUES ($1, $2, $3, $4, 'ADJOURNED', $4)`, [randomUUID(), previous, f.id, new Date(clock.now().getTime() - 10 * 86_400_000)]);
    expect((await row())?.previousHearingAt).not.toBeNull();
    expect((await row())?.deposits).toHaveLength(1);
  });

  it('marks a file whose rapporteur does not sit', async () => {
    const id = await hearing();
    await listedFile(id, { rapporteurId: thirdJudge.id });
    expect((await rollOf(s.users.panelPresident, id)).files[0]?.rapporteurSits).toBeNull();
    expect((await fix(s.users.panelPresident, id)).status).toBe(200);
    expect((await rollOf(s.users.panelPresident, id)).files[0]?.rapporteurSits).toBe(false);
    expect((await fix(s.users.panelPresident, id, { expectedVersion: 1, memberUserIds: [thirdJudge.id, s.users.panelMember.id], reason: 'المقرر من الهيئة' })).status).toBe(200);
    expect((await rollOf(s.users.panelPresident, id)).files[0]?.rapporteurSits).toBe(true);
  });
});

describe('lot 5أ: «ورقة الجلسة» (ت-048, ت-268; art. 21)', () => {
  const page = async (user: TestUser, fileId: string) => (await renderPage(SHEET_PAGE, await as(user), `/cases/${fileId}/hearing-sheet`, { caseId: fileId })).kind;

  it('is the judges’ of the file alone, once it is listed', async () => {
    const f = await listedFile(await hearing());
    for (const user of [s.users.panelPresident, s.users.panelMember, s.users.rapporteur]) expect(await page(user, f.id), user.email).toBe('rendered');
    for (const user of [s.users.hearingClerk, s.users.registrationClerk, courtPresident, s.users.prosecutor, s.users.plaintiffLawyer, s.users.admin, s.users.expert, otherPresident, foreignPresident, litigant]) expect(await page(user, f.id), user.email).toBe('not-found');
    expect(await page(s.users.rapporteur, s.caseFileId)).toBe('not-found');
  });

  it('keeps the reason of a change of the composition to the judges of the hearing’s own panel (review R5A-2)', async () => {
    const id = await hearing();
    const outsider = await judge('outside-rapporteur', { role: 'JUDGE_RAPPORTEUR', panelId: await createPanel(s.courtId) });
    const f = await listedFile(id, { rapporteurId: outsider.id });
    expect((await fix(s.users.panelPresident, id)).status).toBe(200);
    expect((await fix(s.users.panelPresident, id, { expectedVersion: 1, memberUserIds: [s.users.panelMember.id, thirdJudge.id], reason: 'سبب يخص الهيئة' })).status).toBe(200);
    expect((await sheetOf(s.users.panelMember, f.id))?.hearing.composition?.reason).toBe('سبب يخص الهيئة');
    const read = await sheetOf(outsider, f.id);
    expect(read?.hearing.composition?.version).toBe(2);
    expect(JSON.stringify(read)).not.toContain('سبب يخص الهيئة');
  });

  it('marks a brief filed once the case was declared ready, as the roll does (art. 106; review R5A-5)', async () => {
    const id = await hearing();
    const f = await listedFile(id);
    await brief(f.id, f.defendant, s.users.defenseLawyer);
    const sheet = await sheetOf(s.users.panelPresident, f.id);
    expect(sheet?.done.find((d) => d.code === 'BRIEF_FILED')?.afterReady).toBe(true);
    expect(sheet?.deposits.map((d) => d.afterReady)).toEqual([true]);
    expect((await rollOf(s.users.panelPresident, id)).files[0]?.deposits.map((d) => d.afterReady)).toEqual([true]);
  });

  it('never takes the presence of the prosecution from her conclusions, nor the reverse', async () => {
    const f = await listedFile(await hearing());
    expect((await sheetOf(s.users.panelPresident, f.id))?.prosecution).toBeNull();
    await sql(`UPDATE "CaseFile" SET "referredToProsecutionAt" = now() WHERE id = $1`, [f.id]);
    expect((await sheetOf(s.users.panelPresident, f.id))?.prosecution).toEqual({ attendance: null, conclusions: [] });
    await sql(`INSERT INTO "Document" (id, "caseFileId", "docType", "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt", "depositedByUserId") VALUES ($1::uuid, $2, 'PROSECUTION_CONCLUSIONS', 'application/pdf', 2, repeat('a', 64), ($1::uuid)::text, 'CASE', 'ELECTRONIC', false, now(), $3)`, [randomUUID(), f.id, s.users.prosecutor.id]);
    const { prosecution } = (await sheetOf(s.users.panelPresident, f.id)) ?? {};
    expect(prosecution?.conclusions).toHaveLength(1);
    expect(prosecution?.attendance).toBeNull();
  });

  it('holds what was done and what is left, never the text of a brief, a judge’s own notes, nor a note of the registry to the judge', async () => {
    const f = await listedFile(await hearing(), { status: 'IN_PREPARATION' });
    const marks = { brief: 'نص المذكرة السري', note: 'ملاحظة كتابة الضبط السرية' };
    await brief(f.id, f.defendant, s.users.defenseLawyer, { text: marks.brief });
    const registry = await as(s.users.registrationClerk);
    expect((await registry.post(`/api/v1/cases/${f.id}/actions/case.registration.note-to-judge`, { reason: 'OTHER', text: marks.note })).status).toBe(200);
    const notes = await as(s.users.rapporteur);
    const noted = await notes.post(`/api/v1/cases/${f.id}/judge-notes`, { text: 'ملاحظة خاصة سرية', revision: 0 });
    expect(noted.status, describeResponse(noted)).toBe(200);
    const sheet = await sheetOf(s.users.panelPresident, f.id);
    const text = JSON.stringify(sheet);
    for (const mark of [marks.brief, marks.note, 'ملاحظة خاصة سرية']) expect(text).not.toContain(mark);
    expect(sheet?.left.map((l) => l.code)).toEqual(expect.arrayContaining(['BRIEF_UNSERVED', 'PARTY_NOT_CALLED', 'COMPOSITION_MISSING']));
    expect(sheet?.done.map((d) => d.code)).toEqual(expect.arrayContaining(['REGISTERED', 'BRIEF_FILED']));
  });
});

describe('F4-02: a certificate of a summons to a hearing no longer the file’s', () => {
  it('awaits nobody, is refused every effect, and is shown to the rapporteur alone with its reason', async () => {
    const former = await hearing({ days: 50 });
    const f = await listedFile(former, { status: 'IN_NOTIFICATION' });
    const envelopeId = await summons(f.id, f.defendant, former, 'CERTIFICATE_FILED');
    await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", source, "recordedByUserId", "recordedAt") VALUES ($1, $2, 'PAPER', $3, now())`, [randomUUID(), envelopeId, notificationClerk.id]);
    const awaiting = async () => {
      const facts = (await caseSnapshot(f.id, clock.now()))?.facts ?? [];
      const subject = await subjectOf(s.users.rapporteur);
      const listed = await getDb().caseFile.count({ where: { AND: [{ id: f.id }, scopesWhere(subject, clock.now(), actionScope(subject, 'case.certificate.assess.served'))] } });
      return [facts.includes('CERTIFICATE_TO_ASSESS'), listed === 1];
    };
    expect(await awaiting()).toEqual([true, true]);
    expect(await certificatesOfFormerHearing(f.id, await subjectOf(s.users.rapporteur), (await caseSnapshot(f.id, clock.now()))!)).toEqual([]);

    const next = await hearing({ days: 70 });
    const moved = await (await as(s.users.rapporteur)).post<Record<string, unknown>>(`/api/v1/cases/${f.id}/actions/case.hearing.set`, { hearingId: next });
    expect(moved.status, describeResponse(moved)).toBe(200);
    // He is told that the parties called to the former hearing are to be summoned again.
    expect(moved.data?.staleSummonses).toBe(1);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.summonsStale'`, [s.users.rapporteur.id, f.id])).toBe(1);

    expect(await awaiting()).toEqual([false, false]);
    const snapshot = (await caseSnapshot(f.id, clock.now()))!;
    const shown = await certificatesOfFormerHearing(f.id, await subjectOf(s.users.rapporteur), snapshot);
    expect(shown.map((c) => c.envelopeId)).toEqual([envelopeId]);
    for (const user of [s.users.panelPresident, s.users.hearingClerk, s.users.plaintiffLawyer, s.users.defenseLawyer]) expect(await certificatesOfFormerHearing(f.id, await subjectOf(user), snapshot), user.email).toEqual([]);

    // Moved back to the hearing it calls to, the certificate awaits its effect again.
    expect((await (await as(s.users.rapporteur)).post(`/api/v1/cases/${f.id}/actions/case.hearing.set`, { hearingId: former })).status).toBe(200);
    expect(await awaiting()).toEqual([true, true]);
  });
});

describe('F4-02: a certificate of a summons to a hearing whose day passed before the file was listed again (art. 88, para. 3; review R5A-4)', () => {
  it('awaits its effect as any other: a service made before that hearing may be lawful (F5-01; lot 5ب)', async () => {
    const past = await hearing({ days: -1 });
    const f = await listedFile(past, { status: 'IN_NOTIFICATION' });
    const envelopeId = await summons(f.id, f.defendant, past, 'CERTIFICATE_FILED');
    await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", source, "recordedByUserId", "recordedAt") VALUES ($1, $2, 'PAPER', $3, now())`, [randomUUID(), envelopeId, notificationClerk.id]);
    expect((await (await as(s.users.rapporteur)).post(`/api/v1/cases/${f.id}/actions/case.hearing.set`, { hearingId: await hearing({ days: 40 }) })).status).toBe(200);
    const snapshot = (await caseSnapshot(f.id, clock.now()))!;
    expect(await certificatesOfFormerHearing(f.id, await subjectOf(s.users.rapporteur), snapshot)).toEqual([]);
    expect(snapshot.facts).toContain('CERTIFICATE_TO_ASSESS');
    expect((await certificatesToAssess(f.id, await subjectOf(s.users.rapporteur), snapshot, clock.now())).map((c) => c.envelopeId)).toEqual([envelopeId]);
  });
});

describe('F4-22: conclusions of the prosecution that mention a brief not served (art. 21; س69)', () => {
  const conclude = async (fileId: string, mentions: string[] | null) =>
    (await as(s.users.prosecutor)).post<{ documentId: string }>(`/api/v1/cases/${fileId}/uploads/case.prosecution.conclusions`, undefined, {
      query: { name: 'conclusions.pdf' },
      rawBody: Buffer.from(pdfBytes(randomUUID())),
      headers: { 'content-type': 'application/octet-stream', ...(mentions ? { 'x-certificate': Buffer.from(JSON.stringify({ mentions: mentions.join(',') })).toString('base64url') } : {}) },
    });
  const presented = async () => {
    const f = await listedFile(await hearing(), { status: 'IN_PREPARATION' });
    await sql(`UPDATE "CaseFile" SET "referredToProsecutionAt" = now() WHERE id = $1`, [f.id]);
    return f;
  };
  const present = async (fileId: string) => {
    const res = await (await as(s.users.rapporteur)).post(`/api/v1/cases/${fileId}/actions/case.prosecution.present`, { secret: SECRET });
    expect(res.status, describeResponse(res)).toBe(200);
  };
  const reads = async (user: TestUser, fileId: string, documentId: string) => (await (await as(user)).get(`/api/v1/cases/${fileId}/documents/${documentId}/file`)).status;
  const told = (user: TestUser, fileId: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.document-filed'`, [user.id, fileId]);

  it('are kept from the opponent, who is told nothing, until the brief is served; then he is told', async () => {
    const f = await presented();
    const briefId = await brief(f.id, f.defendant, s.users.defenseLawyer);
    await present(f.id);
    const filed = await conclude(f.id, [briefId]);
    expect(filed.status, describeResponse(filed)).toBe(200);
    const documentId = filed.data?.documentId ?? '';
    const { plaintiffLawyer, defenseLawyer, rapporteur, prosecutor } = s.users;
    expect(await reads(plaintiffLawyer, f.id, documentId)).toBe(404);
    for (const user of [defenseLawyer, rapporteur, prosecutor]) expect(await reads(user, f.id, documentId), user.email).toBe(200);
    expect(await told(plaintiffLawyer, f.id)).toBe(0);
    expect(await told(defenseLawyer, f.id)).toBe(1);
    const view = await caseView(f.id, await subjectOf(plaintiffLawyer), (await caseSnapshot(f.id, clock.now()))!);
    expect(JSON.stringify(view)).not.toContain(documentId);

    const served = await serveBrief(f.id, briefId, f.plaintiff);
    expect(served.status, describeResponse(served)).toBe(200);
    expect(await reads(plaintiffLawyer, f.id, documentId)).toBe(200);
    expect(await told(plaintiffLawyer, f.id)).toBe(1);
  });

  it('stay kept once the plea made in the brief is judged, as long as the brief is not served; and so do those filed after (review R5A-1)', async () => {
    const f = await presented();
    const briefId = await brief(f.id, f.defendant, s.users.defenseLawyer);
    const act = async (code: string, body: Record<string, unknown>) => {
      const res = await (await as(s.users.rapporteur)).post(`/api/v1/cases/${f.id}/actions/${code}`, { ...body, secret: SECRET });
      expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
    };
    await act('case.incompetence.confirm', { briefId });
    const before = (await conclude(f.id, [briefId])).data?.documentId ?? '';
    await act('case.incompetence.record-judgment', { judgmentDate: moroccoDay(clock.now()), competent: true, operative: 'باختصاص المحكمة', unservedReason: 'لم يبلغ بعد' });
    const after = (await conclude(f.id, [briefId])).data?.documentId ?? '';
    for (const documentId of [before, after]) expect(await reads(s.users.plaintiffLawyer, f.id, documentId)).toBe(404);
    expect(await told(s.users.plaintiffLawyer, f.id)).toBe(0);
    expect((await serveBrief(f.id, briefId, f.plaintiff)).status).toBe(200);
    for (const documentId of [before, after]) expect(await reads(s.users.plaintiffLawyer, f.id, documentId)).toBe(200);
  });

  it('are in no copy of the file the opponent downloads, until the brief is served (review R5A-8)', async () => {
    const f = await presented();
    const briefId = await brief(f.id, f.defendant, s.users.defenseLawyer);
    await present(f.id);
    const documentId = (await conclude(f.id, [briefId])).data?.documentId ?? '';
    const [{ sha256 }] = (await sql<{ sha256: string }>(`SELECT sha256 FROM "Document" WHERE id = $1`, [documentId])) as [{ sha256: string }];
    const archive = async (user: TestUser) => {
      const res = await (await as(user)).get(`/api/v1/cases/${f.id}/archive`);
      expect(res.status, describeResponse(res)).toBe(200);
      return readZip(res.bytes).map((e) => createHash('sha256').update(e.bytes).digest('hex'));
    };
    expect(await archive(s.users.plaintiffLawyer)).not.toContain(sha256);
    expect(await archive(s.users.defenseLawyer)).toContain(sha256);
  });

  it('of two briefs of two parties are kept from both until each is served', async () => {
    const f = await presented();
    const [one1, two] = [await brief(f.id, f.defendant, s.users.defenseLawyer), await brief(f.id, f.plaintiff, s.users.plaintiffLawyer)];
    await present(f.id);
    const documentId = (await conclude(f.id, [one1, two])).data?.documentId ?? '';
    for (const user of [s.users.plaintiffLawyer, s.users.defenseLawyer]) expect(await reads(user, f.id, documentId), user.email).toBe(404);
    expect((await serveBrief(f.id, one1, f.plaintiff)).status).toBe(200);
    // The plaintiff filed the other: he reads them now; the defendant does not yet, nor is told.
    expect(await reads(s.users.plaintiffLawyer, f.id, documentId)).toBe(200);
    expect(await reads(s.users.defenseLawyer, f.id, documentId)).toBe(404);
    expect([await told(s.users.plaintiffLawyer, f.id), await told(s.users.defenseLawyer, f.id)]).toEqual([1, 0]);
    expect((await serveBrief(f.id, two, f.defendant)).status).toBe(200);
    expect(await reads(s.users.defenseLawyer, f.id, documentId)).toBe(200);
  });

  it('refuse a brief of another file, one she may not read, one served, one named twice or no brief at all, and file nothing', async () => {
    const f = await presented();
    const other = await presented();
    const mine = await brief(f.id, f.defendant, s.users.defenseLawyer);
    const served = await brief(f.id, f.defendant, s.users.defenseLawyer, { servedTo: f.plaintiff });
    await present(f.id);
    const unseen = await brief(f.id, f.defendant, s.users.defenseLawyer);
    for (const mentions of [[await brief(other.id, other.defendant, s.users.defenseLawyer)], [unseen], [served], [mine, mine], [randomUUID()], ['not-an-id']]) {
      const res = await conclude(f.id, mentions);
      expect(res.status, `${mentions.join()}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'PROSECUTION_CONCLUSIONS'`, [f.id])).toBe(0);
    // Without a mention they are open at once, as before.
    const documentId = (await conclude(f.id, null)).data?.documentId ?? '';
    expect(await reads(s.users.plaintiffLawyer, f.id, documentId)).toBe(200);
  });

  it('keep what was declared: the mention is written once', async () => {
    const f = await presented();
    const briefId = await brief(f.id, f.defendant, s.users.defenseLawyer);
    await present(f.id);
    const documentId = (await conclude(f.id, [briefId])).data?.documentId ?? '';
    await expect(sql(`DELETE FROM "ConclusionsMention" WHERE "documentId" = $1`, [documentId])).rejects.toThrow(/_guard/);
    await expect(runtime().query(`UPDATE "ConclusionsMention" SET "briefId" = "briefId" WHERE "documentId" = $1`, [documentId])).rejects.toThrow(/permission denied/);
  });
});

// Last: it advances the platform's clock past the day the new table of time limits is in force.
describe('IR-22: the days of the deposit, fixed by the order under the ceiling of the table (art. 119)', () => {
  let visit: Record<string, unknown>;
  beforeAll(async () => {
    await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [2 * 86_400]);
    await forgetAppClockCache();
    await clock.refresh();
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [litigant.id, s.plaintiffPartyId]);
    visit = { kind: 'SITE_VISIT', source: 'ORDER', requestedByPartyId: s.plaintiffPartyId, points: ['معاينة المحل'], amountCents: 100_000, depositPartyId: s.plaintiffPartyId, secret: SECRET };
  });
  const order = async (extra: Record<string, unknown>) => (await as(s.users.rapporteur)).post(`/api/v1/cases/${s.caseFileId}/actions/case.investigation.order`, { ...visit, ...extra });

  it('is a limit the calculator no longer offers: the order states it, the table its ceiling alone (review R5A-7)', async () => {
    const { rules } = await calculatorData((await caseView(s.caseFileId, await subjectOf(s.users.rapporteur), (await caseSnapshot(s.caseFileId, clock.now()))!))!, clock.now());
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.map((r) => r.code)).not.toContain('INVESTIGATION_DEPOSIT');
    expect((await calculate({ tool: 'limit', rule: 'INVESTIGATION_DEPOSIT', from: '2026-12-26' }, clock.now())).result).toBeNull();
  });

  it('refuses none, more than the ceiling, and days for a party that owes no sum', async () => {
    for (const depositDays of [0, -1, 16, 1.5, '8']) expect((await order({ depositDays })).status, String(depositDays)).toBe(422);
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-51/2026', '2026-10-01', now())`, [randomUUID(), s.caseFileId, s.plaintiffPartyId]);
    expect((await order({ depositDays: 8, amountCents: undefined, legalAidReference: 'MA-51/2026' })).status).toBe(422);
    expect(await count(`SELECT count(*) FROM "Investigation" WHERE "caseFileId" = $1`, [s.caseFileId])).toBe(0);
  });

  it('runs by the days fixed from the service on the party charged, and never changes after the order', async () => {
    const res = await order({ depositDays: 8 });
    expect(res.status, describeResponse(res)).toBe(200);
    const [limit] = await sql<{ lastDay: string; articles: number[] }>(`SELECT "lastDay", computation->'articles' AS articles FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'INVESTIGATION_DEPOSIT'`, [s.caseFileId]);
    const today = moroccoDay(clock.now());
    // Eight whole days (art. 602), extended past a day off: never the fifteen of the ceiling.
    expect(limit?.lastDay && limit.lastDay >= addDays(today, 9) && limit.lastDay <= addDays(today, 13), limit?.lastDay).toBe(true);
    expect(await one(`SELECT "depositDays" FROM "Investigation" WHERE "caseFileId" = $1`, [s.caseFileId])).toEqual({ depositDays: 8 });
    await expect(sql(`UPDATE "Investigation" SET "depositDays" = 15 WHERE "caseFileId" = $1`, [s.caseFileId])).rejects.toThrow(/Investigation_guard/);
    const signed = JSON.stringify(await sql(`SELECT * FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.investigation.ordered'`, [s.caseFileId]));
    expect(signed).toContain('"depositDays"');
  });
});
