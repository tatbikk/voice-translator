// What the first deployment of Phase 3 must repair on the published demo
// database, written before the code:
//   - review V-01: a Word original written at the visibility of the file by the
//     previous version, in the window between its migration and the switch to the
//     new version, becomes its depositor's and the court's at the next release;
//     the release records each document it moved; and from then on the database
//     refuses a Word original at any other visibility;
//   - review V-03: the parties of the demo files seeded before their quality and
//     the place of their address (Phase 1) get them from the fixture at the next
//     run, one event per file and only once, and only where the party and its
//     address are the fixture's own, by its name or, its name changed since, by
//     its place and address; a party the fixture does not know is left as it is.
// And what the release of the judicial map must repair (decision 134): the three
// model courts the published demo holds under their fictitious names take the
// names of their real counterparts at the next release, in place (the same rows,
// with their staff, panels and files), one event each, without a twin, and only once.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ACCOUNTS, DEMO_COURTS } from '@/cli/seed-data/accounts';
import { DEMO_ADMINISTRATION_PARTIES, DEMO_ADMINISTRATION_PARTY, DEMO_NEW_LITIGANTS } from '@/cli/seed-data/institution';
import { runBundled, type ProcessResult } from '../helpers/cli';
import { WEB_ROOT } from '../helpers/env';
import { count, events, one, sql } from '../helpers/db';
import { closeAppDb, resetDatabase, useFreshDatabase } from '../helpers/reset';
import { findLeaks, trackSensitive } from '../helpers/sensitive';

for (const account of DEMO_ACCOUNTS) trackSensitive('email', account.email);

useFreshDatabase();

const MIGRATION = '20261208120000_application_source_visibility';
const CHECK = 'Document_application_source_visibility_check';

/** A migration's SQL as `migrate deploy` runs it. */
const migrationText = (name: string) => readFileSync(join(WEB_ROOT, 'prisma', 'migrations', name, 'migration.sql'), 'utf8');

async function seed(): Promise<ProcessResult> {
  await closeAppDb();
  const result = runBundled('seed', [], { ...process.env }, 300_000);
  expect(findLeaks(result.output), 'the seed output holds no secret, password or e-mail').toEqual([]);
  expect(result.status, result.output.slice(-3000)).toBe(0);
  return result;
}

beforeAll(async () => {
  await resetDatabase();
  await seed();
}, 300_000);

describe('a Word original at the visibility of the file (review V-01)', () => {
  it('is moved to its depositor\'s and the court\'s at the next release, which records it; the database then refuses another', async () => {
    // The database the release repair meets: the previous version wrote a Word original at the
    // file's visibility in the window, before the check existed; then `migrate deploy` applied
    // migration 20261208120000, which adds the check NOT VALID and reads no row already written.
    // The check is dropped for the window's write and then added again by the migration's own text,
    // and the migration stays recorded as applied: a database without it but with every later
    // migration cannot exist, and the release's migration guard rightly refuses one (decision 83).
    await sql(`ALTER TABLE "Document" DROP CONSTRAINT "${CHECK}"`);
    const file = await one<{ id: string }>(`SELECT id FROM "CaseFile" WHERE "isDemo" AND number = 1188 LIMIT 1`);
    const documentId = randomUUID();
    await sql(
      `INSERT INTO "Document" (id, "caseFileId", "storageKey", sha256, "byteSize", "mediaType", "docType", channel, "depositedAt", visibility)
       VALUES ($1, $2, $3, $4, 10, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'APPLICATION_SOURCE', 'ELECTRONIC', now(), 'CASE')`,
      [documentId, file.id, `cases/${file.id}/${documentId}`, 'a'.repeat(64)],
    );
    await sql(migrationText(MIGRATION));
    expect(await one(`SELECT convalidated AS valid FROM pg_constraint WHERE conname = $1`, [CHECK])).toEqual({ valid: false });
    const before = (await events('document.visibility.corrected')).length;

    await seed();
    expect(await one(`SELECT convalidated AS valid FROM pg_constraint WHERE conname = $1`, [CHECK])).toEqual({ valid: true });
    expect(await one(`SELECT visibility::text AS visibility FROM "Document" WHERE id = $1`, [documentId])).toEqual({ visibility: 'DEPOSITOR_AND_COURT' });
    const corrected = (await events('document.visibility.corrected')).slice(before);
    expect(corrected.map((e) => e.details)).toEqual([
      { documentId, caseFileId: file.id, fromVisibility: 'CASE', toVisibility: 'DEPOSITOR_AND_COURT', migration: MIGRATION },
    ]);
    expect(corrected[0]?.caseFileId).toBe(file.id);

    // From now on the database itself keeps a Word original its depositor's and the court's.
    const another = randomUUID();
    await expect(
      sql(
        `INSERT INTO "Document" (id, "caseFileId", "storageKey", sha256, "byteSize", "mediaType", "docType", channel, "depositedAt", visibility)
         VALUES ($1, $2, $3, $4, 10, 'application/octet-stream', 'APPLICATION_SOURCE', 'ELECTRONIC', now(), 'CASE')`,
        [another, file.id, `cases/${file.id}/${another}`, 'b'.repeat(64)],
      ),
    ).rejects.toThrow(new RegExp(CHECK));

    // A later release moves nothing and records nothing.
    await seed();
    expect((await events('document.visibility.corrected')).length).toBe(before + 1);
  }, 600_000);
});

