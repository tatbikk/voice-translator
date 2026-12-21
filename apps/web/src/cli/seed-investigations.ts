// The demo data of the measures of investigation (Phase 4, lot 4د), written by the owner of the database as the runtime role
// only reads them: the simulated roll of experts (ت-222) and the legal-aid decision registered for the defendant of file 1227
// (س47). Idempotent: an entry or a decision already there is left as it is.
import pg from 'pg';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { demoEmail, type DemoCourtKey } from './seed-data/accounts';
import { DEMO_EXPERT_ROLL, DEMO_LEGAL_AID } from './seed-data/investigations';

const DAY = 86_400_000;

/** Writes the roll of experts; the demo expert's account is the entry's. Run after the users, before the files are filled. */
export async function seedExpertRoll(connectionString: string): Promise<void> {
  const db = getDb();
  const owner = new pg.Client({ connectionString });
  await owner.connect();
  try {
    for (const entry of DEMO_EXPERT_ROLL) {
      const userId = entry.account ? (await db.user.findUniqueOrThrow({ where: { email: demoEmail(entry.account) }, select: { id: true } })).id : null;
      await owner.query(
        `INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt")
         SELECT gen_random_uuid(), $1::text, $2::text, $3::uuid, $4::timestamptz WHERE NOT EXISTS (SELECT 1 FROM "ExpertRollEntry" WHERE "fullName" = $1::text AND specialty = $2::text)`,
        [entry.fullName, entry.specialty, userId, clock.now()],
      );
    }
  } finally {
    await owner.end();
  }
}

/** Registers the legal-aid decision of the defendant of file 1227; run after the files are filled. Returns whether it wrote one. */
export async function seedLegalAid(connectionString: string, courtIds: Record<DemoCourtKey, string>): Promise<boolean> {
  const db = getDb();
  const file = await db.caseFile.findFirst({ where: { courtId: courtIds.firstInstance, number: DEMO_LEGAL_AID.file, isDemo: true }, select: { id: true } });
  if (!file) return false;
  const party = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: 'DEFENDANT' }, select: { id: true } });
  if (!party) return false;
  const owner = new pg.Client({ connectionString });
  await owner.connect();
  try {
    const now = clock.now();
    const granted = new Date(now.getTime() - DAY * DEMO_LEGAL_AID.grantedDaysAgo).toISOString().slice(0, 10);
    const result = await owner.query(
      `INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt")
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::date, $5::timestamptz) ON CONFLICT ("caseFileId", reference) DO NOTHING`,
      [file.id, party.id, DEMO_LEGAL_AID.reference, granted, now],
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    await owner.end();
  }
}
