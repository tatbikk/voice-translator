// The assignment of the rapporteur (station 3; decisions 87 and 113; memo rows
// 4 to 9 and 35 to 37), written before the code:
//   - «تعيين» (case.rapporteur.confirm) assigns the rule's proposal alone,
//     recomputed under the file's lock: another judge is refused (422), and a
//     file with no proposal too (409 NO_PROPOSAL);
//   - «تغيير» (case.rapporteur.assign-other) names another judge of the court,
//     a rapporteur by a standing role, his account active, with no apparent
//     impediment, and states its reason; «تغيير القاضي المقرر»
//     (case.rapporteur.change) names such a judge other than the one assigned,
//     with its reason;
//   - each is signed with the actor's signing secret, checked before the
//     transaction; a missing or wrong secret writes nothing;
//   - the act writes the rapporteur and his panel, one row of the assignment log
//     (proposal, assigned, panel, previous, reason, rule version, actor,
//     delegation, order) and its order, a document of the court alone signed by
//     the actor alone; its event carries no reason;
//   - the deputy acts only while his delegation of the file's court is in force,
//     never departs from the proposal to himself nor changes the rapporteur to
//     himself; he confirms a proposal that names him;
//   - racing acts on one file: one assignment; two changes chain;
//   - the judge assigned and the registry are informed, and on a change the
//     former rapporteur; the parties see neither the order nor the reason, only
//     who their rapporteur is.
// The tests share one court: each reads the proposal of its own file and picks
// its judges from it, never from the order the earlier tests left.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { proposalFor } from '@/server/assignment/proposal';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { forgetRuleCache } from '@/server/rules/store';
import { login } from '../helpers/auth';
import { capturingEvents, count, events, one, sql, type EventRow } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const HOUR = 3_600_000;
const REASON = 'تخصص القاضي في منازعات الأداء التجارية';
const ACTS = ['confirm', 'assign-other', 'change'] as const;
type Act = (typeof ACTS)[number];

let court: CourtFixture;
let other: CourtFixture;
let panelA: string;
let panelB: string;
let president: TestUser;
let presidentSecret: string;
/** One session of the president for the whole file: logging in at every test would lock the account. */
let asPresident: Client;
/** Four rapporteurs of the court: two of panel A, two of panel B, in this order of their roles. */
const judges: TestUser[] = [];
const panelOf = new Map<string, string>();
const secretOf = new Map<string, string>();
let elsewhere: TestUser;
let clerk: TestUser;
let member: TestUser;
let revoked: TestUser;
let disabled: TestUser;
let lawyer: TestUser;
let litigant: TestUser;

const path = (fileId: string, act: Act) => `/api/v1/cases/${fileId}/actions/case.rapporteur.${act}`;

/** A registered file of the court: a plaintiff our lawyer represents, a defendant who accepted electronic service. */
async function registeredFile(courtId = court.id): Promise<string> {
  const f = await createCaseFile({ courtId, status: 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`, [f.id]);
  const plaintiff = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة مفترضة', 1)`, [plaintiff, f.id]);
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, lawyer.id]);
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId", "eServiceAcceptedAt") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'متقاض مفترض', 2, $3, now())`,
    [randomUUID(), f.id, litigant.id],
  );
  return f.id;
}

/** A file already assigned to the judge, without the acts (the refusals of a change start from it). */
async function assignedFile(judge: TestUser): Promise<string> {
  const fileId = await registeredFile();
  await sql(`UPDATE "CaseFile" SET status = 'RAPPORTEUR_ASSIGNED', "rapporteurUserId" = $2, "panelId" = $3 WHERE id = $1`, [fileId, judge.id, panelOf.get(judge.id)]);
  return fileId;
}

async function proposed(fileId: string): Promise<string> {
  const userId = (await proposalFor(fileId, new Date()))?.proposal.userId;
  if (!userId) throw new Error('no proposal');
  return userId;
}

