// Phase 3, lot 4a, written before the code (memo, row 38): the record that the
// rapporteur opened a file assigned to him, which takes it out of «ملفات جديدة»
// (the conception, line 345). It is written by a POST of the rapporteur himself
// from the box, once per assignment, in a record never changed nor erased, with
// its event; a page read with GET writes nothing (P3-PRE-05).
import { beforeAll, describe, expect, it } from 'vitest';
import { login } from '../helpers/auth';
import { capturingEvents, count, runtime, sql } from '../helpers/db';
import { caseScenario, type CaseScenario } from '../helpers/cases';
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
  it('is not written by reading the file or its page with GET', async () => {
    const rapporteur = await as('rapporteur');
    expect((await rapporteur.get(`/api/v1/cases/${scenario.caseFileId}`)).status).toBe(200);
    expect((await rapporteur.get(`/cases/${scenario.caseFileId}`)).status).toBe(200);
    expect(await openings()).toBe(0);
  });

  for (const name of ['otherRapporteur', 'otherCourtClerk', 'otherLawyer', 'bailiff', 'admin'] as const) {
    it(`is refused to ${name}, who has no relation to the file, as for an unknown file, and writes nothing`, async () => {
      const { result, events } = await capturingEvents(async () => (await as(name)).post(openPath(), {}));
      expect(result.status).toBe(404);
      expect(events.some((e) => e.action === 'access.denied')).toBe(true);
      expect(events.some((e) => e.action === 'case.file.opened')).toBe(false);
      expect(await openings()).toBe(0);
    });
  }

  for (const name of ['plaintiffLawyer', 'panelPresident', 'registrationClerk'] as const) {
    it(`is refused to ${name}, who sees the file but is not its rapporteur, and writes nothing`, async () => {
      const { result, events } = await capturingEvents(async () => (await as(name)).post(openPath(), {}));
      expect(result.status).toBe(403);
      expect(events.some((e) => e.action === 'access.denied')).toBe(true);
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
    // The former rapporteur may still see the file as a member of its panel; he opens it no more.
    const former = await capturingEvents(async () => (await as('rapporteur')).post(openPath(), {}));
    expect([403, 404]).toContain(former.result.status);
    expect(former.events.some((e) => e.action === 'case.file.opened')).toBe(false);
    const current = await capturingEvents(async () => (await as('otherRapporteur')).post(openPath(), {}));
    expect(current.result.status).toBe(200);
    expect(current.result.data).toEqual({ opened: true });
  });
});
