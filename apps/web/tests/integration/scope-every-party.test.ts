// The query's translation of «every party» (cases/scope.ts) selects exactly the
// files where the core's condition holds (caseConditionHolds), with and without
// sides, on files with none, one or several parties of the sides named (review
// of the corrected table, R6), written before any act's list relies on it.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { caseConditionHolds, type Condition, type PartyFact, type UserSubject } from '@mahkama/core';
import { getDb } from '@/server/db';
import { caseSnapshot } from '@/server/cases/snapshot';
import { scopesWhere } from '@/server/cases/scope';
import { one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const NOW = new Date();
let court: CourtFixture;
let clerk: TestUser;
const files: Record<string, string> = {};

type Party = readonly [side: 'PLAINTIFF' | 'DEFENDANT' | 'GUARANTOR', facts: readonly PartyFact[]];

async function fileWith(parties: readonly Party[]): Promise<string> {
  const file = await createCaseFile({ courtId: court.id, status: 'IN_NOTIFICATION' });
  for (const [index, [side, facts]] of parties.entries()) {
    await sql(
      `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, facts)
       VALUES ($1, $2, $3::"PartySide", 'LEGAL', 'شركة الاختبار', $4, $5::text[])`,
      [randomUUID(), file.id, side, index + 1, [...facts]],
    );
  }
  return file.id;
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null }>(`SELECT role, "courtId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

beforeAll(async () => {
  court = await createCourt();
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'clerk' });
  files.allServed = await fileWith([['PLAINTIFF', []], ['DEFENDANT', ['SERVED']], ['GUARANTOR', ['SERVED']]]);
  files.oneNotServed = await fileWith([['PLAINTIFF', ['SERVED']], ['DEFENDANT', ['SERVED']], ['GUARANTOR', []]]);
  files.exhausted = await fileWith([['PLAINTIFF', []], ['DEFENDANT', ['SERVED']], ['GUARANTOR', ['SERVICE_FAILED', 'SERVICE_EXHAUSTED']]]);
  files.plaintiffOnly = await fileWith([['PLAINTIFF', ['SERVED']]]);
  files.noParty = await fileWith([]);
  files.everyoneServed = await fileWith([['PLAINTIFF', ['SERVED']], ['DEFENDANT', ['SERVED']]]);
});

const CONDITIONS: readonly [string, Condition][] = [
  ['every defendant and guarantor served', { everyParty: { sides: ['DEFENDANT', 'GUARANTOR'], facts: ['SERVED'] } }],
  ['every party served, whatever its side', { everyParty: { facts: ['SERVED'] } }],
  ['no side named at all', { everyParty: { sides: [], facts: ['SERVED'] } }],
  ['every defendant and guarantor served or exhausted', { everyParty: { sides: ['DEFENDANT', 'GUARANTOR'], anyOf: [{ facts: ['SERVED'] }, { facts: ['SERVICE_EXHAUSTED'] }] } }],
  ['every defendant and guarantor not failed', { everyParty: { sides: ['DEFENDANT', 'GUARANTOR'], notFacts: ['SERVICE_FAILED'] } }],
];

describe('«every party» in the query and in the core', () => {
  for (const [name, condition] of CONDITIONS) {
    it(`selects the same files: ${name}`, async () => {
      const subject = await subjectOf(clerk);
      const ids = Object.values(files);
      const selected = await getDb().caseFile.findMany({
        where: { AND: [scopesWhere(subject, NOW, [{ relations: [], statuses: null, kinds: null, when: [condition] }]), { id: { in: ids } }] },
        select: { id: true },
      });
      const expected: string[] = [];
      for (const id of ids) {
        const snapshot = await caseSnapshot(id, NOW);
        if (snapshot && caseConditionHolds(condition, snapshot, NOW)) expected.push(id);
      }
      expect(selected.map((f) => f.id).sort()).toEqual(expected.sort());
    });
  }

  it('selects, for every defendant and guarantor served, the files where they all are and no file without them', async () => {
    const subject = await subjectOf(clerk);
    const condition = CONDITIONS[0]?.[1];
    if (!condition) throw new Error('no condition');
    const selected = await getDb().caseFile.findMany({
      where: { AND: [scopesWhere(subject, NOW, [{ relations: [], statuses: null, kinds: null, when: [condition] }]), { id: { in: Object.values(files) } }] },
      select: { id: true },
    });
    expect(selected.map((f) => f.id).sort()).toEqual([files.allServed, files.everyoneServed].sort());
  });
});