describe('the demo parties seeded before their quality and their place (review V-03)', () => {
  const partiesOfDemo = () =>
    sql<{ id: string; displayName: string; quality: string | null; legalForm: string | null; locality: string | null; within: boolean | null }>(
      `SELECT p.id, p."displayName", p.quality, p."legalForm", a.locality, a."withinCourtDistrict" AS within
         FROM "CaseParty" p JOIN "CaseFile" f ON f.id = p."caseFileId"
         LEFT JOIN "PartyAddress" a ON a."partyId" = p.id AND a.kind IN ('DOMICILE', 'REGISTERED_OFFICE')
        WHERE f."isDemo" AND NOT EXISTS (SELECT 1 FROM "FilingDraft" d WHERE d."caseFileId" = f.id) ORDER BY p.id`,
    );

  it('get them from the fixture at the next run, one event per file, only once, and a party the fixture does not know is left as it is', async () => {
    const seeded = await partiesOfDemo();
    expect(seeded.length).toBeGreaterThan(10);
    expect(seeded.every((p) => p.quality !== null && p.locality !== null), 'a fresh seed fills them').toBe(true);

    // The published database: the files filled in Phase 1, before these columns.
    await sql(
      `UPDATE "CaseParty" p SET quality = NULL, "legalForm" = NULL FROM "CaseFile" f WHERE f.id = p."caseFileId" AND f."isDemo" AND NOT EXISTS (SELECT 1 FROM "FilingDraft" d WHERE d."caseFileId" = f.id)`,
    );
    await sql(
      `UPDATE "PartyAddress" a SET locality = NULL, "withinCourtDistrict" = NULL FROM "CaseParty" p JOIN "CaseFile" f ON f.id = p."caseFileId"
        WHERE a."partyId" = p.id AND a.kind IN ('DOMICILE', 'REGISTERED_OFFICE') AND f."isDemo" AND NOT EXISTS (SELECT 1 FROM "FilingDraft" d WHERE d."caseFileId" = f.id)`,
    );
    // One party the fixture does not know (another name and another address).
    // Of the fixture's own parties: the seed of lot 7 completes again the parties it added itself.
    const lot7Names = new Set<string>([DEMO_ADMINISTRATION_PARTY.name, ...DEMO_NEW_LITIGANTS.filter((l) => l.add !== null).map((l) => l.party)]);
    const own = seeded.filter((p) => !lot7Names.has(p.displayName));
    const stranger = own[0];
    if (!stranger) throw new Error('no demo party');
    await sql(`UPDATE "CaseParty" SET "displayName" = 'طرف لا تعرفه التهيئة' WHERE id = $1`, [stranger.id]);
    await sql(`UPDATE "PartyAddress" SET value = 'عنوان لا تعرفه التهيئة' WHERE "partyId" = $1 AND kind IN ('DOMICILE', 'REGISTERED_OFFICE')`, [stranger.id]);
    // And one filled before the fixture's names changed (the linguistic review of Phase 1): its old
    // name, at its place, with the fixture's address.
    const renamed = own.find((p) => p.id !== stranger.id);
    if (!renamed) throw new Error('no second demo party');
    await sql(`UPDATE "CaseParty" SET "displayName" = 'شركة حاء للبناء' WHERE id = $1`, [renamed.id]);
    const before = (await events('demo.parties.completed')).length;

    await seed();
    const after = await partiesOfDemo();
    const restored = (p: (typeof seeded)[number]) => (p.id === renamed.id ? { ...p, displayName: 'شركة حاء للبناء' } : p);
    expect(after.filter((p) => p.id !== stranger.id)).toEqual(seeded.filter((p) => p.id !== stranger.id).map(restored));
    expect(after.find((p) => p.id === stranger.id)).toMatchObject({ quality: null, locality: null, within: null });
    const completed = (await events('demo.parties.completed')).slice(before);
    const files = await one<{ n: string }>(
      `SELECT count(DISTINCT f.id)::text AS n FROM "CaseFile" f JOIN "CaseParty" p ON p."caseFileId" = f.id WHERE f."isDemo" AND NOT EXISTS (SELECT 1 FROM "FilingDraft" d WHERE d."caseFileId" = f.id)`,
    );
    expect(completed).toHaveLength(Number(files.n));
    // The stranger, and the parties of lot 7 the fixture of their files does not hold (the seed of lot 7 completes them
    // again itself: the comparison above).
    const lot7Parties = DEMO_ADMINISTRATION_PARTIES.length + DEMO_NEW_LITIGANTS.filter((l) => l.add !== null).length;
    expect(completed.reduce((sum, e) => sum + Number(e.details.unmatched), 0)).toBe(1 + lot7Parties);

    // Only once.
    await seed();
    expect((await events('demo.parties.completed')).length).toBe(before + completed.length);
  }, 600_000);
});

