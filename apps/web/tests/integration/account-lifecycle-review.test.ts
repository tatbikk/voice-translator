// Review of شطر 5ب, written before the fixes (docs/security/phase-3-review.md, «الشطر 5ب»):
//   - F3-R-05: an act already past the session check writes nothing once its account is disabled or its capacity
//     withdrawn: every transaction of a request re-reads its session under a lock;
//   - F3-R-06: two administrators acting on each other at once never leave the platform without one;
//   - F3-R-07: in the demo, the four acts touch only the demo accounts open to them;
//   - F3-R-08: «تنفيذ» reads the accounts it dispatches to under a lock;
//   - F3-R-09: the rapporteur is told only of a party left without an account to be served in, once.
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { SessionNoLongerUsableError, withRequestSession } from '@/server/auth/request-session';
import { executeCaseAction } from '@/server/cases/executors';
import { createDraft } from '@/server/filings/service';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, liveSessions, one, sql } from '../helpers/db';
import { createCaseFile, createUser, type TestUser } from '../helpers/factories';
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
  const value = `REQ-5BR-${randomBytes(5).toString('hex')}`;
  trackSensitive('reference', value);
  return value;
};
const disable = (client: Client, userId: string) => client.post(`/api/v1/admin/accounts/${userId}/disable`, { reason: 'END_OF_DUTIES', requestReference: reference() });
const revoke = (client: Client, roleAssignmentId: string) => client.post(`/api/v1/admin/roles/${roleAssignmentId}/revoke`, { reason: 'END_OF_DUTIES', requestReference: reference() });
const standing = (client: Client, roleAssignmentId: string, to: string) =>
  client.post(`/api/v1/admin/roles/${roleAssignmentId}/standing`, { standing: to, reason: 'BAR_DECISION', requestReference: reference() });
const expectOk = (res: ApiResponse) => { expect(res.status, describeResponse(res)).toBe(200); };
const path = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;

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
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
const actorOf = (user: TestUser, role: UserSubject['role']) => ({ userId: user.id, roleAssignmentId: user.roleAssignmentId, role, viaDemoSwitch: false });

/** A file of the rapporteur, its hearing set, a plaintiff represented by `lawyers` and an unrepresented defendant. */
async function fileOf(lawyers: readonly TestUser[]): Promise<{ id: string; plaintiff: string }> {
  const hearing = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + interval '30 days')`, [hearing, scenario.courtId, scenario.panelId]);
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now(), "nextHearingId" = $4 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, hearing],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1), ($2, $3, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`,
    [plaintiff, defendant, f.id],
  );
  await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', now())`, [randomUUID(), defendant]);
  for (const lawyer of lawyers) await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, lawyer.id]);
  return { id: f.id, plaintiff };
}
const summon = async (fileId: string) => { expectOk(await (await as(scenario.users.rapporteur)).post(path(fileId, 'case.summons.order'), { secret: rapporteurSecret })); };
const readyIds = async (fileId: string) => (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId])).map((e) => e.id);

beforeAll(async () => {
  loadRuleTables();
  primary = await adminSession();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'review-clerk', isDemo: false });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
}, 120_000);

beforeEach(async () => {
  expectOk(await reauthenticate(primary.client, primary.admin.password ?? ''));
});

describe('F3-R-05: an act already past the session check writes nothing once its account no longer may act', () => {
  it('«تنفيذ» of a clerk disabled after his request was checked is refused, and writes nothing', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'review-counsel', isDemo: false });
    const f = await fileOf([lawyer]);
    await summon(f.id);
    const office = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'review-clerk-late', isDemo: false });
    const secret = await giveSigningSecret(office.id, 'Late-clerk-secret-2026');
    await login(office);
    const [session] = await liveSessions(office.id);
    const subject = await subjectOf(office);
    const envelopeIds = await readyIds(f.id);
    // The request passed the session check; then the administrator disables the account.
    expectOk(await disable(primary.client, office.id));
    const before = await sql(`SELECT id, status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY id`, [f.id]);
    const events = await count(`SELECT count(*)::text AS n FROM "Event" WHERE "caseFileId" = $1`, [f.id]);
    await expect(
      withRequestSession({ sessionId: session?.id ?? '' }, () =>
        executeCaseAction('case.envelopes.dispatch', f.id, subject, actorOf(office, 'CLERK_NOTIFICATION'), { body: { envelopeIds, secret }, bytes: null, query: {} }),
      ),
    ).rejects.toBeInstanceOf(SessionNoLongerUsableError);
    expect(await sql(`SELECT id, status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY id`, [f.id])).toEqual(before);
    expect(await count(`SELECT count(*)::text AS n FROM "Event" WHERE "caseFileId" = $1 AND action <> 'case.action.refused'`, [f.id])).toBe(events);
  });

  it('a draft opened by a lawyer suspended after his request was checked is refused, and nothing is written', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'review-filer', isDemo: false });
    await login(lawyer);
    const [session] = await liveSessions(lawyer.id);
    const subject = await subjectOf(lawyer);
    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'SUSPENDED'));
    await expect(withRequestSession({ sessionId: session?.id ?? '' }, () => createDraft(subject, 'ELECTRONIC', actorOf(lawyer, 'LAWYER')))).rejects.toBeInstanceOf(SessionNoLongerUsableError);
    expect(await count(`SELECT count(*)::text AS n FROM "FilingDraft" WHERE "ownerUserId" = $1`, [lawyer.id])).toBe(0);
  });
});

