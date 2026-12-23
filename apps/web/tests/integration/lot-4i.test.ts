// Phase 4, lot 4ط, written before the code: the counter claim, the incidental claim, the additional and the corrective application
// (docs/phases/phase-4.md, «الشطر 4ط»; arts. 26, 69, 103, 106, 173, 176, 183 and 619; س74, س117, س118, س119).
//   - Each is a brief of its party, with its claims stated one by one; its fee is the platform's to compute, never the request's.
//   - The fee is paid in the transaction that files it: nothing is filed unpaid, and nothing is paid that is not filed.
//   - Until the rapporteur serves it, the opponent finds neither the claim, its amount, its fee, its payment nor any trace of it.
//   - Once the case is declared ready no claim is filed, and no fee is taken.
import { randomUUID } from 'node:crypto';
import { assessCourtFee, BRIEF_KINDS, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { claimsSha256 } from '@/server/briefs/claims';
import { verifyRecordedTexts } from '@/server/briefs/text-hash';
import { prosecutionBody } from '@/server/prosecution/print';
import { seedClaimFiles } from '@/cli/seed-claims';
import { cashierLedger } from '@/server/offices/cashier';
import { feeSchedule } from '@/server/rules/store';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const SECRET = ['Signing', 'secret', '2026'].join('-');
const FILE = 'case.brief.file';
const PAPER = 'case.brief.file-paper';
const SERVE = 'case.brief.serve';
const DAMAGES = { nature: 'DAMAGES', amountCents: 6_000_000, description: 'تعويض عن عيوب البضاعة' };
const MARK = 'مطلب لا يعلم به الخصم';

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

interface Setup {
  readonly scenario: CaseScenario;
  readonly file: string;
  readonly judge: TestUser;
  readonly plaintiff: TestUser;
  readonly defense: TestUser;
  readonly clerk: TestUser;
}
async function setup(status = 'IN_PREPARATION'): Promise<Setup> {
  const scenario = await caseScenario({ status });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [scenario.caseFileId, new Date(clock.now().getTime() - 20 * 86_400_000)]);
  const { users } = scenario;
  for (const user of [users.rapporteur, users.plaintiffLawyer, users.defenseLawyer, users.registrationClerk]) await giveSigningSecret(user.id, SECRET);
  return { scenario, file: scenario.caseFileId, judge: users.rapporteur, plaintiff: users.plaintiffLawyer, defense: users.defenseLawyer, clerk: users.registrationClerk };
}
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ role: string; courtId: string | null; panelId: string | null }>(`SELECT role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return { kind: 'user', userId: user.id, role: r.role as RoleCode, roleAssignmentId: user.roleAssignmentId, courtId: r.courtId, panelId: r.panelId, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}
async function viewOf(user: TestUser, s: Setup) {
  const snapshot = await caseSnapshot(s.file, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(s.file, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}
const seen = async (user: TestUser, s: Setup) => JSON.stringify(await viewOf(user, s), (_key, v: unknown) => (typeof v === 'bigint' ? String(v) : v));

const openDraft = (user: TestUser, s: Setup, partyId: string, kind: string) =>
  as(user).then((c) => c.post<{ draftId: string }>(`/api/v1/cases/${s.file}/brief-drafts`, { partyId, kind }));
const putClaims = (user: TestUser, draftId: string, claims: unknown) =>
  as(user).then((c) => c.post<{ claims: unknown[]; fee: { totalCents: number } | null }>(`/api/v1/brief-drafts/${draftId}/claims`, { claims }));
/** A draft of the given kind with its text and its claims, ready to file. */
async function draftOf(user: TestUser, s: Setup, partyId: string, kind: string, claims: readonly object[] = [DAMAGES]): Promise<string> {
  const draft = await openDraft(user, s, partyId, kind);
  expect(draft.status, describeResponse(draft)).toBe(200);
  const draftId = draft.data?.draftId ?? '';
  const text = await (await as(user)).post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: نلتمس الحكم بالطلب المفصل أدناه.' });
  expect(text.status, describeResponse(text)).toBe(200);
  if (claims.length > 0) {
    const put = await putClaims(user, draftId, claims);
    expect(put.status, describeResponse(put)).toBe(200);
  }
  return draftId;
}
const counterClaim = (s: Setup, claims?: readonly object[]) => draftOf(s.defense, s, s.scenario.defendantPartyId, 'COUNTER_CLAIM', claims);
const act = (user: TestUser, s: Setup, code: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
  as(user).then((c) => c.post<Record<string, unknown>>(`/api/v1/cases/${s.file}/actions/${code}`, { secret: SECRET, ...body }, headers ? { headers } : undefined));
const code = (res: { json: unknown }) => (res.json as { error?: { code?: string } }).error?.code;

/** The fee the platform's own engine computes for the claims, by the table in force. */
async function feeOf(claims: readonly { nature: string; amountCents: number | null }[]): Promise<number> {
  return assessCourtFee({ claims: claims as Parameters<typeof assessCourtFee>[0]['claims'], filing: 'COUNTER_CLAIM', schedule: await feeSchedule(clock.now()) }).totalCents;
}
const paid = async (claims: readonly { nature: string; amountCents: number | null }[] = [DAMAGES], outcome = 'SUCCEEDED') => ({ payment: { outcome, amountCents: await feeOf(claims), claimsSha256: claimsSha256(claims) } });
async function fileCounterClaim(s: Setup, claims: readonly { nature: string; amountCents: number | null }[] = [DAMAGES]): Promise<string> {
  const res = await act(s.defense, s, FILE, { draftId: await counterClaim(s, claims), ...(await paid(claims)) });
  expect(res.status, describeResponse(res)).toBe(200);
  return res.data?.briefId as string;
}

/** What a filing leaves: briefs, claims beside the application's, payments, treasury entries, assessments. */
const left = async (s: Setup) => ({
  briefs: await count(`SELECT count(*) FROM "Brief" WHERE "caseFileId" = $1`, [s.file]),
  claims: await count(`SELECT count(*) FROM "Claim" WHERE "caseFileId" = $1 AND category <> 'PRINCIPAL'`, [s.file]),
  payments: await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1`, [s.file]),
  treasury: await count(`SELECT count(*) FROM "TreasuryEntry" WHERE "caseFileId" = $1`, [s.file]),
  fees: await count(`SELECT count(*) FROM "FeeAssessment" WHERE "caseFileId" = $1`, [s.file]),
});
const NOTHING = { briefs: 0, claims: 0, payments: 0, treasury: 0, fees: 0 };
const told = (user: TestUser, s: Setup, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.file, templateKey]);

