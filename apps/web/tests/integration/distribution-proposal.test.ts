// The proposal of a rapporteur for a file, from the database (decision 113),
// written before the code: the candidates are the judges whose standing role of
// rapporteur is in the file's court, in the order of their roles; a revoked role,
// a judge of another court, a disabled account or a judge who is a party are not
// proposed; a judge's load counts his pending and his previous files of the
// court; the turn follows the last new file assigned in the court (the log);
// the version of the rule is cited by its row. The proposal writes nothing.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { proposalFor } from '@/server/assignment/proposal';
import { forgetRuleCache } from '@/server/rules/store';
import { count, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, disableUser, revokeRole, type CourtFixture, type TestUser } from '../helpers/factories';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const NOW = new Date('2026-12-08T10:00:00Z');
let court: CourtFixture;
let other: CourtFixture;
let panelA: string;
let president: TestUser;
const judges: TestUser[] = [];

async function file(options: { status?: string; rapporteur?: TestUser | undefined; court?: CourtFixture; caseType?: string } = {}): Promise<string> {
  const f = await createCaseFile({ courtId: (options.court ?? court).id, status: options.status ?? 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET "caseType" = $2, "rapporteurUserId" = $3, "registeredAt" = $4 WHERE id = $1`, [
    f.id,
    options.caseType ?? '8201',
    options.rapporteur?.id ?? null,
    NOW,
  ]);
  return f.id;
}

async function logAssignment(caseFileId: string, assigned: TestUser, at: Date, kind = 'CONFIRM'): Promise<void> {
  await sql(
    `INSERT INTO "RapporteurAssignment" (id, "caseFileId", "courtId", kind, "proposedUserId", "proposalReason", "assignedUserId", reason, "actorUserId", "actorRoleAssignmentId", "createdAt")
     VALUES ($1, $2, $3, $4, $5, 'NEXT_IN_ROTATION', $5, $6, $7, $8, $9)`,
    [randomUUID(), caseFileId, court.id, kind, assigned.id, kind === 'CONFIRM' ? null : 'سبب مفترض', president.id, president.roleAssignmentId, at],
  );
}

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  court = await createCourt();
  await makeModelCourt(court.id);
  other = await createCourt();
  panelA = await createPanel(court.id);
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president' });
  for (const label of ['a', 'b', 'c']) judges.push(await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelA }], label: `judge-${label}` }));
  // The court's list in the order of the roles, one second apart.
  for (const [i, judge] of judges.entries()) {
    await sql(`UPDATE "RoleAssignment" SET "createdAt" = $2 WHERE id = $1`, [judge.roleAssignmentId, new Date(Date.UTC(2026, 0, 1, 0, 0, i))]);
  }
});

describe('the proposal of a rapporteur for a file', () => {
  it('proposes the first judge of the court for its first file, by the rule in force, citing its row', async () => {
    const id = await file();
    const result = await proposalFor(id, NOW);
    expect(result?.proposal).toMatchObject({ userId: judges[0]?.id, panelId: panelA, reason: 'NEXT_IN_ROTATION', version: '2026-08-23.1', uncertain: true });
    const row = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'DISTRIBUTION' AND version = '2026-08-23.1'`);
    expect(result?.ruleSetId).toBe(row.id);
    expect(result?.proposal.considered.map((c) => c.userId)).toEqual(judges.map((j) => j.id));
  });

  it('follows the last new file assigned in the court, and counts pending and previous files of the court only', async () => {
    const first = await file({ status: 'RAPPORTEUR_ASSIGNED', rapporteur: judges[0] });
    await logAssignment(first, judges[0] as TestUser, new Date(NOW.getTime() - 60_000));
    await file({ status: 'CLOSED', rapporteur: judges[1] });
    await file({ status: 'IN_PREPARATION', rapporteur: judges[1], court: other });
    const result = await proposalFor(await file(), NOW);
    expect(result?.proposal.nextInRotation).toBe(judges[1]?.id);
    expect(result?.proposal.userId).toBe(judges[1]?.id);
    expect(result?.proposal.considered.map((c) => c.load)).toEqual([1, 1, 0]);
  });

  it('leaves out a revoked role, a disabled account and a judge of another court', async () => {
    const revoked = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelA }], label: 'judge-revoked' });
    await revokeRole(revoked.roleAssignmentId);
    const disabled = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelA }], label: 'judge-disabled' });
    await disableUser(disabled.id);
    const elsewhere = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: other.id }], label: 'judge-elsewhere' });
    const result = await proposalFor(await file(), NOW);
    const considered = result?.proposal.considered.map((c) => c.userId) ?? [];
    for (const left of [revoked, disabled, elsewhere]) expect(considered).not.toContain(left.id);
  });

  it('leaves out a judge who is a party to the file (art. 4)', async () => {
    const id = await file();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'طرف مفترض', 1, $3)`, [
      randomUUID(),
      id,
      judges[1]?.id,
    ]);
    const result = await proposalFor(id, NOW);
    expect(result?.proposal.considered.find((c) => c.userId === judges[1]?.id)?.excludedFor).toBe('IMPEDIMENT');
    expect(result?.proposal.userId).not.toBe(judges[1]?.id);
  });

  it('writes nothing', async () => {
    const before = await count('SELECT count(*) FROM "Event"');
    const assignments = await count('SELECT count(*) FROM "RapporteurAssignment"');
    await proposalFor(await file(), NOW);
    expect(await count('SELECT count(*) FROM "Event"')).toBe(before);
    expect(await count('SELECT count(*) FROM "RapporteurAssignment"')).toBe(assignments);
  });

  it('proposes nothing for a file of a court with no judge, nor for an unknown file', async () => {
    const empty = await createCourt();
    expect((await proposalFor(await file({ court: empty }), NOW))?.proposal).toMatchObject({ userId: null, reason: 'NO_CANDIDATE' });
    expect(await proposalFor(randomUUID(), NOW)).toBeNull();
  });
});

describe('the assignment log', () => {
  it('is written once: never changed nor deleted', async () => {
    const id = await file();
    await logAssignment(id, judges[2] as TestUser, NOW);
    await expect(sql(`UPDATE "RapporteurAssignment" SET reason = 'x' WHERE "caseFileId" = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(sql(`DELETE FROM "RapporteurAssignment" WHERE "caseFileId" = $1`, [id])).rejects.toThrow(/append-only/);
  });

  it('refuses a departure or a change without a reason, and «تعيين» of another judge than the proposal', async () => {
    const id = await file();
    const base = [randomUUID(), id, court.id];
    await expect(
      sql(
        `INSERT INTO "RapporteurAssignment" (id, "caseFileId", "courtId", kind, "proposedUserId", "assignedUserId", reason, "actorUserId", "actorRoleAssignmentId", "createdAt") VALUES ($1, $2, $3, 'OTHER', $4, $5, '  ', $6, $7, $8)`,
        [...base, judges[0]?.id, judges[1]?.id, president.id, president.roleAssignmentId, NOW],
      ),
    ).rejects.toThrow(/reason_check/);
    await expect(
      sql(
        `INSERT INTO "RapporteurAssignment" (id, "caseFileId", "courtId", kind, "proposedUserId", "assignedUserId", "actorUserId", "actorRoleAssignmentId", "createdAt") VALUES ($1, $2, $3, 'CONFIRM', $4, $5, $6, $7, $8)`,
        [...base, judges[0]?.id, judges[1]?.id, president.id, president.roleAssignmentId, NOW],
      ),
    ).rejects.toThrow(/confirm_check/);
  });
});
