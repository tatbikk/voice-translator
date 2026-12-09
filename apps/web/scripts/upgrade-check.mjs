// Review V-26: the release of this version applied to a database that the
// published version seeded, as the next deployment will apply it to the demo
// database. Not part of the integration suite (it builds the published version);
// run before a deployment that brings migrations:
//
//   node scripts/upgrade-check.mjs [ref]        (ref: the published commit, default origin/main)
//
//   1. the published commit in a temporary git worktree, sharing this checkout's
//      node_modules (the same lockfile), its Prisma client generated and its
//      command-line tools bundled;
//   2. a database of its own, named after the test database with "_upgrade" in
//      place of "_test", emptied, then seeded by the published version;
//   3. this version's demo release (dist-server/seed.mjs, which migrates, grants,
//      loads the rules and completes the demo data) on the same database;
//   4. the checks: every migration of this version applied, the event chain
//      intact, what this version's release must repair repaired, and a second
//      release that changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(webRoot, '..', '..');
const ref = process.argv[2] ?? 'origin/main';

function step(name, command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) {
    console.error(JSON.stringify({ level: 'error', msg: 'upgrade check failed', step: name }));
    process.exit(1);
  }
}

function fail(code, extra = {}) {
  console.error(JSON.stringify({ level: 'error', msg: 'upgrade check failed', code, ...extra }));
  process.exit(1);
}

// 1. The configuration of the integration suite, on a database of its own.
if (!process.env.MIGRATION_DATABASE_URL) process.loadEnvFile(join(webRoot, '.env.test'));
const swap = (url) => {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!name.endsWith('_test')) fail('NOT_A_TEST_DATABASE');
  u.pathname = `/${name.replace(/_test$/, '_upgrade')}`;
  return u.toString();
};
const owner = swap(process.env.MIGRATION_DATABASE_URL);
const runtime = swap(process.env.DATABASE_URL);
const database = decodeURIComponent(new URL(owner).pathname.slice(1));
const store = mkdtempSync(join(tmpdir(), 'upgrade-store-'));
const env = { ...process.env, MIGRATION_DATABASE_URL: owner, DATABASE_URL: runtime, DOCUMENT_STORE_DIR: store, APP_MODE: 'demo', DEMO_TOOLS: 'true', DEMO_BUILD: 'true' };