beforeAll(() => {
  loadRuleTables();
});

// ---------------------------------------------------------------------------

describe('lot 4ط: the kind of a claim and whose it is', () => {
  it('refuses a counter claim of the claimant, and an additional or corrective application of the defendant', async () => {
    const s = await setup();
    const cases: [TestUser, string, string][] = [
      [s.plaintiff, s.scenario.plaintiffPartyId, 'COUNTER_CLAIM'],
      [s.defense, s.scenario.defendantPartyId, 'ADDITIONAL_APPLICATION'],
      [s.defense, s.scenario.defendantPartyId, 'CORRECTIVE_APPLICATION'],
      [s.defense, s.scenario.defendantPartyId, 'ANYTHING'],
    ];
    for (const [user, party, kind] of cases) expect((await openDraft(user, s, party, kind)).status, kind).toBe(422);
    // Nor by the registry, on paper, for a party whose claim it is not.
    expect((await openDraft(s.clerk, s, s.scenario.plaintiffPartyId, 'COUNTER_CLAIM')).status).toBe(422);
    // Nor once the draft is open, should its kind be another's by then.
    const draftId = await counterClaim(s);
    await sql(`UPDATE "BriefDraft" SET kind = 'ADDITIONAL_APPLICATION' WHERE id = $1`, [draftId]);
    expect((await act(s.defense, s, FILE, { draftId, ...(await paid()) })).status).toBe(422);
    expect(await left(s)).toEqual(NOTHING);
  });

  it('is filed by counsel of its party alone', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    for (const user of [s.plaintiff, s.judge]) expect([403, 404]).toContain((await act(user, s, FILE, { draftId, ...(await paid()) })).status);
    expect([403, 404]).toContain((await act(s.scenario.users.otherLawyer, s, FILE, { draftId, ...(await paid()) })).status);
    expect(await left(s)).toEqual(NOTHING);
  });
});

