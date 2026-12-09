// Phase 3, lot 4هـ, written before the code: «تعيين الجلسة» (case.hearing.set, arts. 81, 88 and 89),
// the roll of each hearing (art. 90) and «جدول الجلسة» (plan of lot 4, decisions 3 and 4; IR-46,
// IR-51; memo rows 10, 20, 26, 28, 29, 42 and 43).
//   - the rapporteur of the file alone sets the hearing, in the statuses of the core's table, no
//     signature; he chooses one of the panel's scheduled hearings («جدول جلسات الهيئة»: a hearing of
//     the file's court and panel, not held, in the future); another panel's, another court's, a past
//     or a held hearing is refused, and nothing is written;
//   - a hearing earlier than the proposal (the time to appear of art. 88/89 as if served today) is
//     allowed, with a warning returned to the interface (decision 55);
//   - the act sets the file's next hearing (HEARING_SET is derived from it, never stored) and lists
//     the file in the hearing; set again, it moves the file (IR-46): the previous listing stays, with
//     the outcome recording the move, and nothing is erased;
//   - after the act, the applier runs the automatic transition auto.hearing.roll, and verifies it as
//     it verifies an act: it records a new version of the roll of each hearing the act changed (the
//     ordered list of its files and its sha256), and tells the prosecution of the court (decision 61:
//     information, not legal service) — no one else; a transition whose effect does not hold rolls the
//     whole act back; it runs after its declared act only;
//   - «جدول الجلسة» is read by the court's side of the court and its prosecution, never by counsel,
//     a party, the bailiff, nor the prosecution of another court (memo row 43).
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { formatCaseNumber, type UserSubject } from '@mahkama/core';
import { actExecutors, DeclaredEffectError, type ActContext, type TransitionExecutor } from '@/server/cases/effects';
import { restoreOpenListings } from '@/server/cases/hearing-roll';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { eventTransaction, type EventActor } from '@/server/events/append';
import { hearingsOn } from '@/server/public/service';
import { forgetRuleCache } from '@/server/rules/store';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type TestUser } from '../helpers/factories';
import { describeResponse, type Client } from '../helpers/http';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const CASE_PAGE = () => import('@/app/(app)/cases/[caseId]/page');
const ROLL_PAGE = () => import('@/app/(app)/court/hearing-roll/page');

useFreshDatabase();

const ACT = 'case.hearing.set';
const path = (fileId: string) => `/api/v1/cases/${fileId}/actions/${ACT}`;

let scenario: CaseScenario;
let otherPanel: string;
let otherCourtId: string;
let otherCourtPanel: string;
let otherProsecutor: TestUser;
let disabledProsecutor: TestUser;
let revokedProsecutor: TestUser;
let notificationClerk: TestUser;
let litigant: TestUser;

/** One session per user for the whole file: logging in at every request would lock the account. */
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: row.panelId,
    organizationId: row.organizationId,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}
const actorOf = (user: TestUser, role: string): EventActor => ({ userId: user.id, roleAssignmentId: user.roleAssignmentId, role, viaDemoSwitch: false });

/** A hearing of a panel, `days` from now (negative: past), held or not. */
async function hearing(panelId: string, days: number, options: { courtId?: string; held?: boolean; room?: string } = {}): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", "heldAt")
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5), CASE WHEN $6 THEN now() ELSE NULL END)`,
    [id, options.courtId ?? scenario.courtId, panelId, options.room ?? 'القاعة 2', days, options.held ?? false],
  );
  return id;
}

/** A file of the rapporteur, on the scenario's panel, with a plaintiff and a defendant domiciled within the district. */
async function freshFile(status = 'RAPPORTEUR_ASSIGNED', panelId = scenario.panelId, options: { readonly noAddress?: boolean } = {}): Promise<string> {
  const f = await createCaseFile({ courtId: scenario.courtId, status });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`,
    [f.id, panelId, scenario.users.rapporteur.id],
  );
  for (const [side, name, position] of [
    ['PLAINTIFF', 'شركة دال للتجارة', 1],
    ['DEFENDANT', 'شركة هاء للخدمات', 2],
  ] as const) {
    const partyId = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, $3, 'LEGAL', $4, $5)`, [partyId, f.id, side, name, position]);
    // An address with no place at all is common: the place is then unknown, and the longest limit governs.
    if (options.noAddress === true && side === 'DEFENDANT') continue;
    await sql(
      `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, 'REGISTERED_OFFICE', 'عنوان مفترض', 'DECLARED', 'casablanca', true, now())`,
      [randomUUID(), partyId],
    );
  }
  return f.id;
}

/** Everything the act and its transition write, to check that a refusal or a rollback wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    file: await one<{ status: string; nextHearingId: string | null; facts: string[] }>(`SELECT status::text AS status, "nextHearingId", facts FROM "CaseFile" WHERE id = $1`, [fileId]),
    listings: await sql(`SELECT id, "hearingId", outcome, "movedToHearingId" FROM "HearingListing" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    rolls: await count(`SELECT count(*) FROM "HearingRoll" WHERE $1 = ANY("caseFileIds") OR "causeCaseFileId" = $1`, [fileId]),
    set: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action IN ('case.hearing.set', 'case.transition.automatic', 'case.hearing.roll.recorded')`, [fileId]),
    // No roll told to anyone (the notices carry no file: counted all).
    notices: await count(`SELECT count(*) FROM "Notification" WHERE "templateKey" = 'notifications.hearing.roll'`),
  };
}

interface RollRow {
  id: string;
  hearingId: string;
  version: number;
  caseFileIds: string[];
  sha256: string;
  causeCaseFileId: string;
}
const rollsOf = (hearingId: string) =>
  sql<RollRow>(`SELECT id, "hearingId", version, "caseFileIds", sha256, "causeCaseFileId" FROM "HearingRoll" WHERE "hearingId" = $1 ORDER BY version`, [hearingId]);

/** The fingerprint of a roll version: the sha256 of its hearing, version and ordered files, as canonical JSON. */
const rollSha = (roll: Pick<RollRow, 'hearingId' | 'version' | 'caseFileIds'>) =>
  createHash('sha256').update(JSON.stringify({ hearingId: roll.hearingId, version: roll.version, caseFileIds: roll.caseFileIds })).digest('hex');

const rollNotices = (userId: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.hearing.roll'`, [userId]);

