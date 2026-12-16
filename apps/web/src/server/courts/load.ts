import 'server-only';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { judicialMapProblems, moroccoDay, ruleInForce, type JudicialMapCourt, type JudicialMapRuleSet } from '@mahkama/core';
import { PrismaClient } from '@/generated/prisma/client';
import { clock } from '../clock';
import { appendEvent, lockEventLog } from '../events/append';
import { JUDICIAL_MAP_VERSIONS, judicialMapSha256 } from './judicial-map';

// Loads the judicial map in force (rules/judicial-map.json, decision 134) into
// the Court table, with the OWNER connection: in the production release as in the
// demo seed, after load-rules, since the courts are reference data, not demo data.
// - The file is checked first (schema, versions that overlap): a map with a
//   problem stops the release before anything is written. So does a release
//   without a version in force on the platform's day.
// - Every court of the version in force exists once, by its code: a court not
//   there is created (court.created); a court there under the same code keeps
//   its row (its panels, staff, files, sequences and delegations) and takes the
//   name, the specialty and the appeal court of the map (court.updated, only
//   what changed). So the model courts of the published demo, whose codes the
//   map keeps, are renamed in place by the next release. A second run finds
//   nothing to change and records nothing.
// - A court whose degree differs from the map's stops the release: a court of
//   appeal does not become a court of first instance under its files. So does a
//   name of the map held by a row under another code (COURT_NAME_TAKEN).
// - Everything is written in ONE transaction that takes the event log's lock
//   first: every change with its event, or none.
// - A court whose code the map does not hold is left as it is.
//
// Run by src/cli/load-courts.ts; the versions are a parameter (F3-10).

export class JudicialMapRefused extends Error {
  constructor(readonly code: string, readonly fields: Readonly<Record<string, unknown>> = {}) {
    super(code);
    this.name = 'JudicialMapRefused';
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** What a load wrote: the version loaded, and how many courts it created and updated. */
export interface LoadedMap {
  readonly version: string;
  readonly created: number;
  readonly updated: number;
}

/**
 * Loads the version of the judicial map in force into the courts, with the owner's connection. The versions are a
 * parameter, the file's by default, so that its refusals are tried (F3-10).
 */
export async function loadJudicialMap(ownerUrl: string, versions: readonly unknown[] = JUDICIAL_MAP_VERSIONS): Promise<LoadedMap> {
  const problems = judicialMapProblems(versions);
  if (problems.length > 0) throw new JudicialMapRefused('JUDICIAL_MAP_INVALID', { problems });
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: ownerUrl, max: 1, options: '-c statement_timeout=15000 -c lock_timeout=5000' }),
  });
  try {
    await clock.refresh();
    return await owner.$transaction(
      async (tx) => {
        await lockEventLog(tx);
        const at = clock.now();
        const day = moroccoDay(at);
        const map = ruleInForce(versions as readonly JudicialMapRuleSet[], day);
        if (!map) throw new JudicialMapRefused('NO_JUDICIAL_MAP_IN_FORCE', { day });
        const mapSha256 = judicialMapSha256(map);

        const rows = await tx.court.findMany({
          where: { code: { in: map.courts.map((c) => c.code) } },
          select: { id: true, code: true, name: true, degree: true, specialty: true, appealCourtId: true },
        });
        const byCode = new Map(rows.map((row) => [row.code, row]));
        for (const court of map.courts) {
          const row = byCode.get(court.code);
          if (row && row.degree !== court.degree) throw new JudicialMapRefused('COURT_DEGREE_CHANGED', { courtCode: court.code });
        }
        // A name of the map held by a row under another code (a twin): stop, rather than leave two courts of the
        // same name in the selects (review F3-R-11). The refusal names the codes, never the court's name.
        const codeOfName = new Map(map.courts.map((c) => [c.name, c.code]));
        const holders = await tx.court.findMany({ where: { name: { in: [...codeOfName.keys()] } }, select: { code: true, name: true } });
        const twin = holders.find((h) => codeOfName.get(h.name) !== h.code);
        if (twin) throw new JudicialMapRefused('COURT_NAME_TAKEN', { courtCode: codeOfName.get(twin.name), heldBy: twin.code });

        // The courts of appeal first: a first-instance court then finds the row of its appeal court.
        const ordered: JudicialMapCourt[] = [...map.courts.filter((c) => c.degree === 'APPEAL'), ...map.courts.filter((c) => c.degree !== 'APPEAL')];
        const idOf = new Map<string, string>();
        let created = 0;
        let updated = 0;
        for (const court of ordered) {
          const appealCourtId = court.appealCourtCode === null ? null : (idOf.get(court.appealCourtCode) ?? null);
          if (court.appealCourtCode !== null && appealCourtId === null) throw new JudicialMapRefused('APPEAL_COURT_MISSING', { courtCode: court.code });
          const row = byCode.get(court.code);
          if (!row) {
            const fresh = await tx.court.create({
              data: { code: court.code, name: court.name, degree: court.degree, specialty: court.specialty, appealCourtId, createdAt: at },
              select: { id: true },
            });
            await appendEvent(tx, {
              action: 'court.created',
              details: {
                courtId: fresh.id,
                code: court.code,
                degree: court.degree,
                specialty: court.specialty,
                appealCourtId,
                nameSha256: sha256(court.name),
                mapVersion: map.version,
                mapSha256,
              },
            });
            idOf.set(court.code, fresh.id);
            created += 1;
            continue;
          }
          idOf.set(court.code, row.id);
          const renamed = row.name !== court.name;
          const respecialized = row.specialty !== court.specialty;
          const reattached = row.appealCourtId !== appealCourtId;
          if (!renamed && !respecialized && !reattached) continue;
          await tx.court.update({ where: { id: row.id }, data: { name: court.name, specialty: court.specialty, appealCourtId } });
          await appendEvent(tx, {
            action: 'court.updated',
            details: {
              courtId: row.id,
              code: court.code,
              mapVersion: map.version,
              mapSha256,
              ...(renamed ? { fromNameSha256: sha256(row.name), toNameSha256: sha256(court.name) } : {}),
              ...(respecialized ? { fromSpecialty: row.specialty, toSpecialty: court.specialty } : {}),
              ...(reattached ? { fromAppealCourtId: row.appealCourtId, toAppealCourtId: appealCourtId } : {}),
            },
          });
          updated += 1;
        }
        return { version: map.version, created, updated };
      },
      { timeout: 60_000 },
    );
  } finally {
    await owner.$disconnect();
  }
}
