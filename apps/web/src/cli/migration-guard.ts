// The guard the release runs before `prisma migrate deploy` (reviews P2-A-12 and
// IR-43, decision 83). Prisma applies every pending migration in the order of its
// name, after those already applied: a migration named before the last one
// applied would run last on a database that holds the others, and in its place on
// a fresh one, so that two databases of the same version would differ. The
// architecture test cannot tell a new migration from an old one; the database
// can. The guard reads "_prisma_migrations" with the owner connection and writes
// nothing. It refuses the first case; an applied migration whose migration.sql
// no longer has the checksum Prisma recorded (decision 83, amended once the owner
// read the report of the first release of 27 November 2026: IR-43, remainder);
// and a migration that started and never finished in the database, under its own
// code (V-06), as `prisma migrate deploy` would refuse it (P3009).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

export interface MigrationOnDisk {
  readonly name: string;
  /** SHA-256 of its migration.sql: the checksum Prisma records when it applies it */
  readonly sha256: string;
  /**
   * SHA-256 of the same text with its line endings in the other form (CRLF for
   * LF, LF for CRLF): Prisma takes a migration checked out with other line
   * endings for the one it applied (V-06), and so does the guard.
   */
  readonly eolSha256: readonly string[];
}

/** One row of "_prisma_migrations" (a migration rolled back then applied again has two). */
export interface AppliedMigration {
  readonly name: string;
  readonly checksum: string;
  readonly finished: boolean;
  readonly rolledBack: boolean;
}

export interface MigrationGuard {
  /** pending migrations named before the last one applied */
  readonly datedBeforeApplied: readonly { readonly migration: string; readonly lastApplied: string }[];
  /** applied migrations whose text changed since */
  readonly changedAfterApplied: readonly string[];
  /** migrations that started in the database and neither finished nor were rolled back */
  readonly failedInDatabase: readonly string[];
}

/** Prisma sorts migration names as Rust strings, byte by byte; so does the guard (V-06). */
const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/** The migrations of a prisma/migrations folder, in the order Prisma applies them. */
export function migrationsOnDisk(dir: string): MigrationOnDisk[] {
  // The folder is the image's own prisma/migrations (or a test's copy), never a request's input.
  /* eslint-disable security/detect-non-literal-fs-filename */
  return readdirSync(dir)
    .filter((entry) => statSync(join(dir, entry)).isDirectory() && existsSync(join(dir, entry, 'migration.sql')))
    .sort(byteOrder)
    .map((name) => {
      const bytes = readFileSync(join(dir, name, 'migration.sql'));
      const text = bytes.toString('utf8');
      const lf = text.replace(/\r\n/g, '\n');
      const variants = new Set([lf, lf.replace(/\n/g, '\r\n')].map(sha256));
      const own = sha256(bytes);
      variants.delete(own);
      return { name, sha256: own, eolSha256: [...variants].sort() };
    });
  /* eslint-enable security/detect-non-literal-fs-filename */
}

export function guardMigrations(onDisk: readonly MigrationOnDisk[], rows: readonly AppliedMigration[]): MigrationGuard {
  const applied = rows.filter((m) => m.finished && !m.rolledBack);
  const appliedNames = new Set(applied.map((m) => m.name));
  // A failed migration has its own code; it is neither applied nor pending (V-06).
  const failedInDatabase = [...new Set(rows.filter((m) => !m.finished && !m.rolledBack && !appliedNames.has(m.name)).map((m) => m.name))].sort(byteOrder);
  const failed = new Set(failedInDatabase);
  const lastApplied = [...appliedNames].sort(byteOrder).at(-1) ?? null;
  const datedBeforeApplied =
    lastApplied === null
      ? []
      : onDisk.filter((m) => !appliedNames.has(m.name) && !failed.has(m.name) && byteOrder(m.name, lastApplied) < 0).map((m) => ({ migration: m.name, lastApplied }));
  const text = new Map(onDisk.map((m) => [m.name, new Set([m.sha256, ...m.eolSha256])]));
  const changedAfterApplied = [
    ...new Set(
      applied
        .filter((m) => text.get(m.name)?.has(m.checksum) === false)
        .map((m) => m.name),
    ),
  ].sort(byteOrder);
  return { datedBeforeApplied, changedAfterApplied, failedInDatabase };
}

/** Whether the release stops before `prisma migrate deploy`: any finding does. */
export function guardRefuses(guard: MigrationGuard): boolean {
  return guard.datedBeforeApplied.length > 0 || guard.changedAfterApplied.length > 0 || guard.failedInDatabase.length > 0;
}

/** The rows of "_prisma_migrations"; none on a database Prisma never migrated. */
export async function appliedMigrations(db: pg.Pool | pg.Client): Promise<AppliedMigration[]> {
  const table = await db.query<{ t: string | null }>(`SELECT to_regclass('public._prisma_migrations')::text AS t`);
  if (!table.rows[0]?.t) return [];
  const rows = await db.query<AppliedMigration>(
    `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM "_prisma_migrations"`,
  );
  return [...rows.rows].sort((a, b) => byteOrder(a.name, b.name));
}

/**
 * Reads the database and the migrations folder, logs what the guard finds on the
 * step's error stream, and says whether `prisma migrate deploy` may run.
 */
export async function migrationsMayDeploy(connectionString: string, migrationsDir: string, step: string): Promise<boolean> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  let applied: AppliedMigration[];
  try {
    applied = await appliedMigrations(client);
  } finally {
    await client.end();
  }
  const guard = guardMigrations(migrationsOnDisk(migrationsDir), applied);
  for (const migration of guard.failedInDatabase) {
    console.error(JSON.stringify({ level: 'error', msg: 'migration failed in the database', code: 'MIGRATION_FAILED_IN_DATABASE', step, migration }));
  }
  for (const migration of guard.changedAfterApplied) {
    console.error(JSON.stringify({ level: 'error', msg: 'applied migration changed since it was applied', code: 'MIGRATION_CHANGED_AFTER_APPLIED', step, migration }));
  }
  for (const found of guard.datedBeforeApplied) {
    console.error(JSON.stringify({ level: 'error', msg: 'migration dated before one already applied', code: 'MIGRATION_DATED_BEFORE_APPLIED', step, ...found }));
  }
  return !guardRefuses(guard);
}
