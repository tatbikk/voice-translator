// The assignment of the rapporteur (station 3; decisions 87 and 113; memo rows
// 4 to 9 and 35 to 37), written before the code:
//   - «تعيين» (case.rapporteur.confirm) assigns the rule's proposal alone,
//     recomputed under the file's lock: a proposal that changed since the
//     president saw it is refused, and so is a file with no proposal;
//   - «تغيير» (case.rapporteur.assign-other) names another judge of the court,
//     a rapporteur by his standing role, with no apparent impediment, and states
//     its reason; «تغيير القاضي المقرر» (case.rapporteur.change) names a judge
//     other than the one assigned, with its reason;
//   - each is signed with the actor's signing secret, checked before the
//     transaction; a missing or wrong secret writes nothing;
//   - the act writes the rapporteur and his panel, one row of the assignment log
//     (proposal, assigned, previous, reason, rule version, actor, delegation)
//     and its order, a document of the court alone; the reason is in the log,
//     never in the event log;
//   - the deputy acts while his delegation is in force, never departs from the
//     proposal to himself nor changes the rapporteur to himself;
//   - two assignments racing on one file: one passes;
//   - the judge assigned and the registry are informed; on a change, the former
//     rapporteur too; the parties see neither the order nor the reason.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { login } from '../helpers/auth';
import { capturingEvents, count, events, notificationsOf, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { useFreshDatabase } from '../helpers/reset';
import { forgetRuleCache } from '@/server/rules/store';
import { proposalFor } from '@/server/assignment/proposal';

useFreshDatabase();

const HOUR = 3_600_000;
const REASON = 'تخصص القاضي في منازعات الأداء التجارية';
let court: CourtFixture;
let other: CourtFixture;
let panelA: string;
let panelB: string;
let president: TestUser;
let presidentSecret: string;
let judges: TestUser[] = [];
let elsewhere: TestUser;
let clerk: TestUser;
let lawyer: TestUser;
let deputy: TestUser;
let deputySecret: string;
/** One session of the president for the whole file: logging in at every test would lock the account. */
let asPresident: Client;

const act = (code: string) => `actions/case.rapporteur.${code}`;

/** A registered file of the court with one plaintiff whose lawyer is ours. */
async function registeredFile(): Promise<string> {
  const f = await createCaseFile({ courtId: court.id, status: 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`, [f.id]);
  const partyId = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة مفترضة', 1)`, [partyId, f.id]);
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyer.id]);
  return f.id;
}

async function proposed(fileId: string): Promise<string> {
  const result = await proposalFor(fileId, new Date());
  const userId = result?.proposal.userId;
  if (!userId) throw new Error('no proposal');
  return userId;
}

const fileRow = (fileId: string) =>
  one<{ status: string; rapporteurUserId: string | null; panelId: string | null }>(`SELECT status::text AS status, "rapporteurUserId", "panelId" FROM "CaseFile" WHERE id = $1`, [fileId]);

const logOf = (fileId: string) =>
  sql<{ kind: string; proposedUserId: string | null; assignedUserId: string; assignedPanelId: string | null; previousUserId: string | null; reason: string | null; ruleSetId: string | null; actorUserId: string; delegationId: string | null; documentId: string | null }>(
    `SELECT kind, "proposedUserId", "assignedUserId", "assignedPanelId", "previousUserId", reason, "ruleSetId", "actorUserId", "delegationId", "documentId" FROM "RapporteurAssignment" WHERE "caseFileId" = $1 ORDER BY "createdAt"`,
    [fileId],
  );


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
  judges = [];
  for (const [i, panel] of [panelA, panelA, panelB].entries()) {
    const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panel }], label: `judge-${String(i)}` });
    await sql(`UPDATE "RoleAssignment" SET "createdAt" = $2 WHERE id = $1`, [judge.roleAssignmentId, new Date(Date.UTC(2026, 0, 1, 0, 0, i))]);
    judges.push(judge);
  }
  deputy = judges[2] as TestUser;
  deputySecret = await giveSigningSecret(deputy.id, 'Deputy-secret-2026');
  elsewhere = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: other.id }], label: 'judge-elsewhere' });
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'registry' });
  lawyer = await createUser({ roles: ['LAWYER'], label: 'lawyer' });
  asPresident = await login(president);
});

describe('who assigns (memo row 4)', () => {
  it('is refused to a judge of the court, a clerk of the court and the president of another court, and the refusal is logged', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: other.id }], label: 'president-other' });
    const otherSecret = await giveSigningSecret(otherPresident.id);
    const cast: [TestUser, string][] = [
      [judges[0] as TestUser, await giveSigningSecret((judges[0] as TestUser).id, 'Judge-secret-2026')],
      [clerk, await giveSigningSecret(clerk.id, 'Clerk-secret-2026')],
      [otherPresident, otherSecret],
    ];
    for (const [user, secret] of cast) {
      const { result: res, events: written } = await capturingEvents(async () =>
        (await login(user)).post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret }),
      );
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await fileRow(fileId)).toMatchObject({ status: 'REGISTERED', rapporteurUserId: null });
  });
});

