// Phase 3, lot 4c, written before the code (memo, row 39): «الفحص الأولي» read from a registered
// file, and who reads which part of it.
//   - the checklist (art. 77, the signature of the application, the court fee of art. 619, art. 605):
//     the file's rapporteur alone;
//   - the related files (arts. 179 and 180, decision 64): files of the platform with a party of the
//     same identifier, of which only the number, the court and the status are given, and a link only
//     to whoever may open the other file; to the rapporteur and the president of the court;
// Nothing of it to the registry office (decision 115), nor to a party or its counsel.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { reviewOf } from '@/server/cases/review';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type TestUser } from '../helpers/factories';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

let scenario: CaseScenario;
let president: TestUser;
let related: { id: string; number: number; code: number; year: number; courtName: string };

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

async function review(user: TestUser) {
  const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
  return reviewOf(scenario.caseFileId, await subjectOf(user), snapshot!, clock.now());
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  // The defendant of the scenario, by its trade register number, is a party of a file of another court.
  await sql(`UPDATE "CaseParty" SET "idNumber" = 'RC 777' WHERE id = $1`, [scenario.defendantPartyId]);
  const court = await createCourt({ name: 'المحكمة التجارية الأخرى' });
  const file = await createCaseFile({ courtId: court.id, status: 'IN_PREPARATION' });
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'اسم آخر للشركة', ' rc 777 ', 1)`,
    [randomUUID(), file.id],
  );
  related = { id: file.id, number: file.number, code: file.code, year: file.year, courtName: court.name };
});

describe('the checklist (lot 4c)', () => {
  it('names, to the rapporteur, what the registered file lacks: the statements of art. 77, the signature of the application, the court fee', async () => {
    const codes = (await review(scenario.users.rapporteur)).checks?.map((c) => c.code) ?? null;
    expect(codes).not.toBeNull();
    // The scenario's parties have neither quality nor legal representative; its application was never
    // signed in a circle of the filing, and no fee was paid for it.
    expect(codes).toEqual(expect.arrayContaining(['PARTY_QUALITY_MISSING', 'LEGAL_REPRESENTATIVE_MISSING', 'APPLICATION_NOT_SIGNED', 'COURT_FEE_NOT_PAID']));
  });

  it('is not given to the president, the registry office, the panel or counsel', async () => {
    for (const user of [president, scenario.users.registrationClerk, scenario.users.panelMember, scenario.users.plaintiffLawyer]) {
      expect((await review(user)).checks, user.fullName).toBeNull();
    }
  });
});

describe('the related files (lot 4c, decision 64)', () => {
  it('gives the rapporteur and the president the number, the court and the status of a file of a party of the same identifier, and no link they may not follow', async () => {
    for (const user of [scenario.users.rapporteur, president]) {
      expect((await review(user)).related, user.fullName).toEqual([
        { number: { number: related.number, code: related.code, year: related.year }, courtName: related.courtName, status: 'IN_PREPARATION', caseFileId: null },
      ]);
    }
  });

  it('is not given to counsel, the panel or the registry office', async () => {
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, scenario.users.panelMember, scenario.users.registrationClerk]) {
      expect((await review(user)).related, user.fullName).toBeNull();
    }
  });

  it('holds no file of a party without an identifier, nor the file itself', async () => {
    await sql(`UPDATE "CaseParty" SET "idNumber" = NULL WHERE id = $1`, [scenario.defendantPartyId]);
    expect((await review(scenario.users.rapporteur)).related).toEqual([]);
    await sql(`UPDATE "CaseParty" SET "idNumber" = 'RC 777' WHERE id = $1`, [scenario.defendantPartyId]);
  });
});

describe('art. 605 in the checklist (lot 4c, decision 115)', () => {
  it('tells the rapporteur alone that the judicial agent of the Kingdom is not a party, while the State is sued for a debt', async () => {
    await sql(`UPDATE "CaseParty" SET "personKind" = 'PUBLIC', "publicEntityKind" = 'STATE' WHERE id = $1`, [scenario.defendantPartyId]);
    expect((await review(scenario.users.rapporteur)).checks?.map((c) => c.code)).toContain('STATE_JUDICIAL_AGENT_MISSING');
  });

  it('gives nothing of the review to the registry office, the panel or counsel', async () => {
    for (const user of [scenario.users.registrationClerk, scenario.users.hearingClerk, scenario.users.panelMember, scenario.users.plaintiffLawyer]) {
      expect(await review(user), user.fullName).toEqual({ checks: null, related: null });
    }
  });

  it('is silent once the judicial agent is a party', async () => {
    await sql(
      `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "publicEntityKind", position) VALUES ($1, $2, 'DEFENDANT', 'PUBLIC', 'الوكيل القضائي للمملكة', 'STATE_JUDICIAL_AGENT', 3)`,
      [randomUUID(), scenario.caseFileId],
    );
    expect((await review(scenario.users.rapporteur)).checks?.map((c) => c.code)).not.toContain('STATE_JUDICIAL_AGENT_MISSING');
  });
});
