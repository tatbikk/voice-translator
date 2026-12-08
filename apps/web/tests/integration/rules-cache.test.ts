// Review V-02, written before the code: a process keeps the rule tables in its
// memory only once the database holds every version the rule files carry, each
// with its hash. A process that read the table between the migrations and the
// loading of the rules (a release in progress) does not keep, for its whole
// life, the old versions without the new ones: it reads again until the table is
// complete, then keeps it.
import { beforeAll, describe, expect, it } from 'vitest';
import { distributionRules, forgetRuleCache, timeLimitRules } from '@/server/rules/store';
import { sql } from '../helpers/db';
import { loadRuleTables } from '../helpers/rules';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const NOW = new Date('2026-12-08T10:00:00Z');

beforeAll(() => {
  loadRuleTables();
});

describe('the rule tables in memory (review V-02)', () => {
  it('are not kept while a version of the rule files is missing from the database', async () => {
    // A release in progress: the migrations applied, the new table not loaded yet.
    await sql(`DELETE FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`);
    forgetRuleCache();
    expect((await timeLimitRules(NOW)).version).toBeTruthy();
    await expect(distributionRules(NOW)).rejects.toThrow(/no DISTRIBUTION rule table in force/);
    // The release loads it: the same process now reads it, without being restarted.
    loadRuleTables();
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
  });

  it('are not kept while a version differs from its file (another hash)', async () => {
    forgetRuleCache();
    const row = await sql<{ id: string; contentSha256: string }>(`SELECT id, "contentSha256" FROM "RuleSet" WHERE kind = 'DISTRIBUTION' LIMIT 1`);
    await sql(`UPDATE "RuleSet" SET "contentSha256" = $2 WHERE id = $1`, [row[0]?.id, '0'.repeat(64)]);
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    await sql(`DELETE FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`);
    // Not kept: the deletion is seen.
    await expect(distributionRules(NOW)).rejects.toThrow(/no DISTRIBUTION rule table in force/);
    loadRuleTables();
  });

  it('are kept once the database holds every version of the files', async () => {
    forgetRuleCache();
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    // Kept: a later change of the table is not read until the process restarts.
    await sql(`DELETE FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`);
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    loadRuleTables();
    forgetRuleCache();
  });
});