const rendered = (outcome: PageOutcome) => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  otherPanel = await createPanel(scenario.courtId);
  const otherCourt = await createCourt();
  otherCourtId = otherCourt.id;
  otherCourtPanel = await createPanel(otherCourt.id);
  otherProsecutor = await createUser({ roles: [{ role: 'PUBLIC_PROSECUTOR', courtId: otherCourt.id }], label: 'prosecutor-other-court' });
  disabledProsecutor = await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor-disabled', disabled: true });
  revokedProsecutor = await createUser({ roles: [{ role: 'PUBLIC_PROSECUTOR', revoked: true }], label: 'prosecutor-revoked' });
  notificationClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
});

describe('who sets the hearing (memo row 10)', () => {
  it('is refused to another rapporteur, the panel, the registry, the hearing clerk, counsel, the bailiff and the prosecution, and the refusal is logged', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 30);
    const before = await trace(fileId);
    const { users } = scenario;
    for (const user of [users.otherRapporteur, users.panelPresident, users.registrationClerk, users.hearingClerk, users.plaintiffLawyer, users.bailiff, users.prosecutor, notificationClerk]) {
      const { result: res, events: written } = await capturingEvents(async () => (await as(user)).post(path(fileId), { hearingId }));
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused in a status the table does not list', async () => {
    const hearingId = await hearing(scenario.panelId, 30);
    for (const status of ['REGISTERED', 'READY', 'IN_DELIBERATION', 'JUDGMENT_ISSUED']) {
      const fileId = await freshFile(status);
      const before = await trace(fileId);
      const res = await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId });
      expect([403, 404, 409], `${status}: ${describeResponse(res)}`).toContain(res.status);
      expect(await trace(fileId), status).toEqual(before);
    }
  });
});

describe('the hearing chosen: one of «جدول جلسات الهيئة» (memo row 42)', () => {
  it('is refused for a hearing of another panel, of another court, past, held, or unknown, and nothing is written', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const refused = {
      'another panel': await hearing(otherPanel, 30),
      'another court': await hearing(otherCourtPanel, 30, { courtId: otherCourtId }),
      past: await hearing(scenario.panelId, -2),
      held: await hearing(scenario.panelId, 10, { held: true }),
      unknown: randomUUID(),
    };
    for (const [name, hearingId] of Object.entries(refused)) {
      const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId }));
      expect({ status: res.status, code: res.code }, `${name}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'HEARING_NOT_AVAILABLE' });
      expect(written.some((e) => e.action === 'case.action.refused' && e.details.reason === 'HEARING_NOT_AVAILABLE'), name).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused without a hearing, with a malformed one, or with an unknown field', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 30);
    const before = await trace(fileId);
    for (const body of [{}, { hearingId: 'not-a-uuid' }, { hearingId: null }, { hearingId, secret: 'x' }, { hearingId, earlierThanProposal: false }]) {
      const res = await (await as(scenario.users.rapporteur)).post(path(fileId), body);
      expect({ status: res.status, code: res.code }, `${JSON.stringify(body)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused for the hearing already set: there is nothing to move', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 30);
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    const before = await trace(fileId);
    const res = await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'SAME_HEARING' });
    expect(await trace(fileId)).toEqual(before);
  });
});