// Review of شطر 5أ (F3-R-01), written before the fix: the published demo database holds the Phase 1 file 1188
// with a summons envelope ready and no summons, and its hearing, seeded days ago, has passed. The release's seed
// sets a new hearing through the rapporteur's act, then summons again, and never stops on it.
describe('a demo summons envelope ready without its summons, its hearing past (review of شطر 5أ, F3-R-01)', () => {
  const legacy = () => count(`SELECT count(*)::text AS n FROM "Envelope" WHERE status = 'READY' AND purpose = 'SUMMONS' AND "documentId" IS NULL`);

  it('is summoned again at the next run, a new hearing set first, and a third run adds nothing', async () => {
    const file = await one<{ id: string; hearing: string }>(`SELECT id, "nextHearingId" AS hearing FROM "CaseFile" WHERE "isDemo" AND number = 1188`);
    const party = await one<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 AND side <> 'PLAINTIFF' ORDER BY position LIMIT 1`, [file.id]);
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now() - interval '20 days')`, [
      randomUUID(),
      file.id,
      party.id,
    ]);
    await sql(`UPDATE "Hearing" SET "startsAt" = now() - interval '3 days' WHERE id = $1`, [file.hearing]);
    expect(await legacy()).toBe(1);

    await seed();
    expect(await legacy(), 'no summons envelope ready without its summons').toBe(0);
    const after = await one<{ hearing: string; startsAt: Date }>(`SELECT f."nextHearingId" AS hearing, h."startsAt" FROM "CaseFile" f JOIN "Hearing" h ON h.id = f."nextHearingId" WHERE f.id = $1`, [file.id]);
    expect(after.hearing).not.toBe(file.hearing);
    expect(after.startsAt.getTime()).toBeGreaterThan(Date.now());
    const counts = async () => ({
      envelopes: await count(`SELECT count(*)::text AS n FROM "Envelope"`),
      hearings: await count(`SELECT count(*)::text AS n FROM "Hearing"`),
      events: await count(`SELECT count(*)::text AS n FROM "Event" WHERE "caseFileId" = $1`, [file.id]),
    });
    const before = await counts();
    await seed();
    expect(await counts()).toEqual(before);
  }, 900_000);

  // The cause of the CI failure of f74fb68, written before the fix: the V-03 test above leaves one demo party, drawn
  // by its random id, unknown to the fixture and without a place. When it falls in file 1188, the time to appear is
  // taken as the longest (three months, art. 89; س42, س48), past the six weeks of «جدول جلسات الهيئة»: no hearing
  // to propose, and the seed left the envelope ready, so «تنفيذ» would refuse the file at every try. The panel's
  // schedule must give a hearing on or after the earliest day, then the summons is reissued.
  it('is summoned again even when a party of the file has no known place, a hearing scheduled past the earliest day', async () => {
    const file = await one<{ id: string; hearing: string }>(`SELECT id, "nextHearingId" AS hearing FROM "CaseFile" WHERE "isDemo" AND number = 1188`);
    const parties = await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 AND side <> 'PLAINTIFF' ORDER BY position`, [file.id]);
    const party = parties[0];
    if (!party) throw new Error('no defendant in file 1188');
    // A party the fixture does not know (so the seed does not restore its place), with no place at all.
    await sql(`UPDATE "CaseParty" SET "displayName" = 'طرف لا تعرفه التهيئة' WHERE id = $1`, [party.id]);
    await sql(`UPDATE "PartyAddress" SET value = 'عنوان لا تعرفه التهيئة', locality = NULL, country = NULL, "withinCourtDistrict" = NULL WHERE "partyId" = $1`, [party.id]);
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now() - interval '20 days')`, [
      randomUUID(),
      file.id,
      party.id,
    ]);
    await sql(`UPDATE "Hearing" SET "startsAt" = now() - interval '3 days' WHERE id = $1`, [file.hearing]);
    expect(await legacy()).toBe(1);

    await seed();
    expect(await legacy(), 'no summons envelope ready without its summons').toBe(0);
    const after = await one<{ hearing: string; startsAt: Date }>(`SELECT f."nextHearingId" AS hearing, h."startsAt" FROM "CaseFile" f JOIN "Hearing" h ON h.id = f."nextHearingId" WHERE f.id = $1`, [file.id]);
    expect(after.hearing).not.toBe(file.hearing);
    expect(after.startsAt.getTime(), 'past the six weeks of the schedule: the longest time to appear').toBeGreaterThan(Date.now() + 42 * 24 * 3600_000);
    const set = (await events('case.hearing.set')).filter((e) => e.details.caseFileId === file.id).at(-1);
    expect(set?.details.hearingId).toBe(after.hearing);
    expect(set?.details.earlierThanProposal, 'the hearing set is the proposed one, not an earlier one').toBe(false);
    const counts = async () => ({
      envelopes: await count(`SELECT count(*)::text AS n FROM "Envelope"`),
      hearings: await count(`SELECT count(*)::text AS n FROM "Hearing"`),
      events: await count(`SELECT count(*)::text AS n FROM "Event" WHERE "caseFileId" = $1`, [file.id]),
    });
    const before = await counts();
    await seed();
    expect(await counts()).toEqual(before);
  }, 900_000);
});

