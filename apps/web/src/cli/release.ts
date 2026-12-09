// Release step, run once at every deployment by the release service (built from
// the same image), which then exits: the web service and the worker refuse to
// boot until it has applied this version's migrations.
// Production: the migration guard (decision 83), migrations, then the runtime-role grants (which stamp an empty
// database "production"), the rule tables, the courts of the judicial map (load-courts, decision 134) and the repairs of the data (release-repairs). Demo: the demo-data command, which applies the same
// migrations and grants itself, stamps the database "demo" and creates what is
// missing; it refuses any database stamped "production". Never a reset.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enforceBuild } from '@/server/boot/build-info';
import { migrationsMayDeploy } from './migration-guard';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(args: string[]): void {
  const result = spawnSync(process.execPath, args, { cwd: webRoot, stdio: 'inherit', env: process.env });
  if (result.status !== 0) {
    console.error(JSON.stringify({ level: 'error', msg: 'release step failed', step: args[0] ?? '' }));
    process.exit(1);
  }
}

// The build marker first, like every process (review A-15): a demo image never
// migrates a production database.
enforceBuild('release');

const prismaCli = join(dirname(createRequire(import.meta.url).resolve('prisma/package.json')), 'build', 'index.js');

function refuse(code: string): never {
  console.error(JSON.stringify({ level: 'error', msg: 'release refused', code }));
  process.exit(1);
}

switch (process.env.APP_MODE) {
  case 'production': {
    // Nothing is migrated when the guard refuses (decision 83): a pending migration dated before
    // one already applied, an applied one that changed, a failed one; it logs which.
    const owner = process.env.MIGRATION_DATABASE_URL;
    if (!owner) refuse('INVALID_ENV');
    if (!(await migrationsMayDeploy(owner, join(webRoot, 'prisma', 'migrations'), 'release'))) refuse('MIGRATION_GUARD_REFUSED');
    run([prismaCli, 'migrate', 'deploy']);
    run([join(webRoot, 'dist-server', 'db-roles.mjs')]);
    run([join(webRoot, 'dist-server', 'load-rules.mjs')]);
    // The courts of the judicial map in force (rules/judicial-map.json, decision 134), with their events.
    run([join(webRoot, 'dist-server', 'load-courts.mjs')]);
    // What this release repairs in the data after its migrations, each change with its event (review V-01).
    run([join(webRoot, 'dist-server', 'release-repairs.mjs')]);
    break;
  }
  case 'demo':
    run([join(webRoot, 'dist-server', 'seed.mjs')]);
    break;
  default:
    refuse('INVALID_APP_MODE');
}
console.log(JSON.stringify({ level: 'info', msg: 'release done', mode: process.env.APP_MODE }));