describe('«تعيين»: the proposal, and it alone', () => {
  it('assigns the proposed judge and his panel, logs the act, files its order for the court alone, and informs the judge and the registry', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const res = await asPresident.post<{ assignmentId: string }>(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await fileRow(fileId)).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: judgeId, panelId: panelA });
    const [row] = await logOf(fileId);
    expect(row).toMatchObject({ kind: 'CONFIRM', proposedUserId: judgeId, assignedUserId: judgeId, assignedPanelId: panelA, previousUserId: null, reason: null, actorUserId: president.id, delegationId: null });
    expect(row?.ruleSetId).not.toBeNull();
    // The order: a document of the file signed by the president, for the court alone.
    const order = await one<{ visibility: string; depositedByUserId: string }>(`SELECT visibility::text AS visibility, "depositedByUserId" FROM "Document" WHERE id = $1`, [row?.documentId]);
    expect(order).toEqual({ visibility: 'DEPOSITOR_AND_COURT', depositedByUserId: president.id });
    expect(await count(`SELECT count(*) FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1 AND s."signerUserId" = $2`, [row?.documentId, president.id])).toBe(1);
    expect((await notificationsOf(judgeId)).length).toBeGreaterThan(0);
    expect((await notificationsOf(clerk.id)).length).toBeGreaterThan(0);
    expect((await events('case.transition.recorded')).some((e) => e.caseFileId === fileId)).toBe(true);
    // The event: who was assigned, by which act, on which version of the rule (memo row 9), no reason.
    const assigned = (await events('case.rapporteur.assigned')).find((e) => e.caseFileId === fileId);
    expect(assigned?.details).toMatchObject({ caseFileId: fileId, kind: 'CONFIRM', assignedUserId: judgeId, delegationId: null, ruleVersion: '2026-08-23.1' });
  });

  it('is refused for another judge than the proposal (memo row 6), and for a file with no proposal', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const stale = judges.find((j) => j.id !== judgeId) as TestUser;
    const client = asPresident;
    const res = await client.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: stale.id, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(422);
    expect((await fileRow(fileId)).rapporteurUserId).toBeNull();
    // A court with no judge: nothing to confirm; «تغيير» stays.
    const empty = await createCourt();
    const emptyPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: empty.id }] });
    const emptySecret = await giveSigningSecret(emptyPresident.id);
    const f = await createCaseFile({ courtId: empty.id, status: 'REGISTERED' });
    const none = await (await login(emptyPresident)).post(`/api/v1/cases/${f.id}/${act('confirm')}`, { proposedUserId: judges[0]?.id, secret: emptySecret });
    expect(none.status, describeResponse(none)).toBe(409);
  });

  it('is refused without the secret or with a wrong one, and writes nothing', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const client = asPresident;
    for (const secret of [undefined, 'Wrong-secret-2026']) {
      const res = await client.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret });
      expect(res.status, describeResponse(res)).toBe(422);
    }
    expect(await fileRow(fileId)).toMatchObject({ status: 'REGISTERED', rapporteurUserId: null });
    expect(await logOf(fileId)).toEqual([]);
  });

  it('lets one of two assignments racing on one file pass', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const [a, b] = [asPresident, asPresident];
    const results = await Promise.all([
      a.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret: presidentSecret }),
      b.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret: presidentSecret }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await logOf(fileId)).toHaveLength(1);
  });
});

