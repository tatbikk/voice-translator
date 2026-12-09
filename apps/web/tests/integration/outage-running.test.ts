// Phase 3, lot 5د, written before the code: an ongoing outage (F3-14; art. 639; open question 95). The register
// counts an ongoing outage until now, but computes the limits again only when it is written: a limit whose last day
// came after the outage was recorded would show elapsed until the outage is ended. The worker computes them again
// while an outage runs (refreshRunningOutage), one event per limit it moves; with no outage running, it writes
// nothing.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, startOfMoroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { refreshRunningOutage } from '@/server/outages/register';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

let scenario!: CaseScenario;
const today = () => moroccoDay(clock.now());

async function limitEnding(lastDay: string): Promise<string> {
  const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY id LIMIT 1`);
  const endsAt = startOfMoroccoDay(addDays(lastDay, 1));
  const rows = await sql<{ id: string }>(
    `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", "baseEndsAt", "baseLastDay", electronic, status, computation)
     VALUES (gen_random_uuid(), $1, 'REPLY', $2, $3, $4, $5, $6, $5, $6, false, 'RUNNING', '{"uncertainties":[]}'::jsonb) RETURNING id`,
    [scenario.caseFileId, ruleSet.id, scenario.defendantPartyId, new Date(endsAt.getTime() - 20 * 86_400_000), endsAt, lastDay],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
}, 120_000);

describe('the worker and an ongoing outage (F3-14)', () => {
  it('with no outage running, writes nothing', async () => {
    const before = await count(`SELECT count(*) FROM "Event"`);
    expect(await refreshRunningOutage()).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event"`)).toBe(before);
  });

  it('a limit whose last day came during the outage, after it was recorded, runs on to the day after now, provisionally', async () => {
    // The outage began two days ago and runs still; the register wrote it then. The limit's last day was yesterday.
    const yesterday = addDays(today(), -1);
    const limit = await limitEnding(yesterday);
    const outage = randomUUID();
    await sql(
      `INSERT INTO "PlatformOutage" (id, "startedAt", "recordedByUserId", "recordedAt") VALUES ($1, now() - interval '2 days', $2, now() - interval '2 days')`,
      [outage, scenario.users.admin.id],
    );
    await sql(`UPDATE "TimeLimit" SET status = 'ELAPSED' WHERE id = $1`, [limit]);

    expect(await refreshRunningOutage()).toBeGreaterThanOrEqual(1);
    const row = await one<{ lastDay: string; status: string; outageIds: string[]; computation: { uncertainties: { kind: string }[] } }>(
      `SELECT "lastDay", status::text AS status, "outageIds"::text[] AS "outageIds", computation FROM "TimeLimit" WHERE id = $1`,
      [limit],
    );
    expect(row.lastDay > today()).toBe(true);
    expect(row.status).toBe('RUNNING');
    expect(row.outageIds).toEqual([outage]);
    expect(row.computation.uncertainties.map((u) => u.kind)).toContain('OUTAGE');
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'case.time-limit.extended' AND details->>'timeLimitId' = $1`, [limit])).toBe(1);

    // Again at once: nothing moved, nothing written.
    expect(await refreshRunningOutage()).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'case.time-limit.extended' AND details->>'timeLimitId' = $1`, [limit])).toBe(1);
  });
});
