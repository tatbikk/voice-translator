// The president's delegation to a judge to assign the rapporteur (decision 87,
// memo rows 33 and 34), written before the code:
//   - only the president grants it and ends it, in his court, with his signing
//     secret; the deputy is a judge of that court, never the president himself;
//     the end comes after the start;
//   - a delegation not begun, past, or ended gives nothing; one in force makes the
//     judge the president's deputy in the file's snapshot and in the lists' query
//     alike, at the platform's time;
//   - a delegation is never deleted and changes only by its end, written once.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, authorize, moroccoDay, type UserSubject } from '@mahkama/core';
import { getDb } from '@/server/db';
import { caseSnapshot } from '@/server/cases/snapshot';
import { scopesWhere } from '@/server/cases/scope';
import { login } from '../helpers/auth';
import { count, events, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

/** One session per user for the whole file: logging in at every request would lock the account. */
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

const NOW = new Date();
const TODAY = moroccoDay(NOW);
const HOUR = 3_600_000;
let court: CourtFixture;
let other: CourtFixture;
let president: TestUser;
let otherPresident: TestUser;
let judge: TestUser;
let member: TestUser;
let elsewhere: TestUser;
let clerk: TestUser;
let secret: string;
let fileId: string;

const grant = (body: Record<string, unknown>) => ({ deputyUserId: judge.id, startsOn: TODAY, endsOn: addDays(TODAY, 30), secret, ...body });

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null }>(
    `SELECT role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

/** A delegation written directly, to test its periods without the clock. */
async function delegation(deputy: TestUser, startsAt: Date, endsAt: Date, endedAt: Date | null = null): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt", "endedAt", "endedByUserId")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, court.id, president.id, president.roleAssignmentId, deputy.id, startsAt, endsAt, new Date(startsAt.getTime() - HOUR), endedAt, endedAt ? president.id : null],
  );
  return id;
}

/** Whether the judge is the president's deputy for the file, now, in the snapshot and in the query alike. */
async function deputyFor(user: TestUser, caseFileId = fileId): Promise<boolean> {
  // The time of the question: an end the platform stamped is behind it.
  const now = new Date();
  const snapshot = await caseSnapshot(caseFileId, now);
  if (!snapshot) throw new Error('no file');
  const subject = await subjectOf(user);
  const core = snapshot.presidentDeputyUserIds.includes(user.id) && authorize(subject, 'case.view', { kind: 'case', snapshot }, { mode: 'demo', demoToolsEnabled: false, now }).allowed;
  const listed = (await getDb().caseFile.count({ where: { AND: [scopesWhere(subject, now), { id: caseFileId }] } })) === 1;
  expect(listed, 'the query and the core agree').toBe(core);
  return core;
}

beforeAll(async () => {
  court = await createCourt();
  other = await createCourt();
  const panel = await createPanel(court.id);
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president' });
  otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: other.id }], label: 'president-other' });
  judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panel }], label: 'judge' });
  member = await createUser({ roles: [{ role: 'PANEL_MEMBER', courtId: court.id, panelId: panel }], label: 'member' });
  elsewhere = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: other.id }], label: 'judge-elsewhere' });
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'clerk' });
  secret = await giveSigningSecret(president.id);
  await giveSigningSecret(otherPresident.id);
  fileId = (await createCaseFile({ courtId: court.id, status: 'REGISTERED' })).id;
});

describe('granting a delegation', () => {
  it('is the president\'s, in his court, signed with his secret, and is logged', async () => {
    const client = await as(president);
    const res = await client.post<{ delegationId: string }>('/api/v1/court/delegations', grant({}));
    expect(res.status, describeResponse(res)).toBe(200);
    const id = res.data?.delegationId ?? '';
    const row = await one<{ courtId: string; deputyUserId: string; grantedByUserId: string; endedAt: Date | null }>(
      `SELECT "courtId", "deputyUserId", "grantedByUserId", "endedAt" FROM "CourtDelegation" WHERE id = $1`,
      [id],
    );
    expect(row).toEqual({ courtId: court.id, deputyUserId: judge.id, grantedByUserId: president.id, endedAt: null });
    expect((await events('court.delegation.granted')).some((e) => e.details.delegationId === id)).toBe(true);
    expect(await deputyFor(judge)).toBe(true);
    // ended at once, so that the next tests start from no delegation
    expect((await client.post(`/api/v1/court/delegations/${id}/end`, { secret })).status).toBe(200);
    expect(await deputyFor(judge)).toBe(false);
  });

  it('is refused to anyone but the president of the court', async () => {
    for (const user of [judge, clerk]) {
      const res = await (await as(user)).post('/api/v1/court/delegations', grant({}));
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    // The president of another court delegates in his own court only: the judge is not of it.
    const res = await (await as(otherPresident)).post('/api/v1/court/delegations', { ...grant({}), secret: 'Signing-secret-2026' });
    expect(res.status, describeResponse(res)).toBe(422);
  });

  it('is refused for a judge of another court, a clerk, the president himself, without the secret or with a wrong one, and for an end before the start', async () => {
    const client = await as(president);
    const before = await count('SELECT count(*) FROM "CourtDelegation"');
    const cases: [Record<string, unknown>, number][] = [
      [{ deputyUserId: elsewhere.id }, 422],
      [{ deputyUserId: clerk.id }, 422],
      [{ deputyUserId: president.id }, 422],
      [{ deputyUserId: randomUUID() }, 422],
      [{ secret: 'Wrong-secret-2026' }, 422],
      [{ secret: undefined }, 422],
      [{ endsOn: addDays(TODAY, -1) }, 422],
      [{ startsOn: addDays(TODAY, -1) }, 422],
      // At most a year: 366 days counted with the first and the last (review C-1).
      [{ endsOn: addDays(TODAY, 366) }, 422],
    ];
    for (const [body, status] of cases) {
      const res = await client.post('/api/v1/court/delegations', grant(body));
      expect(res.status, `${JSON.stringify(body)}: ${describeResponse(res)}`).toBe(status);
    }
    expect(await count('SELECT count(*) FROM "CourtDelegation"')).toBe(before);
  });

  it('runs at most 366 days, the first and the last counted, and tells the deputy its days in the calendar\'s words (review C-1, L5)', async () => {
    const client = await as(president);
    const res = await client.post<{ delegationId: string }>('/api/v1/court/delegations', grant({ endsOn: addDays(TODAY, 365) }));
    expect(res.status, describeResponse(res)).toBe(200);
    const notice = await one<{ params: { startsOn: string; endsOn: string } }>(
      `SELECT params FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.court.delegation.granted' ORDER BY "createdAt" DESC LIMIT 1`,
      [judge.id],
    );
    for (const day of [notice.params.startsOn, notice.params.endsOn]) expect(day).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await client.post(`/api/v1/court/delegations/${res.data?.delegationId ?? ''}/end`, { secret })).status).toBe(200);
  });
});