// 2. An empty database of its own.
{
  const admin = new URL(owner);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
  if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${database.replace(/"/g, '')}"`);
  await client.end();
  const db = new pg.Client({ connectionString: owner });
  await db.connect();
  await db.query('DROP SCHEMA IF EXISTS public CASCADE');
  await db.query('CREATE SCHEMA public');
  await db.end();
}

// 3. The published version, built in a worktree.
const worktree = mkdtempSync(join(tmpdir(), 'upgrade-published-'));
step('git worktree', 'git', ['-C', repoRoot, 'worktree', 'add', '--detach', worktree, ref]);
try {
  for (const dir of ['', 'apps/web', 'packages/core']) {
    const source = join(repoRoot, dir, 'node_modules');
    const target = join(worktree, dir, 'node_modules');
    if (existsSync(source) && !existsSync(target)) symlinkSync(source, target, 'dir');
  }
  const oldWeb = join(worktree, 'apps', 'web');
  const prisma = join(repoRoot, 'node_modules', 'prisma', 'build', 'index.js');
  step('published: prisma generate', process.execPath, [prisma, 'generate'], { cwd: oldWeb, env });
  step('published: bundle', process.execPath, ['scripts/bundle.mjs'], { cwd: oldWeb, env });
  step('published: seed', process.execPath, [join('dist-server', 'seed.mjs')], { cwd: oldWeb, env });

  // 4. This version's release on the database the published version seeded.
  step('this version: bundle', process.execPath, ['scripts/bundle.mjs'], { cwd: webRoot, env });
  step('this version: release', process.execPath, [join('dist-server', 'seed.mjs')], { cwd: webRoot, env });
  step('this version: event chain', process.execPath, [join('dist-server', 'verify-events.mjs')], { cwd: webRoot, env });

  // 5. The checks.
  const db = new pg.Client({ connectionString: owner });
  await db.connect();
  const count = async (sql, params = []) => Number((await db.query(sql, params)).rows[0]?.n ?? 0);
  const local = readdirSync(join(webRoot, 'prisma', 'migrations')).filter((d) => /^\d{14}_/.test(d));
  const applied = await count(`SELECT count(*)::text AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`);
  if (applied !== local.length) fail('MIGRATIONS_NOT_ALL_APPLIED', { applied, local: local.length });
  if ((await count(`SELECT count(*)::text AS n FROM pg_constraint WHERE conname = 'Document_application_source_visibility_check'`)) !== 1) fail('NO_VISIBILITY_GUARD');
  if ((await count(`SELECT count(*)::text AS n FROM "Document" WHERE "docType" = 'APPLICATION_SOURCE' AND visibility <> 'DEPOSITOR_AND_COURT'`)) !== 0) fail('WORD_ORIGINAL_VISIBLE');
  if ((await count(`SELECT count(*)::text AS n FROM "RuleSet" WHERE kind = 'DISTRIBUTION'`)) === 0) fail('NO_DISTRIBUTION_RULE');
  // Decision 121: the judicial map loaded into the courts, the three model courts renamed in place, no twin.
  if ((await count(`SELECT count(*)::text AS n FROM "RuleSet" WHERE kind = 'JUDICIAL_MAP'`)) === 0) fail('NO_JUDICIAL_MAP');
  if ((await count(`SELECT count(*)::text AS n FROM (SELECT name FROM "Court" GROUP BY name HAVING count(*) > 1) t`)) !== 0) fail('COURT_NAME_TWICE');
  if ((await count(`SELECT count(*)::text AS n FROM "Court" WHERE name LIKE '%النموذجية%'`)) !== 0) fail('MODEL_COURT_NOT_RENAMED');
  for (const code of ['demo-fi-commercial', 'demo-ap-commercial', 'demo-fi-general']) {
    if ((await count(`SELECT count(*)::text AS n FROM "Court" WHERE code = $1`, [code])) !== 1) fail('MODEL_COURT_MISSING', { code });
  }
  if ((await count(`SELECT count(*)::text AS n FROM "RoleAssignment" r JOIN "Court" c ON c.id = r."courtId" WHERE c.code = 'demo-fi-commercial'`)) === 0) fail('MODEL_COURT_LOST_ITS_STAFF');
  // What a release writes when it has something to do: a second release must write none of it.
  const REPAIR_EVENTS = ['court.created', 'court.updated', 'document.visibility.corrected', 'demo.parties.completed', 'demo.case.type.recoded', 'rules.loaded', 'rules.closed', 'court.delegation.granted', 'demo.data.seeded'];
  const snapshot = async (client) => {
    const n = async (sql, params = []) => Number((await client.query(sql, params)).rows[0]?.n ?? 0);
    const events = {};
    for (const action of REPAIR_EVENTS) events[action] = await n(`SELECT count(*)::text AS n FROM "Event" WHERE action = $1`, [action]);
    return {
      users: await n(`SELECT count(*)::text AS n FROM "User"`),
      files: await n(`SELECT count(*)::text AS n FROM "CaseFile"`),
      delegations: await n(`SELECT count(*)::text AS n FROM "CourtDelegation"`),
      courts: await n(`SELECT count(*)::text AS n FROM "Court"`),
      events,
    };
  };
  const before = await snapshot(db);
  await db.end();

  // A second release changes nothing and records no repair.
  step('this version: release again', process.execPath, [join('dist-server', 'seed.mjs')], { cwd: webRoot, env });
  const again = new pg.Client({ connectionString: owner });
  await again.connect();
  const after = await snapshot(again);
  await again.end();
  if (JSON.stringify(after) !== JSON.stringify(before)) fail('SECOND_RELEASE_CHANGED_DATA', { before, after });
  console.log(JSON.stringify({ level: 'info', msg: 'upgrade check passed', ref, migrations: local.length, ...before }));
} finally {
  spawnSync('git', ['-C', repoRoot, 'worktree', 'remove', '--force', worktree], { stdio: 'inherit' });
  rmSync(store, { recursive: true, force: true });
}