describe('lot 4ط: the claims of the draft', () => {
  it('are its author’s to state, read strictly', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    for (const user of [s.plaintiff, s.judge, s.scenario.users.otherLawyer]) expect([403, 404]).toContain((await putClaims(user, draftId, [DAMAGES])).status);
    for (const bad of [[{ ...DAMAGES, nature: 'ANYTHING' }], [{ ...DAMAGES, amountCents: -5 }], [{ ...DAMAGES, amountCents: 1.5 }], [{ ...DAMAGES, feeCents: 1 }], 'claims', Array.from({ length: 51 }, () => DAMAGES)])
      expect((await putClaims(s.defense, draftId, bad)).status).toBe(422);
    const put = await putClaims(s.defense, draftId, [DAMAGES, { nature: 'COSTS', amountCents: null }]);
    expect(put.data?.claims).toHaveLength(2);
    expect(put.data?.fee?.totalCents).toBe(await feeOf([DAMAGES, { nature: 'COSTS', amountCents: null }]));
  });

  it('are required of a claim, and not of a corrective application, which owes no fee without them', async () => {
    const s = await setup();
    const empty = await counterClaim(s, []);
    const refused = await act(s.defense, s, FILE, { draftId: empty });
    expect(refused.status, describeResponse(refused)).toBe(422);
    expect(code(refused)).toBe('CLAIMS_REQUIRED');
    const corrective = await draftOf(s.plaintiff, s, s.scenario.plaintiffPartyId, 'CORRECTIVE_APPLICATION', []);
    // A payment where nothing is owed is refused, not kept.
    expect((await act(s.plaintiff, s, FILE, { draftId: corrective, payment: { outcome: 'SUCCEEDED', amountCents: 100, claimsSha256: 'a'.repeat(64) } })).status).toBe(422);
    const filed = await act(s.plaintiff, s, FILE, { draftId: corrective });
    expect(filed.status, describeResponse(filed)).toBe(200);
    expect(await left(s)).toEqual({ ...NOTHING, briefs: 1 });
    expect(await told(s.judge, s, 'notifications.case.application-filed')).toBe(1);
  });
});

