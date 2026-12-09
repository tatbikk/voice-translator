// Phase 3, lot 5د, written before the code: the key of a request (L4D-C7). The browser sends with an act a key it
// generated, the same for two tabs opened together and for a retry after the network dropped; the server keeps it
// with the act's result, under the file's lock.
//   - the same key, the same user, the same act on the same file: answered with the first result, nothing done again
//     (one order, one set of envelopes), whether the two requests follow each other or run at once;
//   - a key used for another act, on another file or by another user: refused, nothing written;
//   - a key that is not a key: refused before anything is read.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, sql } from '../helpers/db';
import { createCaseFile, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

const CURE = 'case.order.cure-defects';
const HEARING = 'case.hearing.set';

let scenario: CaseScenario;
let secret: string;
let hearingId: string;
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
const path = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;

async function fileOf(): Promise<{ id: string; plaintiff: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id],
  );
  const plaintiff = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1)`, [plaintiff, f.id]);
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`, [randomUUID(), f.id]);
  return { id: f.id, plaintiff };
}

const warning = (plaintiff: string) => ({ grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [plaintiff], secret });
const post = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>, key: string | null) =>
  (await as(user)).post(path(fileId, code), body, key === null ? {} : { headers: { 'Idempotency-Key': key } });

const written = async (fileId: string) => ({
  orders: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [fileId]),
  envelopes: await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1`, [fileId]),
  hearings: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.hearing.set'`, [fileId]),
});

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  secret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + interval '60 days')`, [hearingId, scenario.courtId, scenario.panelId]);
}, 120_000);

describe('the same key again (L4D-C7)', () => {
  it('a retry is answered with the first result: one order, one envelope', async () => {
    const f = await fileOf();
    const key = randomUUID();
    const first = await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key);
    expect(first.status, describeResponse(first)).toBe(200);
    const again = await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key);
    expect(again.status, describeResponse(again)).toBe(200);
    expect(again.data).toEqual(first.data);
    expect(await written(f.id)).toMatchObject({ orders: 1, envelopes: 1 });
  });

  it('two tabs at once with the same key: one order', async () => {
    const f = await fileOf();
    const key = randomUUID();
    const [a, b] = await Promise.all([
      post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key),
      post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.data).toEqual(b.data);
    expect(await written(f.id)).toMatchObject({ orders: 1, envelopes: 1 });
  });

  it('without a key, an act is done each time it is asked (the platform’s own screens always send one)', async () => {
    const f = await fileOf();
    expect((await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), null)).status).toBe(200);
    expect((await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), null)).status).toBe(200);
    expect(await written(f.id)).toMatchObject({ orders: 2, envelopes: 2 });
  });
});

describe('a key used elsewhere', () => {
  it('for another act, on another file or by another user: refused 409, nothing written', async () => {
    const f = await fileOf();
    const g = await fileOf();
    const key = randomUUID();
    expect((await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key)).status).toBe(200);
    const before = { f: await written(f.id), g: await written(g.id) };

    const otherAct = await post(scenario.users.rapporteur, f.id, HEARING, { hearingId }, key);
    expect(otherAct.status, describeResponse(otherAct)).toBe(409);
    expect(otherAct.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const otherFile = await post(scenario.users.rapporteur, g.id, CURE, warning(g.plaintiff), key);
    expect(otherFile.status).toBe(409);
    expect(otherFile.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Another user of the file: the clerk cannot warn, so the court president does not either; another rapporteur
    // of the court is not the file's. The key is refused before the act is even asked of the core.
    const h = await fileOf();
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [h.id, scenario.users.otherRapporteur.id]);
    await sql(`UPDATE "RoleAssignment" SET "panelId" = $1 WHERE id = $2`, [scenario.panelId, scenario.users.otherRapporteur.roleAssignmentId]);
    const otherSecret = await giveSigningSecret(scenario.users.otherRapporteur.id, 'Other-rapporteur-2026');
    const otherUser = await post(scenario.users.otherRapporteur, h.id, CURE, { ...warning(h.plaintiff), secret: otherSecret }, key);
    expect(otherUser.status).toBe(409);
    expect(otherUser.code).toBe('IDEMPOTENCY_KEY_REUSED');

    expect({ f: await written(f.id), g: await written(g.id) }).toEqual(before);
    expect(await written(h.id)).toMatchObject({ orders: 0 });
  });

  it('the same key with another body: refused 409, nothing written (F3-22)', async () => {
    const f = await fileOf();
    const key = randomUUID();
    expect((await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key)).status).toBe(200);
    const changed = await post(scenario.users.rapporteur, f.id, CURE, { ...warning(f.plaintiff), days: 20 }, key);
    expect(changed.status, describeResponse(changed)).toBe(409);
    expect(changed.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await written(f.id)).toMatchObject({ orders: 1, envelopes: 1 });
    // The signing secret is not the body: a retry typed again is the same request.
    const retyped = await post(scenario.users.rapporteur, f.id, CURE, { ...warning(f.plaintiff), secret: `${secret}` }, key);
    expect(retyped.status, describeResponse(retyped)).toBe(200);
  });

  it('a key that is not one: refused 400, nothing written', async () => {
    const f = await fileOf();
    for (const key of ['not-a-key', 'x'.repeat(200), '']) {
      const res = await post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key);
      expect(res.status, key).toBe(400);
    }
    expect(await written(f.id)).toMatchObject({ orders: 0, envelopes: 0 });
  });
});

describe('the same key on two files at the same instant (review of lot 5د, 5D-R-3)', () => {
  it('one acts, the other is refused as a reused key; nothing else is called a reused key', async () => {
    const f = await fileOf();
    const g = await fileOf();
    const key = randomUUID();
    const [a, b] = await Promise.all([
      post(scenario.users.rapporteur, f.id, CURE, warning(f.plaintiff), key),
      post(scenario.users.rapporteur, g.id, CURE, warning(g.plaintiff), key),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a.code, b.code]).toContain('IDEMPOTENCY_KEY_REUSED');
    expect((await written(f.id)).orders + (await written(g.id)).orders).toBe(1);
  });
});
