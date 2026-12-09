// Phase 3, lot «سجل الأعطال والشهادة الورقية», step 1, written before the code: the platform's outage
// register (decisions 110, 111 and 137; art. 639; conception, line 291; open question 95).
//   - the system administrator alone records an outage, ends it and records the reference of its official
//     bulletin, each after a re-authentication; nothing is written by a refusal;
//   - an outage starts and ends in the past (an ongoing one has no end), ends after it starts, overlaps no
//     other, is ended once, and its bulletin is recorded once, after its end; its row is never erased nor
//     rewritten (the database refuses it);
//   - every running limit whose last day the outage met is extended to the first day after the platform
//     resumed, in the same transaction, one event per limit; a limit met or closed is not touched; the
//     extension is marked provisional («قيمة مؤقتة غير مؤكدة») until the judge rapporteur of the file
//     confirms it, signed, or the bulletin of every outage it relied on is recorded; an ongoing outage
//     counts until now;
//   - the judge sees the files of his whose last day an outage met, and no other judge sees them;
//   - the events carry identifiers and instants only, the bulletin's reference as its hash.
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, startOfMoroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { affectedFiles } from '@/server/outages/affected';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, owner, runtime, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

let primary!: AdminSession;
let scenario!: CaseScenario;
let rapporteurSecret!: string;

const CONFIRM = 'case.time-limit.confirm-extension';

function expectOk(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBe(200);
}
function expectStatusCode(res: ApiResponse, status: number, code: string): void {
  expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code });
}

const record = (client: Client, body: Record<string, unknown>) => client.post('/api/v1/admin/outages', body);
const end = (client: Client, id: string, endedAt: Date) => client.post(`/api/v1/admin/outages/${id}/end`, { endedAt: endedAt.toISOString() });
const bulletin = (client: Client, id: string, reference: string) => client.post(`/api/v1/admin/outages/${id}/bulletin`, { reference });

const today = () => moroccoDay(clock.now());
/** An instant of a Morocco day, at the given hour: always in the past for a day before today. */
const at = (day: string, hour: number) => new Date(startOfMoroccoDay(day).getTime() + hour * 3_600_000);

