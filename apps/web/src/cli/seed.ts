// Demo data (contract §10). Runs only in demo mode, and only on a database
// stamped "demo" or completely empty (which it then stamps "demo"): it can
// never touch a production database. Idempotent without --reset.
//
//   node dist-server/seed.mjs                      create what is missing
//   node dist-server/seed.mjs --reset --confirm=<database name>
//                                                  drop and recreate the schema first
//
// The reset never uses `prisma migrate reset` (which an AI agent must not run):
// it drops the schema over pg, then applies the migrations and the grants.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { z } from 'zod';
import { SECURITY_POLICY, moroccoCalendarDate, roleLabelKey, type RoleCode } from '@mahkama/core';
import { clock } from '@/server/clock';
import { closeDb, getDb } from '@/server/db';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '@/server/events/append';
import { hashPassword } from '@/server/auth/passwords';
import { restoreOpenListings } from '@/server/cases/hearing-roll';
import { enforceBuild } from '@/server/boot/build-info';
import { migrationsMayDeploy } from './migration-guard';
import { seedCaseContent } from './seed-cases';
import { seedHearingCompositions } from './seed-hearing-day';
import { seedHearingDecisions } from './seed-hearing-decisions';
import { seedReferredFiling } from './seed-filings';
import { addDays, moroccoInstant, seedHearingSchedule, seedNewFiles } from './seed-lot4';
import { resummonLegacyEnvelopes, seedClerkServedFiles, seedSummonedFiles } from './seed-lot5';
import { seedLot7 } from './seed-lot7';
import { seedBriefs } from './seed-briefs';
import { seedClaimFiles } from './seed-claims';
import { seedDemoAssistant } from './seed-lawyer-office';
import { seedSpaceTools } from './seed-space-tools';
import { seedExpertRoll, seedLegalAid } from './seed-investigations';
import { seedExpertFiles } from './seed-expert';
import { seedPreparationFiles } from './seed-preparation';
import { seedProsecutionFiles } from './seed-prosecution';
import { seedBailiffFiles, seedFailedServiceFiles, seedNationalIdEntries } from './seed-lot6';
import { setSigningSecret } from '@/server/signature/service';
import { DEMO_BAR, DEMO_REGISTER_ENTRIES } from './seed-data/filings';
import {
  DEMO_CASES,
  DEMO_COURTS,
  DEMO_ORGANIZATIONS,
  DEMO_PANELS,
  DEMO_USERS,
  demoEmail,
  demoPhone,
  type DemoCourtKey,
  type DemoOrganizationKey,
  type DemoPanelKey,
} from './seed-data/accounts';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const schema = z.object({
  APP_MODE: z.literal('demo'),
  MIGRATION_DATABASE_URL: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  SEED_DEMO_PASSWORD: z.string().min(SECURITY_POLICY.fields.passwordMin).max(SECURITY_POLICY.fields.passwordMax),
});

function fail(code: string): never {
  console.error(JSON.stringify({ level: 'error', msg: 'seed refused', code }));
  process.exit(1);
}

function run(args: string[]): void {
  const result = spawnSync(process.execPath, args, { cwd: webRoot, stdio: 'inherit', env: process.env });
  if (result.status !== 0) fail(`STEP_FAILED:${args[0] ?? ''}`);
}

function prismaCli(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
}

/** Who signs the acts of station 3 in the demo: the presidents and the judge delegated (lot 3e). */
const DEMO_SIGNERS_OF_STATION_3 = ['president.first-instance', 'president.second', 'president.appeal', 'panel.president'] as const;
/** The demo delegation runs a year from the day it is seeded (decision 87; at most a year, SECURITY_POLICY.delegation). */
const DEMO_DELEGATION_DAYS = 365;

/**
 * The president of the first-instance court has delegated «القاضي عين» (panel.president) to assign the
 * rapporteur: one delegation, written once, with its event; a later run finds one in force and adds none.
 */
