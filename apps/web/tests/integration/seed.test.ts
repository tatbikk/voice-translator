// Memo row 21 and contract §10: the seed (dist-server/seed.mjs) runs only in
// demo mode, on a database stamped demo or empty (which it then stamps demo);
// it refuses a database stamped production and a non-empty unstamped one; it
// is idempotent; --reset requires --confirm=<database name>, and carries the
// head of the old chain into the first event of the new one. The seeded data
// are those of the fixture apps/web/src/cli/seed-data/accounts.ts.
import { describe, expect, it } from 'vitest';
import { ACTIONS, ROLE_CODES, moroccoCalendarDate, type CaseFact } from '@mahkama/core';
import { DEMO_ACCOUNTS, DEMO_COURTS, DEMO_PANELS, demoEmail } from '@/cli/seed-data/accounts';
import { DEMO_BAILIFF_FILES, DEMO_CLERK_SERVED_FILES, DEMO_FAILED_SERVICE_FILES, DEMO_NEW_FILES, DEMO_SUMMONED_FILES } from '@/cli/seed-data/cases';
import { DEMO_HEARING_DECISION_FILES } from '@/cli/seed-data/hearing-decisions';
import { judicialMapInForce } from '@/server/courts/judicial-map';
import { DERIVED_CASE_FACTS } from '@/server/cases/snapshot';
import { runBundled, type ProcessResult } from '../helpers/cli';
import { count, events, one, sql } from '../helpers/db';
import { databaseName, requireEnv } from '../helpers/env';
import { createUser, stampDatabase } from '../helpers/factories';
import { closeAppDb, resetDatabase, useFreshDatabase } from '../helpers/reset';
import { findLeaks, trackSensitive } from '../helpers/sensitive';

for (const account of DEMO_ACCOUNTS) trackSensitive('email', account.email);

async function seed(args: readonly string[] = [], overrides: Record<string, string | undefined> = {}): Promise<ProcessResult> {
  await closeAppDb();
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) Reflect.deleteProperty(env, name);
    else env[name] = value;
  }
  const result = runBundled('seed', args, env, 300_000);
  expect(findLeaks(result.output), 'the seed output holds no secret, password or e-mail').toEqual([]);
  return result;
}

/** The three files of the hearing that sits on the day of the demo (lot 5ب). */
const SITTING_TODAY = [DEMO_HEARING_DECISION_FILES.adjourn, DEMO_HEARING_DECISION_FILES.reserve, DEMO_HEARING_DECISION_FILES.return];

const users = () => count('SELECT count(*)::text AS n FROM "User"');
/** What the demo data of lot 4ز write: a second run adds none of it (row 21). */
const lot4Counts = async () => ({
  hearings: await count('SELECT count(*)::text AS n FROM "Hearing"'),
  listings: await count('SELECT count(*)::text AS n FROM "HearingListing"'),
  rolls: await count('SELECT count(*)::text AS n FROM "HearingRoll"'),
  assignments: await count('SELECT count(*)::text AS n FROM "RapporteurAssignment"'),
  openings: await count('SELECT count(*)::text AS n FROM "CaseOpening"'),
  documents: await count('SELECT count(*)::text AS n FROM "Document"'),
  envelopes: await count('SELECT count(*)::text AS n FROM "Envelope"'),
  scheduledEvents: (await events('demo.hearing.scheduled')).length,
  assignedEvents: (await events('case.rapporteur.assigned')).length,
  restoredEvents: (await events('case.hearing.listing.restored')).length,
  summonsEvents: (await events('case.summons.ordered')).length,
  reissueEvents: (await events('case.summons.reissued')).length,
  circles: await count('SELECT count(*)::text AS n FROM "SignatureCircle"'),
});
const stamp = async () => (await one<{ databaseMode: string | null }>('SELECT "databaseMode" FROM "SystemState" WHERE id = 1')).databaseMode;