describe('F3-R-06: two administrators acting on each other at once', () => {
  const usableAdmins = (ids: readonly string[]) =>
    count(
      `SELECT count(*)::text AS n FROM "RoleAssignment" r JOIN "User" u ON u.id = r."userId" WHERE r.role = 'SYSTEM_ADMIN' AND r."revokedAt" IS NULL AND u."disabledAt" IS NULL AND r."userId" = ANY($1::uuid[])`,
      [ids],
    );
  const twoAdmins = async () => {
    const a = await adminSession({ user: await createUser({ roles: ['SYSTEM_ADMIN'], isDemo: false, label: 'admin-a' }) });
    const b = await adminSession({ user: await createUser({ roles: ['SYSTEM_ADMIN'], isDemo: false, label: 'admin-b' }) });
    return { a, b };
  };

  it('disabling each other: exactly one succeeds, and one of them is still an administrator', async () => {
    const { a, b } = await twoAdmins();
    const results = await Promise.all([disable(a.client, b.admin.id), disable(b.client, a.admin.id)]);
    expect(results.filter((r) => r.status === 200), results.map(describeResponse).join(' | ')).toHaveLength(1);
    expect(await usableAdmins([a.admin.id, b.admin.id])).toBe(1);
  });

  it('one disables the other while the other withdraws his capacity: exactly one succeeds', async () => {
    const { a, b } = await twoAdmins();
    const results = await Promise.all([disable(a.client, b.admin.id), revoke(b.client, a.admin.roleAssignmentId)]);
    expect(results.filter((r) => r.status === 200), results.map(describeResponse).join(' | ')).toHaveLength(1);
    expect(await usableAdmins([a.admin.id, b.admin.id])).toBe(1);
  });
});

describe('F3-R-07: in the demo, the four acts touch only the demo accounts open to them', () => {
  it('a capacity of the demo staff, or a demo administrator\'s, is never withdrawn, nor its account disabled', async () => {
    const staff = await createUser({ roles: ['CLERK_HEARING'], isDemo: true, label: 'demo-staff' });
    const otherAdmin = await createUser({ roles: ['SYSTEM_ADMIN'], isDemo: true, label: 'demo-admin' });
    expect((await revoke(primary.client, staff.roleAssignmentId)).status).toBe(403);
    expect((await revoke(primary.client, otherAdmin.roleAssignmentId)).status).toBe(403);
    expect((await disable(primary.client, staff.id)).status).toBe(403);
    expect(await count(`SELECT count(*)::text AS n FROM "RoleAssignment" WHERE id = ANY($1::uuid[]) AND "revokedAt" IS NULL`, [[staff.roleAssignmentId, otherAdmin.roleAssignmentId]])).toBe(2);
  });

  it('a demo lawyer open to them is suspended and disabled', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], isDemo: true, label: 'demo-lifecycle' });
    await sql(`UPDATE "User" SET "lifecycleDemo" = true WHERE id = $1`, [lawyer.id]);
    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'SUSPENDED'));
    expectOk(await disable(primary.client, lawyer.id));
  });
});

describe('F3-R-08: «تنفيذ» and a disabling at once', () => {
  it('the dispatch either goes before the disabling or answers ACCOUNT_UNAVAILABLE, never after it', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'review-race', isDemo: false });
    const f = await fileOf([lawyer]);
    await summon(f.id);
    const office = await as(clerk);
    const [dispatch, disabled] = await Promise.all([office.post(path(f.id, 'case.envelopes.dispatch'), { envelopeIds: await readyIds(f.id), secret: clerkSecret }), disable(primary.client, lawyer.id)]);
    expectOk(disabled);
    if (dispatch.status === 200) {
      // Dispatched before the account was disabled: the dispatch is the earlier of the two in the log.
      const order = await sql<{ action: string }>(`SELECT action FROM "Event" WHERE action IN ('case.envelopes.dispatched', 'admin.account.disabled') AND (("caseFileId" = $1) OR details->>'userId' = $2) ORDER BY seq`, [f.id, lawyer.id]);
      expect(order.map((e) => e.action)).toEqual(['case.envelopes.dispatched', 'admin.account.disabled']);
    } else {
      expect({ status: dispatch.status, code: dispatch.code }).toEqual({ status: 409, code: 'ACCOUNT_UNAVAILABLE' });
    }
  });
});

describe('F3-R-09: the rapporteur is told only of a party left without an account, and once', () => {
  const notices = (fileId: string) => count(`SELECT count(*)::text AS n FROM "Notification" WHERE "caseFileId" = $1 AND "templateKey" = 'notifications.counselUnavailable'`, [fileId]);

  it('a party still served in its other counsel\'s account: no notice', async () => {
    const first = await createUser({ roles: ['LAWYER'], label: 'review-first', isDemo: false });
    const second = await createUser({ roles: ['LAWYER'], label: 'review-second', isDemo: false });
    const f = await fileOf([first, second]);
    expectOk(await standing(primary.client, first.roleAssignmentId, 'SUSPENDED'));
    expect(await notices(f.id)).toBe(0);
  });

  it('a party left without an account: one notice, not repeated by a later act on the same lawyer', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'review-only', isDemo: false });
    const f = await fileOf([lawyer]);
    expectOk(await standing(primary.client, lawyer.roleAssignmentId, 'SUSPENDED'));
    expectOk(await disable(primary.client, lawyer.id));
    expect(await notices(f.id)).toBe(1);
  });
});