/** A judge of the court other than those named; when a judge is given, one of another panel than his. */
function judgeOtherThan(ids: readonly string[], notInPanelOf?: string): TestUser {
  const panel = notInPanelOf === undefined ? null : panelOf.get(notInPanelOf);
  if (panel === undefined) throw new Error('not a judge of the court');
  const found = judges.find((j) => !ids.includes(j.id) && (panel === null || panelOf.get(j.id) !== panel));
  if (!found) throw new Error('no such judge');
  return found;
}

const judge = (id: string): TestUser => {
  const found = judges.find((j) => j.id === id);
  if (!found) throw new Error('not a judge of the court');
  return found;
};

async function partyJudge(fileId: string, user: TestUser): Promise<void> {
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'طرف مفترض', 3, $3)`, [randomUUID(), fileId, user.id]);
}

const fileRow = (fileId: string) =>
  one<{ status: string; rapporteurUserId: string | null; panelId: string | null }>(`SELECT status::text AS status, "rapporteurUserId", "panelId" FROM "CaseFile" WHERE id = $1`, [fileId]);

interface LogRow {
  id: string;
  kind: string;
  proposedUserId: string | null;
  proposalReason: string | null;
  assignedUserId: string;
  assignedPanelId: string | null;
  previousUserId: string | null;
  reason: string | null;
  ruleSetId: string | null;
  actorUserId: string;
  delegationId: string | null;
  documentId: string | null;
}
const logOf = (fileId: string) =>
  sql<LogRow>(
    `SELECT id, kind, "proposedUserId", "proposalReason", "assignedUserId", "assignedPanelId", "previousUserId", reason, "ruleSetId", "actorUserId", "delegationId", "documentId"
       FROM "RapporteurAssignment" WHERE "caseFileId" = $1 ORDER BY "createdAt", id`,
    [fileId],
  );

/** Everything an act writes on a file, to check that a refusal wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    file: await fileRow(fileId),
    log: await count(`SELECT count(*) FROM "RapporteurAssignment" WHERE "caseFileId" = $1`, [fileId]),
    orders: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [fileId]),
    assigned: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.rapporteur.assigned'`, [fileId]),
    notices: await count(`SELECT count(*) FROM "Notification" WHERE "caseFileId" = $1`, [fileId]),
  };
}

/** The notices a user received about the file. */
const notified = (user: TestUser | string, fileId: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2`, [typeof user === 'string' ? user : user.id, fileId]);

const assignedEvent = async (fileId: string): Promise<EventRow[]> => (await events('case.rapporteur.assigned')).filter((e) => e.caseFileId === fileId);

/** The signers of the order: one circle, one signature. */
const signersOf = (documentId: string | null) =>
  sql<{ signerUserId: string }>(`SELECT s."signerUserId" FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1`, [documentId]);

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null }>(`SELECT role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

async function delegate(deputy: TestUser, startsAt: Date, endsAt: Date, options: { endedAt?: Date; courtId?: string } = {}): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt", "endedAt", "endedByUserId")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, options.courtId ?? court.id, president.id, president.roleAssignmentId, deputy.id, startsAt, endsAt, new Date(startsAt.getTime() - HOUR), options.endedAt ?? null, options.endedAt ? president.id : null],
  );
  return id;
}

const ago = (ms: number) => new Date(Date.now() - ms);
const ahead = (ms: number) => new Date(Date.now() + ms);
const winners = (results: readonly ApiResponse[]) => results.filter((r) => r.status === 200).length;

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  court = await createCourt();
  await makeModelCourt(court.id);
  other = await createCourt();
  panelA = await createPanel(court.id);
  panelB = await createPanel(court.id);
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president' });
  presidentSecret = await giveSigningSecret(president.id);
  for (const [i, panel] of [panelA, panelA, panelB, panelB].entries()) {
    const j = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panel }], label: `judge-${String(i)}` });
    await sql(`UPDATE "RoleAssignment" SET "createdAt" = $2 WHERE id = $1`, [j.roleAssignmentId, new Date(Date.UTC(2026, 0, 1, 0, 0, i))]);
    judges.push(j);
    panelOf.set(j.id, panel);
    secretOf.set(j.id, await giveSigningSecret(j.id, `Judge-secret-${String(i)}-2026`));
  }
  elsewhere = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: other.id }], label: 'judge-elsewhere' });
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'registry' });
  member = await createUser({ roles: [{ role: 'PANEL_MEMBER', courtId: court.id, panelId: panelA }], label: 'member' });
  secretOf.set(member.id, await giveSigningSecret(member.id, 'Member-secret-2026'));
  revoked = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelA, revoked: true }], label: 'judge-revoked' });
  disabled = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelB }], disabled: true, label: 'judge-disabled' });
  lawyer = await createUser({ roles: ['LAWYER'], label: 'lawyer' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  asPresident = await login(president);
});