/** A limit of the scenario's file whose last day is `lastDay`, as the applier writes it (with its base day). */
async function limitEnding(lastDay: string, status: 'RUNNING' | 'MET' | 'CLOSED' = 'RUNNING'): Promise<string> {
  const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY id LIMIT 1`);
  const endsAt = startOfMoroccoDay(addDays(lastDay, 1));
  const rows = await sql<{ id: string }>(
    `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", "baseEndsAt", "baseLastDay", electronic, status, computation)
     VALUES (gen_random_uuid(), $1, 'REPLY', $2, $3, $4, $5, $6, $5, $6, false, $7::"TimeLimitStatus", '{"uncertainties":[]}'::jsonb) RETURNING id`,
    [scenario.caseFileId, ruleSet.id, scenario.defendantPartyId, new Date(endsAt.getTime() - 20 * 86_400_000), endsAt, lastDay, status],
  );
  return rows[0]!.id;
}

const limitRow = (id: string) =>
  one<{ lastDay: string; baseLastDay: string; endsAt: Date; outageIds: string[]; provisional: boolean; extensionConfirmedAt: Date | null }>(
    `SELECT "lastDay", "baseLastDay", "endsAt", "outageIds"::text[] AS "outageIds", "extensionConfirmedAt",
            (cardinality("outageIds") > 0 AND "extensionConfirmedAt" IS NULL
              AND EXISTS (SELECT 1 FROM "PlatformOutage" o WHERE o.id = ANY("outageIds") AND o."bulletinReference" IS NULL)) AS provisional
       FROM "TimeLimit" WHERE id = $1`,
    [id],
  );

const outageCount = () => count(`SELECT count(*) FROM "PlatformOutage"`);
const outageEvents = () => count(`SELECT count(*) FROM "Event" WHERE action LIKE 'platform.outage.%'`);

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

beforeAll(async () => {
  loadRuleTables();
  primary = await adminSession();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
}, 120_000);

beforeEach(async () => {
  expectOk(await reauthenticate(primary.client, primary.admin.password ?? ''));
});

describe('who records an outage (decision 111)', () => {
  it('no other role records, ends or settles an outage, and the refusal writes nothing', async () => {
    const day = addDays(today(), -40);
    const created = await record(primary.client, { startedAt: at(day, 9).toISOString() });
    expectOk(created);
    const id = (created.data as { outageId: string }).outageId;
    const before = { rows: await outageCount(), events: await outageEvents() };
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.plaintiffLawyer, scenario.users.validator]) {
      const client = await as(user);
      expectStatusCode(await record(client, { startedAt: at(addDays(day, -1), 9).toISOString() }), 403, 'FORBIDDEN');
      expectStatusCode(await end(client, id, at(day, 10)), 403, 'FORBIDDEN');
      expectStatusCode(await bulletin(client, id, 'BLG-1'), 403, 'FORBIDDEN');
    }
    expect({ rows: await outageCount(), events: await outageEvents() }).toEqual(before);
    expectOk(await end(primary.client, id, at(day, 10)));
  });

  it('the administrator acts only after a re-authentication', async () => {
    const { client } = await adminSession({ reauth: false });
    const before = await outageCount();
    expectStatusCode(await record(client, { startedAt: at(addDays(today(), -41), 9).toISOString() }), 403, 'REAUTH_REQUIRED');
    expect(await outageCount()).toBe(before);
  });
});

describe('what an outage may be', () => {
  it('starts and ends in the past, ends after it starts', async () => {
    const future = new Date(clock.now().getTime() + 3_600_000);
    const day = addDays(today(), -42);
    const before = await outageCount();
    expectStatusCode(await record(primary.client, { startedAt: future.toISOString() }), 422, 'INVALID_INPUT');
    expectStatusCode(await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: future.toISOString() }), 422, 'INVALID_INPUT');
    expectStatusCode(await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 8).toISOString() }), 422, 'INVALID_INPUT');
    expectStatusCode(await record(primary.client, { startedAt: 'yesterday' }), 422, 'INVALID_INPUT');
    expect(await outageCount()).toBe(before);
  });

  it('overlaps no other outage, ended or ongoing', async () => {
    const day = addDays(today(), -44);
    expectOk(await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 12).toISOString() }));
    const before = await outageCount();
    expectStatusCode(await record(primary.client, { startedAt: at(day, 11).toISOString(), endedAt: at(day, 13).toISOString() }), 409, 'OUTAGE_OVERLAP');
    expectStatusCode(await record(primary.client, { startedAt: at(day, 8).toISOString(), endedAt: at(day, 10).toISOString() }), 409, 'OUTAGE_OVERLAP');
    // An outage that ends when another starts does not overlap it.
    expectOk(await record(primary.client, { startedAt: at(day, 7).toISOString(), endedAt: at(day, 9).toISOString() }));
    expect(await outageCount()).toBe(before + 1);
  });

  it('is ended once, not before its start nor in the future; its bulletin is recorded once, after its end', async () => {
    // Ongoing, it runs to infinity: it must start after every outage recorded before it.
    const day = addDays(today(), -10);
    const created = await record(primary.client, { startedAt: at(day, 9).toISOString() });
    expectOk(created);
    const id = (created.data as { outageId: string }).outageId;
    expectStatusCode(await bulletin(primary.client, id, 'BLG-early'), 409, 'OUTAGE_NOT_ENDED');
    expectStatusCode(await end(primary.client, id, at(day, 8)), 422, 'INVALID_INPUT');
    expectStatusCode(await end(primary.client, id, new Date(clock.now().getTime() + 3_600_000)), 422, 'INVALID_INPUT');
    expectOk(await end(primary.client, id, at(day, 10)));
    expectStatusCode(await end(primary.client, id, at(day, 11)), 409, 'NO_CHANGE');
    const reference = `BLG-${randomBytes(4).toString('hex')}`;
    trackSensitive('reference', reference);
    expectOk(await bulletin(primary.client, id, reference));
    expectStatusCode(await bulletin(primary.client, id, 'BLG-again'), 409, 'NO_CHANGE');
    expectStatusCode(await bulletin(primary.client, randomUUID(), 'BLG-none'), 404, 'NOT_FOUND');
    expectStatusCode(await bulletin(primary.client, id, ''), 422, 'INVALID_INPUT');
  });

  it('the database refuses to erase an outage or to rewrite what was written', async () => {
    const day = addDays(today(), -48);
    const created = await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 10).toISOString() });
    expectOk(created);
    const id = (created.data as { outageId: string }).outageId;
    for (const pool of [runtime(), owner()]) {
      await expect(pool.query(`DELETE FROM "PlatformOutage" WHERE id = $1`, [id])).rejects.toThrow();
      await expect(pool.query(`UPDATE "PlatformOutage" SET "startedAt" = "startedAt" - interval '1 hour' WHERE id = $1`, [id])).rejects.toThrow();
      await expect(pool.query(`UPDATE "PlatformOutage" SET "endedAt" = "endedAt" + interval '1 hour' WHERE id = $1`, [id])).rejects.toThrow();
    }
  });
});

describe('the extension (art. 639)', () => {
  it('extends a running limit whose last day the outage met, provisionally, one event per limit; nothing else moves', async () => {
    const day = addDays(today(), -30);
    const met = await limitEnding(day);
    const done = await limitEnding(day, 'MET');
    const before = await limitEnding(addDays(day, -1));
    const { result, events } = await capturingEvents(() => record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 11).toISOString() }));
    expectOk(result);
    const outageId = (result.data as { outageId: string }).outageId;
    const row = await limitRow(met);
    expect(row).toMatchObject({ lastDay: addDays(day, 1), baseLastDay: day, outageIds: [outageId], provisional: true, extensionConfirmedAt: null });
    expect(row.endsAt.getTime()).toBe(startOfMoroccoDay(addDays(day, 2)).getTime());
    expect((await limitRow(done)).lastDay).toBe(day);
    expect((await limitRow(before)).lastDay).toBe(addDays(day, -1));
    const extended = events.filter((e) => e.action === 'case.time-limit.extended');
    expect(extended.map((e) => e.details.timeLimitId)).toEqual([met]);
    expect(extended[0]?.details).toMatchObject({ outageId, lastDay: addDays(day, 1), provisional: true });
    expect(events.filter((e) => e.action === 'platform.outage.recorded')).toHaveLength(1);
  });

  it('an ongoing outage counts until now; its end never takes back a day already shown (review H-1)', async () => {
    const day = addDays(today(), -5);
    const id = await limitEnding(day);
    const created = await record(primary.client, { startedAt: at(day, 22).toISOString() });
    expectOk(created);
    const outageId = (created.data as { outageId: string }).outageId;
    // Ongoing: the platform has not resumed, the limit runs at least until tomorrow.
    const shown = (await limitRow(id)).lastDay;
    expect(shown > today()).toBe(true);
    // Ended in the past: recomputed alone, the limit would end on a day already passed. A party relied on the day shown.
    expectOk(await end(primary.client, outageId, at(addDays(day, 1), 3)));
    const after = await limitRow(id);
    expect(after.lastDay).toBe(shown);
    expect(after.endsAt.getTime()).toBeGreaterThan(clock.now().getTime());
    expect(after.provisional).toBe(true);
  });

  it('reopens a limit that elapsed on a day the outage met: the act stays possible until the extended day', async () => {
    const yesterday = addDays(today(), -1);
    const id = await limitEnding(yesterday);
    expectOk(await record(primary.client, { startedAt: at(yesterday, 20).toISOString(), endedAt: at(yesterday, 21).toISOString() }));
    const row = await limitRow(id);
    expect(row.lastDay).toBe(today());
    expect(row.endsAt.getTime()).toBeGreaterThan(clock.now().getTime());
  });

  it('two records at once extend once', async () => {
    const day = addDays(today(), -32);
    const id = await limitEnding(day);
    const body = { startedAt: at(day, 9).toISOString(), endedAt: at(day, 10).toISOString() };
    const results = await Promise.all([record(primary.client, body), record(primary.client, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'case.time-limit.extended' AND details->>'timeLimitId' = $1`, [id])).toBe(1);
  });

  it('the bulletin settles the extension; its reference is in no event', async () => {
    const day = addDays(today(), -34);
    const id = await limitEnding(day);
    const created = await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 10).toISOString() });
    const outageId = (created.data as { outageId: string }).outageId;
    expect((await limitRow(id)).provisional).toBe(true);
    const reference = `BLG-${randomBytes(4).toString('hex')}`;
    trackSensitive('reference', reference);
    const { events } = await capturingEvents(() => bulletin(primary.client, outageId, reference));
    expect((await limitRow(id)).provisional).toBe(false);
    expect(JSON.stringify(events)).not.toContain(reference);
    expect(events.find((e) => e.action === 'platform.outage.bulletin-recorded')?.details).toMatchObject({ outageId });
  });
});

