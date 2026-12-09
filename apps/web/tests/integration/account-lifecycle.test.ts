// Phase 3, شطر 5ب, written before the code: disabling an account, enabling it again, withdrawing a capacity
// and the lawyer's standing on his bar's roll (decisions 130 and 131; conception, lines 155 and 419; arts. 624,
// 625, 628, 629 and 83; finding F3-01).
//   - the four acts are the system administrator's alone, after a re-authentication, with a reason of the
//     core's closed list and the reference of the documented request; never on his own account; an act that
//     does not apply (an account disabled twice, a capacity withdrawn twice, a standing of another role) is
//     refused; nothing is written by a refusal;
//   - a disabled account, a withdrawn capacity and a lawyer who no longer practises: their sessions end in the
//     act's transaction, they cannot sign in, the account switcher does not offer them;
//   - a lawyer who no longer practises is not offered for a paper filing, and nobody is served in an account
//     that no longer receives service: the party is summoned by the law's other channel, and «تنفيذ» refuses a
//     file holding an electronic envelope ready for such an account (ACCOUNT_UNAVAILABLE), writing nothing;
//   - the events carry identifiers and codes only: the reason as its code, the reference as its hash;
//   - the court's president is told of the files of a rapporteur whose account is disabled, the rapporteur of
//     the files of a lawyer who is no longer served in his account.
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lawyersRoster } from '@/server/filings/drafts';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login, reauthenticate, visitor } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, liveSessions, one, sql } from '../helpers/db';
import { createCaseFile, createUser, roleAssignmentOf, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

let primary!: AdminSession;
let scenario!: CaseScenario;
let rapporteurSecret!: string;
let clerk!: TestUser;
let clerkSecret!: string;

const reference = () => {
  const value = `REQ-5B-${randomBytes(5).toString('hex')}`;
  trackSensitive('reference', value);
  return value;
};

const disable = (client: Client, userId: string, body: Record<string, unknown> = { reason: 'END_OF_DUTIES', requestReference: reference() }) =>
  client.post(`/api/v1/admin/accounts/${userId}/disable`, body);
const enable = (client: Client, userId: string, body: Record<string, unknown> = { reason: 'ERROR_CORRECTION', requestReference: reference() }) =>
  client.post(`/api/v1/admin/accounts/${userId}/enable`, body);
const revoke = (client: Client, roleAssignmentId: string, body: Record<string, unknown> = { reason: 'END_OF_DUTIES', requestReference: reference() }) =>
  client.post(`/api/v1/admin/roles/${roleAssignmentId}/revoke`, body);
const standing = (client: Client, roleAssignmentId: string, to: string, body: Record<string, unknown> = {}) =>
  client.post(`/api/v1/admin/roles/${roleAssignmentId}/standing`, { standing: to, reason: 'BAR_DECISION', requestReference: reference(), ...body });

function expectOk(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBe(200);
}
function expectStatusCode(res: ApiResponse, status: number, code: string): void {
  expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code });
}

/** What the four acts write about a user, to check that a refusal wrote none of it. */
async function trace(userId: string): Promise<unknown> {
  return {
    user: await one(`SELECT "disabledAt", "disabledReason" FROM "User" WHERE id = $1`, [userId]),
    roles: await sql(`SELECT id, "revokedAt", "revokedReason", "barStanding"::text AS standing FROM "RoleAssignment" WHERE "userId" = $1 ORDER BY id`, [userId]),
    sessions: (await liveSessions(userId)).length,
    events: await count(`SELECT count(*) FROM "Event" WHERE action LIKE 'admin.%' AND (details->>'userId') = $1`, [userId]),
  };
}

const path = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;

/** One session per user for the whole file: the second factor is capped per account (SECURITY_POLICY.secondFactor). */
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

beforeAll(async () => {
  loadRuleTables();
  primary = await adminSession();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'lifecycle-clerk' , isDemo: false });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
}, 120_000);

// Keeps the administrator's re-authentication recent, whatever the duration of the run.
beforeEach(async () => {
  expectOk(await reauthenticate(primary.client, primary.admin.password ?? ''));
});