describe('who assigns (memo row 4)', () => {
  it('is refused to a judge of the court, a clerk of the court and the president of another court, and the refusal is logged', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: other.id }], label: 'president-other' });
    const cast: [TestUser, string][] = [
      [judge(judgeId), secretOf.get(judgeId) ?? ''],
      [clerk, await giveSigningSecret(clerk.id, 'Clerk-secret-2026')],
      [otherPresident, await giveSigningSecret(otherPresident.id)],
    ];
    const before = await trace(fileId);
    for (const [user, secret] of cast) {
      const { result: res, events: written } = await capturingEvents(async () => (await login(user)).post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret }));
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });
});

describe('«تعيين»: the proposal, and it alone', () => {
  it('assigns the proposed judge and his panel, logs the act, files its order for the court alone, and informs the judge and the registry', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const res = await asPresident.post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await fileRow(fileId)).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: judgeId, panelId: panelOf.get(judgeId) });
    const log = await logOf(fileId);
    expect(log).toHaveLength(1);
    const row = log[0] as LogRow;
    expect(row).toMatchObject({ kind: 'CONFIRM', proposedUserId: judgeId, assignedUserId: judgeId, assignedPanelId: panelOf.get(judgeId), previousUserId: null, reason: null, actorUserId: president.id, delegationId: null });
    // The version of the rule the proposal rested on (memo row 9).
    expect(await one<{ version: string }>(`SELECT version FROM "RuleSet" WHERE id = $1`, [row.ruleSetId])).toEqual({ version: '2026-08-23.1' });
    // The order: a document of the file, for the court alone, signed by the president alone.
    expect(row.documentId).toBeTruthy();
    expect(await one(`SELECT "caseFileId", "docType", visibility::text AS visibility, "depositedByUserId" FROM "Document" WHERE id = $1`, [row.documentId])).toEqual({
      caseFileId: fileId,
      docType: 'ORDER',
      visibility: 'DEPOSITOR_AND_COURT',
      depositedByUserId: president.id,
    });
    expect(await signersOf(row.documentId)).toEqual([{ signerUserId: president.id }]);
    expect((await asPresident.get(`/api/v1/cases/${fileId}/documents/${row.documentId ?? ''}/file`)).status).toBe(200);
    // Who is informed: the judge assigned and the registry office.
    expect(await notified(judgeId, fileId)).toBe(1);
    expect(await notified(clerk, fileId)).toBe(1);
    expect(await notified(president, fileId)).toBe(0);
    // The event: who was assigned, by which act, on which version of the rule, no reason.
    expect((await assignedEvent(fileId)).map((e) => e.details)).toEqual([
      { caseFileId: fileId, assignmentId: row.id, kind: 'CONFIRM', assignedUserId: judgeId, delegationId: null, ruleVersion: '2026-08-23.1' },
    ]);
    expect((await events('case.transition.recorded')).some((e) => e.caseFileId === fileId)).toBe(true);
  });

  it('is refused for another judge than the proposal (memo row 6), and writes nothing', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const before = await trace(fileId);
    const res = await asPresident.post(path(fileId, 'confirm'), { proposedUserId: judgeOtherThan([judgeId]).id, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(422);
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused for a file with no proposal, whose court has no rapporteur: «تغيير» stays', async () => {
    // A court of no specialty: the rule applies there without panels named (rules/distribution.json).
    const empty = await createCourt();
    const emptyPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: empty.id }] });
    const emptySecret = await giveSigningSecret(emptyPresident.id);
    const fileId = await registeredFile(empty.id);
    expect((await proposalFor(fileId, new Date()))?.proposal).toMatchObject({ userId: null, reason: 'NO_CANDIDATE' });
    const before = await trace(fileId);
    const res = await (await login(emptyPresident)).post(path(fileId, 'confirm'), { proposedUserId: judges[0]?.id, secret: emptySecret });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'NO_PROPOSAL' });
    expect(await trace(fileId)).toEqual(before);
  });
});