async function seedDemoDelegation(courtId: string, now: Date): Promise<boolean> {
  const db = getDb();
  const deputy = await db.user.findUniqueOrThrow({ where: { email: demoEmail('panel.president') }, select: { id: true } });
  const inForce = await db.courtDelegation.findFirst({
    where: { courtId, deputyUserId: deputy.id, startsAt: { lte: now }, endsAt: { gt: now }, endedAt: null },
    select: { id: true },
  });
  if (inForce) return false;
  const president = await db.user.findUniqueOrThrow({ where: { email: demoEmail('president.first-instance') }, select: { id: true } });
  const role = await db.roleAssignment.findFirstOrThrow({ where: { userId: president.id, role: 'COURT_PRESIDENT', courtId, revokedAt: null }, select: { id: true } });
  const endsAt = new Date(now.getTime() + DEMO_DELEGATION_DAYS * 86_400_000);
  // The row and its event together: a run stopped between them would leave a delegation without its event (review C-3).
  await eventTransaction(async (tx) => {
    const row = await tx.courtDelegation.create({
      data: { courtId, grantedByUserId: president.id, grantedByRoleAssignmentId: role.id, deputyUserId: deputy.id, startsAt: now, endsAt, createdAt: now },
      select: { id: true },
    });
    await appendEvent(tx, {
      action: 'court.delegation.granted',
      details: { delegationId: row.id, courtId, deputyUserId: deputy.id, startsAt: now.toISOString(), endsAt: endsAt.toISOString() },
    });
  });
  return true;
}