describe('lot 4ط: the fee is the platform’s to compute, and is paid with the filing', () => {
  it('files nothing without its payment, nor at another amount than the one computed', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    const unpaid = await act(s.defense, s, FILE, { draftId });
    expect(unpaid.status, describeResponse(unpaid)).toBe(422);
    expect(code(unpaid)).toBe('CLAIM_FEE_REQUIRED');
    const fee = await feeOf([DAMAGES]);
    for (const amountCents of [1, fee - 1, fee + 1]) {
      const other = await act(s.defense, s, FILE, { draftId, payment: { ...(await paid()).payment, amountCents } });
      expect(other.status, describeResponse(other)).toBe(409);
      expect(code(other)).toBe('CLAIM_FEE_CHANGED');
    }
    for (const payment of [{ outcome: 'SUCCEEDED' }, { outcome: 'SUCCEEDED', amountCents: fee }, { ...(await paid()).payment, outcome: 'ANYTHING' }, { ...(await paid()).payment, operationRef: 'X' }])
      expect((await act(s.defense, s, FILE, { draftId, payment })).status).toBe(422);
    expect((await act(s.defense, s, FILE, { draftId, ...(await paid()), secret: 'not-the-secret' })).status).toBe(422);
    expect(await left(s)).toEqual(NOTHING);
  });

  it('leaves nothing of a payment that failed or was given up, and files once it succeeds', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    for (const outcome of ['FAILED', 'CANCELLED']) {
      const res = await act(s.defense, s, FILE, { draftId, ...(await paid([DAMAGES], outcome)) });
      expect(res.status, describeResponse(res)).toBe(402);
    }
    expect(await left(s)).toEqual(NOTHING);
    const res = await act(s.defense, s, FILE, { draftId, ...(await paid()) });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(res.data).toMatchObject({ fee: { amountCents: await feeOf([DAMAGES]) } });
    expect(await left(s)).toEqual({ briefs: 1, claims: 1, payments: 1, treasury: 1, fees: 1 });
    expect(await one(`SELECT category::text AS category, nature::text AS nature, "amountCents"::int AS amount, "partyId" FROM "Claim" WHERE "caseFileId" = $1 AND category <> 'PRINCIPAL'`, [s.file])).toEqual({
      category: 'COUNTER',
      nature: 'DAMAGES',
      amount: DAMAGES.amountCents,
      partyId: s.scenario.defendantPartyId,
    });
    expect((await act(s.defense, s, FILE, { draftId, ...(await paid()) })).status).toBe(404);
  });

  it('takes one payment of two requests racing on the draft, and answers a repeated key with its first result', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    const body = { draftId, ...(await paid()) };
    const raced = await Promise.all([act(s.defense, s, FILE, body), act(s.defense, s, FILE, body)]);
    expect(raced.map((r) => r.status).filter((x) => x === 200)).toHaveLength(1);
    expect(await left(s)).toMatchObject({ briefs: 1, payments: 1, treasury: 1 });

    const again = { draftId: await counterClaim(s), ...(await paid()) };
    const key = { 'idempotency-key': randomUUID() };
    const first = await act(s.defense, s, FILE, again, key);
    const second = await act(s.defense, s, FILE, again, key);
    expect(second.status, describeResponse(second)).toBe(200);
    expect(second.data).toEqual(first.data);
    expect(await left(s)).toMatchObject({ briefs: 2, payments: 2, treasury: 2 });
  });

  it('charges the claims a reply carries, and none of a reply without claims', async () => {
    const s = await setup();
    const plain = await draftOf(s.defense, s, s.scenario.defendantPartyId, 'REPLY', []);
    expect((await act(s.defense, s, FILE, { draftId: plain })).status).toBe(200);
    const carrying = await draftOf(s.defense, s, s.scenario.defendantPartyId, 'REPLY');
    expect((await act(s.defense, s, FILE, { draftId: carrying })).status).toBe(422);
    expect((await act(s.defense, s, FILE, { draftId: carrying, ...(await paid()) })).status).toBe(200);
    // The rapporteur is told of each for what it is.
    expect(await told(s.judge, s, 'notifications.case.brief-filed')).toBe(1);
    expect(await told(s.judge, s, 'notifications.case.brief-with-claims-filed')).toBe(1);
    expect(await left(s)).toEqual({ briefs: 2, claims: 1, payments: 1, treasury: 1, fees: 1 });
  });

  it('is taken at the counter for a claim filed on paper', async () => {
    const s = await setup();
    const draft = await openDraft(s.clerk, s, s.scenario.defendantPartyId, 'COUNTER_CLAIM');
    const draftId = draft.data?.draftId ?? '';
    const scan = await (await as(s.clerk)).post(`/api/v1/brief-drafts/${draftId}/main`, undefined, { query: { name: 'scan.pdf' }, rawBody: Buffer.from(pdfBytes('scan')), headers: { 'content-type': 'application/octet-stream' } });
    expect(scan.status, describeResponse(scan)).toBe(200);
    expect((await putClaims(s.clerk, draftId, [DAMAGES])).status).toBe(200);
    expect((await act(s.clerk, s, PAPER, { draftId, originalLocation: 'الرف 4' })).status).toBe(422);
    const filed = await act(s.clerk, s, PAPER, { draftId, originalLocation: 'الرف 4', ...(await paid()) });
    expect(filed.status, describeResponse(filed)).toBe(200);
    expect(await one(`SELECT method::text AS method, "payerUserId", "payerPartyId" FROM "Payment" WHERE "caseFileId" = $1`, [s.file])).toEqual({ method: 'COUNTER', payerUserId: null, payerPartyId: s.scenario.defendantPartyId });
  });
});

