// Phase 3, lot 4a, written before the code (memo, row 38): the record that the
// rapporteur opened a file assigned to him, which takes it out of «ملفات جديدة»
// (the conception, line 345). It is written by a POST of the rapporteur himself
// from the box, once per assignment, in a record never changed nor erased, with
// its event; a page read with GET writes nothing (P3-PRE-05).
import type { UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { openCaseFile } from '@/server/cases/opening';
import { login } from '../helpers/auth';
import { capturingEvents, count, one, runtime, sql } from '../helpers/db';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import type { TestUser } from '../helpers/factories';
import type { Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

let scenario: CaseScenario;
const clients = new Map<string, Client>();
async function as(name: keyof CaseScenario['users']): Promise<Client> {
  let client = clients.get(name);
  if (!client) {
    client = await login(scenario.users[name]);
    clients.set(name, client);
  }
  return client;
}

const openPath = () => `/api/v1/cases/${scenario.caseFileId}/open`;
const openings = () => count(`SELECT count(*) FROM "CaseOpening" WHERE "caseFileId" = $1`, [scenario.caseFileId]);

beforeAll(async () => {
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
});

describe('the opening of a file by its rapporteur (lot 4a)', () => {
  it('is not written by reading the file with GET', async () => {
    const rapporteur = await as('rapporteur');
    expect((await rapporteur.get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(200);
    expect(await openings()).toBe(0);
  });

  // Whoever is not the file's rapporteur is answered as for an unknown file, whether he sees the file
  // (its counsel, its panel, the registry office) or not: the same 404 for this file and for none.
  for (const name of ['otherRapporteur', 'admin', 'plaintiffLawyer', 'otherLawyer', 'panelPresident', 'registrationClerk', 'otherCourtClerk', 'bailiff'] as const) {
    it(`is refused to ${name}, who is not the file's rapporteur, as for an unknown file, and writes nothing`, async () => {
      const client = await as(name);
      for (const path of [openPath(), '/api/v1/cases/00000000-0000-4000-8000-000000000999/open']) {
        const { result, events } = await capturingEvents(() => client.post(path, {}));
        expect(result.status, path).toBe(404);
        expect(events.some((e) => e.action === 'access.denied')).toBe(true);
        expect(events.some((e) => e.action === 'case.file.opened')).toBe(false);
      }
      expect(await openings()).toBe(0);
    });
  }

  it('is written once by the rapporteur, with its event; opening again writes nothing more', async () => {
    const rapporteur = await as('rapporteur');
    const first = await capturingEvents(() => rapporteur.post(openPath(), {}));
    expect(first.result.status).toBe(200);
    expect(first.result.data).toEqual({ opened: true });
    const opened = first.events.filter((e) => e.action === 'case.file.opened');
    expect(opened).toHaveLength(1);
    expect(opened[0]?.caseFileId).toBe(scenario.caseFileId);
    expect(opened[0]?.details).toEqual({ caseFileId: scenario.caseFileId });
    expect(await openings()).toBe(1);

    const again = await capturingEvents(() => rapporteur.post(openPath(), {}));
    expect(again.result.status).toBe(200);
    expect(again.result.data).toEqual({ opened: false });
    expect(again.events.some((e) => e.action === 'case.file.opened')).toBe(false);
    expect(await openings()).toBe(1);
  });

  it('is kept in a record the runtime role can neither change nor erase', async () => {
    await expect(runtime().query(`UPDATE "CaseOpening" SET "openedAt" = now()`)).rejects.toThrow(/permission denied/);
    await expect(runtime().query(`DELETE FROM "CaseOpening"`)).rejects.toThrow(/permission denied/);
  });

  it('is refused to the former rapporteur once the file has another, for whom the file is new again', async () => {
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [scenario.caseFileId, scenario.users.otherRapporteur.id]);
    // The former rapporteur holds the role, but not the file: as for an unknown file.
    const former = await capturingEvents(async () => (await as('rapporteur')).post(openPath(), {}));
    expect(former.result.status).toBe(404);
    expect(former.events.some((e) => e.action === 'case.file.opened')).toBe(false);
    const current = await capturingEvents(async () => (await as('otherRapporteur')).post(openPath(), {}));
    expect(current.result.status).toBe(200);
    expect(current.result.data).toEqual({ opened: true });
  });

  // Review of lot 4 (L4-R-02): the route decided on a picture of the file read before the lock. An
  // opening that waited on the lock while the rapporteur was changed is decided again under it, and
  // writes nothing for one who is no longer the file's rapporteur.
  it('is decided again under the lock, and writes nothing for a rapporteur replaced meanwhile', async () => {
    const former: TestUser = scenario.users.rapporteur;
    const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
      `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
      [former.roleAssignmentId],
    );
    const subject: UserSubject = {
      kind: 'user', userId: former.id, role: row.role, roleAssignmentId: former.roleAssignmentId, courtId: row.courtId, panelId: row.panelId,
      organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED',
    };
    const before = await count(`SELECT count(*) FROM "CaseOpening" WHERE "caseFileId" = $1 AND "userId" = $2`, [scenario.caseFileId, former.id]);
    const outcome = await capturingEvents(() =>
      openCaseFile({ subject, actor: { userId: former.id, roleAssignmentId: former.roleAssignmentId, role: row.role, viaDemoSwitch: false }, caseFileId: scenario.caseFileId }),
    );
    expect(outcome.result).toBeNull();
    expect(outcome.events.some((e) => e.action === 'case.file.opened')).toBe(false);
    expect(await count(`SELECT count(*) FROM "CaseOpening" WHERE "caseFileId" = $1 AND "userId" = $2`, [scenario.caseFileId, former.id])).toBe(before);
  });
});