describe('seed (memo row 21)', () => {
  useFreshDatabase();

  it('row 21: the seed refuses a non-empty database that carries no stamp', async () => {
    await createUser({ roles: ['LAWYER'], isDemo: false });
    const before = await users();
    const result = await seed();
    expect(result.status, result.output.slice(-2000)).not.toBe(0);
    expect(await users()).toBe(before);
    expect(await stamp()).toBeNull();
  }, 120_000);

  it('row 21: the seed refuses a database stamped production', async () => {
    await resetDatabase();
    await stampDatabase('production');
    const result = await seed();
    expect(result.status, result.output.slice(-2000)).not.toBe(0);
    expect(await users()).toBe(0);
    expect(await stamp()).toBe('production');
  }, 120_000);

  it('the seed refuses to run with APP_MODE=production', async () => {
    await resetDatabase();
    const result = await seed([], { APP_MODE: 'production' });
    expect(result.status).not.toBe(0);
    expect(await users()).toBe(0);
  }, 120_000);

  it('row 21: on an empty database the seed stamps it demo and creates the demo data of the fixture', async () => {
    await resetDatabase();
    const result = await seed();
    expect(result.status, result.output.slice(-3000)).toBe(0);
    expect(await stamp()).toBe('demo');

    const seeded = await sql<{ email: string; isDemo: boolean; roles: string[] }>(
      `SELECT u.email, u."isDemo", array_agg(r.role::text ORDER BY r.role::text) AS roles
         FROM "User" u JOIN "RoleAssignment" r ON r."userId" = u.id GROUP BY u.id`,
    );
    expect(seeded.every((u) => u.isDemo), 'every seeded user is flagged demo').toBe(true);
    expect(seeded.every((u) => u.email.endsWith('@demo.mahkama.example')), 'fictitious e-mail addresses').toBe(true);
    const roles = new Set(seeded.flatMap((u) => u.roles));
    for (const role of ROLE_CODES) expect(roles.has(role), `an account holds ${role}`).toBe(true);
    expect(seeded.some((u) => u.roles.length === 2), 'one user holds two roles').toBe(true);
    const admins = seeded.filter((u) => u.roles.includes('SYSTEM_ADMIN'));
    const validators = seeded.filter((u) => u.roles.includes('RULES_LEGAL_VALIDATOR'));
    expect(admins.length).toBeGreaterThan(0);
    expect(validators.length).toBeGreaterThan(0);
    for (const admin of admins) {
      expect(admin.roles, 'the administrator holds no other role').toEqual(['SYSTEM_ADMIN']);
      expect(validators.map((v) => v.email)).not.toContain(admin.email);
    }

    // The fixture read by the end-to-end tests matches the database.
    for (const account of DEMO_ACCOUNTS) {
      const user = seeded.find((u) => u.email.toLowerCase() === account.email.toLowerCase());
      expect(user, account.email).toBeDefined();
      expect(user?.roles).toContain(account.role);
      expect(user?.roles.length).toBe(account.roleAssignmentCount);
    }
    expect(seeded.length).toBe(new Set(DEMO_ACCOUNTS.map((a) => a.email)).size);

    expect(await count('SELECT count(*)::text AS n FROM "CaseFile"')).toBeGreaterThanOrEqual(6);
    expect(await count(`SELECT count(DISTINCT status)::text AS n FROM "CaseFile"`)).toBeGreaterThanOrEqual(5);
    expect(await count('SELECT count(*)::text AS n FROM "Hearing"')).toBeGreaterThan(0);
    // Decision 134: every court of the judicial map in force, once, the model courts among them under their real names.
    const mapCourts = judicialMapInForce(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date()))?.courts ?? [];
    expect(mapCourts.length).toBeGreaterThan(0);
    const courts = await sql<{ code: string; name: string }>('SELECT code, name FROM "Court"');
    expect(courts.map((c) => c.code).sort()).toEqual(mapCourts.map((c) => c.code).sort());
    for (const court of Object.values(DEMO_COURTS)) expect(courts.find((c) => c.code === court.code)?.name, court.code).toBe(court.name);
    expect((await events('court.created')).length).toBe(mapCourts.length);
    const withoutNotice = await count(
      `SELECT count(*)::text AS n FROM "User" u WHERE NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n."userId" = u.id AND n.kind = 'INFORMATION')`,
    );
    expect(withoutNotice, 'one INFORMATION notification per account').toBe(0);
    expect(await count(`SELECT count(*)::text AS n FROM "User" WHERE "passwordHash" NOT LIKE '$argon2id$v=19$m=19456,t=2,p=1$%'`)).toBe(0);
    expect((await events('demo.data.seeded')).length).toBe(1);
  }, 300_000);

  it('seeds the history of the demo files as the core’s table declares each act, and stores no code of a derived fact (review of the IR-10 fix)', async () => {
    const recorded = (await events('case.transition.recorded')).map((e) => e.details as { action: string; fromStatus: string; toStatus: string });
    expect(recorded.length).toBeGreaterThan(0);
    // Station 4 does not declare yet the act that moves a file into preparation (IR-46 to IR-52, phase 3).
    const awaitingPhase3: ReadonlySet<string> = new Set(['case.envelopes.dispatch']);
    for (const step of recorded) {
      const declared = ACTIONS[step.action]?.procedure;
      expect(declared, step.action).toBeDefined();
      expect(declared?.statuses, `${step.action} from ${step.fromStatus}`).toContain(step.fromStatus);
      if (awaitingPhase3.has(step.action)) continue;
      expect(step.toStatus, step.action).toBe(declared?.nextStatus ?? step.fromStatus);
    }
    // «تأشير» moves no file; the confirmation of the rapporteur moves it (art. 628).
    expect(recorded).toContainEqual({ action: 'case.registration.stamp', fromStatus: 'REGISTERED', toStatus: 'REGISTERED' });
    expect(recorded).toContainEqual({ action: 'case.rapporteur.confirm', fromStatus: 'REGISTERED', toStatus: 'RAPPORTEUR_ASSIGNED' });

    const stored = await sql<{ facts: string[] }>('SELECT facts FROM "CaseFile"');
    expect(stored.flatMap((f) => f.facts).filter((f) => DERIVED_CASE_FACTS.has(f as CaseFact))).toEqual([]);
  });

  it('computes every demo time limit with the time-limit table in force on the day of its trigger, and keeps the trigger with it (independent review IR-27)', async () => {
    const tables = await sql<{ id: string; version: string; validFrom: string }>(
      `SELECT id, version, content->>'validFrom' AS "validFrom" FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY content->>'validFrom'`,
    );
    const limits = await sql<{ ruleSetId: string; computation: { trigger?: string; ruleVersion?: string } }>('SELECT "ruleSetId", computation FROM "TimeLimit"');
    expect(limits.length).toBeGreaterThan(0);
    for (const limit of limits) {
      const trigger = limit.computation.trigger;
      expect(trigger, 'the trigger is kept with the computation').toBeTypeOf('string');
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date(trigger ?? ''));
      const inForce = tables.filter((t) => t.validFrom <= day).at(-1);
      expect(limit.ruleSetId, `the table in force on ${day}`).toBe(inForce?.id);
      expect(limit.computation.ruleVersion).toBe(inForce?.version);
    }
  });

  it('gives every demo party its quality, and every address of a place its locality and whether it lies within the court’s district, read from the districts table (independent review IR-08)', async () => {
    const places = await sql<{ quality: string | null; locality: string | null; within: boolean | null }>(
      `SELECT p.quality, a.locality, a."withinCourtDistrict" AS within
         FROM "PartyAddress" a JOIN "CaseParty" p ON p.id = a."partyId"
        WHERE a.kind IN ('DOMICILE', 'RESIDENCE', 'REGISTERED_OFFICE', 'BRANCH')`,
    );
    expect(places.length).toBeGreaterThan(0);
    expect(places.filter((p) => p.quality === null)).toEqual([]);
    expect(places.filter((p) => p.locality === null)).toEqual([]);
    // Rabat is a locality of the table outside the district of the appeal court: the appellant of
    // file 312 is not within it, which the seed no longer assumes, nor the seat of the demo administration, party to files
    // 1103 and 1150 (lot 7); every other demo address is.
    expect(places.filter((p) => p.locality === 'rabat').map((p) => p.within)).toEqual([false, false, false]);
    expect(places.filter((p) => p.locality !== 'rabat').map((p) => p.within)).not.toContain(false);
    expect(places.filter((p) => p.locality !== 'rabat').map((p) => p.within)).not.toContain(null);
  });

  it('station 3 (lot 3e): the demo court has rapporteurs in both panels, a file waiting for its rapporteur with a proposal, and the president\'s delegation in force', async () => {
    const court = await one<{ id: string }>(`SELECT id FROM "Court" WHERE code = $1`, [DEMO_COURTS.firstInstance.code]);
    const candidates = await sql<{ email: string; panel: string | null }>(
      `SELECT u.email, p.name AS panel FROM "RoleAssignment" r JOIN "User" u ON u.id = r."userId" LEFT JOIN "Panel" p ON p.id = r."panelId"
        WHERE r."courtId" = $1 AND r.role IN ('JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE') AND r."revokedAt" IS NULL ORDER BY u.email`,
      [court.id],
    );
    expect(candidates.length, 'four rapporteurs of the court').toBeGreaterThanOrEqual(4);
    expect(candidates.some((c) => c.panel === 'الهيئة التجارية الثانية'), 'a rapporteur of the panel the rule specializes').toBe(true);
    const waiting = await one<{ id: string; rapporteurUserId: string | null; status: string }>(
      `SELECT id, "rapporteurUserId", status::text AS status FROM "CaseFile" WHERE "courtId" = $1 AND number = 1201`,
      [court.id],
    );
    expect(waiting).toMatchObject({ status: 'REGISTERED', rapporteurUserId: null });
    const { proposalFor } = await import('@/server/assignment/proposal');
    expect((await proposalFor(waiting.id, new Date()))?.proposal.userId, 'the rule proposes a judge for the waiting file').toBeTruthy();
    const delegations = await sql<{ email: string }>(
      `SELECT u.email FROM "CourtDelegation" d JOIN "User" u ON u.id = d."deputyUserId"
        WHERE d."courtId" = $1 AND d."startsAt" <= now() AND d."endsAt" > now() AND d."endedAt" IS NULL`,
      [court.id],
    );
    expect(delegations.map((d) => d.email)).toEqual(['panel.president@demo.mahkama.example']);
  });

  // Lot 4ز: the demo data of station 4 (plan of lot 4; decisions 123 and 121).
  it('lot 4ز: schedules the hearings of each demo panel several weeks ahead, each on a working day with its room and time, one event each', async () => {
    const panels = await sql<{ id: string; name: string }>(`SELECT id, name FROM "Panel" ORDER BY name`);
    expect(panels.length).toBe(Object.keys(DEMO_PANELS).length);
    const scheduled = await sql<{ id: string; panelId: string; room: string; startsAt: Date; day: string; dow: number }>(
      `SELECT h.id, h."panelId", h.room, h."startsAt",
              to_char(h."startsAt" AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM-DD') AS day,
              extract(isodow FROM h."startsAt" AT TIME ZONE 'Africa/Casablanca')::int AS dow
         FROM "Hearing" h WHERE h."isDemo" AND NOT EXISTS (SELECT 1 FROM "CaseFile" f WHERE f."nextHearingId" = h.id AND NOT f.number = ANY($1::int[]))
          AND NOT EXISTS (SELECT 1 FROM "HearingListing" l JOIN "CaseFile" f ON f.id = l."caseFileId" WHERE l."hearingId" = h.id AND l.outcome = 'MOVED' AND f.number = ANY($2::int[]))`,
      // The files summoned by the seed (شطر 5أ, and the clerk-served file) take a hearing of the schedule, the proposed one.
      [
        [...DEMO_SUMMONED_FILES.numbers, ...DEMO_CLERK_SERVED_FILES.numbers, DEMO_BAILIFF_FILES.undesignated, DEMO_BAILIFF_FILES.designatedAtFiling.number, DEMO_BAILIFF_FILES.localAuthority.number, ...DEMO_FAILED_SERVICE_FILES.files.map((f) => f.number), ...SITTING_TODAY],
        // Those of the sitting of today left the hearing their own file was seeded with.
        SITTING_TODAY,
      ],
    );
    const now = Date.now();
    for (const panel of panels) {
      const own = scheduled.filter((h) => h.panelId === panel.id && h.startsAt.getTime() > now);
      expect(own.length, `${panel.name}: several hearings ahead`).toBeGreaterThanOrEqual(4);
      const last = Math.max(...own.map((h) => h.startsAt.getTime()));
      expect(last - now, `${panel.name}: several weeks ahead`).toBeGreaterThan(21 * 86_400_000);
      expect(new Set(own.map((h) => h.day)).size, `${panel.name}: one hearing a day at most`).toBe(own.length);
    }
    expect(scheduled.filter((h) => h.room.trim() === ''), 'a room for every hearing').toEqual([]);
    // The hearing of the day of the demo sits whatever the day (lot 5ب): the owner opens it when he tries it.
    expect(scheduled.filter((h) => h.dow > 5 && h.day !== moroccoCalendarDate(new Date())).map((h) => h.day), 'no hearing on a Saturday or a Sunday').toEqual([]);
    const written = await events('demo.hearing.scheduled');
    expect(written.map((e) => e.details.hearingId).sort(), 'one event for each hearing scheduled').toEqual(scheduled.map((h) => h.id).sort());
  });

  it('lot 4ز: two files assigned to the demo rapporteur by an act of station 3 and not opened, so that «ملفات جديدة» is not empty', async () => {
    const files = await sql<{ id: string; number: number; status: string; rapporteur: string | null; panel: string | null }>(
      `SELECT f.id, f.number, f.status::text AS status, u.email AS rapporteur, p.name AS panel
         FROM "CaseFile" f LEFT JOIN "User" u ON u.id = f."rapporteurUserId" LEFT JOIN "Panel" p ON p.id = f."panelId"
        WHERE f."isDemo" AND f.number = ANY($1::int[]) ORDER BY f.number`,
      [[...DEMO_NEW_FILES.numbers]],
    );
    expect(files.map((f) => f.number)).toEqual([...DEMO_NEW_FILES.numbers]);
    for (const file of files) {
      expect(file, String(file.number)).toMatchObject({ status: 'RAPPORTEUR_ASSIGNED', rapporteur: demoEmail(DEMO_NEW_FILES.judge) });
      // The act of station 3 itself: its assignment, its signed order, its event; and no opening since.
      expect(await count(`SELECT count(*)::text AS n FROM "RapporteurAssignment" WHERE "caseFileId" = $1`, [file.id]), String(file.number)).toBe(1);
      expect((await events('case.rapporteur.assigned')).filter((e) => e.caseFileId === file.id), String(file.number)).toHaveLength(1);
      expect(await count(`SELECT count(*)::text AS n FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [file.id]), String(file.number)).toBe(1);
      expect(await count(`SELECT count(*)::text AS n FROM "CaseOpening" WHERE "caseFileId" = $1`, [file.id]), String(file.number)).toBe(0);
      // The rapporteur's panel has hearings ahead to choose from.
      expect(
        await count(`SELECT count(*)::text AS n FROM "Hearing" h JOIN "CaseFile" f ON f."panelId" = h."panelId" WHERE f.id = $1 AND h."startsAt" > now() + interval '21 days'`, [file.id]),
        String(file.number),
      ).toBeGreaterThan(0);
    }
  });

  it('lot 4ز: every seeded file named in a hearing keeps its open listing (the restore of lot 4هـ)', async () => {
    const unlisted = await sql<{ number: number }>(
      `SELECT f.number FROM "CaseFile" f
        WHERE f."nextHearingId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."caseFileId" = f.id AND l."hearingId" = f."nextHearingId" AND l.outcome IS NULL)`,
    );
    expect(unlisted).toEqual([]);
    expect(await count(`SELECT count(*)::text AS n FROM "CaseFile" WHERE "nextHearingId" IS NOT NULL`)).toBeGreaterThan(0);
  });

  it('شطر 5أ: a file summoned by its rapporteur through the acts themselves, its envelopes ready at the notification office', async () => {
    const files = await sql<{ id: string; number: number; status: string; hearing: string | null }>(
      `SELECT id, number, status::text AS status, "nextHearingId" AS hearing FROM "CaseFile" WHERE "isDemo" AND number = ANY($1::int[]) ORDER BY number`,
      [[...DEMO_SUMMONED_FILES.numbers]],
    );
    expect(files.map((f) => f.number)).toEqual([...DEMO_SUMMONED_FILES.numbers]);
    for (const file of files) {
      expect(file.status, String(file.number)).toBe('IN_NOTIFICATION');
      expect(file.hearing, String(file.number)).not.toBeNull();
      const envelopes = await sql<{ purpose: string; status: string; channel: string; docType: string | null }>(
        `SELECT e.purpose, e.status::text AS status, e.channel::text AS channel, d."docType" FROM "Envelope" e LEFT JOIN "Document" d ON d.id = e."documentId" WHERE e."caseFileId" = $1`,
        [file.id],
      );
      expect(envelopes.length, String(file.number)).toBeGreaterThanOrEqual(2);
      expect(envelopes.every((e) => e.purpose === 'SUMMONS' && e.status === 'READY' && e.docType === 'SUMMONS'), String(file.number)).toBe(true);
      // 1216: one party by a bailiff, one by an electronic account (the board shows both channels). 1218 (شطر 5د): both
      // parties stand for counsel, so both envelopes are electronic and «تنفيذ» deposits them.
      expect(new Set(envelopes.map((e) => e.channel)), String(file.number)).toEqual(new Set(file.number === 1218 ? ['ELECTRONIC'] : ['ELECTRONIC', 'BAILIFF']));
      expect((await events('case.summons.ordered')).filter((e) => e.caseFileId === file.id), String(file.number)).toHaveLength(1);
    }
    // Every summons envelope still ready has its summons: «تنفيذ» signs it (art. 84). The demo files of
    // Phase 1 got theirs from «إعادة الاستدعاء», the act itself.
    expect(await count(`SELECT count(*)::text AS n FROM "Envelope" WHERE status = 'READY' AND purpose = 'SUMMONS' AND "documentId" IS NULL`)).toBe(0);
    // The notification clerk signs with the demo password, as the other signers of the demo.
    expect(await count(`SELECT count(*)::text AS n FROM "SigningCredential" c JOIN "User" u ON u.id = c."userId" WHERE u.email = $1`, [demoEmail('clerk.notification')])).toBe(1);
  });

  it('lot «سجل الأعطال والشهادة الورقية»: a file whose defendant is served by the clerk, dispatched by the notification clerk, awaits its paper certificate', async () => {
    const files = await sql<{ id: string; number: number; status: string }>(
      `SELECT id, number, status::text AS status FROM "CaseFile" WHERE "isDemo" AND number = ANY($1::int[]) ORDER BY number`,
      [[...DEMO_CLERK_SERVED_FILES.numbers]],
    );
    expect(files.map((f) => f.number)).toEqual([...DEMO_CLERK_SERVED_FILES.numbers]);
    for (const file of files) {
      expect(file.status, String(file.number)).toBe('IN_NOTIFICATION');
      // The rapporteur's order for the defendant, then the clerk's «تنفيذ»: the acts themselves.
      expect(await count(`SELECT count(*)::text AS n FROM "ServiceChannelOrder" WHERE "caseFileId" = $1 AND channel::text = 'CLERK'`, [file.id]), String(file.number)).toBe(1);
      expect((await events('case.summons.ordered')).filter((e) => e.caseFileId === file.id), String(file.number)).toHaveLength(1);
      expect((await events('case.envelopes.dispatched')).filter((e) => e.caseFileId === file.id), String(file.number)).toHaveLength(1);
      // The defendant's envelope is dispatched on the clerk's channel: a paper certificate is awaited (derived fact).
      const clerkEnvelopes = await sql<{ status: string; channel: string }>(
        `SELECT e.status::text AS status, e.channel::text AS channel FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId" WHERE e."caseFileId" = $1 AND p.side = 'DEFENDANT'`,
        [file.id],
      );
      expect(clerkEnvelopes, String(file.number)).toEqual([{ status: 'DISPATCHED', channel: 'CLERK' }]);
      // The rule of PAPER_CERTIFICATE_PENDING (snapshot.ts): a dispatched envelope on a paper channel of the file.
      expect(
        await count(`SELECT count(*)::text AS n FROM "Envelope" WHERE "caseFileId" = $1 AND status::text = 'DISPATCHED' AND channel::text IN ('CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL')`, [file.id]),
        String(file.number),
      ).toBeGreaterThan(0);
    }
  });

  it('شطر 6أ و6ب: three files dispatched whose defendant a bailiff serves, the envelope of one waiting for a bailiff, the others given to the bailiff designated at filing (the last one a territorial collectivity)', async () => {
    const config = DEMO_BAILIFF_FILES;
    const files = await sql<{ id: string; number: number; status: string; designated: string | null }>(
      `SELECT f.id, f.number, f.status::text AS status, u.email AS designated FROM "CaseFile" f LEFT JOIN "User" u ON u.id = f."designatedBailiffUserId"
        WHERE f."isDemo" AND f.number = ANY($1::int[]) ORDER BY f.number`,
      [[config.undesignated, config.designatedAtFiling.number, config.localAuthority.number]],
    );
    expect(files.map((f) => f.number)).toEqual([config.undesignated, config.designatedAtFiling.number, config.localAuthority.number]);
    for (const file of files) {
      expect(file.status, String(file.number)).toBe('IN_NOTIFICATION');
      expect((await events('case.envelopes.dispatched')).filter((e) => e.caseFileId === file.id), String(file.number)).toHaveLength(1);
      const defendant = await sql<{ status: string; channel: string; agent: string | null; documentType: string | null }>(
        `SELECT e.status::text AS status, e.channel::text AS channel, a.email AS agent, d."docType" AS "documentType"
           FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId" LEFT JOIN "User" a ON a.id = e."agentUserId" LEFT JOIN "Document" d ON d.id = e."documentId"
          WHERE e."caseFileId" = $1 AND p.side = 'DEFENDANT'`,
        [file.id],
      );
      expect(defendant, String(file.number)).toHaveLength(1);
      expect(defendant[0], String(file.number)).toMatchObject({ status: 'DISPATCHED', channel: 'BAILIFF', documentType: 'SUMMONS' });
      if (file.number === config.undesignated) {
        // Nobody designated: the envelope waits, and the file has no designation.
        expect(defendant[0]?.agent, 'waits for a bailiff').toBeNull();
        expect(file.designated).toBeNull();
        expect(await count(`SELECT count(*)::text AS n FROM "BailiffDesignation" WHERE "caseFileId" = $1`, [file.id])).toBe(0);
      } else {
        if (file.number === config.localAuthority.number) {
          const kind = await sql<{ kind: string | null }>(`SELECT "publicEntityKind" AS kind FROM "CaseParty" WHERE "caseFileId" = $1 AND side = 'DEFENDANT'`, [file.id]);
          expect(kind, 'a territorial collectivity (art. 84)').toEqual([{ kind: 'LOCAL_AUTHORITY' }]);
        }
        // Designated at filing, recorded with who filed when «تنفيذ» gave him the envelope.
        expect(defendant[0]?.agent).toBe(demoEmail(config.designatedAtFiling.bailiff));
        expect(file.designated).toBe(demoEmail(config.designatedAtFiling.bailiff));
        expect(await count(`SELECT count(*)::text AS n FROM "BailiffDesignation" WHERE "caseFileId" = $1 AND source = 'FILING' AND "endedAt" IS NULL`, [file.id])).toBe(1);
      }
    }
  });

  it('شطر 6ج: two files whose defendant\'s service failed, its card number in the simulated database, so that the address look-up can be tried', async () => {
    for (const { number, judge } of DEMO_FAILED_SERVICE_FILES.files) {
      const file = await sql<{ id: string; status: string; rapporteur: string | null }>(
        `SELECT f.id, f.status::text AS status, u.email AS rapporteur FROM "CaseFile" f LEFT JOIN "User" u ON u.id = f."rapporteurUserId" WHERE f."isDemo" AND f.number = $1`,
        [number],
      );
      expect(file, String(number)).toHaveLength(1);
      expect(file[0]).toMatchObject({ status: 'IN_NOTIFICATION', rapporteur: demoEmail(judge) });
      const defendant = await sql<{ facts: string[]; idNumber: string | null }>(`SELECT facts, "idNumber" FROM "CaseParty" WHERE "caseFileId" = $1 AND side = 'DEFENDANT'`, [file[0]!.id]);
      expect(defendant).toHaveLength(1);
      expect(defendant[0]!.facts, String(number)).toContain('SERVICE_FAILED');
      expect(defendant[0]!.facts, String(number)).not.toContain('ADDRESS_LOOKED_UP');
      const entry = await count(`SELECT count(*)::text AS n FROM "SimulatedRegistryEntry" WHERE registry = 'NATIONAL_ID' AND key = $1`, [defendant[0]!.idNumber ?? '']);
      expect(entry, 'an entry in the simulated database of the card').toBe(1);
    }
  });

  it('lot 7: «السيد جيم» carries the acceptance of his party; two litigants have verified nothing; the administration has its units, its staff attached and its files allocated, so that its litigation staff still sees them', async () => {
    const jim = await sql<{ at: Date | null; email: Date | null; phone: Date | null; party: Date | null }>(
      `SELECT u."eServiceAcceptedAt" AS at, u."emailVerifiedAt" AS email, u."phoneVerifiedAt" AS phone, min(p."eServiceAcceptedAt") AS party
         FROM "User" u JOIN "CaseParty" p ON p."litigantUserId" = u.id WHERE u.email = $1 GROUP BY u.id`,
      [demoEmail('litigant')],
    );
    expect(jim).toHaveLength(1);
    expect(jim[0]!.at).not.toBeNull();
    expect(jim[0]!.at?.getTime()).toBe(jim[0]!.party?.getTime());
    expect(jim[0]!.email?.getTime()).toBe(jim[0]!.at?.getTime());
    expect(jim[0]!.phone?.getTime()).toBe(jim[0]!.at?.getTime());
    for (const key of ['litigant.verifying', 'litigant.verifying.second']) {
      const row = await one<{ id: string; at: Date | null; email: Date | null; phone: Date | null }>(
        `SELECT id, "eServiceAcceptedAt" AS at, "emailVerifiedAt" AS email, "phoneVerifiedAt" AS phone FROM "User" WHERE email = $1`,
        [demoEmail(key)],
      );
      expect({ at: row.at, email: row.email, phone: row.phone }, key).toEqual({ at: null, email: null, phone: null });
      expect(await count(`SELECT count(*)::text AS n FROM "CaseParty" WHERE "litigantUserId" = $1 AND "personKind" = 'NATURAL' AND "eServiceAcceptedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "Representation" r WHERE r."partyId" = "CaseParty".id)`, [row.id]), key).toBe(1);
    }
    const units = await sql<{ name: string }>(`SELECT u.name FROM "OrganizationUnit" u JOIN "Organization" o ON o.id = u."organizationId" WHERE o.name = 'الإدارة العمومية النموذجية' ORDER BY u."createdAt"`);
    expect(units.map((u) => u.name)).toEqual(['المصلحة القانونية', 'المديرية الجهوية']);
    const staff = await one<{ unit: string | null }>(
      `SELECT u.name AS unit FROM "RoleAssignment" r JOIN "User" x ON x.id = r."userId" LEFT JOIN "OrganizationUnit" u ON u.id = r."organizationUnitId" WHERE x.email = $1`,
      [demoEmail('administration.litigation')],
    );
    expect(staff.unit).toBe('المصلحة القانونية');
    const allocated = await sql<{ number: number; unit: string }>(
      `SELECT f.number, u.name AS unit FROM "OrganizationCaseAllocation" a JOIN "CaseFile" f ON f.id = a."caseFileId" JOIN "OrganizationUnit" u ON u.id = a."unitId" ORDER BY f.number`,
    );
    expect(allocated).toEqual([
      { number: 1103, unit: 'المصلحة القانونية' },
      { number: 1150, unit: 'المصلحة القانونية' },
    ]);
  });

  it('row 21: running the seed again changes nothing', async () => {
    const before = {
      users: await users(),
      units: await count('SELECT count(*)::text AS n FROM "OrganizationUnit"'),
      allocations: await count('SELECT count(*)::text AS n FROM "OrganizationCaseAllocation"'),
      parties: await count('SELECT count(*)::text AS n FROM "CaseParty"'),
      roles: await count('SELECT count(*)::text AS n FROM "RoleAssignment"'),
      cases: await count('SELECT count(*)::text AS n FROM "CaseFile"'),
      notifications: await count('SELECT count(*)::text AS n FROM "Notification"'),
      delegations: await count('SELECT count(*)::text AS n FROM "CourtDelegation"'),
      ...(await lot4Counts()),
      courts: await sql('SELECT id, code, name, degree::text, specialty::text, "appealCourtId" FROM "Court" ORDER BY code'),
      courtEvents: await count(`SELECT count(*)::text AS n FROM "Event" WHERE action IN ('court.created', 'court.updated')`),
    };
    const result = await seed();
    expect(result.status, result.output.slice(-2000)).toBe(0);
    expect({
      users: await users(),
      units: await count('SELECT count(*)::text AS n FROM "OrganizationUnit"'),
      allocations: await count('SELECT count(*)::text AS n FROM "OrganizationCaseAllocation"'),
      parties: await count('SELECT count(*)::text AS n FROM "CaseParty"'),
      roles: await count('SELECT count(*)::text AS n FROM "RoleAssignment"'),
      cases: await count('SELECT count(*)::text AS n FROM "CaseFile"'),
      notifications: await count('SELECT count(*)::text AS n FROM "Notification"'),
      delegations: await count('SELECT count(*)::text AS n FROM "CourtDelegation"'),
      ...(await lot4Counts()),
      courts: await sql('SELECT id, code, name, degree::text, specialty::text, "appealCourtId" FROM "Court" ORDER BY code'),
      courtEvents: await count(`SELECT count(*)::text AS n FROM "Event" WHERE action IN ('court.created', 'court.updated')`),
    }).toEqual(before);
  }, 300_000);

  // Lot 5ب of Phase 5: the owner tries the sitting on the day he likes; its hearing cannot be opened on another day.
  it('lot 5ب: three ready files in a hearing of today, its composition fixed and unopened; missed, they are listed in the one of the next run', async () => {
    const sitting = () =>
      sql<{ number: number; status: string; hearingId: string; day: string; opened: boolean; compositions: number; served: number; defendants: number; open: number; rolled: boolean }>(
        `SELECT f.number, f.status::text AS status, h.id AS "hearingId", to_char(h."startsAt" AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM-DD') AS day, h."openedAt" IS NOT NULL AS opened,
                (SELECT count(*)::int FROM "HearingComposition" c WHERE c."hearingId" = h.id) AS compositions,
                (SELECT count(*)::int FROM "Envelope" e WHERE e."caseFileId" = f.id AND e."hearingId" = h.id AND e.purpose = 'SUMMONS' AND e.status = 'SERVED') AS served,
                (SELECT count(*)::int FROM "CaseParty" p WHERE p."caseFileId" = f.id AND p.side = 'DEFENDANT') AS defendants,
                (SELECT count(*)::int FROM "HearingListing" l WHERE l."caseFileId" = f.id AND l."hearingId" = h.id AND l.outcome IS NULL) AS open,
                (SELECT f.id = ANY(r."caseFileIds") FROM "HearingRoll" r WHERE r."hearingId" = h.id ORDER BY r.version DESC LIMIT 1) AS rolled
           FROM "CaseFile" f JOIN "Hearing" h ON h.id = f."nextHearingId" WHERE f."isDemo" AND f.number = ANY($1::int[]) ORDER BY f.number`,
        [SITTING_TODAY],
      );
    const ready = (rows: Awaited<ReturnType<typeof sitting>>) => {
      expect(rows.map((r) => r.number)).toEqual(SITTING_TODAY);
      expect(new Set(rows.map((r) => r.hearingId)).size, 'one hearing').toBe(1);
      for (const r of rows) expect(r).toMatchObject({ status: 'READY', day: moroccoCalendarDate(new Date()), opened: false, compositions: 1, served: r.defendants, open: 1, rolled: true });
    };
    const first = await sitting();
    ready(first);
    await sql(`UPDATE "Hearing" SET "startsAt" = "startsAt" - interval '3 days' WHERE id = $1`, [first[0]!.hearingId]);
    const again = await seed();
    expect(again.status, again.output.slice(-3000)).toBe(0);
    const second = await sitting();
    ready(second);
    expect(second[0]!.hearingId, 'another hearing').not.toBe(first[0]!.hearingId);
    expect(await count(`SELECT count(*)::text AS n FROM "HearingListing" WHERE "hearingId" = $1 AND outcome = 'MOVED'`, [first[0]!.hearingId]), 'the hearing left keeps the trace').toBe(3);
  }, 300_000);

  // Review of شطر 5ب, F3-R-07: a demo account the seed owns, disabled, its capacity withdrawn or its lawyer
  // suspended from the screen of «الحساب», is restored at the next run, one event per account, and only once.
  it('review of شطر 5ب (F3-R-07): restores a demo account disabled, a demo capacity withdrawn and a demo lawyer suspended, one event each', async () => {
    const clerk = await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [demoEmail('clerk.hearing')]);
    const lawyer = await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [demoEmail('lawyer.lifecycle')]);
    const president = await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [demoEmail('president.first-instance')]);
    await sql(`UPDATE "User" SET "disabledAt" = now(), "disabledReason" = 'END_OF_DUTIES' WHERE id = $1`, [clerk.id]);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now(), "revokedReason" = 'END_OF_DUTIES' WHERE "userId" = $1`, [president.id]);
    await sql(`UPDATE "RoleAssignment" SET "barStanding" = 'SUSPENDED', "barStandingSince" = now() WHERE "userId" = $1`, [lawyer.id]);
    const result = await seed();
    expect(result.status, result.output.slice(-3000)).toBe(0);
    expect(await one(`SELECT "disabledAt", "disabledReason" FROM "User" WHERE id = $1`, [clerk.id])).toEqual({ disabledAt: null, disabledReason: null });
    expect(await count(`SELECT count(*)::text AS n FROM "RoleAssignment" WHERE "userId" = $1 AND "revokedAt" IS NULL`, [president.id])).toBe(1);
    expect(await count(`SELECT count(*)::text AS n FROM "RoleAssignment" WHERE "userId" = $1 AND "barStanding" = 'PRACTISING'`, [lawyer.id])).toBe(1);
    const restored = await events('demo.account.restored');
    expect(restored.map((e) => e.details.userId).sort()).toEqual([clerk.id, lawyer.id, president.id].sort());
    const again = await seed();
    expect(again.status, again.output.slice(-2000)).toBe(0);
    expect(await events('demo.account.restored')).toHaveLength(3);
  }, 900_000);

  // IR-40: the six files of Phase 1 carried a name in "caseType" where the
  // table holds a code; a database seeded before the fix gets the codes at the
  // next run of the seed (the release step of the demo), in place, not reset.
  const caseTypes = () =>
    sql<{ id: string; kind: string; caseType: string | null; code: number; number: number; specialty: string }>(
      `SELECT f.id, f.kind::text AS kind, f."caseType", f.code, f.number, c.specialty::text AS specialty
         FROM "CaseFile" f JOIN "Court" c ON c.id = f."courtId" WHERE f."isDemo" ORDER BY f.id`,
    );

  it('IR-40: every seeded case file carries a code of the case-type table in force, of its court\'s specialty', async () => {
    const table = await one<{ content: { types: { code: string; specialty: string }[] } }>(
      `SELECT content FROM "RuleSet" WHERE kind = 'CASE_TYPES' AND "validTo" IS NULL`,
    );
    const rows = (await caseTypes()).filter((r) => r.caseType !== null);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const row of rows) {
      const type = table.content.types.find((t) => t.code === row.caseType);
      expect(type, `${row.id}: ${String(row.caseType)}`).toBeDefined();
      expect(type?.specialty, row.id).toBe(row.specialty);
      // The code inside the number follows the type, as at registration (decision 53; review of IR-40).
      expect(row.code, `${String(row.number)}: the code of its number`).toBe(Number(row.caseType));
    }
  }, 120_000);

  it('IR-40: a database seeded before the fix gets the codes in place at the next run, one event per file, and only once', async () => {
    const fixed = await caseTypes();
    // The names the seed wrote before the fix (apps/web/src/cli/seed-data/cases.ts at 33ad8db).
    const legacy = (r: { kind: string; caseType: string | null }) =>
      r.kind === 'APPEAL' ? 'APPEAL_COMMERCIAL' : r.caseType === '8202' ? 'COMMERCIAL_DAMAGES' : 'COMMERCIAL_PAYMENT';
    // And the code inside their number (apps/web/src/cli/seed-data/accounts.ts at 33ad8db): 8201 for
    // every file of the first instance, 8228 for the appeal, whatever the type (review of IR-40).
    const legacyCode = (r: { kind: string }) => (r.kind === 'APPEAL' ? 8228 : 8201);
    const old = fixed.filter((r) => r.caseType !== null);
    for (const r of old) await sql(`UPDATE "CaseFile" SET "caseType" = $2, code = $3 WHERE id = $1`, [r.id, legacy(r), legacyCode(r)]);
    const before = (await events('demo.case.type.recoded')).length;

    const result = await seed();
    expect(result.status, result.output.slice(-2000)).toBe(0);
    expect(await caseTypes(), 'every file has its type and the code of its number back, and no twin').toEqual(fixed);
    const recoded = (await events('demo.case.type.recoded')).slice(before);
    expect(recoded.map((e) => e.details).sort((a, b) => (String(a.caseFileId) < String(b.caseFileId) ? -1 : 1))).toEqual(
      old.map((r) => ({ caseFileId: r.id, fromType: legacy(r), toType: r.caseType, fromCode: legacyCode(r), toCode: r.code })),
    );

    const again = await seed();
    expect(again.status, again.output.slice(-2000)).toBe(0);
    expect((await events('demo.case.type.recoded')).length, 'nothing left to recode').toBe(before + old.length);
    expect(await caseTypes()).toEqual(fixed);

    // A database seeded after the type was recoded but before its number's code was: the code alone, in place.
    const damages = old.find((r) => r.caseType === '8202');
    expect(damages, 'the file of the damages claim').toBeDefined();
    await sql(`UPDATE "CaseFile" SET code = 8201 WHERE id = $1`, [damages!.id]);
    const third = await seed();
    expect(third.status, third.output.slice(-2000)).toBe(0);
    expect(await caseTypes()).toEqual(fixed);
    expect((await events('demo.case.type.recoded')).slice(before + old.length).map((e) => e.details)).toEqual([
      { caseFileId: damages!.id, fromType: '8202', toType: '8202', fromCode: 8201, toCode: 8202 },
    ]);
  }, 900_000);

  it('row 21: --reset without the name of the database, or with another name, is refused', async () => {
    const before = await users();
    const head = (await events()).at(-1)?.hash;
    for (const args of [['--reset'], ['--reset', '--confirm=mahkama_prod'], ['--reset', '--confirm=']]) {
      const result = await seed(args);
      expect(result.status, args.join(' ')).not.toBe(0);
    }
    expect(await users()).toBe(before);
    expect((await events()).at(-1)?.hash).toBe(head);
  }, 300_000);

  it('row 21: --reset with the name of the database recreates the data and carries the old chain head into the first event', async () => {
    const old = (await events()).at(-1);
    expect(old).toBeDefined();
    const name = databaseName(requireEnv('MIGRATION_DATABASE_URL'));
    const result = await seed(['--reset', `--confirm=${name}`]);
    expect(result.status, result.output.slice(-3000)).toBe(0);
    expect(result.output, 'the old chain head is printed').toContain(old?.hash ?? '?');
    const first = (await events())[0];
    expect(first?.seq).toBe(1);
    expect(first?.action).toBe('demo.data.reset');
    expect(first?.details).toEqual({ previousHeadSeq: old?.seq, previousHeadHash: old?.hash });
    expect(await stamp()).toBe('demo');
    expect(await users()).toBe(new Set(DEMO_ACCOUNTS.map((a) => a.email)).size);
  }, 300_000);
});