describe('a delegation in force, and only then', () => {
  it('makes no deputy before its start, after its end, or once ended', async () => {
    await delegation(member, new Date(NOW.getTime() + HOUR), new Date(NOW.getTime() + 48 * HOUR));
    expect(await deputyFor(member)).toBe(false);
    await delegation(member, new Date(NOW.getTime() - 48 * HOUR), new Date(NOW.getTime() - HOUR));
    expect(await deputyFor(member)).toBe(false);
    await delegation(member, new Date(NOW.getTime() - 48 * HOUR), new Date(NOW.getTime() + 48 * HOUR), new Date(NOW.getTime() - HOUR));
    expect(await deputyFor(member)).toBe(false);
  });

  it('relates the deputy to a file only while it waits for its rapporteur, in the snapshot and the query alike (decision 114)', async () => {
    const id = await delegation(member, new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + 48 * HOUR));
    const panel = await createPanel(court.id);
    for (const [status, rapporteur] of [['RAPPORTEUR_ASSIGNED', judge.id], ['IN_PREPARATION', judge.id], ['REGISTERED', judge.id]] as const) {
      const assigned = (await createCaseFile({ courtId: court.id, status })).id;
      await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2, "panelId" = $3 WHERE id = $1`, [assigned, rapporteur, panel]);
      expect(await deputyFor(member, assigned), `${status} with a rapporteur`).toBe(false);
    }
    expect(await deputyFor(member), 'the waiting file').toBe(true);
    await sql(`UPDATE "CourtDelegation" SET "endedAt" = $2, "endedByUserId" = $3 WHERE id = $1`, [id, new Date(NOW.getTime() - 60_000), president.id]);
  });

  it('makes the judge the deputy in the snapshot and in the query while in force', async () => {
    const id = await delegation(member, new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + 48 * HOUR));
    expect(await deputyFor(member)).toBe(true);
    await sql(`UPDATE "CourtDelegation" SET "endedAt" = $2, "endedByUserId" = $3 WHERE id = $1`, [id, new Date(NOW.getTime() - 60_000), president.id]);
    expect(await deputyFor(member)).toBe(false);
  });
});

describe('ending a delegation', () => {
  it('is refused to the president of another court and to the deputy', async () => {
    const id = await delegation(judge, new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + 48 * HOUR));
    for (const user of [otherPresident, judge]) {
      const res = await (await as(user)).post(`/api/v1/court/delegations/${id}/end`, { secret });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect(await deputyFor(judge)).toBe(true);
    const res = await (await as(president)).post(`/api/v1/court/delegations/${id}/end`, { secret: 'Wrong-secret-2026' });
    expect(res.status, describeResponse(res)).toBe(422);
    expect((await (await as(president)).post(`/api/v1/court/delegations/${id}/end`, { secret })).status).toBe(200);
    expect(await deputyFor(judge)).toBe(false);
    expect((await events('court.delegation.ended')).some((e) => e.details.delegationId === id)).toBe(true);
    // An ended delegation is not ended again.
    expect((await (await as(president)).post(`/api/v1/court/delegations/${id}/end`, { secret })).status).toBe(409);
  });
});

describe('the delegation table', () => {
  it('never deletes a delegation and changes only its end, once', async () => {
    const id = await delegation(member, new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + HOUR));
    await expect(sql(`DELETE FROM "CourtDelegation" WHERE id = $1`, [id])).rejects.toThrow(/never deleted/);
    await expect(sql(`UPDATE "CourtDelegation" SET "endsAt" = $2 WHERE id = $1`, [id, new Date(NOW.getTime() + 99 * HOUR)])).rejects.toThrow(/only by its end/);
    await sql(`UPDATE "CourtDelegation" SET "endedAt" = now(), "endedByUserId" = $2 WHERE id = $1`, [id, president.id]);
    await expect(sql(`UPDATE "CourtDelegation" SET "endedAt" = now() WHERE id = $1`, [id])).rejects.toThrow(/only by its end/);
  });
});
