// Decision 134 (written before the code): the release loads the judicial map
// (rules/judicial-map.json) into the Court table, in production as in the demo
// (dist-server/load-courts.mjs, after load-rules):
//   - every court of the version in force exists once, by its code, with its name,
//     degree and specialty, and its first-instance courts point at their appeal court;
//     each court created is recorded (court.created);
//   - a court already there under a code of the map keeps its row (its panels, staff,
//     files, sequences, delegations) and takes the name, the specialty and the appeal
//     court of the map, with one event (court.updated): so the three model courts of the
//     published demo are renamed in place;
//   - a second run changes nothing and records nothing;
//   - a court whose degree differs from the map's stops the release, and nothing is
//     written; so does a release without a map in force;
//   - the filing screen offers the first-instance courts grouped by category and sorted
//     by name, and a lawyer files at a real court that has no staff: the file is numbered
//     and registered there.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { courtCategory } from '@mahkama/core';
import { DEMO_REGISTER_ENTRIES } from '@/cli/seed-data/filings';
import { judicialMapInForce } from '@/server/courts/judicial-map';
import { login } from '../helpers/auth';
import { runBundled, type ProcessResult } from '../helpers/cli';
import { count, events, one, sql } from '../helpers/db';
import { createCaseFile, createUser } from '../helpers/factories';
import { filedBy, getDraft, giveSigningSecret, prepareDraft, signAndPay, updateDraft, attestAll } from '../helpers/filings';
import { closeAppDb, resetDatabase, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

const map = judicialMapInForce(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date()))!;
const entry = (code: string) => map.courts.find((c) => c.code === code)!;

async function loadCourts(): Promise<ProcessResult> {
  await closeAppDb();
  return runBundled('load-courts');
}

const courtRows = () =>
  sql<{ id: string; code: string; name: string; degree: string; specialty: string; appealCode: string | null }>(
    `SELECT c.id, c.code, c.name, c.degree::text AS degree, c.specialty::text AS specialty, a.code AS "appealCode"
       FROM "Court" c LEFT JOIN "Court" a ON a.id = c."appealCourtId" ORDER BY c.code`,
  );
const courtEvents = async () => [...(await events('court.created')), ...(await events('court.updated'))];

/** The three model courts as the published demo holds them, with a panel, a member of staff and a file each. */
async function publishedModelCourts(): Promise<Record<string, { id: string; panelId: string; userId: string; fileId: string }>> {
  const old = {
    'demo-fi-commercial': { name: 'المحكمة الابتدائية التجارية النموذجية', degree: 'FIRST_INSTANCE', specialty: 'COMMERCIAL' },
    'demo-ap-commercial': { name: 'محكمة الاستئناف التجارية النموذجية', degree: 'APPEAL', specialty: 'COMMERCIAL' },
    'demo-fi-general': { name: 'المحكمة الابتدائية النموذجية', degree: 'FIRST_INSTANCE', specialty: 'GENERAL' },
  } as const;
  const rows: Record<string, { id: string; panelId: string; userId: string; fileId: string }> = {};
  for (const [code, court] of Object.entries(old)) {
    const id = randomUUID();
    await sql(`INSERT INTO "Court" (id, code, name, degree, specialty) VALUES ($1, $2, $3, $4::"CourtDegree", $5::"CourtSpecialty")`, [id, code, court.name, court.degree, court.specialty]);
    const panelId = randomUUID();
    await sql(`INSERT INTO "Panel" (id, "courtId", name, kind) VALUES ($1, $2, 'هيئة', 'COLLEGIAL')`, [panelId, id]);
    const user = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: id }], label: `staff-${code}` });
    const file = await createCaseFile({ courtId: id });
    rows[code] = { id, panelId, userId: user.id, fileId: file.id };
  }
  await sql(`UPDATE "Court" SET "appealCourtId" = $2 WHERE id = $1`, [rows['demo-fi-commercial']!.id, rows['demo-ap-commercial']!.id]);
  return rows;
}