describe('setting the hearing', () => {
  it('sets the next hearing of the file and lists it in the hearing; HEARING_SET is derived from it, never stored', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 30, { room: 'القاعة 7' });
    const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect(res.data).toMatchObject({ hearingId, earlierThanProposal: false });
    const file = await one<{ status: string; nextHearingId: string; facts: string[] }>(`SELECT status::text AS status, "nextHearingId", facts FROM "CaseFile" WHERE id = $1`, [fileId]);
    expect(file).toEqual({ status: 'RAPPORTEUR_ASSIGNED', nextHearingId: hearingId, facts: [] });
    const snapshot = await caseSnapshot(fileId, clock.now());
    expect(snapshot?.facts).toContain('HEARING_SET');
    const listings = await sql<{ id: string; hearingId: string; outcome: string | null; listedByUserId: string; listedAt: Date | null }>(
      `SELECT id, "hearingId", outcome, "listedByUserId", "listedAt" FROM "HearingListing" WHERE "caseFileId" = $1`,
      [fileId],
    );
    expect(listings).toEqual([expect.objectContaining({ hearingId, outcome: null, listedByUserId: scenario.users.rapporteur.id })]);
    expect(listings[0]?.listedAt).toBeInstanceOf(Date);
    const set = written.find((e) => e.action === 'case.hearing.set');
    expect(set?.details).toMatchObject({ caseFileId: fileId, hearingId, listingId: listings[0]?.id, previousHearingId: null, movedListingId: null, earlierThanProposal: false });
    // The act's basis, from the core's table.
    expect(set?.legalBasis).toMatchObject({ kind: 'LAW', articles: [81, 88, 89] });
  });

  it('allows a hearing earlier than the proposal, and returns the warning (decision 55)', async () => {
    const fileId = await freshFile();
    const early = await hearing(scenario.panelId, 2);
    const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: early }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect(res.data).toMatchObject({ hearingId: early, earlierThanProposal: true });
    expect(written.find((e) => e.action === 'case.hearing.set')?.details).toMatchObject({ earlierThanProposal: true });
  });

  it('moves the file once in notification or preparation: the previous listing stays with the move recorded, nothing is erased (IR-46)', async () => {
    for (const status of ['IN_NOTIFICATION', 'IN_PREPARATION']) {
      const fileId = await freshFile();
      const first = await hearing(scenario.panelId, 20);
      const second = await hearing(scenario.panelId, 40);
      expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: first })).status).toBe(200);
      await sql(`UPDATE "CaseFile" SET status = $2::"CaseStatus" WHERE id = $1`, [fileId, status]);
      const firstListing = await one<{ id: string }>(`SELECT id FROM "HearingListing" WHERE "caseFileId" = $1`, [fileId]);

      const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: second }));
      expect(res.status, `${status}: ${describeResponse(res)}`).toBe(200);
      const listings = await sql<{ id: string; hearingId: string; outcome: string | null; movedToHearingId: string | null; outcomeAt: Date | null }>(
        `SELECT id, "hearingId", outcome, "movedToHearingId", "outcomeAt" FROM "HearingListing" WHERE "caseFileId" = $1 ORDER BY "listedAt"`,
        [fileId],
      );
      expect(listings.map((l) => ({ hearingId: l.hearingId, outcome: l.outcome, movedToHearingId: l.movedToHearingId })), status).toEqual([
        { hearingId: first, outcome: 'MOVED', movedToHearingId: second },
        { hearingId: second, outcome: null, movedToHearingId: null },
      ]);
      expect(listings[0]?.id).toBe(firstListing.id);
      expect(listings[0]?.outcomeAt).toBeInstanceOf(Date);
      expect((await one<{ nextHearingId: string; status: string }>(`SELECT "nextHearingId", status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId]))).toEqual({ nextHearingId: second, status });
      expect(written.find((e) => e.action === 'case.hearing.set')?.details).toMatchObject({ hearingId: second, previousHearingId: first, movedListingId: firstListing.id });
      // Both rolls are new versions: the first hearing without the file, the second with it.
      expect((await rollsOf(first)).map((r) => r.caseFileIds)).toEqual([[fileId], []]);
      expect((await rollsOf(second)).map((r) => r.caseFileIds)).toEqual([[fileId]]);

      // Back to the first hearing: a new listing there; the two before it stay as they were.
      expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: first })).status).toBe(200);
      const after = await sql<{ hearingId: string; outcome: string | null }>(`SELECT "hearingId", outcome FROM "HearingListing" WHERE "caseFileId" = $1 ORDER BY "listedAt"`, [fileId]);
      expect(after, status).toEqual([
        { hearingId: first, outcome: 'MOVED' },
        { hearingId: second, outcome: 'MOVED' },
        { hearingId: first, outcome: null },
      ]);
    }
  });

  it('keeps at most one open listing per file in the database', async () => {
    const fileId = await freshFile();
    const a = await hearing(scenario.panelId, 20);
    const b = await hearing(scenario.panelId, 25);
    // The file named in the hearing first: the database keeps the next hearing the open listing's (review of lot 4هـ, C-2).
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [fileId, a]);
    await sql(`INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), a, fileId]);
    await expect(sql(`INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), b, fileId])).rejects.toThrow(/HearingListing_open_per_case_key/);
    // A move names where the file went.
    await expect(sql(`UPDATE "HearingListing" SET outcome = 'MOVED', "outcomeAt" = now() WHERE "caseFileId" = $1`, [fileId])).rejects.toThrow(/HearingListing_moved_check/);
  });
});

describe('the roll of each hearing (art. 90, plan decision 4, IR-51)', () => {
  it('is recorded after the act by the automatic transition: a new version with the ordered list of files and its sha256; no actor', async () => {
    const hearingId = await hearing(scenario.panelId, 33);
    const fileA = await freshFile();
    const fileB = await freshFile();
    const { events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileA), { hearingId }));
    expect((await (await as(scenario.users.rapporteur)).post(path(fileB), { hearingId })).status).toBe(200);
    const rolls = await rollsOf(hearingId);
    expect(rolls.map((r) => ({ version: r.version, caseFileIds: r.caseFileIds, cause: r.causeCaseFileId }))).toEqual([
      { version: 1, caseFileIds: [fileA], cause: fileA },
      { version: 2, caseFileIds: [fileA, fileB], cause: fileB },
    ]);
    for (const roll of rolls) expect(roll.sha256).toBe(rollSha(roll));
    const automatic = written.find((e) => e.action === 'case.transition.automatic');
    expect(automatic?.details).toEqual({ caseFileId: fileA, transition: 'auto.hearing.roll', after: ACT });
    expect(automatic?.actorUserId ?? null).toBeNull();
    expect(automatic?.legalBasis).toMatchObject({ kind: 'LAW', articles: [90] });
    const recorded = written.find((e) => e.action === 'case.hearing.roll.recorded');
    expect(recorded?.details).toEqual({ caseFileId: fileA, hearingId, rollId: rolls[0]?.id, version: 1, files: 1, sha256: rolls[0]?.sha256 });
    // The order of the events: the act, then the transition, then its roll.
    const order = written.map((e) => e.action).filter((a) => ['case.hearing.set', 'case.transition.automatic', 'case.hearing.roll.recorded'].includes(a));
    expect(order).toEqual(['case.hearing.set', 'case.transition.automatic', 'case.hearing.roll.recorded']);
  });

  it('tells the prosecution of the file\'s court alone: not another court\'s, not a disabled account, not a revoked role, not counsel, not the rapporteur (memo rows 28 and 43)', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 34);
    const { users } = scenario;
    const watched = [users.prosecutor, otherProsecutor, disabledProsecutor, revokedProsecutor, users.plaintiffLawyer, users.defenseLawyer, users.rapporteur, users.hearingClerk];
    const before = new Map(await Promise.all(watched.map(async (u) => [u.id, await rollNotices(u.id)] as const)));
    expect((await (await as(users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    for (const user of watched) {
      const expected = user.id === users.prosecutor.id ? 1 : 0;
      expect((await rollNotices(user.id)) - (before.get(user.id) ?? 0), user.email).toBe(expected);
    }
    const notice = await one<{ kind: string; targetPath: string | null; caseFileId: string | null }>(
      `SELECT kind::text AS kind, "targetPath", "caseFileId" FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.hearing.roll' ORDER BY "createdAt" DESC LIMIT 1`,
      [users.prosecutor.id],
    );
    // Information, not legal service (decision 61), pointing at the roll, not at a file it may not open.
    expect(notice).toEqual({ kind: 'INFORMATION', targetPath: '/court/hearing-roll', caseFileId: null });
  });

  it('is written once, never changed nor deleted by the runtime role; a listing is never deleted', async () => {
    await expect(runtime().query(`UPDATE "HearingRoll" SET version = version + 1`)).rejects.toThrow(/permission denied/);
    await expect(runtime().query(`DELETE FROM "HearingRoll"`)).rejects.toThrow(/permission denied/);
    await expect(runtime().query(`DELETE FROM "HearingListing"`)).rejects.toThrow(/permission denied/);
  });
});