describe('the judge confirms the extension in the file (decision 111)', () => {
  let limitId: string;
  beforeAll(async () => {
    const day = addDays(today(), -36);
    limitId = await limitEnding(day);
    expectOk(await reauthenticate(primary.client, primary.admin.password ?? ''));
    expectOk(await record(primary.client, { startedAt: at(day, 9).toISOString(), endedAt: at(day, 10).toISOString() }));
  });

  it('the file appears in his list of files whose last day an outage met, and in no other judge\'s', async () => {
    const mine = await affectedFiles(scenario.users.rapporteur.id, clock.now());
    expect(mine.some((f) => f.caseFileId === scenario.caseFileId && f.limits.some((l) => l.timeLimitId === limitId && l.provisional))).toBe(true);
    const other = await affectedFiles(scenario.users.otherRapporteur.id, clock.now());
    expect(other.some((f) => f.caseFileId === scenario.caseFileId)).toBe(false);
  });

  it('nobody but the file\'s rapporteur confirms, never without his secret, and a refusal writes nothing', async () => {
    const path = `/api/v1/cases/${scenario.caseFileId}/actions/${CONFIRM}`;
    for (const user of [scenario.users.otherRapporteur, scenario.users.hearingClerk, scenario.users.defenseLawyer]) {
      const res = await (await as(user)).post(path, { timeLimitId: limitId, secret: rapporteurSecret });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expectStatusCode(await (await as(scenario.users.rapporteur)).post(path, { timeLimitId: limitId, secret: 'wrong-secret-2026' }), 422, 'SIGNING_SECRET_INVALID');
    expect((await limitRow(limitId)).provisional).toBe(true);
  });

  it('the rapporteur confirms, signed; then the extension is final and the limit is confirmed no more', async () => {
    const path = `/api/v1/cases/${scenario.caseFileId}/actions/${CONFIRM}`;
    const client = await as(scenario.users.rapporteur);
    const { result, events } = await capturingEvents(() => client.post(path, { timeLimitId: limitId, secret: rapporteurSecret }));
    expectOk(result);
    expect(await limitRow(limitId)).toMatchObject({ provisional: false });
    expect(events.find((e) => e.action === 'case.time-limit.extension-confirmed')?.details).toMatchObject({ timeLimitId: limitId });
    const again = await client.post(path, { timeLimitId: limitId, secret: rapporteurSecret });
    expect(again.status, describeResponse(again)).toBe(409);
  });

  it('a confirmation holds for the day confirmed: an outage that extends the limit again makes it provisional again (review M-2)', async () => {
    const lastDay = (await limitRow(limitId)).lastDay;
    expectOk(await reauthenticate(primary.client, primary.admin.password ?? ''));
    expectOk(await record(primary.client, { startedAt: at(lastDay, 9).toISOString(), endedAt: at(lastDay, 10).toISOString() }));
    const row = await limitRow(limitId);
    // Later than the day confirmed (it may chain on through another outage of this file).
    expect(row.lastDay > lastDay).toBe(true);
    expect(row).toMatchObject({ provisional: true, extensionConfirmedAt: null });
    const listed = await affectedFiles(scenario.users.rapporteur.id, clock.now());
    expect(listed.flatMap((f) => f.limits).find((l) => l.timeLimitId === limitId)).toMatchObject({ provisional: true, confirmedAt: null });
  });

  it('a limit of another file, or one never extended, is not confirmed', async () => {
    const path = `/api/v1/cases/${scenario.caseFileId}/actions/${CONFIRM}`;
    const plain = await limitEnding(addDays(today(), 30));
    const res = await (await as(scenario.users.rapporteur)).post(path, { timeLimitId: plain, secret: rapporteurSecret });
    expect([400, 409], describeResponse(res)).toContain(res.status);
    const unknown = await (await as(scenario.users.rapporteur)).post(path, { timeLimitId: randomUUID(), secret: rapporteurSecret });
    expect([400, 409], describeResponse(unknown)).toContain(unknown.status);
  });
});

describe('a new limit opened after an outage', () => {
  it('a judge who is not of the file never sees it in his list (relation, not role)', async () => {
    const stranger = await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'outage-stranger' });
    expect(await affectedFiles(stranger.id, clock.now())).toEqual([]);
  });
});