describe('who may act, and how (decision 130)', () => {
  it('no other role holds the four acts, and the refusal writes nothing', async () => {
    const target = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const before = await trace(target.id);
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.plaintiffLawyer, scenario.users.validator]) {
      const client = await login(user);
      expectStatusCode(await disable(client, target.id), 403, 'FORBIDDEN');
      expectStatusCode(await enable(client, target.id), 403, 'FORBIDDEN');
      expectStatusCode(await revoke(client, target.roleAssignmentId), 403, 'FORBIDDEN');
      expectStatusCode(await standing(client, target.roleAssignmentId, 'SUSPENDED'), 403, 'FORBIDDEN');
    }
    expect(await trace(target.id)).toEqual(before);
  });

  it('the administrator acts only after a re-authentication', async () => {
    const target = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const { client } = await adminSession({ reauth: false });
    const before = await trace(target.id);
    expectStatusCode(await disable(client, target.id), 403, 'REAUTH_REQUIRED');
    expectStatusCode(await revoke(client, target.roleAssignmentId), 403, 'REAUTH_REQUIRED');
    expectStatusCode(await standing(client, target.roleAssignmentId, 'SUSPENDED'), 403, 'REAUTH_REQUIRED');
    expect(await trace(target.id)).toEqual(before);
  });

  it('a reason outside the closed list, or no documented reference, is refused, and writes nothing', async () => {
    const target = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const before = await trace(target.id);
    expectStatusCode(await disable(primary.client, target.id, { reason: 'WHIM', requestReference: reference() }), 422, 'INVALID_INPUT');
    expectStatusCode(await disable(primary.client, target.id, { reason: 'END_OF_DUTIES' }), 422, 'INVALID_INPUT');
    expectStatusCode(await disable(primary.client, target.id, { reason: 'END_OF_DUTIES', requestReference: 'short' }), 422, 'INVALID_INPUT');
    // A reason of another act: enabling is never for «انتهاء المهام».
    expectStatusCode(await disable(primary.client, target.id, { reason: 'ERROR_CORRECTION', requestReference: reference() }), 422, 'INVALID_INPUT');
    expectStatusCode(await revoke(primary.client, target.roleAssignmentId, { reason: 'SECURITY_INCIDENT', requestReference: reference(), note: 'x' }), 422, 'INVALID_INPUT');
    expectStatusCode(await standing(primary.client, target.roleAssignmentId, 'RETIRED'), 422, 'INVALID_INPUT');
    expect(await trace(target.id)).toEqual(before);
  });

  it('never on his own account or his own capacity', async () => {
    const before = await trace(primary.admin.id);
    expectStatusCode(await disable(primary.client, primary.admin.id), 403, 'FORBIDDEN');
    expectStatusCode(await revoke(primary.client, primary.admin.roleAssignmentId), 403, 'FORBIDDEN');
    expect(await trace(primary.admin.id)).toEqual(before);
    // Still an administrator, still signed in.
    expect((await primary.client.get('/api/v1/admin/accounts')).status).toBe(200);
  });

  it('an act that does not apply is refused: twice disabled, enabled while active, twice withdrawn, a standing of another role, the same standing', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const judge = await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'lifecycle-judge' , isDemo: false });
    expectStatusCode(await enable(primary.client, lawyer.id), 403, 'FORBIDDEN');
    expectStatusCode(await standing(primary.client, judge.roleAssignmentId, 'SUSPENDED'), 403, 'FORBIDDEN');
    expectStatusCode(await standing(primary.client, lawyer.roleAssignmentId, 'PRACTISING'), 409, 'NO_CHANGE');
    expectOk(await revoke(primary.client, judge.roleAssignmentId));
    expectStatusCode(await revoke(primary.client, judge.roleAssignmentId), 403, 'FORBIDDEN');
    expectOk(await disable(primary.client, lawyer.id));
    const before = await trace(lawyer.id);
    expectStatusCode(await disable(primary.client, lawyer.id), 403, 'FORBIDDEN');
    expect(await trace(lawyer.id)).toEqual(before);
  });

  it('two disablings at once write one', async () => {
    const target = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const results = await Promise.all([disable(primary.client, target.id), disable(primary.client, target.id)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'admin.account.disabled' AND details->>'userId' = $1`, [target.id])).toBe(1);
  });
});

describe('the effects on the account and its sessions (decision 130)', () => {
  it('a disabled account: its sessions end in the act, it cannot sign in, the switcher does not offer it, its pending link is voided', async () => {
    const target = await createUser({ roles: ['LAWYER'], label: 'lifecycle-target' , isDemo: false });
    const client = await login(target);
    expect((await client.get('/api/v1/notifications')).status).toBe(200);
    await sql(
      `INSERT INTO "ActivationToken" (id, "userId", "tokenHash", "expiresAt", "createdAt", "createdByUserId") VALUES ($1, $2, $3, now() + interval '1 day', now(), $4)`,
      [randomUUID(), target.id, randomBytes(32).toString('hex'), primary.admin.id],
    );
    const ref = reference();
    const { result, events: written } = await capturingEvents(() => disable(primary.client, target.id, { reason: 'END_OF_DUTIES', requestReference: ref }));
    expectOk(result);
    // Ended in the act's transaction, not at the holder's next request.
    expect(await liveSessions(target.id)).toHaveLength(0);
    expect(await count(`SELECT count(*) FROM "ActivationToken" WHERE "userId" = $1 AND "usedAt" IS NULL AND "voidedAt" IS NULL`, [target.id])).toBe(0);
    expectStatusCode(await client.get('/api/v1/notifications'), 401, 'SESSION_REQUIRED');
    expectStatusCode(await startLoginRefused(target), 401, 'INVALID_CREDENTIALS');
    const switcher = await visitor();
    expect((await switcher.post('/api/demo/switch-account', undefined, { query: { roleAssignmentId: target.roleAssignmentId } })).status).toBeGreaterThanOrEqual(400);

    const act = written.filter((e) => e.action === 'admin.account.disabled');
    expect(act).toHaveLength(1);
    expect(act[0]?.details).toMatchObject({ userId: target.id, reason: 'END_OF_DUTIES', sessionsEnded: 1 });
    expect(Object.keys(act[0]?.details ?? {}).sort()).toEqual(['reason', 'requestReferenceHash', 'sessionsEnded', 'userId']);
    expect(written.some((e) => e.action === 'auth.session.revoked' && e.details.cause === 'USER_DISABLED')).toBe(true);
    const text = JSON.stringify(written);
    expect(text).not.toContain(ref);
    expect(text).not.toContain(target.email);
    expect(text).not.toContain(target.fullName);

    // Enabled again: it signs in, and its capacity is the one it kept.
    expectOk(await enable(primary.client, target.id));
    expect((await (await login(target)).get('/api/v1/notifications')).status).toBe(200);
  });

  it('a withdrawn capacity: its sessions end, the account keeps its other capacity, and the capacity does not come back with an enabling', async () => {
    const target = await createUser({ roles: ['JUDGE_RAPPORTEUR', 'PANEL_PRESIDENT'], label: 'lifecycle-judge' , isDemo: false });
    const asRapporteur = await login(target, { role: 'JUDGE_RAPPORTEUR' });
    const rapporteurRole = roleAssignmentOf(target, 'JUDGE_RAPPORTEUR');
    const { result, events: written } = await capturingEvents(() => revoke(primary.client, rapporteurRole));
    expectOk(result);
    expectStatusCode(await asRapporteur.get('/api/v1/notifications'), 401, 'SESSION_REQUIRED');
    const act = written.find((e) => e.action === 'admin.role.revoked');
    expect(act?.details).toMatchObject({ userId: target.id, roleAssignmentId: rapporteurRole, role: 'JUDGE_RAPPORTEUR', reason: 'END_OF_DUTIES', sessionsEnded: 1 });
    // The other capacity still signs in, alone.
    const asPresident = await login(target);
    expect((await asPresident.get('/api/v1/notifications')).status).toBe(200);
    expect(await one<{ state: string; roleAssignmentId: string }>(`SELECT state::text AS state, "roleAssignmentId" FROM "Session" WHERE "userId" = $1 AND "revokedAt" IS NULL`, [target.id])).toMatchObject({
      state: 'ACTIVE',
      roleAssignmentId: roleAssignmentOf(target, 'PANEL_PRESIDENT'),
    });
    expectOk(await disable(primary.client, target.id));
    expectOk(await enable(primary.client, target.id));
    expect(await one<{ revokedAt: Date | null }>(`SELECT "revokedAt" FROM "RoleAssignment" WHERE id = $1`, [rapporteurRole])).toMatchObject({ revokedAt: expect.any(Date) as Date });
  });

  it('a lawyer suspended or struck off: his sessions end, he cannot sign in as a lawyer, the switcher does not offer him, nor the roster of paper filings', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'lifecycle-lawyer' , isDemo: false });
    const client = await login(lawyer);
    expect((await lawyersRoster()).map((l) => l.userId)).toContain(lawyer.id);
    const { result, events: written } = await capturingEvents(() => standing(primary.client, lawyer.roleAssignmentId, 'SUSPENDED'));
    expectOk(result);
    expectStatusCode(await client.get('/api/v1/notifications'), 401, 'SESSION_REQUIRED');
    expectStatusCode(await startLoginRefused(lawyer), 401, 'INVALID_CREDENTIALS');
    const switcher = await visitor();
    expect((await switcher.post('/api/demo/switch-account', undefined, { query: { roleAssignmentId: lawyer.roleAssignmentId } })).status).toBeGreaterThanOrEqual(400);
    expect((await lawyersRoster()).map((l) => l.userId)).not.toContain(lawyer.id);
    const act = written.find((e) => e.action === 'admin.lawyer.standing-changed');
    expect(act?.details).toMatchObject({ userId: lawyer.id, roleAssignmentId: lawyer.roleAssignmentId, from: 'PRACTISING', to: 'SUSPENDED', reason: 'BAR_DECISION', sessionsEnded: 1 });
    expect(written.some((e) => e.action === 'auth.session.revoked' && e.details.cause === 'BAR_STANDING')).toBe(true);

    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'STRUCK_OFF'));
    expectStatusCode(await startLoginRefused(lawyer), 401, 'INVALID_CREDENTIALS');
    // Practising again (the bar's new decision): he signs in.
    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'PRACTISING'));
    expect((await (await login(lawyer)).get('/api/v1/notifications')).status).toBe(200);
  });
});

describe('the effects on service and on the files (decision 131, F3-01)', () => {
  const hearing = async (days: number): Promise<string> => {
    const id = randomUUID();
    await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + make_interval(days => $4))`, [id, scenario.courtId, scenario.panelId, days]);
    return id;
  };

  /** A file of the rapporteur, its hearing set, a plaintiff represented by `lawyer` and an unrepresented defendant. */
  async function fileOf(lawyer: TestUser): Promise<{ id: string; plaintiff: string; defendant: string }> {
    const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
    await sql(
      `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now(), "nextHearingId" = $4 WHERE id = $1`,
      [f.id, scenario.panelId, scenario.users.rapporteur.id, await hearing(30)],
    );
    const plaintiff = randomUUID();
    const defendant = randomUUID();
    await sql(
      `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1), ($2, $3, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`,
      [plaintiff, defendant, f.id],
    );
    await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', now()), ($3, $4, 'DOMICILE', 'زنقة الاختبار رقم 11 الدار البيضاء', 'DECLARED', now())`, [randomUUID(), defendant, randomUUID(), plaintiff]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, lawyer.id]);
    return { id: f.id, plaintiff, defendant };
  }

  const summon = async (fileId: string, partyIds?: string[]) => {
    const rapporteur = await as(scenario.users.rapporteur);
    const res = partyIds
      ? await rapporteur.post(path(fileId, 'case.summons.reissue'), { partyIds, secret: rapporteurSecret })
      : await rapporteur.post(path(fileId, 'case.summons.order'), { secret: rapporteurSecret });
    expectOk(res);
  };
  const channelOf = (fileId: string, partyId: string) =>
    one<{ channel: string }>(`SELECT channel::text AS channel FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND status = 'READY'`, [fileId, partyId]);
  const dispatchBody = async (fileId: string) => ({
    envelopeIds: (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId])).map((e) => e.id),
    secret: clerkSecret,
  });
  const dispatchTrace = async (fileId: string) => ({
    envelopes: await sql(`SELECT id, status::text AS status, "dispatchedAt" FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    acts: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action IN ('case.envelope.dispatched', 'case.envelopes.dispatched')`, [fileId]),
  });

  it('«تنفيذ» refuses a file holding an electronic envelope ready for a lawyer who no longer practises, writes nothing, and a new summons goes by the law’s other channel', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'lifecycle-counsel' , isDemo: false });
    const f = await fileOf(lawyer);
    await summon(f.id);
    expect((await channelOf(f.id, f.plaintiff)).channel).toBe('ELECTRONIC');
    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'SUSPENDED'));

    const before = await dispatchTrace(f.id);
    const office = await as(clerk);
    expectStatusCode(await office.post(path(f.id, 'case.envelopes.dispatch'), await dispatchBody(f.id)), 409, 'ACCOUNT_UNAVAILABLE');
    expect(await dispatchTrace(f.id)).toEqual(before);

    // The rapporteur was told, and summons the party again: by the bailiff, not in the account.
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.counselUnavailable'`, [scenario.users.rapporteur.id])).toBeGreaterThanOrEqual(1);
    await summon(f.id, [f.plaintiff]);
    expect((await channelOf(f.id, f.plaintiff)).channel).toBe('BAILIFF');
    expectOk(await office.post(path(f.id, 'case.envelopes.dispatch'), await dispatchBody(f.id)));
  });

  it('nor is anyone served in a disabled account: a lawyer’s, or a litigant’s who accepted electronic service', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'lifecycle-counsel' , isDemo: false });
    const f = await fileOf(lawyer);
    expectOk(await disable(primary.client, lawyer.id, { reason: 'TRANSFER', requestReference: reference() }));
    await summon(f.id);
    expect((await channelOf(f.id, f.plaintiff)).channel).toBe('BAILIFF');

    const litigant = await createUser({ roles: ['LITIGANT'], label: 'lifecycle-litigant' , isDemo: false });
    const g = await fileOf(lawyer);
    await sql(`DELETE FROM "Representation" WHERE "partyId" = $1`, [g.plaintiff]);
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2, "eServiceAcceptedAt" = now() WHERE id = $1`, [g.plaintiff, litigant.id]);
    await summon(g.id);
    expect((await channelOf(g.id, g.plaintiff)).channel).toBe('ELECTRONIC');
    expectOk(await disable(primary.client, litigant.id, { reason: 'HOLDER_REQUEST', requestReference: reference() }));
    const office = await as(clerk);
    expectStatusCode(await office.post(path(g.id, 'case.envelopes.dispatch'), await dispatchBody(g.id)), 409, 'ACCOUNT_UNAVAILABLE');
    await summon(g.id, [g.plaintiff]);
    expect((await channelOf(g.id, g.plaintiff)).channel).toBe('BAILIFF');
  });

  it('the president is told of the files of a rapporteur whose account is disabled, and sees nothing of their content in the event', async () => {
    const president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'lifecycle-president' , isDemo: false });
    const judge = await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'lifecycle-judge' , isDemo: false });
    const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [f.id, judge.id]);
    const { result, events: written } = await capturingEvents(() => disable(primary.client, judge.id, { reason: 'TRANSFER', requestReference: reference() }));
    expectOk(result);
    const notices = await sql<{ params: Record<string, unknown> }>(`SELECT params FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.rapporteurUnavailable'`, [president.id]);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.params).toMatchObject({ files: 1 });
    // The administrator's event names no file.
    const act = written.find((e) => e.action === 'admin.account.disabled');
    expect(JSON.stringify(act?.details)).not.toContain(f.id);
  });
});

/** A login attempt with the right password, which must be refused as any wrong one (no account enumeration). */
async function startLoginRefused(user: TestUser): Promise<ApiResponse> {
  const client = await visitor();
  await client.csrf();
  return client.post('/api/v1/auth/login', { email: user.email, password: user.password });
}
