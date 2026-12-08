// The conception, line 164, written before the code: from the list of his files
// the lawyer opens, with one click, a page that shows «كافة الإجراءات المتخذة
// وجميع الإشعارات الموجهة إليه والخاصة بالملف المعني». The case page has a tab
// «الإشعارات» for every role that may open a file, and it holds the notifications
// addressed to the viewer about that file only: never another user's, never
// those of another file.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { caseTabsFor, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { login } from '../helpers/auth';
import { one, sql } from '../helpers/db';
import { createUser, theCourt, type TestUser } from '../helpers/factories';
import { fileCase, giveSigningSecret, type FiledCase } from '../helpers/filings';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: row.panelId,
    organizationId: row.organizationId,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

async function viewAs(user: TestUser, caseFileId: string) {
  const snapshot = await caseSnapshot(caseFileId, new Date());
  if (!snapshot) throw new Error('no snapshot');
  return caseView(caseFileId, await subjectOf(user), snapshot);
}

async function notify(userId: string, caseFileId: string | null, templateKey: string, at: string): Promise<void> {
  await sql(
    `INSERT INTO "Notification" (id, "userId", kind, "templateKey", params, "caseFileId", "createdAt") VALUES ($1::uuid, $2::uuid, 'INFORMATION', $3, '{}'::jsonb, $4::uuid, $5::timestamptz)`,
    [randomUUID(), userId, templateKey, caseFileId, at],
  );
}

let lawyerUser: TestUser;
let registry: TestUser;
let first: FiledCase;
let second: FiledCase;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  lawyerUser = await createUser({ roles: ['LAWYER'], label: 'notices-lawyer' });
  registry = await createUser({ roles: ['CLERK_REGISTRATION'], label: 'notices-registry' });
  const secret = await giveSigningSecret(lawyerUser.id);
  const lawyer = await login(lawyerUser);
  first = await fileCase(lawyer, secret, { exhibits: 1 });
  second = await fileCase(lawyer, secret, { exhibits: 1 });
  await sql(`DELETE FROM "Notification" WHERE "templateKey" LIKE 'test.notice.%'`);
  await notify(lawyerUser.id, first.caseFileId, 'test.notice.first-older', '2026-12-01T09:00:00Z');
  await notify(lawyerUser.id, first.caseFileId, 'test.notice.first-newer', '2026-12-02T09:00:00Z');
  await notify(lawyerUser.id, second.caseFileId, 'test.notice.second', '2026-12-02T10:00:00Z');
  await notify(lawyerUser.id, null, 'test.notice.no-file', '2026-12-02T11:00:00Z');
  await notify(registry.id, first.caseFileId, 'test.notice.registry', '2026-12-02T12:00:00Z');
}, 180_000);

describe('the tab «الإشعارات» of the case page (the conception, line 164)', () => {
  it('is a tab of every role that may open a file', async () => {
    expect(caseTabsFor(await subjectOf(lawyerUser))).toContain('notifications');
    expect(caseTabsFor(await subjectOf(registry))).toContain('notifications');
  });

  it('holds the notifications addressed to the viewer about this file, the newest first, and no other', async () => {
    const view = await viewAs(lawyerUser, first.caseFileId);
    const ours = (view?.notifications ?? []).filter((n) => n.templateKey.startsWith('test.notice.'));
    expect(ours.map((n) => n.templateKey)).toEqual(['test.notice.first-newer', 'test.notice.first-older']);
  });

  it('never shows the notifications of another user of the same file', async () => {
    const view = await viewAs(registry, first.caseFileId);
    const ours = (view?.notifications ?? []).filter((n) => n.templateKey.startsWith('test.notice.'));
    expect(ours.map((n) => n.templateKey)).toEqual(['test.notice.registry']);
  });

  it('never shows those of another file', async () => {
    const view = await viewAs(lawyerUser, second.caseFileId);
    const ours = (view?.notifications ?? []).filter((n) => n.templateKey.startsWith('test.notice.'));
    expect(ours.map((n) => n.templateKey)).toEqual(['test.notice.second']);
  });
});