describe('the model courts of the published demo (decision 134)', () => {
  const OLD_NAMES = {
    firstInstance: 'المحكمة الابتدائية التجارية النموذجية',
    appeal: 'محكمة الاستئناف التجارية النموذجية',
    general: 'المحكمة الابتدائية النموذجية',
  } as const;
  const modelCourts = () =>
    sql<{ id: string; code: string; name: string; appealCourtId: string | null; staff: string; files: string; panels: string }>(
      `SELECT c.id, c.code, c.name, c."appealCourtId",
              (SELECT count(*) FROM "RoleAssignment" r WHERE r."courtId" = c.id)::text AS staff,
              (SELECT count(*) FROM "CaseFile" f WHERE f."courtId" = c.id)::text AS files,
              (SELECT count(*) FROM "Panel" p WHERE p."courtId" = c.id)::text AS panels
         FROM "Court" c WHERE c.code = ANY($1::text[]) ORDER BY c.code`,
      [Object.values(DEMO_COURTS).map((c) => c.code)],
    );

  it('take the names of their real counterparts at the next release, in place, one event each, without a twin, and only once', async () => {
    const seeded = await modelCourts();
    expect(seeded).toHaveLength(3);
    for (const [key, court] of Object.entries(DEMO_COURTS)) expect(seeded.find((r) => r.code === court.code)?.name, key).toBe(court.name);
    expect(Number(seeded.find((r) => r.code === DEMO_COURTS.firstInstance.code)?.staff), 'the commercial court keeps its staff').toBeGreaterThan(0);
    const totalCourts = (await one<{ n: string }>('SELECT count(*)::text AS n FROM "Court"')).n;

    // The published database: the fictitious names, and the general court without its appeal court.
    for (const [key, name] of Object.entries(OLD_NAMES)) await sql(`UPDATE "Court" SET name = $2 WHERE code = $1`, [DEMO_COURTS[key as keyof typeof OLD_NAMES].code, name]);
    await sql(`UPDATE "Court" SET "appealCourtId" = NULL WHERE code = $1`, [DEMO_COURTS.general.code]);
    const before = (await events('court.updated')).length;

    await seed();
    expect(await modelCourts(), 'the same rows, their names back, with their staff, files and panels').toEqual(seeded);
    expect((await one<{ n: string }>('SELECT count(*)::text AS n FROM "Court"')).n, 'no twin').toBe(totalCourts);
    const updated = (await events('court.updated')).slice(before);
    expect(updated.map((e) => e.details.courtId).sort()).toEqual(seeded.map((r) => r.id).sort());

    await seed();
    expect((await events('court.updated')).length, 'only once').toBe(before + 3);
  }, 600_000);
});
