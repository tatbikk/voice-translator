// Phase 3, lot 4b, written before the code: the rapporteur's desk.
//   - «ملفات جديدة» (the conception, lines 341 and 345): the files assigned to him by an act of station
//     3 that he has not opened since, each «لم يفتح بعد» with the day of its assignment; opened from the
//     box (lot 4a), a file leaves it. A file assigned before the assignment log existed is not new.
//   - the indicative deadline (decision 109): beside each file of the court's side, in the list and in the
//     file's header, what has elapsed and what remains; never shown to a party or its counsel.
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { newFilesOf } from '@/server/assignment/new-files';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { casesOf } from '@/server/filings/lists';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { one, sql } from '../helpers/db';
import type { TestUser } from '../helpers/factories';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

let scenario: CaseScenario;
const context = () => ({ mode: 'demo' as const, demoToolsEnabled: true, now: clock.now() });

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

/** An assignment of the log, as an act of station 3 writes it (only its columns, not its document). */
async function assigned(user: TestUser, at: Date, by: TestUser): Promise<void> {
  await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [scenario.caseFileId, user.id]);
  await sql(
    `INSERT INTO "RapporteurAssignment" (id, "caseFileId", "courtId", kind, "assignedUserId", reason, "actorUserId", "actorRoleAssignmentId", "createdAt")
     SELECT gen_random_uuid(), f.id, f."courtId", 'OTHER', $2, 'تعليل الاختبار', $3, $4, $5 FROM "CaseFile" f WHERE f.id = $1`,
    [scenario.caseFileId, user.id, by.id, by.roleAssignmentId, at],
  );
}

const newIds = async (user: TestUser) => (await newFilesOf(await subjectOf(user), context()))?.rows.map((r) => r.caseFileId) ?? null;

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
});

describe('«ملفات جديدة» (lot 4b)', () => {
  it('does not hold a file assigned before the assignment log existed', async () => {
    expect(await newIds(scenario.users.rapporteur)).toEqual([]);
  });

  it('holds a file assigned to the rapporteur that he has not opened, «لم يفتح بعد», with the day of its assignment and its indicative deadline', async () => {
    const at = new Date(clock.now().getTime() - 3_600_000);
    await assigned(scenario.users.rapporteur, at, scenario.users.panelPresident);
    const page = await newFilesOf(await subjectOf(scenario.users.rapporteur), context());
    expect(page?.rows).toHaveLength(1);
    expect(page?.rows[0]).toMatchObject({ caseFileId: scenario.caseFileId, assignedAt: at });
    // The scenario's file is of case type 8201, registered now: 120 days, nothing elapsed (rules/indicative-deadlines.json).
    expect(page?.rows[0]?.indicative).toMatchObject({ days: 120, elapsed: 0, remaining: 120, overdue: 0, uncertain: true });
  });

  it('is nobody else’s: another rapporteur, the panel, the registry office, counsel see no box', async () => {
    expect(await newIds(scenario.users.otherRapporteur)).toEqual([]);
    for (const user of [scenario.users.panelPresident, scenario.users.registrationClerk, scenario.users.plaintiffLawyer]) {
      expect(await newIds(user), user.fullName).toBeNull();
    }
  });

  it('lets the file go once opened from the box', async () => {
    const client = await login(scenario.users.rapporteur);
    expect((await client.post(`/api/v1/cases/${scenario.caseFileId}/open`, {})).status).toBe(200);
    expect(await newIds(scenario.users.rapporteur)).toEqual([]);
  });

  it('holds the file again for the rapporteur it is given to next, not for the former', async () => {
    await assigned(scenario.users.otherRapporteur, clock.now(), scenario.users.panelPresident);
    expect(await newIds(scenario.users.otherRapporteur)).toEqual([scenario.caseFileId]);
    expect(await newIds(scenario.users.rapporteur)).toEqual([]);
    // Given back to the first, after his opening: new to him again.
    await assigned(scenario.users.rapporteur, new Date(clock.now().getTime() + 1000), scenario.users.panelPresident);
    expect(await newIds(scenario.users.rapporteur)).toEqual([scenario.caseFileId]);
  });
});

describe('the indicative deadline (lot 4b, decision 109)', () => {
  it('is shown beside the file in the list and in its header to the court’s side', async () => {
    for (const user of [scenario.users.rapporteur, scenario.users.panelPresident]) {
      const subject = await subjectOf(user);
      const row = (await casesOf(subject, context())).rows.find((r) => r.id === scenario.caseFileId);
      expect(row?.indicative, user.fullName).toMatchObject({ days: 120, uncertain: true });
      const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
      const view = await caseView(scenario.caseFileId, subject, snapshot!);
      expect(view?.header.indicative, user.fullName).toMatchObject({ days: 120, uncertain: true });
    }
  });

  it('is never shown to a party’s counsel', async () => {
    const subject = await subjectOf(scenario.users.plaintiffLawyer);
    const row = (await casesOf(subject, context())).rows.find((r) => r.id === scenario.caseFileId);
    expect(row).toBeDefined();
    expect(row?.indicative).toBeNull();
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    expect((await caseView(scenario.caseFileId, subject, snapshot!))?.header.indicative).toBeNull();
  });

  it('is none for a file of a case type the table does not hold, or not yet registered', async () => {
    await sql(`UPDATE "CaseFile" SET "caseType" = '9999' WHERE id = $1`, [scenario.caseFileId]);
    const subject = await subjectOf(scenario.users.rapporteur);
    expect((await casesOf(subject, context())).rows.find((r) => r.id === scenario.caseFileId)?.indicative).toBeNull();
    await sql(`UPDATE "CaseFile" SET "caseType" = '8201', "registeredAt" = NULL WHERE id = $1`, [scenario.caseFileId]);
    expect((await casesOf(subject, context())).rows.find((r) => r.id === scenario.caseFileId)?.indicative).toBeNull();
    await sql(`UPDATE "CaseFile" SET "registeredAt" = now() WHERE id = $1`, [scenario.caseFileId]);
  });
});
