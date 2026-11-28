// Review of IR-43 (P2-A-12): `prisma migrate deploy` applies every pending
// migration after those already applied, whatever its name. A migration named
// before the last one applied would run last on a database that holds the
// others, and in its place on a fresh one. The release refuses it before it
// migrates (decision 83). It refuses as well an applied migration whose text is
// no longer the one applied, once the owner read the report of the first release
// (decision 83, amended; IR-43, remainder), and a migration that failed in the
// database, under its own code (V-06).
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guardMigrations, guardRefuses, migrationsOnDisk } from '@/cli/migration-guard';
import { WEB_ROOT } from '../helpers/env';

const sha = (c: string) => c.repeat(64);
const none = { datedBeforeApplied: [], changedAfterApplied: [], failedInDatabase: [] };
const onDisk = [
  { name: '20261126140000_party_address_place', sha256: sha('a'), eolSha256: [] },
  { name: '20261126150000_document_depositor_and_court', sha256: sha('b'), eolSha256: [] },
  { name: '20261126160000_list_scope_facts', sha256: sha('c'), eolSha256: [] },
];
const applied = (names: readonly string[]) =>
  onDisk.filter((m) => names.includes(m.name)).map((m) => ({ name: m.name, checksum: m.sha256, finished: true, rolledBack: false }));

describe('the migration guard of the release (review of IR-43, P2-A-12)', () => {
  it('lets a fresh database, an up-to-date one, and one behind by the last migrations migrate', () => {
    for (const names of [[], onDisk.map((m) => m.name), [onDisk[0]!.name]]) {
      expect(guardMigrations(onDisk, applied(names)), names.join(',')).toEqual(none);
    }
  });

  it('refuses a pending migration dated before the last one applied', () => {
    expect(guardRefuses({ ...none, datedBeforeApplied: [{ migration: 'x', lastApplied: 'y' }] })).toBe(true);
    expect(guardRefuses(none)).toBe(false);
    const probe = { name: '20261126155900_probe_earlier', sha256: sha('d'), eolSha256: [] };
    const disk = [...onDisk, probe].sort((x, y) => (x.name < y.name ? -1 : 1));
    expect(guardMigrations(disk, applied(onDisk.map((m) => m.name)))).toEqual({
      ...none,
      datedBeforeApplied: [{ migration: probe.name, lastApplied: '20261126160000_list_scope_facts' }],
    });
    // The same migration dated after the last one applied is the ordinary case.
    const later = { name: '20261126170000_probe_later', sha256: sha('e'), eolSha256: [] };
    expect(guardMigrations([...onDisk, later], applied(onDisk.map((m) => m.name))).datedBeforeApplied).toEqual([]);
  });

  it('refuses it even when the database is behind: what counts is the last one applied, not the last one on disk', () => {
    const probe = { name: '20261126135900_probe_earliest', sha256: sha('f'), eolSha256: [] };
    expect(guardMigrations([probe, ...onDisk], applied([onDisk[1]!.name, onDisk[0]!.name])).datedBeforeApplied).toEqual([
      { migration: probe.name, lastApplied: '20261126150000_document_depositor_and_court' },
    ]);
  });

  it('finds an applied migration whose text changed (the release refuses it, decision 83 amended)', () => {
    const edited = [onDisk[0]!, { ...onDisk[1]!, sha256: sha('9') }, onDisk[2]!];
    expect(guardMigrations(edited, applied(onDisk.map((m) => m.name)))).toEqual({
      ...none,
      changedAfterApplied: ['20261126150000_document_depositor_and_court'],
    });
    expect(guardRefuses(guardMigrations(edited, applied(onDisk.map((m) => m.name))))).toBe(true);
  });

  it('does not take for a change the same text with other line endings, as Prisma does not (V-06)', () => {
    // The text applied with LF and checked out with CRLF, and the other way round.
    const lf = 'CREATE TABLE "Probe" (\n  "id" TEXT\n);\n';
    const crlf = lf.replace(/\n/g, '\r\n');
    const digest = (t: string) => createHash('sha256').update(t).digest('hex');
    for (const [disk, appliedText] of [
      [crlf, lf],
      [lf, crlf],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'guard-eol-'));
      try {
        mkdirSync(join(dir, '20261127000000_probe'));
        writeFileSync(join(dir, '20261127000000_probe', 'migration.sql'), disk);
        const found = guardMigrations(migrationsOnDisk(dir), [{ name: '20261127000000_probe', checksum: digest(appliedText), finished: true, rolledBack: false }]);
        expect(found).toEqual(none);
        // A change of one character is still a change.
        const other = guardMigrations(migrationsOnDisk(dir), [{ name: '20261127000000_probe', checksum: digest(appliedText.replace('id', 'ix')), finished: true, rolledBack: false }]);
        expect(other.changedAfterApplied).toEqual(['20261127000000_probe']);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('refuses a migration that failed in the database under its own code, not as one dated before (V-06)', () => {
    const rows = [
      ...applied([onDisk[0]!.name, onDisk[2]!.name]),
      { name: onDisk[1]!.name, checksum: onDisk[1]!.sha256, finished: false, rolledBack: false },
    ];
    const found = guardMigrations(onDisk, rows);
    expect(found).toEqual({ ...none, failedInDatabase: ['20261126150000_document_depositor_and_court'] });
    expect(guardRefuses(found)).toBe(true);
  });

  it('takes a migration rolled back and not applied again for a pending one', () => {
    const rows = [...applied([onDisk[0]!.name]), { name: onDisk[1]!.name, checksum: sha('0'), finished: false, rolledBack: true }];
    expect(guardMigrations(onDisk, rows)).toEqual(none);
    // Rolled back then applied again: the applied row counts.
    const again = [...rows, { name: onDisk[1]!.name, checksum: onDisk[1]!.sha256, finished: true, rolledBack: false }];
    expect(guardMigrations(onDisk, again)).toEqual(none);
  });

  it('orders the names as Prisma does, byte by byte, not by locale (V-06)', () => {
    // "B" (0x42) sorts before "a" (0x61) byte by byte, after it under a locale collation.
    const a = { name: '20261127000000_a', sha256: sha('1'), eolSha256: [] };
    const b = { name: '20261127000000_B', sha256: sha('2'), eolSha256: [] };
    expect(a.name.localeCompare(b.name)).toBeLessThan(0);
    // Applied: a. Pending: B, which Prisma sorts before a: dated before the last one applied.
    expect(guardMigrations([b, a], [{ name: a.name, checksum: a.sha256, finished: true, rolledBack: false }]).datedBeforeApplied).toEqual([
      { migration: b.name, lastApplied: a.name },
    ]);
    // Applied: B. Pending: a, which Prisma sorts after it: the ordinary case.
    expect(guardMigrations([b, a], [{ name: b.name, checksum: b.sha256, finished: true, rolledBack: false }]).datedBeforeApplied).toEqual([]);
  });

  it('reads the migrations of prisma/migrations with the SHA-256 the list holds', () => {
    const history = JSON.parse(readFileSync(join(WEB_ROOT, 'prisma', 'migration-history.json'), 'utf8')) as { migrations: { name: string; sha256: string }[] };
    expect(migrationsOnDisk(join(WEB_ROOT, 'prisma', 'migrations')).map(({ name, sha256 }) => ({ name, sha256 }))).toEqual(history.migrations);
  });
});
