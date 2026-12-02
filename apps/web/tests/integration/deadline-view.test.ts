// Review IR-27 and P1-A-16, written before the code and before the first running
// counter of Phase 3: the tab «الآجال» shows each limit with the basis it was
// computed with, read from what was stored with it, not from the table in force
// on the day it is shown (art. 643 keeps a running limit on its rule); with the
// event it runs from and what its lapse entails; and, when its date relied on
// something unsettled, with the mark and the notice that the court decides.
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { one, sql } from '../helpers/db';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

let scenario: CaseScenario;

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'JUDGMENT_ISSUED' });
}, 120_000);

async function subjectOf(user: CaseScenario['users'][keyof CaseScenario['users']]): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

async function viewOf() {
  const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  return caseView(scenario.caseFileId, await subjectOf(scenario.users.defenseLawyer), snapshot);
}

async function limitWith(ruleCode: string, version: string, computation: Record<string, unknown>): Promise<string> {
  const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' AND version = $1`, [version]);
  const rows = await sql<{ id: string }>(
    `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", electronic, status, computation)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, now(), now() + interval '30 days', to_char(now() + interval '29 days', 'YYYY-MM-DD'), true, 'RUNNING', $5::jsonb) RETURNING id`,
    [scenario.caseFileId, ruleCode, ruleSet.id, scenario.defendantPartyId, JSON.stringify(computation)],
  );
  return rows[0]!.id;
}

describe('the tab «الآجال» (IR-27, P1-A-16)', () => {
  it('shows the basis stored with the computation, the event the limit runs from, what its lapse entails, and the notice of an unsettled date', async () => {
    const id = await limitWith('APPEAL', '2026-11-26.1', { steps: [], articles: [204, 602, 639, 1], ruleVersion: '2026-11-26.1', uncertainties: [{ kind: 'ELECTRONIC_COUNTING' }] });
    const view = await viewOf();
    const shown = view?.deadlines.find((d) => d.id === id);
    expect(shown).toMatchObject({ articles: [204, 602, 639, 1], startsFrom: 'service', effectOnExpiry: 'appealClosed', uncertain: true, courtDecides: true });
  });

  it('falls back on the table of the stored version, never on the table in force on the day it is shown, when the computation kept no basis', async () => {
    // The time to appear cites art. 88 alone in the first version of the table, and 88 and 602 in the one in force.
    const id = await limitWith('APPEARANCE_IN_DISTRICT', '2026-08-23.1', { steps: [], uncertainties: [] });
    const view = await viewOf();
    const shown = view?.deadlines.find((d) => d.id === id);
    expect(shown?.articles).toEqual([88]);
    expect(shown).toMatchObject({ uncertain: false, courtDecides: false });
  });
});