async function main(): Promise<void> {
  // The build marker first, like every process (review A-15).
  enforceBuild('seed');
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) fail(`INVALID_ENV:${parsed.error.issues.map((i) => i.path.join('.')).join(',')}`);
  const env = parsed.data;
  const reset = process.argv.includes('--reset');
  const confirm = process.argv.find((a) => a.startsWith('--confirm='))?.slice('--confirm='.length);

  const owner = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await owner.connect();
  let previousHead: { seq: number; hash: string } | null = null;
  try {
    const database = (await owner.query<{ d: string }>('SELECT current_database() AS d')).rows[0]?.d;
    if (!database) fail('NO_DATABASE_NAME');
    const tables = await owner.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'SystemState'`,
    );
    const migrated = tables.rows[0]?.n === '1';
    let stamp: string | null = null;
    let users = 0;
    let events = 0;
    if (migrated) {
      stamp = (await owner.query<{ m: string | null }>('SELECT "databaseMode" AS m FROM "SystemState" WHERE id = 1')).rows[0]?.m ?? null;
      users = Number((await owner.query<{ n: string }>('SELECT count(*)::text AS n FROM "User"')).rows[0]?.n ?? '0');
      events = Number((await owner.query<{ n: string }>('SELECT count(*)::text AS n FROM "Event"')).rows[0]?.n ?? '0');
    }
    // The property that matters is not the caller's mode but the database's own stamp.
    if (stamp === 'production') fail('DATABASE_STAMPED_PRODUCTION');
    if (stamp === null && (users > 0 || events > 0)) fail('DATABASE_NOT_EMPTY_AND_NOT_STAMPED');

    if (reset) {
      if (confirm !== database) fail('RESET_NEEDS_CONFIRM_WITH_DATABASE_NAME');
      if (migrated && events > 0) {
        const head = await owner.query<{ seq: string; hash: string }>('SELECT "seq"::text AS seq, "hash" FROM "Event" ORDER BY "Event"."seq" DESC LIMIT 1');
        if (head.rows[0]) previousHead = { seq: Number(head.rows[0].seq), hash: head.rows[0].hash };
        console.log(JSON.stringify({ level: 'info', msg: 'previous event chain head', ...previousHead }));
      }
      await owner.query('DROP SCHEMA public CASCADE');
      await owner.query('CREATE SCHEMA public');
    }
  } finally {
    await owner.end();
  }

  // Schema and grants (both idempotent). Nothing is migrated when the guard refuses
  // (decision 83): a pending migration dated before one applied, an applied one that changed, a failed one.
  if (!(await migrationsMayDeploy(env.MIGRATION_DATABASE_URL, join(webRoot, 'prisma', 'migrations'), 'seed'))) fail('MIGRATION_GUARD_REFUSED');
  run([prismaCli(), 'migrate', 'deploy']);
  run([join(webRoot, 'dist-server', 'db-roles.mjs')]);

  const stamper = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await stamper.connect();
  try {
    await stamper.query(`UPDATE "SystemState" SET "databaseMode" = 'demo', "updatedAt" = now() WHERE id = 1 AND "databaseMode" IS NULL`);
    const stamp = (await stamper.query<{ m: string | null }>('SELECT "databaseMode" AS m FROM "SystemState" WHERE id = 1')).rows[0]?.m;
    if (stamp !== 'demo') fail('DATABASE_NOT_STAMPED_DEMO');
  } finally {
    await stamper.end();
  }

  await clock.refresh();
  // The reset is the first event of the new chain, before the rule tables are loaded.
  if (previousHead) {
    await appendStandaloneEvent({
      action: 'demo.data.reset',
      details: { previousHeadSeq: previousHead.seq, previousHeadHash: previousHead.hash },
    });
  }
  run([join(webRoot, 'dist-server', 'load-rules.mjs')]);
  // The courts of the judicial map, as the production release loads them (decision 134): the demo's
  // model courts are the map's own, renamed in place under their codes.
  run([join(webRoot, 'dist-server', 'load-courts.mjs')]);
  // What this release repairs after its migrations (review V-01), as the production release does.
  run([join(webRoot, 'dist-server', 'release-repairs.mjs')]);
  const db = getDb();
  const now = clock.now();

  // The demo's courts are courts of the judicial map, written by load-courts with their names and appeal
  // courts; the fixture names them by code, and must agree with the map (tests/unit/judicial-map.test.ts).
  const courtIds = {} as Record<DemoCourtKey, string>;
  for (const [key, court] of Object.entries(DEMO_COURTS) as [DemoCourtKey, (typeof DEMO_COURTS)[DemoCourtKey]][]) {
    const row = await db.court.findUnique({ where: { code: court.code }, select: { id: true, name: true, degree: true, specialty: true } });
    if (!row || row.name !== court.name || row.degree !== court.degree || row.specialty !== court.specialty) fail(`DEMO_COURT_NOT_IN_MAP:${court.code}`);
    courtIds[key] = row.id;
  }

  const panelIds = {} as Record<DemoPanelKey, string>;
  for (const [key, panel] of Object.entries(DEMO_PANELS) as [DemoPanelKey, (typeof DEMO_PANELS)[DemoPanelKey]][]) {
    const courtId = courtIds[panel.court];
    const existing = await db.panel.findFirst({ where: { courtId, name: panel.name } });
    panelIds[key] = (existing ?? (await db.panel.create({ data: { courtId, name: panel.name, kind: panel.kind, createdAt: now } }))).id;
  }

  const organizationIds = {} as Record<DemoOrganizationKey, string>;
  for (const [key, org] of Object.entries(DEMO_ORGANIZATIONS) as [DemoOrganizationKey, (typeof DEMO_ORGANIZATIONS)[DemoOrganizationKey]][]) {
    const firm = 'firmKind' in org ? { firmKind: org.firmKind } : {};
    const existing = await db.organization.findFirst({ where: { name: org.name, kind: org.kind } });
    // A firm seeded before lot 4ي receives its form.
    if (existing && !existing.firmKind && 'firmKind' in org) await db.organization.update({ where: { id: existing.id }, data: firm });
    organizationIds[key] = (existing ?? (await db.organization.create({ data: { kind: org.kind, name: org.name, ...firm, isDemo: true, createdAt: now } }))).id;
  }

  const passwordHash = await hashPassword(env.SEED_DEMO_PASSWORD);
  let createdUsers = 0;
  for (const [index, demo] of DEMO_USERS.entries()) {
    const email = demoEmail(demo.key);
    let user = await db.user.findUnique({ where: { email } });
    if (!user) {
      user = await db.user.create({
        data: { email, fullName: demo.fullName, phone: demoPhone(index), passwordHash, isDemo: true, createdAt: now, nationalIdNumber: demo.nationalIdNumber ?? null, lifecycleDemo: demo.lifecycle ?? false },
      });
      createdUsers += 1;
    } else if (demo.nationalIdNumber && !user.nationalIdNumber) {
      // A demo account seeded before decision 120 receives its fictitious identity number.
      user = await db.user.update({ where: { id: user.id }, data: { nationalIdNumber: demo.nationalIdNumber } });
    }
    // Review of شطر 5ب (F3-R-07): the demo accounts open to the lifecycle acts are marked; a demo account the seed
    // owns that was disabled, lost a capacity or had its lawyer suspended is put back, one event per account.
    if ((demo.lifecycle ?? false) !== user.lifecycleDemo) user = await db.user.update({ where: { id: user.id }, data: { lifecycleDemo: demo.lifecycle ?? false } });
    await restoreDemoAccount(user.id, demo.roles.map((r) => ({ role: r.role, courtId: r.court ? courtIds[r.court] : null, panelId: r.panel ? panelIds[r.panel] : null })));
    for (const r of demo.roles) {
      const courtId = r.court ? courtIds[r.court] : null;
      const panelId = r.panel ? panelIds[r.panel] : null;
      const organizationId = r.organization ? organizationIds[r.organization] : null;
      const existing = await db.roleAssignment.findFirst({ where: { userId: user.id, role: r.role, courtId, panelId } });
      // The bar number and the bar of a demo lawyer (art. 77), read by the check before signature.
      const barNumber = (DEMO_BAR.numbers as Readonly<Record<string, string>>)[demo.key];
      const professional = barNumber ? { professionalNumber: barNumber, professionalBody: DEMO_BAR.body } : {};
      if (existing) {
        if (Object.keys(professional).length > 0 && !existing.professionalNumber) await db.roleAssignment.update({ where: { id: existing.id }, data: professional });
        continue;
      }
      await db.roleAssignment.create({
        data: {
          userId: user.id,
          role: r.role,
          courtId,
          panelId,
          organizationId,
          ...(r.firmManager ? { firmManager: true } : {}),
          ...professional,
          verificationStatus: 'VERIFIED_SIMULATED',
          verificationSource: 'demo-seed',
          createdAt: now,
        },
      });
      await db.notification.create({
        data: {
          userId: user.id,
          kind: 'INFORMATION',
          templateKey: 'notifications.accountCreated',
          params: { roleKey: roleLabelKey(r.role, r.court ? DEMO_COURTS[r.court].degree : null) },
          createdAt: now,
        },
      });
    }
  }

  const today = moroccoCalendarDate(now);
  let caseFiles = 0;
  for (const demo of DEMO_CASES) {
    const courtId = courtIds[demo.court];
    // By the register's number, whatever its code (decision 53): a file seeded before with another code
    // is the same file, and gets its code in place (seed-cases.ts, recodeDemoCaseTypes).
    const existing = await db.caseFile.findUnique({
      where: { courtId_number_year: { courtId, number: demo.number, year: demo.year } },
      include: { filingDraft: { select: { id: true } } },
    });
    // Registered by a visitor before this file was seeded: said, so that nobody looks for the demo file under it (R4I-4).
    if (existing?.filingDraft) console.log(JSON.stringify({ level: 'warn', msg: 'demo number taken by a registered file', court: demo.court, number: demo.number }));
    if (existing) continue;
    let nextHearingId: string | null = null;
    if (demo.hearingInDays !== null) {
      const hearing = await db.hearing.create({
        data: {
          courtId,
          panelId: panelIds[demo.panel],
          room: demo.room,
          startsAt: moroccoInstant(addDays(today, demo.hearingInDays), demo.hearingTime),
          isDemo: true,
        },
      });
      nextHearingId = hearing.id;
    }
    await db.caseFile.create({
      data: {
        nationalRef: `DEMO-${String(demo.year)}-${String(demo.code)}-${String(demo.number).padStart(6, '0')}-${demo.court === 'appeal' ? 'AP' : 'FI'}`,
        courtId,
        number: demo.number,
        code: demo.code,
        year: demo.year,
        status: demo.status,
        nextHearingId,
        isDemo: true,
        createdAt: now,
      },
    });
    caseFiles += 1;
  }

  // Phase 4, lot 4د: the simulated roll of experts, before the files in expertise are filled (seed-investigations.ts).
  await seedExpertRoll(env.MIGRATION_DATABASE_URL);
  const filledCases = await seedCaseContent({ courtIds, panelIds, signingSecret: env.SEED_DEMO_PASSWORD });

  // Phase 2: the simulated commercial register (written by the owner: the runtime role only reads it),
  // the lawyers' signing secrets, and one case filed through the filing path.
  const registers = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await registers.connect();
  try {
    for (const entry of DEMO_REGISTER_ENTRIES) {
      await registers.query(
        `INSERT INTO "SimulatedRegistryEntry" (id, registry, key, data) VALUES (gen_random_uuid(), 'COMMERCIAL_REGISTER', $1, $2::jsonb)
         ON CONFLICT (registry, key) DO NOTHING`,
        [entry.key, JSON.stringify(entry.data)],
      );
    }
  } finally {
    await registers.end();
  }
  // The demo lawyers sign with the demo password (decision 48), and so does the litigant who files for himself (decision 120)
  // and the demo experts (lot 4هـ), and the cashier who records and pays (lot 4و).
  for (const key of ['lawyer.plaintiff', 'lawyer.defendants', 'litigant.self', 'lawyer.service', 'lawyer.appearing', 'lawyer.opposing', 'clerk.cashier', 'expert.accounting', 'expert.accounting.second', 'lawyer.producing', 'lawyer.ordered', 'lawyer.claiming', 'lawyer.countering', 'lawyer.partner', 'lawyer.manager', 'clerk.registration', 'clerk.registration.second', 'lawyer.model.plaintiff', 'lawyer.model.defendants', 'clerk.registration.model', 'expert.accounting.model', 'clerk.cashier.model']) {
    const lawyer = await db.user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true } });
    if (!(await db.signingCredential.findUnique({ where: { userId: lawyer.id }, select: { id: true } }))) await setSigningSecret(lawyer.id, env.SEED_DEMO_PASSWORD);
  }
  const referredFiled = await seedReferredFiling(env.SEED_DEMO_PASSWORD);

  // Phase 3, lot 3e: the president and the judge he delegates sign their orders with a secret, and the
  // president of the first-instance court has delegated «القاضي عين» to assign for a year (decision 87).
  for (const key of DEMO_SIGNERS_OF_STATION_3) {
    const signer = await db.user.findUniqueOrThrow({ where: { email: demoEmail(key) }, select: { id: true } });
    if (!(await db.signingCredential.findUnique({ where: { userId: signer.id }, select: { id: true } }))) await setSigningSecret(signer.id, env.SEED_DEMO_PASSWORD);
  }
  const delegated = await seedDemoDelegation(courtIds.firstInstance, now);

  // Phase 3, lot 4ز: «جدول جلسات الهيئة» several weeks ahead, and the new files of the demo rapporteur,
  // assigned by the acts of station 3 themselves and not opened (seed-lot4.ts).
  const hearingsScheduled = await seedHearingSchedule(courtIds, panelIds);
  const newFiles = await seedNewFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // The demo files named in a hearing are listed in it, as the release repairs a database of an
  // earlier version (review of lot 4هـ, C-2): one source for the next hearing.
  const listingsRestored = (await eventTransaction((tx) => restoreOpenListings(tx, clock.now()))).restored;

  // Phase 3, شطر 5أ: a file summoned by the demo rapporteur, its envelopes ready at the notification office; and
  // the summons envelopes of the Phase 1 files summoned again with their summons, by the acts themselves (seed-lot5.ts).
  const summonedFiles = await seedSummonedFiles(courtIds, env.SEED_DEMO_PASSWORD);
  const resummoned = await resummonLegacyEnvelopes(env.SEED_DEMO_PASSWORD, panelIds);
  // Lot «سجل الأعطال والشهادة الورقية»: a file whose defendant is served by the clerk, dispatched by the notification
  // clerk, so that «شهادات ورقية منتظرة» is not empty (seed-lot5.ts).
  const clerkServed = await seedClerkServedFiles(courtIds, env.SEED_DEMO_PASSWORD);
  // Phase 3, شطر 6أ: two files dispatched whose defendant a bailiff serves: one waits for its bailiff, the other is in the
  // box of the bailiff designated at filing (seed-lot6.ts).
  const bailiffFiles = await seedBailiffFiles(courtIds, env.SEED_DEMO_PASSWORD);
  // Phase 3, شطر 6ج: two files whose defendant's service failed, the card number of each in the simulated database of the
  // national card, so that «الاستعلام عن العنوان» can be tried (seed-lot6.ts).
  await seedNationalIdEntries(env.MIGRATION_DATABASE_URL);
  const failedService = await seedFailedServiceFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 3, lot 7: the litigant's space (the account of «السيد جيم» carries his acceptance; a second litigant has verified
  // nothing) and the space of the demo administration: its units, its staff attached, its files allocated (seed-lot7.ts).
  const space = await seedLot7(courtIds);

  // Phase 4, lot 4ب: the brief of the defendant's counsel in file 1225, filed by the act itself and not served (seed-briefs.ts).
  const briefs = await seedBriefs(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 4, lot 4د: the legal-aid decision registered for the defendant of file 1227.
  const legalAid = await seedLegalAid(env.MIGRATION_DATABASE_URL, courtIds);

  // Phase 4, lot 4هـ: the files of «فضاء الخبير», brought to their states by the acts themselves (seed-expert.ts).
  const expertFiles = await seedExpertFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 4, lot 4ز: the files presented to the prosecution and the plea of incompetence, by the acts themselves (seed-prosecution.ts).
  const prosecutionFiles = await seedProsecutionFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 4, lot 4ح: the orders of the preparation, by the acts themselves (seed-preparation.ts).
  const preparationFiles = await seedPreparationFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 4, lot 4ط: the counter claim filed, and the one served, by the acts themselves (seed-claims.ts).
  const claimFiles = await seedClaimFiles(courtIds, env.SEED_DEMO_PASSWORD);

  // Phase 4, lot 4ي: the one running delegation of the demo data (seed-lawyer-office.ts).
  const delegations = await seedDemoAssistant();

  // Phase 4, lot 4ك: the running limits and the legal aid of files 1250 and 1251 (seed-space-tools.ts).
  const spaceTools = await seedSpaceTools(env.MIGRATION_DATABASE_URL, courtIds);

  // Phase 5, lot 5أ: the composition of one upcoming hearing of the demo panel, by the act itself; another left to fix
  // (seed-hearing-day.ts).
  const compositions = await seedHearingCompositions(panelIds);

  // Phase 5, lot 5ب: the hearing that sits today, its composition fixed, three files ready in it; the owner opens it
  // (seed-hearing-decisions.ts).
  const sittingFiles = await seedHearingDecisions(courtIds, panelIds);

  if (createdUsers > 0 || caseFiles > 0) {
    await appendStandaloneEvent({ action: 'demo.data.seeded', details: { users: createdUsers, caseFiles } });
  }
  console.log(JSON.stringify({ level: 'info', msg: 'demo data ready', createdUsers, caseFiles, filledCases, referredFiled, delegated, hearingsScheduled, newFiles, listingsRestored, summonedFiles, resummoned, clerkServed, bailiffFiles, failedService, space, briefs, legalAid, expertFiles, prosecutionFiles, preparationFiles, claimFiles, delegations, spaceTools, compositions, sittingFiles }));
  await closeDb();
}

await main();

/**
 * Puts a demo account the seed owns back as the seed made it, in one transaction with its event (review of شطر 5ب,
 * F3-R-07): enabled, the capacities of its demo roles held again, its lawyer practising. Nothing when it is so.
 */
async function restoreDemoAccount(userId: string, roles: readonly { role: RoleCode; courtId: string | null; panelId: string | null }[]): Promise<void> {
  const db = getDb();
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { disabledAt: true } });
  const owned = await db.roleAssignment.findMany({ where: { userId, OR: roles.map((r) => ({ role: r.role, courtId: r.courtId, panelId: r.panelId })) }, select: { id: true, revokedAt: true, barStanding: true } });
  const revoked = owned.filter((r) => r.revokedAt !== null).map((r) => r.id);
  const suspended = owned.filter((r) => r.barStanding !== 'PRACTISING').map((r) => r.id);
  if (!user.disabledAt && revoked.length === 0 && suspended.length === 0) return;
  await eventTransaction(async (tx) => {
    if (user.disabledAt) await tx.user.update({ where: { id: userId }, data: { disabledAt: null, disabledReason: null } });
    if (revoked.length > 0) await tx.roleAssignment.updateMany({ where: { id: { in: revoked } }, data: { revokedAt: null, revokedReason: null } });
    if (suspended.length > 0) await tx.roleAssignment.updateMany({ where: { id: { in: suspended } }, data: { barStanding: 'PRACTISING', barStandingSince: clock.now() } });
    await appendEvent(tx, { action: 'demo.account.restored', details: { userId, enabled: user.disabledAt !== null, roles: revoked.length, standings: suspended.length } });
  });
}