describe('the automatic transitions are applied by the applier, as an act (plan of lot 4, 4هـ)', () => {
  /** An act that sets the hearing as the real one does, without its checks: what the registry is tested with. */
  const setting = (hearingId: string) => ({
    input: 'json' as const,
    prepare: () => Promise.resolve({ ok: true as const, value: null }),
    async run(context: ActContext<null>) {
      await context.tx.caseFile.update({ where: { id: context.caseFileId }, data: { nextHearingId: hearingId } });
      await context.tx.hearingListing.create({ data: { id: randomUUID(), hearingId, caseFileId: context.caseFileId, listedAt: context.now, listedByUserId: context.subject.userId } });
      return { data: {} };
    },
  });

  async function execute(registry: ReturnType<typeof actExecutors>, code: string, fileId: string, user: TestUser, role: string) {
    const subject = await subjectOf(user);
    return eventTransaction(async (tx) => {
      const now = clock.now();
      const snapshot = await caseSnapshot(fileId, now, { db: tx });
      if (!snapshot) throw new Error('no snapshot');
      return registry.execute(code, { tx, caseFileId: fileId, snapshot, subject, actor: actorOf(user, role), now, value: null });
    });
  }

  it('rolls the whole act back when the transition\'s declared effect does not hold: no roll recorded', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 35);
    const silent: TransitionExecutor = { run: () => Promise.resolve() };
    const registry = actExecutors({ [ACT]: setting(hearingId) as never }, { 'auto.hearing.roll': silent });
    const before = await trace(fileId);
    await expect(execute(registry, ACT, fileId, scenario.users.rapporteur, 'JUDGE_RAPPORTEUR')).rejects.toThrow(DeclaredEffectError);
    expect(await trace(fileId)).toEqual(before);
  });

  it('rolls the whole act back when the roll recorded is not the hearing\'s list', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 36);
    const wrong: TransitionExecutor = {
      async run(context) {
        const caseFileIds: string[] = [];
        await context.tx.hearingRoll.create({
          data: { id: randomUUID(), hearingId, version: 1, caseFileIds, sha256: rollSha({ hearingId, version: 1, caseFileIds }), recordedAt: context.now, causeCaseFileId: context.caseFileId },
        });
      },
    };
    const registry = actExecutors({ [ACT]: setting(hearingId) as never }, { 'auto.hearing.roll': wrong });
    const before = await trace(fileId);
    await expect(execute(registry, ACT, fileId, scenario.users.rapporteur, 'JUDGE_RAPPORTEUR')).rejects.toThrow(DeclaredEffectError);
    expect(await trace(fileId)).toEqual(before);
  });

  it('runs a transition only after the acts it names', async () => {
    const fileId = (await createCaseFile({ courtId: scenario.courtId, status: 'REGISTERED' })).id;
    await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "registeredAt" = now() WHERE id = $1`, [fileId]);
    const calls: string[] = [];
    const spy: TransitionExecutor = { run: (context) => Promise.resolve(void calls.push(context.caseFileId)) };
    const stamp = { input: 'json' as const, prepare: () => Promise.resolve({ ok: true as const, value: null }), run: () => Promise.resolve({ data: {} }) };
    const registry = actExecutors({ 'case.registration.stamp': stamp as never }, { 'auto.hearing.roll': spy });
    const { events: written } = await capturingEvents(() => execute(registry, 'case.registration.stamp', fileId, scenario.users.registrationClerk, 'CLERK_REGISTRATION'));
    expect(calls).toEqual([]);
    expect(written.some((e) => e.action === 'case.transition.automatic')).toBe(false);
  });

  it('refuses to load a transition without its executor when it informs or records, and an executor of no transition', () => {
    expect(() => actExecutors({ [ACT]: setting(randomUUID()) as never }, {})).toThrow(/auto\.hearing\.roll/);
    expect(() => actExecutors({}, { 'auto.unknown': { run: () => Promise.resolve() } })).toThrow(/auto\.unknown/);
  });
});

describe('«جدول الجلسة» (memo row 43)', () => {
  interface RollView {
    readonly hearingId: string;
    readonly room: string;
    readonly panelName: string;
    readonly files: readonly { readonly caseFileId: string; readonly number: { number: number; code: number; year: number } }[];
  }

  it('shows the hearing clerk and the prosecution of the court each hearing of the court with its files: number, panel, room, time; no party name', async () => {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, 37, { room: 'القاعة 9' });
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    for (const user of [scenario.users.hearingClerk, scenario.users.prosecutor]) {
      const tree = rendered(await renderPage(ROLL_PAGE, await as(user), '/court/hearing-roll', {}));
      const [hearings] = propsNamed(tree, 'hearings') as RollView[][];
      const row = hearings?.find((h) => h.hearingId === hearingId);
      expect(row, user.email).toMatchObject({ room: 'القاعة 9' });
      expect(row?.panelName, user.email).toMatch(/^هيئة الاختبار/);
      expect(row?.files.map((f) => f.caseFileId), user.email).toEqual([fileId]);
      expect(JSON.stringify(hearings), user.email).not.toContain('شركة دال');
      expect(JSON.stringify(hearings), user.email).not.toContain('شركة هاء');
    }
  });

  it('does not exist for counsel, a party, the bailiff or the expert, and the refusal is logged; the prosecution of another court reads its own court only', async () => {
    const hearingId = await hearing(scenario.panelId, 38);
    const fileId = await freshFile();
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    for (const user of [scenario.users.plaintiffLawyer, litigant, scenario.users.bailiff, scenario.users.expert]) {
      const { result, events: written } = await capturingEvents(async () => renderPage(ROLL_PAGE, await as(user), '/court/hearing-roll', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(written.some((e) => e.action === 'access.denied' && e.details.target === 'hearing-roll'), user.email).toBe(true);
    }
    const tree = rendered(await renderPage(ROLL_PAGE, await as(otherProsecutor), '/court/hearing-roll', {}));
    const [hearings] = propsNamed(tree, 'hearings') as RollView[][];
    expect(hearings?.some((h) => h.hearingId === hearingId)).toBe(false);
    expect(JSON.stringify(hearings ?? [])).not.toContain(fileId);
  });
});

describe('the case page: «تعيين الجلسة» with «جدول جلسات الهيئة»', () => {
  interface Choice {
    readonly id: string;
    readonly day: string;
    readonly label: string;
    readonly room: string;
    readonly proposed: boolean;
  }

  it('offers the rapporteur the panel\'s upcoming hearings, the proposed one marked with its reason and its provisional mark', async () => {
    // A panel of its own: the hearings the other tests scheduled are not this schedule's.
    const panelId = await createPanel(scenario.courtId);
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', panelId);
    const early = await hearing(panelId, 2, { room: 'القاعة 3' });
    const proposed = await hearing(panelId, 21, { room: 'القاعة 4' });
    const later = await hearing(panelId, 31, { room: 'القاعة 5' });
    const hidden = [await hearing(otherPanel, 21), await hearing(panelId, -3), await hearing(panelId, 12, { held: true }), await hearing(otherCourtPanel, 21, { courtId: otherCourtId })];
    const tree = rendered(await renderPage(CASE_PAGE, await as(scenario.users.rapporteur), `/cases/${fileId}`, { caseId: fileId }));
    const [choices] = propsNamed(tree, 'hearings') as Choice[][];
    const ids = (choices ?? []).map((c) => c.id);
    for (const id of [early, proposed, later]) expect(ids).toContain(id);
    for (const id of hidden) expect(ids).not.toContain(id);
    expect(choices?.filter((c) => c.proposed).map((c) => c.id)).toEqual([proposed]);
    expect(choices?.find((c) => c.id === early)).toMatchObject({ room: 'القاعة 3', proposed: false });
    expect(choices?.find((c) => c.id === early)?.label).not.toBe('');
    const [proposal] = propsNamed(tree, 'proposal') as { earliestDay: string; hearingId: string | null; reason: string; provisional: boolean }[];
    expect(proposal).toMatchObject({ hearingId: proposed, provisional: true });
    expect(proposal?.reason).not.toBe('');
    // The early hearing is before the first day a hearing may be held: the window warns, it does not refuse.
    expect((choices?.find((c) => c.id === early)?.day ?? '') < (proposal?.earliestDay ?? '')).toBe(true);
  });

  it('offers nothing of it to counsel', async () => {
    const fileId = scenario.caseFileId;
    await hearing(scenario.panelId, 22);
    const tree = rendered(await renderPage(CASE_PAGE, await as(scenario.users.plaintiffLawyer), `/cases/${fileId}`, { caseId: fileId }));
    expect(propsNamed(tree, 'hearings')).toEqual([]);
    expect(propsNamed(tree, 'proposal')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review of lot 4هـ (docs/security/phase-3-lot4هـ-review.md), written before the fixes.

interface ProposalProps {
  readonly earliestDay: string;
  readonly hearingId: string | null;
  readonly reason: string;
  readonly provisional: boolean;
  readonly earlierWarning: string;
}
interface ChoiceProps {
  readonly id: string;
  readonly day: string;
  readonly proposed: boolean;
}

async function windowOf(fileId: string): Promise<{ choices: ChoiceProps[]; proposal: ProposalProps | undefined }> {
  const tree = rendered(await renderPage(CASE_PAGE, await as(scenario.users.rapporteur), `/cases/${fileId}`, { caseId: fileId }));
  const [choices] = propsNamed(tree, 'hearings') as ChoiceProps[][];
  const [proposal] = propsNamed(tree, 'proposal') as ProposalProps[];
  return { choices: choices ?? [], proposal };
}

describe('review of lot 4هـ, C-1 (medium): the proposed hearing is found past the first hearings of a busy panel', () => {
  it('proposes, offers and accepts without a warning the first hearing on or after the earliest day, behind more than fifty earlier hearings', async () => {
    const panelId = await createPanel(scenario.courtId);
    // The defendant has no place: the longest limit governs (three months, art. 89, and art. 602).
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', panelId, { noAddress: true });
    await sql(
      `INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt")
       SELECT gen_random_uuid(), $1, $2, 'القاعة 1', now() + make_interval(days => d) FROM generate_series(1, 55) AS d`,
      [scenario.courtId, panelId],
    );
    const lawful = await hearing(panelId, 120, { room: 'القاعة 6' });
    const { choices, proposal } = await windowOf(fileId);
    expect(proposal?.hearingId).toBe(lawful);
    expect(choices.find((c) => c.id === lawful)).toMatchObject({ proposed: true });
    expect(choices.filter((c) => c.proposed).map((c) => c.id)).toEqual([lawful]);
    const res = await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: lawful });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(res.data).toMatchObject({ hearingId: lawful, earlierThanProposal: false });
  });
});

describe('review of lot 4هـ, C-1 (medium): the warning of an earlier hearing states the consequence of art. 88 only where art. 88 governs', () => {
  it('cites art. 88 and its postponement for a party within the district', async () => {
    const panelId = await createPanel(scenario.courtId);
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', panelId);
    await hearing(panelId, 21);
    const { proposal } = await windowOf(fileId);
    expect(proposal?.earlierWarning).toContain('المادة 88');
    expect(proposal?.earlierWarning).toContain('تؤخر');
  });

  it('cites art. 89 and no consequence when the three months govern (a party abroad or with no known place)', async () => {
    const panelId = await createPanel(scenario.courtId);
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', panelId, { noAddress: true });
    await hearing(panelId, 120);
    const { proposal } = await windowOf(fileId);
    expect(proposal?.earlierWarning).toContain('المادة 89');
    expect(proposal?.earlierWarning).not.toContain('المادة 88');
    expect(proposal?.earlierWarning).not.toContain('تؤخر');
  });
});

describe('review of lot 4هـ, C-2 (medium): the next hearing of a file and its open listing are one', () => {
  /** A file as the seed or a version before this lot left it: a next hearing and no listing. */
  async function legacyFile(days: number): Promise<{ fileId: string; hearingId: string }> {
    const fileId = await freshFile();
    const hearingId = await hearing(scenario.panelId, days);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [fileId, hearingId]);
    return { fileId, hearingId };
  }
  const restore = () => eventTransaction((tx) => restoreOpenListings(tx, clock.now()));

  it('restores the open listing of a file whose next hearing has none, records the roll of that hearing, with their events, once', async () => {
    const { fileId, hearingId } = await legacyFile(41);
    const { result, events: written } = await capturingEvents(restore);
    expect(result.restored).toBeGreaterThanOrEqual(1);
    const listings = await sql<{ hearingId: string; outcome: string | null; listedAt: Date | null }>(`SELECT "hearingId", outcome, "listedAt" FROM "HearingListing" WHERE "caseFileId" = $1`, [fileId]);
    expect(listings).toEqual([{ hearingId, outcome: null, listedAt: null }]);
    expect((await rollsOf(hearingId)).map((r) => r.caseFileIds)).toEqual([[fileId]]);
    expect(written.some((e) => e.action === 'case.hearing.listing.restored' && e.details.caseFileId === fileId && e.details.hearingId === hearingId)).toBe(true);
    expect(written.some((e) => e.action === 'case.hearing.roll.recorded' && e.details.hearingId === hearingId)).toBe(true);
    // A second run finds nothing left.
    expect((await restore()).restored).toBe(0);
    expect((await rollsOf(hearingId)).length).toBe(1);
  });

  it('keeps the trace of the move from a hearing set before any listing existed (IR-46)', async () => {
    const { fileId, hearingId: first } = await legacyFile(42);
    const second = await hearing(scenario.panelId, 43);
    const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: second }));
    expect(res.status, describeResponse(res)).toBe(200);
    const listings = await sql<{ hearingId: string; outcome: string | null; movedToHearingId: string | null }>(
      `SELECT "hearingId", outcome, "movedToHearingId" FROM "HearingListing" WHERE "caseFileId" = $1 ORDER BY outcome NULLS LAST`,
      [fileId],
    );
    expect(listings).toEqual([
      { hearingId: first, outcome: 'MOVED', movedToHearingId: second },
      { hearingId: second, outcome: null, movedToHearingId: null },
    ]);
    const set = written.find((e) => e.action === 'case.hearing.set');
    expect(set?.details).toMatchObject({ previousHearingId: first });
    expect(set?.details.movedListingId).toEqual(expect.any(String));
  });

  it('holds on every file after the repair: the next hearing is the hearing of the open listing, and its roll lists the file', async () => {
    await legacyFile(44);
    await restore();
    const mismatched = await count(
      `SELECT count(*) FROM "CaseFile" f
        WHERE (f."nextHearingId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."caseFileId" = f.id AND l.outcome IS NULL AND l."hearingId" = f."nextHearingId"))
           OR EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."caseFileId" = f.id AND l.outcome IS NULL AND l."hearingId" IS DISTINCT FROM f."nextHearingId")`,
    );
    expect(mismatched).toBe(0);
  });
});

describe('review of lot 4هـ, C-2 (medium): the database keeps the next hearing of a file the hearing of its open listing', () => {
  it('refuses a next hearing other than the open listing\'s, and accepts the act that changes both together', async () => {
    const fileId = await freshFile();
    const first = await hearing(scenario.panelId, 47);
    const other = await hearing(scenario.panelId, 48);
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: first })).status).toBe(200);
    await expect(sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [fileId, other])).rejects.toThrow(/CaseFile_next_hearing_listing_check/);
    await expect(sql(`UPDATE "CaseFile" SET "nextHearingId" = NULL WHERE id = $1`, [fileId])).rejects.toThrow(/CaseFile_next_hearing_listing_check/);
    await expect(
      sql(`INSERT INTO "HearingListing" (id, "hearingId", "caseFileId") VALUES (gen_random_uuid(), $2, $1)`, [fileId, other]),
    ).rejects.toThrow(/HearingListing_open_per_case_key|CaseFile_next_hearing_listing_check/);
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: other })).status).toBe(200);
    expect(await one<{ nextHearingId: string }>(`SELECT "nextHearingId" FROM "CaseFile" WHERE id = $1`, [fileId])).toEqual({ nextHearingId: other });
  });
});

describe('review of lot 4هـ, S-1 and C-3 (low): the roll of a hearing whose time has come is not rewritten', () => {
  it('leaves the roll of a past hearing as it stood, and tells the prosecution of the new hearing only', async () => {
    const fileId = await freshFile();
    const first = await hearing(scenario.panelId, 45);
    const second = await hearing(scenario.panelId, 46);
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: first })).status).toBe(200);
    // The first hearing's date passes; recording it as held is Phase 9's.
    await sql(`UPDATE "Hearing" SET "startsAt" = now() - interval '1 day' WHERE id = $1`, [first]);
    const before = await rollNotices(scenario.users.prosecutor.id);
    expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId: second })).status).toBe(200);
    expect((await rollsOf(first)).map((r) => r.caseFileIds)).toEqual([[fileId]]);
    expect((await rollsOf(second)).map((r) => r.caseFileIds)).toEqual([[fileId]]);
    expect((await rollNotices(scenario.users.prosecutor.id)) - before).toBe(1);
  });
});

describe('review of lot 4هـ, C-4 (low): no appearance rule in force is a declared refusal, and the case page still renders', () => {
  it('refuses the act with its cause and writes nothing; the window offers the schedule without a proposal', async () => {
    const panelId = await createPanel(scenario.courtId);
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', panelId);
    const hearingId = await hearing(panelId, 21);
    const saved = await sql<{ id: string; content: unknown }>(`SELECT id, content FROM "RuleSet" WHERE kind = 'TIME_LIMITS'`);
    await sql(
      `UPDATE "RuleSet" SET content = jsonb_set(content, '{rules}', (SELECT COALESCE(jsonb_agg(r), '[]'::jsonb) FROM jsonb_array_elements(content->'rules') r WHERE r->>'code' NOT LIKE 'APPEARANCE_%'))
        WHERE kind = 'TIME_LIMITS'`,
    );
    forgetRuleCache();
    try {
      const before = await trace(fileId);
      const { result: res, events: written } = await capturingEvents(async () => (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId }));
      expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'NO_TIME_LIMIT_RULE_IN_FORCE' });
      expect(written.some((e) => e.action === 'case.action.refused' && e.details.action === ACT)).toBe(true);
      expect(await trace(fileId)).toEqual(before);
      const { choices, proposal } = await windowOf(fileId);
      expect(choices.map((c) => c.id)).toContain(hearingId);
      expect(choices.some((c) => c.proposed)).toBe(false);
      expect(proposal?.hearingId ?? null).toBeNull();
    } finally {
      for (const row of saved) await sql(`UPDATE "RuleSet" SET content = $2::jsonb WHERE id = $1`, [row.id, JSON.stringify(row.content)]);
      forgetRuleCache();
    }
  });
});

describe('review of lot 4هـ, C-5 (low): the runtime role changes only the outcome of a listing', () => {
  it('may not rewrite the hearing, the file, nor who listed it and when', async () => {
    for (const column of [`"hearingId" = "hearingId"`, `"caseFileId" = "caseFileId"`, `"listedAt" = now()`, `"listedByUserId" = NULL`]) {
      await expect(runtime().query(`UPDATE "HearingListing" SET ${column}`), column).rejects.toThrow(/permission denied/);
    }
  });

  it('sets the outcome of a listing once: a move is never undone, by any role', async () => {
    const fileId = await freshFile();
    const first = await hearing(scenario.panelId, 49);
    const second = await hearing(scenario.panelId, 50);
    for (const hearingId of [first, second]) expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    const moved = await one<{ id: string }>(`SELECT id FROM "HearingListing" WHERE "caseFileId" = $1 AND outcome = 'MOVED'`, [fileId]);
    await expect(runtime().query(`UPDATE "HearingListing" SET outcome = NULL, "outcomeAt" = NULL, "movedToHearingId" = NULL WHERE id = $1`, [moved.id])).rejects.toThrow(/HearingListing_outcome_once/);
    await expect(sql(`UPDATE "HearingListing" SET "outcomeAt" = now() WHERE id = $1`, [moved.id])).rejects.toThrow(/HearingListing_outcome_once/);
  });
});

describe('review of lot 4هـ, C-3 (low): the public «جدول الجلسات» lists the files in the order of the roll', () => {
  it('follows the latest version of the roll, whatever order the database returns the files in', async () => {
    const hearingId = await hearing(scenario.panelId, 3);
    const fileA = await freshFile();
    const fileB = await freshFile();
    for (const fileId of [fileA, fileB]) expect((await (await as(scenario.users.rapporteur)).post(path(fileId), { hearingId })).status).toBe(200);
    // A later write to the first file moves its row in the table: an unordered read would now return it last.
    await sql(`UPDATE "CaseFile" SET subject = subject || '' WHERE id = $1`, [fileA]);
    const numbers = await sql<{ id: string; number: number; code: number; year: number }>(`SELECT id, number, code, year FROM "CaseFile" WHERE id = ANY($1::uuid[])`, [[fileA, fileB]]);
    const label = (id: string) => {
      const n = numbers.find((r) => r.id === id);
      if (!n) throw new Error('no file');
      return formatCaseNumber({ number: n.number, code: n.code, year: n.year });
    };
    const day = (await one<{ day: string }>(`SELECT to_char("startsAt" AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM-DD') AS day FROM "Hearing" WHERE id = $1`, [hearingId])).day;
    const result = await hearingsOn(`review-${randomUUID()}`, scenario.courtId, day);
    if (result.kind !== 'ok') throw new Error(`public hearings: ${result.kind}`);
    const row = result.value.find((h) => h.caseNumbers.includes(label(fileA)));
    expect(row?.caseNumbers.filter((n) => n === label(fileA) || n === label(fileB))).toEqual([label(fileA), label(fileB)]);
  });
});