describe('the signature of the three acts', () => {
  it('is refused without the secret or with a wrong one, and nothing is written', async () => {
    // A president of his own, so that the failures counted do not lock the president of the other tests.
    const second = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president-second' });
    await giveSigningSecret(second.id, 'Second-secret-2026');
    const client = await login(second);
    for (const act of ACTS) {
      const fileId = act === 'change' ? await assignedFile(judges[0] as TestUser) : await registeredFile();
      const target = act === 'confirm' ? await proposed(fileId) : judgeOtherThan([act === 'change' ? (judges[0] as TestUser).id : await proposed(fileId)]).id;
      const body = act === 'confirm' ? { proposedUserId: target } : { judgeUserId: target, reason: REASON };
      const before = await trace(fileId);
      for (const secret of [undefined, 'Wrong-secret-2026']) {
        const res = await client.post(path(fileId, act), { ...body, secret });
        expect({ status: res.status, code: res.code }, `${act}, ${String(secret)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
      }
      expect(await trace(fileId), act).toEqual(before);
    }
  });
});

describe('acts racing on one file (memo row 8)', () => {
  it('two «تعيين»: one assignment', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const results = await Promise.all([
      asPresident.post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret }),
      asPresident.clone().post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret }),
    ]);
    expect(winners(results), results.map(describeResponse).join(' | ')).toBe(1);
    for (const r of results.filter((x) => x.status !== 200)) expect([403, 409]).toContain(r.status);
    expect(await logOf(fileId)).toHaveLength(1);
  });

  it('two «تعيين» on two files of the court: the second reads the log the first wrote, and the turn is not given twice (review C-2)', async () => {
    const [first, second] = [await registeredFile(), await registeredFile()];
    const judgeId = await proposed(first);
    expect(await proposed(second)).toBe(judgeId);
    const results = await Promise.all([
      asPresident.post(path(first, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret }),
      asPresident.clone().post(path(second, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret }),
    ]);
    // The event log's lock serializes the acts: the later one finds the proposal moved on.
    expect(results.map((r) => r.status).sort(), results.map(describeResponse).join(' | ')).toEqual([200, 422]);
    expect(results.find((r) => r.status === 422)?.code).toBe('NOT_THE_PROPOSAL');
  });

  it('«تعيين» against «تغيير»: one assignment', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const results = await Promise.all([
      asPresident.post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret }),
      asPresident.clone().post(path(fileId, 'assign-other'), { judgeUserId: judgeOtherThan([judgeId]).id, reason: REASON, secret: presidentSecret }),
    ]);
    expect(winners(results), results.map(describeResponse).join(' | ')).toBe(1);
    expect(await logOf(fileId)).toHaveLength(1);
  });

  it('two changes: each reads the rapporteur the other left, so the log chains', async () => {
    const first = judges[0] as TestUser;
    const fileId = await assignedFile(first);
    const [b, c] = [judgeOtherThan([first.id]), judgeOtherThan([first.id], first.id)];
    const results = await Promise.all([
      asPresident.post(path(fileId, 'change'), { judgeUserId: b.id, reason: REASON, secret: presidentSecret }),
      asPresident.clone().post(path(fileId, 'change'), { judgeUserId: c.id, reason: REASON, secret: presidentSecret }),
    ]);
    expect(winners(results), results.map(describeResponse).join(' | ')).toBeGreaterThanOrEqual(1);
    const log = await logOf(fileId);
    expect(log).toHaveLength(winners(results));
    expect(log[0]?.previousUserId).toBe(first.id);
    if (log.length === 2) expect(log[1]?.previousUserId).toBe(log[0]?.assignedUserId);
    expect((await fileRow(fileId)).rapporteurUserId).toBe(log.at(-1)?.assignedUserId);
  });
});

/** The judges «تغيير» and «تغيير القاضي المقرر» may not name, beside the proposal or the one assigned. */
async function ineligible(fileId: string, exclude: readonly string[]): Promise<[string, Record<string, unknown>][]> {
  const party = judgeOtherThan(exclude);
  await partyJudge(fileId, party);
  const eligible = judgeOtherThan([...exclude, party.id]);
  return [
    ['a blank reason', { judgeUserId: eligible.id, reason: '   ' }],
    ['no reason', { judgeUserId: eligible.id }],
    ['a reason beyond 2000 characters', { judgeUserId: eligible.id, reason: 'س'.repeat(2001) }],
    ['a judge of another court', { judgeUserId: elsewhere.id, reason: REASON }],
    ['a clerk', { judgeUserId: clerk.id, reason: REASON }],
    ['an unknown user', { judgeUserId: randomUUID(), reason: REASON }],
    ['a judge party to the file (art. 4)', { judgeUserId: party.id, reason: REASON }],
    ['a judge whose role was revoked', { judgeUserId: revoked.id, reason: REASON }],
    ['a judge whose account is disabled', { judgeUserId: disabled.id, reason: REASON }],
    ['a panel member, no rapporteur', { judgeUserId: member.id, reason: REASON }],
  ];
}

describe('«تغيير»: another judge, with a reason', () => {
  it('is refused for the proposed judge and for every judge it may not name, and writes nothing', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const cases: [string, Record<string, unknown>][] = [['the proposed judge', { judgeUserId: judgeId, reason: REASON }], ...(await ineligible(fileId, [judgeId]))];
    const before = await trace(fileId);
    for (const [name, body] of cases) {
      const res = await asPresident.post(path(fileId, 'assign-other'), { ...body, secret: presidentSecret });
      expect(res.status, `${name}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('assigns the judge named and his panel, informs him and the registry, and keeps the reason in the log, never in the event log', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const named = judgeOtherThan([judgeId], judgeId);
    const res = await asPresident.post(path(fileId, 'assign-other'), { judgeUserId: named.id, reason: REASON, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await fileRow(fileId)).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: named.id, panelId: panelOf.get(named.id) });
    const [row] = await logOf(fileId);
    expect(row).toMatchObject({ kind: 'OTHER', proposedUserId: judgeId, assignedUserId: named.id, assignedPanelId: panelOf.get(named.id), previousUserId: null, reason: REASON, actorUserId: president.id, delegationId: null });
    expect(await signersOf(row?.documentId ?? null)).toEqual([{ signerUserId: president.id }]);
    expect((await assignedEvent(fileId)).map((e) => e.details)).toEqual([
      { caseFileId: fileId, assignmentId: row?.id, kind: 'OTHER', assignedUserId: named.id, delegationId: null, ruleVersion: '2026-08-23.1' },
    ]);
    expect(await notified(named, fileId)).toBe(1);
    expect(await notified(clerk, fileId)).toBe(1);
    expect(await notified(judgeId, fileId)).toBe(0);
    // The reason is nowhere in the event log, of this file or any other.
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${REASON.slice(0, 12)}%`])).toBe(0);
  });

  it('moves the turn on after the judge actually assigned, not after the one proposed (memo row 37)', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const named = judgeOtherThan([judgeId]);
    expect((await asPresident.post(path(fileId, 'assign-other'), { judgeUserId: named.id, reason: REASON, secret: presidentSecret })).status).toBe(200);
    const next = await proposalFor(await registeredFile(), new Date());
    const order = next?.proposal.considered.map((c) => c.userId) ?? [];
    expect(next?.proposal.nextInRotation).toBe(order[(order.indexOf(named.id) + 1) % order.length]);
  });
});

describe('«تغيير القاضي المقرر»: another judge than the one assigned, with a reason', () => {
  it('is refused for the judge assigned and for every judge it may not name, and writes nothing', async () => {
    const first = judges[1] as TestUser;
    const fileId = await assignedFile(first);
    const cases: [string, Record<string, unknown>][] = [['the judge assigned', { judgeUserId: first.id, reason: REASON }], ...(await ineligible(fileId, [first.id]))];
    const before = await trace(fileId);
    for (const [name, body] of cases) {
      const res = await asPresident.post(path(fileId, 'change'), { ...body, secret: presidentSecret });
      expect(res.status, `${name}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('changes the rapporteur and his panel, logs the former one, and informs the former, the new one and the registry', async () => {
    const fileId = await registeredFile();
    const first = await proposed(fileId);
    expect((await asPresident.post(path(fileId, 'confirm'), { proposedUserId: first, secret: presidentSecret })).status).toBe(200);
    const next = judgeOtherThan([first], first);
    const before = { former: await notified(first, fileId), registry: await notified(clerk, fileId) };
    const res = await asPresident.post(path(fileId, 'change'), { judgeUserId: next.id, reason: REASON, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await fileRow(fileId)).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: next.id, panelId: panelOf.get(next.id) });
    const row = (await logOf(fileId)).at(-1) as LogRow;
    expect(row).toMatchObject({ kind: 'CHANGE', previousUserId: first, assignedUserId: next.id, assignedPanelId: panelOf.get(next.id), reason: REASON, actorUserId: president.id, delegationId: null });
    expect(await one(`SELECT visibility::text AS visibility FROM "Document" WHERE id = $1`, [row.documentId])).toEqual({ visibility: 'DEPOSITOR_AND_COURT' });
    expect(await signersOf(row.documentId)).toEqual([{ signerUserId: president.id }]);
    expect((await assignedEvent(fileId)).at(-1)?.details).toEqual({ caseFileId: fileId, assignmentId: row.id, kind: 'CHANGE', assignedUserId: next.id, delegationId: null, ruleVersion: '2026-08-23.1' });
    expect(await notified(first, fileId)).toBe(before.former + 1);
    expect(await notified(next, fileId)).toBe(1);
    expect(await notified(clerk, fileId)).toBe(before.registry + 1);
  });
});

describe('the deputy (decision 87; memo rows 5 and 35)', () => {
  it('confirms the proposal while his delegation is in force, with its id in the log and the event; never departs to himself nor changes to himself', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const deputy = judgeOtherThan([judgeId]);
    const delegationId = await delegate(deputy, ago(HOUR), ahead(48 * HOUR));
    const client = await login(deputy);
    const secret = secretOf.get(deputy.id);
    const before = await trace(fileId);
    const self = await client.post(path(fileId, 'assign-other'), { judgeUserId: deputy.id, reason: REASON, secret });
    expect(self.status, describeResponse(self)).toBe(422);
    expect(await trace(fileId)).toEqual(before);
    const res = await client.post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await logOf(fileId)).toEqual([expect.objectContaining({ kind: 'CONFIRM', assignedUserId: judgeId, actorUserId: deputy.id, delegationId })]);
    const [event] = await assignedEvent(fileId);
    expect(event?.details.delegationId).toBe(delegationId);
    expect(event?.actorUserId).toBe(deputy.id);
    expect(event?.actorRole).toBe('JUDGE_RAPPORTEUR');
    // Once assigned, the file is no longer his: he may not change its rapporteur, to himself or anyone
    // (owner's decision on review S-02, decision 114).
    const afterConfirm = await trace(fileId);
    for (const judgeUserId of [deputy.id, judgeOtherThan([judgeId, deputy.id]).id]) {
      const change = await client.post(path(fileId, 'change'), { judgeUserId, reason: REASON, secret });
      expect([403, 404], describeResponse(change)).toContain(change.status);
    }
    expect(await trace(fileId)).toEqual(afterConfirm);
  });

  it('confirms a proposal that names himself', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const deputy = judge(judgeId);
    await delegate(deputy, ago(HOUR), ahead(48 * HOUR));
    const res = await (await login(deputy)).post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: secretOf.get(judgeId) });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await fileRow(fileId)).rapporteurUserId).toBe(judgeId);
  });

  it('assigns nothing with a delegation not begun, past, ended, or of another court, and the refusal is logged', async () => {
    // A panel member: a judge who may be delegated, and no rapporteur, so that the turn is not his.
    const client = await login(member);
    const secret = secretOf.get(member.id);
    const states: [string, () => Promise<string>][] = [
      ['not begun', () => delegate(member, ahead(HOUR), ahead(48 * HOUR))],
      ['past its end', () => delegate(member, ago(48 * HOUR), ago(HOUR))],
      ['ended', () => delegate(member, ago(48 * HOUR), ahead(48 * HOUR), { endedAt: ago(60_000) })],
      ['of another court', () => delegate(member, ago(HOUR), ahead(48 * HOUR), { courtId: other.id })],
    ];
    for (const [name, make] of states) {
      await make();
      const fileId = await registeredFile();
      const before = await trace(fileId);
      const { result: res, events: written } = await capturingEvents(async () => client.post(path(fileId, 'confirm'), { proposedUserId: await proposed(fileId), secret }));
      expect([403, 404], `${name}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), name).toBe(true);
      expect(await trace(fileId), name).toEqual(before);
    }
  });
});

describe('what the parties see (memo row 36)', () => {
  it('neither the order nor the reason, only who their rapporteur is', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const named = judgeOtherThan([judgeId]);
    expect((await asPresident.post(path(fileId, 'assign-other'), { judgeUserId: named.id, reason: REASON, secret: presidentSecret })).status).toBe(200);
    const [row] = await logOf(fileId);
    const documentId = row?.documentId ?? null;
    expect(documentId).toBeTruthy();
    // The court reads the order; the parties meet a document that does not exist.
    expect((await (await login(clerk)).get(`/api/v1/cases/${fileId}/documents/${String(documentId)}/file`)).status).toBe(200);
    const snapshot = await caseSnapshot(fileId, new Date());
    if (!snapshot) throw new Error('no file');
    for (const party of [lawyer, litigant]) {
      const res = await (await login(party)).get(`/api/v1/cases/${fileId}/documents/${String(documentId)}/file`);
      expect(res.status, `${party.email}: ${describeResponse(res)}`).toBe(404);
      // What the case page shows the party: no order among the documents, no reason anywhere, the rapporteur's name.
      const view = await caseView(fileId, await subjectOf(party), snapshot);
      expect(view, party.email).not.toBeNull();
      expect(view?.documents.map((d) => d.id)).not.toContain(documentId);
      expect(JSON.stringify(view, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(REASON);
      expect(view?.header.rapporteurName).toBe(named.fullName);
      // Nor that the rule's proposal was departed from: no row of the assignment on the party's timeline (review S-01).
      const assignmentRows = (view?.timeline ?? []).filter((e) => e.action === 'case.rapporteur.assigned' || (e.detailAction ?? '').startsWith('case.rapporteur.'));
      expect(assignmentRows, party.email).toEqual([]);
    }
    // The court sees the act on the timeline.
    const courtView = await caseView(fileId, await subjectOf(president), snapshot);
    expect((courtView?.timeline ?? []).some((e) => e.detailAction === 'case.rapporteur.assign-other')).toBe(true);
  });
});

describe('the printed copy of the order (decision 113, item 4; Phase 3, lot 4d)', () => {
  it('is queued with the act and printed once by the worker: a PDF attesting the order, for the court alone', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const res = await asPresident.post(path(fileId, 'confirm'), { proposedUserId: judgeId, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    const documentId = (await logOf(fileId))[0]?.documentId;
    expect(await count(`SELECT count(*) FROM "Job" WHERE type = 'case.order.print' AND payload->>'documentId' = $1`, [documentId])).toBe(1);
    await runJobs();
    await runJobs();
    const copies = await sql<{ visibility: string; mediaType: string; generated: boolean }>(
      `SELECT visibility::text AS visibility, "mediaType", generated FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`,
      [documentId],
    );
    expect(copies).toEqual([{ visibility: 'DEPOSITOR_AND_COURT', mediaType: 'application/pdf', generated: true }]);
    expect((await events('case.order.printed')).filter((e) => e.details.attestsDocumentId === documentId)).toHaveLength(1);
  });
});
