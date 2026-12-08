// Review V-02, written before the code: a process keeps the rule tables in its
// memory only once the database holds every version the rule files carry, each
// with its hash. A process that read the table between the migrations and the
// loading of the rules (a release in progress) does not keep, for its whole
// life, the old versions without the new ones: it reads again until the table is
// complete, then keeps it.
import { beforeAll, describe, expect, it } from 'vitest';
import { distributionRules, forgetRuleCache, timeLimitRules } from '@/server/rules/store';
import { one, sql } from '../helpers/db';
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

  it('are kept by a process whose version a later release closed, and only if nothing else of it changed', async () => {
    // A later release closes the open version (rules.closed): its end date, nothing else; the hash
    // follows the closed content. The content is read back from jsonb, keys in another order.
    const closeWith = async (extra: string) => {
      const row = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'DISTRIBUTION' AND version = '2026-08-23.1'`);
      await sql(
        `UPDATE "RuleSet" SET "validTo" = '2030-12-31', content = jsonb_set(content::jsonb, '{validTo}', '"2030-12-31"')${extra}, "contentSha256" = $2 WHERE id = $1`,
        [row.id, 'f'.repeat(64)],
      );
    };
    forgetRuleCache();
    await closeWith('');
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    await sql(`DELETE FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`);
    // Kept: the deletion is not seen.
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    loadRuleTables();

    // Closed, and its source changed too: not this process's version, not kept.
    forgetRuleCache();
    await closeWith(` #- '{source}' || jsonb_build_object('source', 'another')`);
    expect((await distributionRules(NOW)).version).toBe('2026-08-23.1');
    await sql(`DELETE FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`);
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