describe('«تغيير»: another judge, with a reason', () => {
  it('is refused without a reason, for the proposed judge, a judge of another court, a clerk, an unknown user, or a judge party to the file', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const otherJudge = judges.find((j) => j.id !== judgeId) as TestUser;
    const party = judges.find((j) => j.id !== judgeId && j.id !== otherJudge.id) as TestUser;
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'طرف مفترض', 2, $3)`, [randomUUID(), fileId, party.id]);
    const client = asPresident;
    const cases: Record<string, unknown>[] = [
      { judgeUserId: otherJudge.id, reason: '   ' },
      { judgeUserId: otherJudge.id },
      { judgeUserId: judgeId, reason: REASON },
      { judgeUserId: elsewhere.id, reason: REASON },
      { judgeUserId: clerk.id, reason: REASON },
      { judgeUserId: randomUUID(), reason: REASON },
      { judgeUserId: party.id, reason: REASON },
    ];
    for (const body of cases) {
      const res = await client.post(`/api/v1/cases/${fileId}/${act('assign-other')}`, { ...body, secret: presidentSecret });
      expect(res.status, `${JSON.stringify(body)}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await logOf(fileId)).toEqual([]);
  });

  it('assigns the judge named and his panel, and keeps the reason in the log, never in the event log', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const named = judges.find((j) => j.id !== judgeId && j.id !== deputy.id) ?? judges.find((j) => j.id !== judgeId);
    if (!named) throw new Error('no other judge');
    const res = await asPresident.post(`/api/v1/cases/${fileId}/${act('assign-other')}`, { judgeUserId: named.id, reason: REASON, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    const panel = await one<{ panelId: string | null }>(`SELECT "panelId" FROM "RoleAssignment" WHERE id = $1`, [named.roleAssignmentId]);
    expect(await fileRow(fileId)).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: named.id, panelId: panel.panelId });
    expect(await logOf(fileId)).toEqual([expect.objectContaining({ kind: 'OTHER', proposedUserId: judgeId, assignedUserId: named.id, reason: REASON })]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND details::text LIKE $2`, [fileId, `%${REASON.slice(0, 12)}%`])).toBe(0);
    // The turn goes on after the judge actually assigned, not after the one proposed (memo row 37).
    const next = await proposalFor(await registeredFile(), new Date());
    const order = next?.proposal.considered.map((c) => c.userId) ?? [];
    expect(next?.proposal.nextInRotation).toBe(order[(order.indexOf(named.id) + 1) % order.length]);
  });
});

describe('«تغيير القاضي المقرر»: another judge than the one assigned, with a reason', () => {
  it('is refused to the same judge or without a reason; changes the rapporteur and informs the former one', async () => {
    const fileId = await registeredFile();
    const first = await proposed(fileId);
    const client = asPresident;
    expect((await client.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: first, secret: presidentSecret })).status).toBe(200);
    const next = judges.find((j) => j.id !== first) as TestUser;
    for (const body of [{ judgeUserId: first, reason: REASON }, { judgeUserId: next.id, reason: '' }]) {
      const res = await client.post(`/api/v1/cases/${fileId}/${act('change')}`, { ...body, secret: presidentSecret });
      expect(res.status, `${JSON.stringify(body)}: ${describeResponse(res)}`).toBe(422);
    }
    const before = (await notificationsOf(first)).length;
    const res = await client.post(`/api/v1/cases/${fileId}/${act('change')}`, { judgeUserId: next.id, reason: REASON, secret: presidentSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await fileRow(fileId)).rapporteurUserId).toBe(next.id);
    expect((await logOf(fileId)).at(-1)).toMatchObject({ kind: 'CHANGE', previousUserId: first, assignedUserId: next.id, reason: REASON });
    expect((await notificationsOf(first)).length).toBeGreaterThan(before);
    expect((await notificationsOf(next.id)).length).toBeGreaterThan(0);
  });
});

describe('the deputy', () => {
  it('assigns while his delegation is in force, with its id in the log; never departs to himself nor changes to himself', async () => {
    const delegationId = randomUUID();
    await sql(
      `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $6)`,
      [delegationId, court.id, president.id, president.roleAssignmentId, deputy.id, new Date(Date.now() - HOUR), new Date(Date.now() + 48 * HOUR)],
    );
    const client = await login(deputy);
    // Departing from the proposal to himself.
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    if (judgeId !== deputy.id) {
      const self = await client.post(`/api/v1/cases/${fileId}/${act('assign-other')}`, { judgeUserId: deputy.id, reason: REASON, secret: deputySecret });
      expect(self.status, describeResponse(self)).toBe(422);
    }
    // «تعيين» of the proposal, whoever it names.
    const res = await client.post(`/api/v1/cases/${fileId}/${act('confirm')}`, { proposedUserId: judgeId, secret: deputySecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await logOf(fileId))[0]).toMatchObject({ actorUserId: deputy.id, delegationId });
    const assigned = (await events('case.rapporteur.assigned')).find((e) => e.caseFileId === fileId);
    expect(assigned?.details.delegationId).toBe(delegationId);
    expect(assigned?.actorRole).toBe('JUDGE_RAPPORTEUR');
    // Changing the rapporteur to himself.
    if (judgeId !== deputy.id) {
      const change = await client.post(`/api/v1/cases/${fileId}/${act('change')}`, { judgeUserId: deputy.id, reason: REASON, secret: deputySecret });
      expect(change.status, describeResponse(change)).toBe(422);
    }
    // Once the delegation ended, the file is no longer his to assign.
    await sql(`UPDATE "CourtDelegation" SET "endedAt" = now(), "endedByUserId" = $2 WHERE id = $1`, [delegationId, president.id]);
    const later = await registeredFile();
    const after = await client.post(`/api/v1/cases/${later}/${act('confirm')}`, { proposedUserId: await proposed(later), secret: deputySecret });
    expect([403, 404], describeResponse(after)).toContain(after.status);
  });
});

describe('what the parties see', () => {
  it('neither the order nor the reason, only who their rapporteur is', async () => {
    const fileId = await registeredFile();
    const judgeId = await proposed(fileId);
    const named = judges.find((j) => j.id !== judgeId) as TestUser;
    expect((await asPresident.post(`/api/v1/cases/${fileId}/${act('assign-other')}`, { judgeUserId: named.id, reason: REASON, secret: presidentSecret })).status).toBe(200);
    const [row] = await logOf(fileId);
    const counsel = await login(lawyer);
    const order = await counsel.get(`/api/v1/cases/${fileId}/documents/${row?.documentId ?? ''}/file`);
    expect(order.status, describeResponse(order)).toBe(404);
    // What the counsel's case screen is built from: the available actions, then the file's events.
    const actions = await counsel.get(`/api/v1/cases/${fileId}/available-actions`);
    expect(actions.status, describeResponse(actions)).toBe(200);
    expect(JSON.stringify(actions.data)).not.toContain(REASON);
  });
});