describe('the release loads the judicial map into the courts (decision 134)', () => {
  it('creates every court of the map once, each first-instance court pointing at its appeal court, one event per court', async () => {
    await resetDatabase();
    loadRuleTables();
    const result = await loadCourts();
    expect(result.status, result.output.slice(-2000)).toBe(0);
    const rows = await courtRows();
    expect(rows).toHaveLength(map.courts.length);
    for (const court of map.courts) {
      const row = rows.find((r) => r.code === court.code);
      expect(row, court.code).toBeDefined();
      expect({ name: row?.name, degree: row?.degree, specialty: row?.specialty, appealCode: row?.appealCode }, court.code).toEqual({
        name: court.name,
        degree: court.degree,
        specialty: court.specialty,
        appealCode: court.appealCourtCode,
      });
    }
    const created = await events('court.created');
    expect(created).toHaveLength(map.courts.length);
    expect(new Set(created.map((e) => e.details.courtId))).toEqual(new Set(rows.map((r) => r.id)));
    expect(JSON.stringify(created), 'no court name in the event log').not.toContain(entry('fi-rabat').name);
    expect(await events('court.updated')).toEqual([]);
  }, 120_000);

  it('a second run changes nothing and records nothing', async () => {
    const before = { rows: await courtRows(), events: await count('SELECT count(*)::text AS n FROM "Event"') };
    const result = await loadCourts();
    expect(result.status, result.output.slice(-2000)).toBe(0);
    expect({ rows: await courtRows(), events: await count('SELECT count(*)::text AS n FROM "Event"') }).toEqual(before);
  }, 120_000);

  it('renames the three model courts of the published demo in place: the same rows, their staff, panels and files, one event each, no twin', async () => {
    await resetDatabase();
    loadRuleTables();
    const published = await publishedModelCourts();
    const result = await loadCourts();
    expect(result.status, result.output.slice(-2000)).toBe(0);

    for (const [code, ids] of Object.entries(published)) {
      expect(await count(`SELECT count(*)::text AS n FROM "Court" WHERE code = $1`, [code]), code).toBe(1);
      expect(await count(`SELECT count(*)::text AS n FROM "Court" WHERE name = $1`, [entry(code).name]), code).toBe(1);
      const row = await one<{ id: string; name: string; appealCode: string | null }>(
        `SELECT c.id, c.name, a.code AS "appealCode" FROM "Court" c LEFT JOIN "Court" a ON a.id = c."appealCourtId" WHERE c.code = $1`,
        [code],
      );
      expect(row, code).toEqual({ id: ids.id, name: entry(code).name, appealCode: entry(code).appealCourtCode });
      expect(await count(`SELECT count(*)::text AS n FROM "Panel" WHERE id = $1 AND "courtId" = $2`, [ids.panelId, ids.id]), `${code}: its panel`).toBe(1);
      expect(await count(`SELECT count(*)::text AS n FROM "RoleAssignment" WHERE "userId" = $1 AND "courtId" = $2`, [ids.userId, ids.id]), `${code}: its staff`).toBe(1);
      expect(await count(`SELECT count(*)::text AS n FROM "CaseFile" WHERE id = $1 AND "courtId" = $2`, [ids.fileId, ids.id]), `${code}: its file`).toBe(1);
    }
    expect(await count('SELECT count(*)::text AS n FROM "Court"')).toBe(map.courts.length);

    const updated = await events('court.updated');
    expect(updated.map((e) => e.details.courtId).sort()).toEqual(Object.values(published).map((p) => p.id).sort());
    for (const event of updated) {
      expect(event.details.fromNameSha256, 'the old and new names, as hashes').toMatch(/^[0-9a-f]{64}$/);
      expect(event.details.toNameSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(event.details.fromNameSha256).not.toBe(event.details.toNameSha256);
    }
    // the general court had no appeal court: it gets the general court of appeal of Casablanca, in the same event
    const general = updated.find((e) => e.details.courtId === published['demo-fi-general']!.id);
    expect(general?.details.fromAppealCourtId).toBeNull();
    expect(general?.details.toAppealCourtId).toBe((await one<{ id: string }>(`SELECT id FROM "Court" WHERE code = 'ap-casablanca'`)).id);
    expect(await events('court.created')).toHaveLength(map.courts.length - 3);

    const again = await loadCourts();
    expect(again.status, again.output.slice(-2000)).toBe(0);
    expect(await events('court.updated'), 'nothing left to rename').toHaveLength(3);
  }, 120_000);

  it('refuses a court of the map whose degree differs in the database, and writes nothing', async () => {
    await resetDatabase();
    loadRuleTables();
    await sql(`INSERT INTO "Court" (id, code, name, degree) VALUES ($1, 'ap-rabat', 'محكمة', 'FIRST_INSTANCE')`, [randomUUID()]);
    const result = await loadCourts();
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('COURT_DEGREE_CHANGED');
    expect(await count('SELECT count(*)::text AS n FROM "Court"')).toBe(1);
    expect(await courtEvents()).toEqual([]);
  }, 120_000);

  // Review of the court list (F3-R-11), written before the fix: a name of the map held by a row under another
  // code would leave two courts of the same name in the selects; the release stops and writes nothing.
  it('refuses a name of the map already held under another code, and writes nothing', async () => {
    await resetDatabase();
    loadRuleTables();
    await sql(`INSERT INTO "Court" (id, code, name, degree) VALUES ($1, 'fi-rabat-old', $2, 'FIRST_INSTANCE')`, [randomUUID(), entry('fi-rabat').name]);
    const result = await loadCourts();
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('COURT_NAME_TAKEN');
    expect(result.output, 'no court name in the refusal').not.toContain(entry('fi-rabat').name);
    expect(await count('SELECT count(*)::text AS n FROM "Court"')).toBe(1);
    expect(await courtEvents()).toEqual([]);
  }, 120_000);
});

describe('the filing screen and the courts of the map (decision 134)', () => {
  let secret = '';
  let lawyer: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    await resetDatabase();
    loadRuleTables();
    const result = await loadCourts();
    expect(result.status, result.output.slice(-2000)).toBe(0);
    for (const e of DEMO_REGISTER_ENTRIES) {
      await sql(
        `INSERT INTO "SimulatedRegistryEntry" (id, registry, key, data) VALUES (gen_random_uuid(), 'COMMERCIAL_REGISTER', $1, $2::jsonb) ON CONFLICT (registry, key) DO NOTHING`,
        [e.key, JSON.stringify(e.data)],
      );
    }
    lawyer = await createUser({ roles: ['LAWYER'], label: 'map-lawyer' });
    secret = await giveSigningSecret(lawyer.id);
  }, 180_000);

  it('offers every first-instance court of the map, grouped by category in the order of art. 1 of law 38.15, each group sorted by name, and no appeal court', async () => {
    const client = await login(lawyer);
    const created = await client.post<{ draftId: string }>('/api/v1/filings', {});
    expect(created.status).toBe(200);
    const view = await getDraft(client, created.data!.draftId);
    const offered = view.courts.filter((c) => map.courts.some((m) => m.name === c.name));
    const firstInstance = map.courts.filter((c) => c.degree === 'FIRST_INSTANCE');
    expect(offered).toHaveLength(firstInstance.length);
    for (const court of offered) {
      const m = map.courts.find((x) => x.name === court.name)!;
      expect(court.category, court.name).toBe(courtCategory(m.degree, m.specialty));
    }
    const order = ['FIRST_INSTANCE', 'FIRST_INSTANCE_COMMERCIAL', 'FIRST_INSTANCE_ADMINISTRATIVE'];
    const categories = offered.map((c) => c.category);
    expect([...new Set(categories)]).toEqual(order);
    expect(categories, 'each category in one block').toEqual([...categories].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    const collator = new Intl.Collator('ar');
    for (const category of order) {
      const names = offered.filter((c) => c.category === category).map((c) => c.name);
      expect(names, category).toEqual([...names].sort(collator.compare));
    }
  });

  it('lets a lawyer file at a real court that has no staff: the file is numbered and registered there', async () => {
    const court = await one<{ id: string }>(`SELECT id FROM "Court" WHERE code = 'fi-com-rabat'`);
    expect(await count(`SELECT count(*)::text AS n FROM "RoleAssignment" WHERE "courtId" = $1`, [court.id]), 'nobody works at it').toBe(0);
    const client = await login(lawyer);
    const draftId = await prepareDraft(client);
    expect((await updateDraft(client, draftId, { courtId: court.id })).status).toBe(200);
    await attestAll(client, draftId);
    const filed = await filedBy(await signAndPay(client, draftId, secret), draftId);
    expect(filed.number).toBeGreaterThan(0);
    const file = await one<{ courtId: string; status: string; number: number }>(`SELECT "courtId", status::text AS status, number FROM "CaseFile" WHERE id = $1`, [filed.caseFileId]);
    expect(file).toEqual({ courtId: court.id, status: 'REGISTERED', number: filed.number });
  }, 120_000);
});

// F3-10 (review of the courts list, F3-R-14), written before the code: the loading function takes the versions as a
// parameter, so that its two refusals are tried: a file with a problem, and no version in force. Nothing is written.
describe('the two refusals of the loading itself (F3-10)', () => {
  it('a map with a problem, or no version in force on the day: refused by its code, no court and no event written', async () => {
    const { loadJudicialMap, JudicialMapRefused } = await import('@/server/courts/load');
    const before = { courts: await courtRows(), events: await courtEvents() };
    const owner = process.env.MIGRATION_DATABASE_URL!;
    const invalid = [{ version: 'broken' }];
    await expect(loadJudicialMap(owner, invalid)).rejects.toMatchObject({ code: 'JUDICIAL_MAP_INVALID' });
    const future = { ...map, version: `${map.version}-future`, validFrom: '2999-01-01', validTo: null };
    await expect(loadJudicialMap(owner, [future])).rejects.toMatchObject({ code: 'NO_JUDICIAL_MAP_IN_FORCE' });
    await expect(loadJudicialMap(owner, [])).rejects.toBeInstanceOf(JudicialMapRefused);
    expect({ courts: await courtRows(), events: await courtEvents() }).toEqual(before);
  });
});