describe('lot 4ط: a claim not served yet is the court’s and its filer’s (س74)', () => {
  it('hides from the opponent the claim, its fee, its payment, its events and every notification', async () => {
    const s = await setup();
    const claims = [{ ...DAMAGES, amountCents: 7_654_300, description: MARK }];
    const before = await viewOf(s.plaintiff, s);
    const briefId = await fileCounterClaim(s, claims);
    const fee = await feeOf(claims);
    const { operationRef } = await one<{ operationRef: string }>(`SELECT "operationRef" FROM "Payment" WHERE "caseFileId" = $1`, [s.file]);

    for (const reader of [s.judge, s.defense, s.clerk]) {
      const view = await viewOf(reader, s);
      if (view.tabs.includes('claims')) expect(view.claims.filter((c) => c.category === 'COUNTER')).toHaveLength(1);
      expect(view.briefs.find((b) => b.id === briefId)?.claims).toHaveLength(1);
    }
    expect((await viewOf(s.defense, s)).payments.payments).toHaveLength(1);

    const opponent = await viewOf(s.plaintiff, s);
    expect(opponent.claims).toEqual(before.claims);
    expect(opponent.payments).toEqual(before.payments);
    expect(opponent.briefs).toEqual(before.briefs);
    expect(opponent.timeline).toEqual(before.timeline);
    const all = await seen(s.plaintiff, s);
    for (const secret of [MARK, '7654300', String(fee), operationRef, briefId]) expect(all).not.toContain(secret);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2`, [s.plaintiff.id, s.file])).toBe(0);
    expect(await told(s.judge, s, 'notifications.case.claim-filed')).toBe(1);
  });

  it('opens to the opponent once the rapporteur serves it, as a brief does', async () => {
    const s = await setup();
    const briefId = await fileCounterClaim(s);
    for (const user of [s.plaintiff, s.defense, s.clerk]) expect((await act(user, s, SERVE, { briefId, partyIds: [s.scenario.plaintiffPartyId] })).status).toBe(403);
    const served = await act(s.judge, s, SERVE, { briefId, partyIds: [s.scenario.plaintiffPartyId] });
    expect(served.status, describeResponse(served)).toBe(200);
    // He is told that a claim was served, not a mere brief (R4I-6).
    expect(await told(s.plaintiff, s, 'notifications.case.deposited.claim')).toBe(1);
    expect(await told(s.plaintiff, s, 'notifications.case.deposited.brief')).toBe(0);
    const view = await viewOf(s.plaintiff, s);
    expect(view.claims.filter((c) => c.category === 'COUNTER')).toMatchObject([{ nature: 'DAMAGES', amountCents: BigInt(DAMAGES.amountCents) }]);
    expect(view.payments.payments).toHaveLength(1);
  });

  it('is matched by the cashier with its own claims, and leaves the control of the application’s fee as it was', async () => {
    const s = await setup();
    await fileCounterClaim(s);
    const cashier = await createUser({ roles: ['CLERK_CASHIER'], label: `cashier-${randomUUID().slice(0, 6)}` });
    const ledger = await cashierLedger(await subjectOf(cashier), { mode: 'demo', demoToolsEnabled: true, now: clock.now() });
    const row = ledger.payments.find((p) => p.caseFile?.id === s.file);
    expect(row).toMatchObject({ purpose: 'CLAIM_FEE', amountCents: BigInt(await feeOf([DAMAGES])), assessedCents: BigInt(await feeOf([DAMAGES])) });
  });
});

describe('lot 4ط: when a claim is filed', () => {
  it('takes no claim, nor its fee, once the case is declared ready (art. 106; س117)', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    await sql(`UPDATE "CaseFile" SET status = 'READY' WHERE id = $1`, [s.file]);
    const res = await act(s.defense, s, FILE, { draftId, ...(await paid()) });
    expect(res.status, describeResponse(res)).toBe(409);
    expect(code(res)).toBe('CLAIMS_NOT_ADMITTED');
    expect(await left(s)).toEqual(NOTHING);
  });

  it('meets no time to reply and opens no month: a claim is no conclusions (arts. 6 and 104)', async () => {
    const s = await setup();
    const granted = await act(s.judge, s, 'case.order.reply-deadline', { partyIds: [s.scenario.defendantPartyId], days: 10 });
    expect(granted.status, describeResponse(granted)).toBe(200);
    const statuses = () => sql<{ code: string; status: string }>(`SELECT "ruleCode" AS code, status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 ORDER BY 1`, [s.file]);
    await fileCounterClaim(s);
    expect(await statuses()).toEqual([{ code: 'REPLY', status: 'RUNNING' }]);
    const reply = await draftOf(s.defense, s, s.scenario.defendantPartyId, 'REPLY', []);
    expect((await act(s.defense, s, FILE, { draftId: reply })).status).toBe(200);
    expect(await statuses()).toEqual([{ code: 'REPLY', status: 'MET' }, { code: 'RETURN_TO_HEARING', status: 'RUNNING' }]);
  });
});

describe('lot 4ط: a claim filed is written once', () => {
  it('is neither changed nor deleted in the database', async () => {
    const s = await setup();
    const briefId = await fileCounterClaim(s);
    await expect(sql(`UPDATE "Claim" SET "amountCents" = 1 WHERE "briefId" = $1`, [briefId])).rejects.toThrow(/Claim_guard/);
    await expect(sql(`UPDATE "Claim" SET "briefId" = NULL WHERE "briefId" = $1`, [briefId])).rejects.toThrow(/Claim_guard/);
    await expect(sql(`DELETE FROM "ClaimParty" WHERE "claimId" IN (SELECT id FROM "Claim" WHERE "briefId" = $1)`, [briefId])).rejects.toThrow(/Claim_guard/);
    await expect(sql(`DELETE FROM "Claim" WHERE "briefId" = $1`, [briefId])).rejects.toThrow();
  });
});

describe('lot 4ط: what the review found', () => {
  it('R4I-1: the orders towards the prosecution name each kind for what it is', () => {
    const writing = { signer: 'القاضي', role: 'المقرر', basis: () => 'المادة 27', days: String };
    const named = new Set<string>();
    for (const kind of BRIEF_KINDS) {
      const { intro } = prosecutionBody({ act: 'INCOMPETENCE_CONFIRMED', kind, partyName: 'طرف', raisedOn: '2026-12-01' }, writing);
      const { paragraphs } = prosecutionBody({ act: 'FILE_PRESENTATION', briefs: [{ kind, textSha256: 'b'.repeat(64) }] }, writing);
      named.add(`${intro}|${paragraphs.join('|')}`);
    }
    expect(named.size).toBe(BRIEF_KINDS.length);
  });

  it('R4I-2: files the claims its author was shown, never others of the same fee', async () => {
    const s = await setup();
    const draftId = await counterClaim(s);
    const shown = await paid();
    expect((await putClaims(s.defense, draftId, [{ nature: 'DEBT', amountCents: DAMAGES.amountCents }])).status).toBe(200);
    const stale = await act(s.defense, s, FILE, { draftId, ...shown });
    expect(stale.status, describeResponse(stale)).toBe(409);
    expect(code(stale)).toBe('CLAIM_FEE_CHANGED');
    expect(await left(s)).toEqual(NOTHING);
  });

  it('R4I-3: a claim changed in the database is found by the verification of the log', async () => {
    const s = await setup();
    const briefId = await fileCounterClaim(s, [DAMAGES, { nature: 'COSTS', amountCents: null }]);
    expect((await verifyRecordedTexts()).mismatches).toEqual([]);
    await sql(`ALTER TABLE "Claim" DISABLE TRIGGER "Claim_guard"`);
    try {
      await sql(`UPDATE "Claim" SET "amountCents" = 100 WHERE "briefId" = $1 AND nature = 'DAMAGES'`, [briefId]);
      expect((await verifyRecordedTexts()).mismatches).toContain(briefId);
      await sql(`UPDATE "Claim" SET "amountCents" = $2 WHERE "briefId" = $1 AND nature = 'DAMAGES'`, [briefId, DAMAGES.amountCents]);
    } finally {
      await sql(`ALTER TABLE "Claim" ENABLE TRIGGER "Claim_guard"`);
    }
    expect((await verifyRecordedTexts()).mismatches).toEqual([]);
  });

  it('R4I-4: the demo seed leaves alone a file a visitor registered under one of its numbers', async () => {
    const s = await setup();
    const court = await createCourt();
    const file = await createCaseFile({ courtId: court.id, status: 'IN_PREPARATION', number: 1246 });
    for (const [position, side] of ['PLAINTIFF', 'DEFENDANT'].entries())
      await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, $3::"PartySide", 'NATURAL', 'طرف مفترض', $4)`, [randomUUID(), file.id, side, position]);
    await sql(
      `INSERT INTO "FilingDraft" (id, "ownerUserId", "ownerRoleAssignmentId", channel, status, "createdAt", "updatedAt", "filedAt", "caseFileId") VALUES ($1, $2, $3, 'ELECTRONIC', 'FILED', now(), now(), now(), $4)`,
      [randomUUID(), s.plaintiff.id, s.plaintiff.roleAssignmentId, file.id],
    );
    expect(await seedClaimFiles({ firstInstance: court.id } as Parameters<typeof seedClaimFiles>[0], SECRET)).toBe(0);
    expect(await left({ ...s, file: file.id })).toEqual(NOTHING);
  });

  it('R4I-5: the printed receipt of the application names the payment of the application', async () => {
    const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../../src/server/filings/generated.ts', import.meta.url), 'utf8'));
    const receipt = source.slice(source.indexOf('export async function issueFilingReceipt'));
    expect(receipt.slice(0, receipt.indexOf('fees:'))).toContain("purpose: 'COURT_FEE'");
  });
});
