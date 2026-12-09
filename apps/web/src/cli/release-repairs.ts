// What a release repairs in the data after its migrations, with the OWNER
// connection (release step in production, demo seed), run after `migrate deploy`.
// Each repair writes its changes and their events in ONE transaction, which takes
// the event log's lock first: a release stopped in the middle leaves nothing moved
// without its event, and the next release finds what is left and repairs it.
//
// - Review V-01: a Word original (APPLICATION_SOURCE) written at the file's
//   visibility by the version before the published one is moved to its
//   depositor's and the court's, one event per document; then, in a second
//   transaction, the check that migration 20261208120000 added NOT VALID is
//   validated, so the database holds every Word original at that visibility. A
//   later run finds nothing to move and the check already valid.
// - Review of lot 4هـ, C-2: a file named in a hearing before listings existed
//   (CaseFile.nextHearingId set, no open HearingListing) gets its open listing
//   back, one event per file, and the roll of that hearing is recorded
//   (server/cases/hearing-roll.ts, restoreOpenListings). A later run finds none.
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';
import { PrismaClient } from '@/generated/prisma/client';
import { clock } from '@/server/clock';
import { closeDb } from '@/server/db';
import { restoreOpenListings } from '@/server/cases/hearing-roll';
import { appendEvent, lockEventLog } from '@/server/events/append';

const VISIBILITY_MIGRATION = '20261208120000_application_source_visibility';
const VISIBILITY_CHECK = 'Document_application_source_visibility_check';

async function repairApplicationSourceVisibility(owner: PrismaClient): Promise<{ moved: number; validated: boolean }> {
  // The moves and their events, under the event log's lock.
  const moved = await owner.$transaction(
    async (tx) => {
      await lockEventLog(tx);
      const rows = await tx.$queryRaw<{ id: string; caseFileId: string; visibility: string }[]>`
        SELECT id, "caseFileId", visibility::text AS visibility FROM "Document"
         WHERE "docType" = 'APPLICATION_SOURCE' AND visibility <> 'DEPOSITOR_AND_COURT'
         ORDER BY id FOR UPDATE`;
      for (const row of rows) {
        await tx.document.update({ where: { id: row.id }, data: { visibility: 'DEPOSITOR_AND_COURT' } });
        await appendEvent(tx, {
          action: 'document.visibility.corrected',
          caseFileId: row.caseFileId,
          details: {
            documentId: row.id,
            caseFileId: row.caseFileId,
            fromVisibility: row.visibility,
            toVisibility: 'DEPOSITOR_AND_COURT',
            migration: VISIBILITY_MIGRATION,
          },
        });
      }
      return rows.length;
    },
    { timeout: 60_000 },
  );
  // Then the check validated, in a transaction of its own and without the event log's lock (review of
  // V-01): its scan of the table holds no writer of the platform, and a validation that times out
  // leaves the moves committed for the next release to validate. Between the two, the check NOT
  // VALID already refuses any new Word original at another visibility.
  return owner.$transaction(
    async (tx) => {
      const check = await tx.$queryRaw<{ valid: boolean }[]>`
        SELECT convalidated AS valid FROM pg_constraint WHERE conname = ${VISIBILITY_CHECK} AND conrelid = '"Document"'::regclass`;
      if (check.length !== 1) throw new Error(`missing check ${VISIBILITY_CHECK}`);
      if (check[0]?.valid) return { moved, validated: false };
      await tx.$executeRaw`ALTER TABLE "Document" VALIDATE CONSTRAINT "Document_application_source_visibility_check"`;
      return { moved, validated: true };
    },
    { timeout: 60_000 },
  );
}

async function repairOpenListings(owner: PrismaClient): Promise<{ restored: number; rolls: number }> {
  return owner.$transaction(
    async (tx) => {
      await lockEventLog(tx);
      return restoreOpenListings(tx, clock.now());
    },
    { timeout: 60_000 },
  );
}

const env = z.object({ MIGRATION_DATABASE_URL: z.string().min(1) }).safeParse(process.env);
if (!env.success) {
  console.error(JSON.stringify({ level: 'error', msg: 'release repairs refused', code: 'NO_OWNER_CONNECTION' }));
  process.exitCode = 1;
} else {
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.data.MIGRATION_DATABASE_URL, max: 1, options: '-c statement_timeout=15000 -c lock_timeout=5000' }),
  });
  try {
    await clock.refresh();
    const visibility = await repairApplicationSourceVisibility(owner);
    const listings = await repairOpenListings(owner);
    console.log(
      JSON.stringify({
        level: 'info',
        msg: 'release repairs done',
        applicationSourceMoved: visibility.moved,
        visibilityCheckValidated: visibility.validated,
        openListingsRestored: listings.restored,
        hearingRollsRecorded: listings.rolls,
      }),
    );
  } finally {
    await owner.$disconnect();
    await closeDb();
  }
}
