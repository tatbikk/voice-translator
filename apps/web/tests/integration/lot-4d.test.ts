// Phase 4, lot 4د, written before the code: «الأمر بإجراء تحقيق», its service, the deposit of its sum at the court's
// cashier, the other party authorized, the measure abandoned, held or withdrawn, legal aid, F4-08 and F4-09
// (docs/phases/phase-4.md, «الشطر 4د»; decision 147, answers to س106 and س47; arts. 78, 83, 105, 116 to 119, 123, 126).
//   - The order: the rapporteur's alone, signed, by its form: an expertise names an expert of the roll who has an account,
//     the elements are numbered points, the sum is positive, the party charged with it is of the file; a legal-aid
//     reference must be one registered for that party in this case.
//   - Its service (س106): every party by its channel; the party charged with the sum is served itself, never at its
//     counsel's office alone (art. 78), and its counsel gets a copy; the deposit limit runs from the party's own service.
//   - The deposit: the charged party's counsel or the party itself, while its limit runs, the sum of the order alone,
//     once; a payment that failed records nothing. The expert reaches the file once the deposit is made.
//   - Once the limit ran out with nothing deposited: the other party authorized, or the measure abandoned.
//   - A site visit, an inquiry or a handwriting check is recorded held with its minutes, writing «تم تحقيق الدعوى».
//   - F4-08: the bailiff of a brief's envelope reads the brief and its exhibits the order served, nothing else.
//   - F4-09: the order granting time to reply is served by art. 83, the limit of a party running from its service.
import { randomUUID } from 'node:crypto';
import { moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { runDeemedServices } from '@/server/cases/deemed';
import { printOrderCopy } from '@/server/cases/order-print';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { envelopeAttachment, envelopeCopy } from '@/server/envelopes/box';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes, pngBytes } from '../helpers/samples';

useFreshDatabase();

const casePath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const SECRET = 'Signing-secret-2026';
const AMOUNT = 800_000;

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
  /** the plaintiff's own account, accepted for electronic service (art. 625): its personal service is electronic */
  readonly litigant: TestUser;
}

let rollEntryId: string;
let rollEntryWithoutAccount: string;
let expertOfRoll: TestUser;

async function setup(): Promise<Setup> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [litigant.id, scenario.plaintiffPartyId]);
  for (const user of [scenario.users.rapporteur, scenario.users.otherRapporteur, scenario.users.plaintiffLawyer, scenario.users.defenseLawyer]) {
    await giveSigningSecret(user.id, SECRET);
  }
  return { scenario, litigant };
}

const act = (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) =>
  as(user).then((c) => c.post<Record<string, unknown>>(casePath(fileId, code), body));

const expertiseOrder = (s: CaseScenario, extra: Record<string, unknown> = {}) => ({
  kind: 'EXPERTISE',
  source: 'ORDER',
  requestedByPartyId: s.plaintiffPartyId,
  points: ['ما هو مبلغ الرصيد المدين في الحساب الجاري؟', 'ما هي الفوائد المحتسبة إلى تاريخ الخبرة؟'],
  expertEntryId: rollEntryId,
  amountCents: AMOUNT,
  depositPartyId: s.plaintiffPartyId,
  secret: SECRET,
  ...extra,
});

const investigations = (fileId: string) => count(`SELECT count(*) FROM "Investigation" WHERE "caseFileId" = $1`, [fileId]);
const statusOf = async (fileId: string) => (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId])).status;
/** The facts of the file as the core reads them: «تم تحقيق الدعوى» is derived from its measures (lot 4و). */
const factsOf = async (fileId: string): Promise<readonly string[]> => (await caseSnapshot(fileId, clock.now()))?.facts ?? [];
const limits = (fileId: string, code: string) =>
  sql<{ partyId: string | null; status: string }>(`SELECT "partyId", status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2`, [fileId, code]);
/** The date of the measure and the signing secret, in the upload's header (never in its address). */
const held = Buffer.from(JSON.stringify({ secret: SECRET, heldOn: moroccoDay(new Date()) })).toString('base64url');
const lapseDeposit = (fileId: string) => sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'INVESTIGATION_DEPOSIT'`, [fileId]);

beforeAll(async () => {
  loadRuleTables();
  expertOfRoll = await createUser({ roles: ['EXPERT'], label: 'expert-roll' });
  rollEntryId = randomUUID();
  rollEntryWithoutAccount = randomUUID();
  await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبير ألف', 'ACCOUNTING', $2, now()), ($3, 'الخبير باء', 'ACCOUNTING', NULL, now())`, [
    rollEntryId,
    expertOfRoll.id,
    rollEntryWithoutAccount,
  ]);
});

// ---------------------------------------------------------------------------
// The order and its service

describe('lot 4د: «الأمر بإجراء تحقيق» is the rapporteur’s, by its form', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });

  it('is refused to counsel, the registry and another judge, without effect', async () => {
    const { scenario } = s;
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.otherRapporteur, expertOfRoll]) {
      const res = await act(user, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario));
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect(await investigations(scenario.caseFileId)).toBe(0);
  });

  it('refuses a wrong secret and a form out of the law, without effect', async () => {
    const { scenario } = s;
    const r = scenario.users.rapporteur;
    const cases: Record<string, unknown>[] = [
      { secret: 'not-the-secret' },
      { expertEntryId: undefined },
      { expertEntryId: rollEntryWithoutAccount },
      { expertEntryId: randomUUID() },
      { points: [] },
      { points: ['   '] },
      { amountCents: 0 },
      { amountCents: -5 },
      { depositPartyId: randomUUID(), requestedByPartyId: null },
      { kind: 'SITE_VISIT' },
      { kind: 'POLYGRAPH', expertEntryId: undefined },
      { source: 'PRELIMINARY_JUDGMENT' },
      { legalAidReference: 'MA-404/2026', amountCents: undefined },
    ];
    for (const extra of cases) {
      const res = await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario, extra));
      expect(res.status, `${JSON.stringify(extra)}: ${describeResponse(res)}`).toBe(422);
    }
    // A legal-aid decision registered for the other party, or another case, is no answer for this one.
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-77/2026', '2026-10-01', now())`, [
      randomUUID(),
      scenario.caseFileId,
      scenario.defendantPartyId,
    ]);
    const other = await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario, { legalAidReference: 'MA-77/2026', amountCents: undefined }));
    expect(other.status, describeResponse(other)).toBe(422);
    expect(await investigations(scenario.caseFileId)).toBe(0);
    expect(await statusOf(scenario.caseFileId)).toBe('IN_PREPARATION');
  });

  it('orders the expertise: the file in expertise, the party charged served itself and through its counsel (س106)', async () => {
    const { scenario, litigant } = s;
    const res = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario));
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await statusOf(scenario.caseFileId)).toBe('IN_EXPERTISE');
    expect(await factsOf(scenario.caseFileId)).toContain('INVESTIGATION_ONGOING');
    const row = await one<{ kind: string; expertUserId: string; depositAmountCents: bigint; depositPartyId: string; points: unknown }>(
      `SELECT kind, "expertUserId", "depositAmountCents", "depositPartyId", points FROM "Investigation" WHERE "caseFileId" = $1`,
      [scenario.caseFileId],
    );
    expect(row.kind).toBe('EXPERTISE');
    expect(row.expertUserId).toBe(expertOfRoll.id);
    expect(Number(row.depositAmountCents)).toBe(AMOUNT);
    expect(row.points).toHaveLength(2);
    // The party itself, in its own account, never at its counsel's office alone (art. 78); its counsel a copy.
    const plaintiff = await sql<{ purpose: string; status: string; channel: string; personal: boolean }>(
      `SELECT purpose, status::text AS status, channel::text AS channel, personal FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 ORDER BY purpose`,
      [scenario.caseFileId, scenario.plaintiffPartyId],
    );
    expect(plaintiff).toEqual([
      { purpose: 'INVESTIGATION_COUNSEL', status: 'SERVED', channel: 'ELECTRONIC', personal: false },
      { purpose: 'INVESTIGATION_ORDER', status: 'SERVED', channel: 'ELECTRONIC', personal: true },
    ]);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND kind = 'LEGAL_NOTIFICATION'`, [litigant.id, scenario.caseFileId])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND kind = 'LEGAL_NOTIFICATION'`, [scenario.users.plaintiffLawyer.id, scenario.caseFileId])).toBe(1);
    // The other party, served at its counsel's office: no charge on it.
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'INVESTIGATION_ORDER' AND status = 'SERVED'`, [scenario.caseFileId, scenario.defendantPartyId])).toBe(1);
    // The deposit limit runs against the party charged alone, once; the challenge limit against each party (art. 126).
    expect(await limits(scenario.caseFileId, 'INVESTIGATION_DEPOSIT')).toEqual([{ partyId: scenario.plaintiffPartyId, status: 'RUNNING' }]);
    expect((await limits(scenario.caseFileId, 'EXPERT_CHALLENGE')).map((l) => l.partyId).sort()).toEqual([scenario.plaintiffPartyId, scenario.defendantPartyId].sort());
    // Signed by the rapporteur.
    const documentId = (res.data as { documentId: string }).documentId;
    expect(await count(`SELECT count(*) FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1 AND s."signerUserId" = $2`, [documentId, scenario.users.rapporteur.id])).toBe(1);
  });

  it('keeps the expert out of the file before the deposit', async () => {
    const client = await as(expertOfRoll);
    // Appointed only (lot 4هـ; س75): he accepts or declines, and no act nor document of the file is his.
    const listed = await client.get<{ actions: { code: string }[] }>(`/api/v1/cases/${s.scenario.caseFileId}/available-actions`);
    expect(listed.data?.actions.map((a) => a.code).sort()).toEqual(['case.expert.accept', 'case.expert.decline']);
    expect((await client.get(`/api/v1/cases/${s.scenario.caseFileId}/documents/${s.scenario.applicationDocumentId}/file`)).status).toBe(404);
    expect((await client.get(`/api/v1/expert/missions/${s.scenario.caseFileId}/documents/${s.scenario.applicationDocumentId}`)).status).toBe(404);
  });

  it('is refused while a measure runs', async () => {
    const res = await act(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.investigation.order', expertiseOrder(s.scenario));
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect(await investigations(s.scenario.caseFileId)).toBe(1);
  });

  // -------------------------------------------------------------------------
  // The deposit

  it('refuses the deposit to the other party’s counsel and a sum sent by the browser', async () => {
    const { scenario } = s;
    const other = await act(scenario.users.defenseLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect([403, 404], describeResponse(other)).toContain(other.status);
    const sum = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED', amountCents: 1 });
    expect(sum.status, describeResponse(sum)).toBe(422);
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
  });

  it('records nothing for a payment that failed', async () => {
    const { scenario } = s;
    const res = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'FAILED' });
    expect(res.status, describeResponse(res)).toBe(402);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.investigation.deposit-failed'`, [scenario.caseFileId])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1 AND status = 'SUCCEEDED'`, [scenario.caseFileId])).toBe(0);
    expect((await one<{ depositedAt: Date | null }>(`SELECT "depositedAt" FROM "Investigation" WHERE "caseFileId" = $1`, [scenario.caseFileId])).depositedAt).toBeNull();
  });

  it('deposits the sum of the order at the cashier, once; the limit met; the rapporteur told; the expert reaches the file', async () => {
    const { scenario } = s;
    const res = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect(res.status, describeResponse(res)).toBe(200);
    const payment = await one<{ amountCents: bigint; purpose: string; payerPartyId: string }>(
      `SELECT "amountCents", purpose, "payerPartyId" FROM "Payment" WHERE "caseFileId" = $1 AND status = 'SUCCEEDED'`,
      [scenario.caseFileId],
    );
    expect({ ...payment, amountCents: Number(payment.amountCents) }).toEqual({ amountCents: AMOUNT, purpose: 'INVESTIGATION_DEPOSIT', payerPartyId: scenario.plaintiffPartyId });
    expect(await count(`SELECT count(*) FROM "TreasuryEntry" WHERE "caseFileId" = $1 AND direction = 'IN' AND purpose = 'INVESTIGATION_DEPOSIT'`, [scenario.caseFileId])).toBe(1);
    expect((await limits(scenario.caseFileId, 'INVESTIGATION_DEPOSIT'))[0]?.status).not.toBe('RUNNING');
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.investigation-deposited'`, [scenario.users.rapporteur.id, scenario.caseFileId])).toBe(1);
    const again = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect([403, 409], describeResponse(again)).toContain(again.status);
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1 AND status = 'SUCCEEDED'`, [scenario.caseFileId])).toBe(1);
    // The expert knows the file now, from his own space (the acts of his mission).
    expect((await (await as(expertOfRoll)).get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(200);
  });

  it('withdraws the measure with a reason, the rapporteur’s alone (art. 118)', async () => {
    const { scenario } = s;
    const counsel = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.withdraw', { reason: 'تبين وجه الحكم', secret: SECRET });
    expect([403, 404], describeResponse(counsel)).toContain(counsel.status);
    const bare = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.withdraw', { secret: SECRET });
    expect(bare.status, describeResponse(bare)).toBe(422);
    const res = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.withdraw', { reason: 'تبين للمحكمة وجه الحكم في القضية', secret: SECRET });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await statusOf(scenario.caseFileId)).toBe('IN_PREPARATION');
    expect(await factsOf(scenario.caseFileId)).not.toContain('INVESTIGATION_ONGOING');
    // Nothing of the measure withdrawn runs any more.
    expect((await limits(scenario.caseFileId, 'EXPERT_CHALLENGE')).map((l) => l.status)).toEqual(['CLOSED', 'CLOSED']);
    expect((await one<{ withdrawnAt: Date | null }>(`SELECT "withdrawnAt" FROM "Investigation" WHERE "caseFileId" = $1`, [scenario.caseFileId])).withdrawnAt).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The limit run out

describe('lot 4د: the deposit limit run out (art. 119, paras. 2 and 3)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
    const res = await act(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.investigation.order', expertiseOrder(s.scenario));
    if (res.status !== 200) throw new Error(describeResponse(res));
  });

  it('authorizes nobody and abandons nothing while the limit runs', async () => {
    const { scenario } = s;
    const early = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.authorize-other-party', { partyId: scenario.defendantPartyId, secret: SECRET });
    expect([403, 409], describeResponse(early)).toContain(early.status);
    const abandon = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.abandon', { secret: SECRET });
    expect([403, 409], describeResponse(abandon)).toContain(abandon.status);
  });

  it('refuses the deposit of the party charged once its limit ran out', async () => {
    const { scenario } = s;
    await lapseDeposit(scenario.caseFileId);
    const res = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect([403, 409], describeResponse(res)).toContain(res.status);
  });

  it('authorizes the other party, never the party charged, then the other party deposits', async () => {
    const { scenario } = s;
    const self = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.authorize-other-party', { partyId: scenario.plaintiffPartyId, secret: SECRET });
    expect(self.status, describeResponse(self)).toBe(422);
    const ok = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.authorize-other-party', { partyId: scenario.defendantPartyId, secret: SECRET });
    expect(ok.status, describeResponse(ok)).toBe(200);
    const deposit = await act(scenario.users.defenseLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect(deposit.status, describeResponse(deposit)).toBe(200);
    expect((await one<{ payerPartyId: string }>(`SELECT "payerPartyId" FROM "Payment" WHERE "caseFileId" = $1 AND status = 'SUCCEEDED'`, [scenario.caseFileId])).payerPartyId).toBe(scenario.defendantPartyId);
  });
});

describe('lot 4د: the measure abandoned', () => {
  it('returns the file to preparation once the limit ran out with nothing deposited', async () => {
    const { scenario } = await setup();
    const res = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario));
    expect(res.status, describeResponse(res)).toBe(200);
    await lapseDeposit(scenario.caseFileId);
    const counsel = await act(scenario.users.plaintiffLawyer, scenario.caseFileId, 'case.investigation.abandon', { secret: SECRET });
    expect([403, 404], describeResponse(counsel)).toContain(counsel.status);
    const ok = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.abandon', { secret: SECRET });
    expect(ok.status, describeResponse(ok)).toBe(200);
    expect(await statusOf(scenario.caseFileId)).toBe('IN_PREPARATION');
    expect(await factsOf(scenario.caseFileId)).not.toContain('INVESTIGATION_ONGOING');
    expect(await factsOf(scenario.caseFileId)).not.toContain('INVESTIGATION_HELD');
  });

  it('leaves no right to deposit behind it: a party authorized for a measure ended has none on the next', async () => {
    const { scenario } = await setup();
    const r = scenario.users.rapporteur;
    const deposits = async (user: TestUser) => {
      const listed = await (await as(user)).get(`/api/v1/cases/${scenario.caseFileId}/available-actions`);
      return JSON.stringify(listed.data).includes('case.investigation.deposit');
    };
    expect((await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario))).status).toBe(200);
    expect(await deposits(scenario.users.plaintiffLawyer)).toBe(true);
    expect(await deposits(scenario.users.defenseLawyer)).toBe(false);
    await lapseDeposit(scenario.caseFileId);
    expect((await act(r, scenario.caseFileId, 'case.investigation.authorize-other-party', { partyId: scenario.defendantPartyId, secret: SECRET })).status).toBe(200);
    expect(await deposits(scenario.users.defenseLawyer)).toBe(true);
    expect((await act(r, scenario.caseFileId, 'case.investigation.abandon', { secret: SECRET })).status).toBe(200);
    const next = await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario));
    expect(next.status, describeResponse(next)).toBe(200);
    expect(await deposits(scenario.users.defenseLawyer)).toBe(false);
    const refused = await act(scenario.users.defenseLawyer, scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect(refused.status, describeResponse(refused)).toBe(403);
    // The party charged again deposits within the limit of the new order, whatever ran out before.
    expect(await deposits(scenario.users.plaintiffLawyer)).toBe(true);
  });

  it('abandons no measure whose order is not served yet, though the limit of the one before ran out', async () => {
    const { scenario } = await setup();
    const r = scenario.users.rapporteur;
    expect((await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario))).status).toBe(200);
    await lapseDeposit(scenario.caseFileId);
    expect((await act(r, scenario.caseFileId, 'case.investigation.abandon', { secret: SECRET })).status).toBe(200);
    // The party charged has no account any more: its order waits for «تنفيذ».
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = NULL WHERE id = $1`, [scenario.plaintiffPartyId]);
    const next = await act(r, scenario.caseFileId, 'case.investigation.order', expertiseOrder(scenario));
    expect(next.status, describeResponse(next)).toBe(200);
    for (const [code, body] of [['case.investigation.abandon', {}], ['case.investigation.authorize-other-party', { partyId: scenario.defendantPartyId }]] as const) {
      const early = await act(r, scenario.caseFileId, code, { ...body, secret: SECRET });
      expect(early.status, `${code}: ${describeResponse(early)}`).toBe(403);
    }
  });
});

// ---------------------------------------------------------------------------
// Legal aid, and a measure held

describe('lot 4د: a site visit under legal aid, recorded held (س47; art. 106)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-12/2026', '2026-10-01', now())`, [
      randomUUID(),
      s.scenario.caseFileId,
      s.scenario.defendantPartyId,
    ]);
  });

  it('orders it with no sum and no deposit limit against the party under legal aid', async () => {
    const { scenario } = s;
    const res = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.investigation.order', {
      kind: 'SITE_VISIT',
      source: 'ORDER',
      requestedByPartyId: null,
      points: ['الوقوف على حالة المحل التجاري موضوع النزاع.'],
      depositPartyId: scenario.defendantPartyId,
      legalAidReference: 'MA-12/2026',
      secret: SECRET,
    });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await limits(scenario.caseFileId, 'INVESTIGATION_DEPOSIT')).toEqual([]);
    expect((await one<{ legalAidGrantId: string | null; depositAmountCents: bigint | null }>(`SELECT "legalAidGrantId", "depositAmountCents" FROM "Investigation" WHERE "caseFileId" = $1`, [scenario.caseFileId])).legalAidGrantId).not.toBeNull();
  });

  it('refuses a scan that is not a PDF, and anyone but the rapporteur', async () => {
    const { scenario } = s;
    const r = await as(scenario.users.rapporteur);
    const png = await r.post(`/api/v1/cases/${scenario.caseFileId}/uploads/case.investigation.held`, undefined, {
      query: { name: 'minutes.png' },
      rawBody: Buffer.from(pngBytes()),
      headers: { 'content-type': 'application/octet-stream', 'x-certificate': held },
    });
    expect(png.status, describeResponse(png)).toBe(422);
    const counsel = await (await as(scenario.users.plaintiffLawyer)).post(`/api/v1/cases/${scenario.caseFileId}/uploads/case.investigation.held`, undefined, {
      query: { name: 'minutes.pdf' },
      rawBody: Buffer.from(pdfBytes('minutes')),
      headers: { 'content-type': 'application/octet-stream', 'x-certificate': held },
    });
    expect([403, 404], describeResponse(counsel)).toContain(counsel.status);
    expect(await factsOf(scenario.caseFileId)).not.toContain('INVESTIGATION_HELD');
  });

  it('records it held with its minutes: «تم تحقيق الدعوى», the file back in preparation', async () => {
    const { scenario } = s;
    const r = await as(scenario.users.rapporteur);
    const res = await r.post(`/api/v1/cases/${scenario.caseFileId}/uploads/case.investigation.held`, undefined, {
      query: { name: 'minutes.pdf' },
      rawBody: Buffer.from(pdfBytes('minutes')),
      headers: { 'content-type': 'application/octet-stream', 'x-certificate': held },
    });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await statusOf(scenario.caseFileId)).toBe('IN_PREPARATION');
    const facts = await factsOf(scenario.caseFileId);
    expect(facts).toContain('INVESTIGATION_HELD');
    expect(facts).not.toContain('INVESTIGATION_ONGOING');
  });
});

// ---------------------------------------------------------------------------
// F4-09 and F4-08

describe('lot 4د: F4-09 and F4-08', () => {
  let s: Setup;
  let guarantorPartyId: string;
  beforeAll(async () => {
    s = await setup();
    guarantorPartyId = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'السيد جيم المفترض', 3)`, [guarantorPartyId, s.scenario.caseFileId]);
  });

  it('serves the order granting time to reply by art. 83: no limit runs against a party not served yet (F4-09)', async () => {
    const { scenario } = s;
    const res = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.order.reply-deadline', { partyIds: [scenario.defendantPartyId, guarantorPartyId], days: 10, secret: SECRET });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await limits(scenario.caseFileId, 'REPLY')).toEqual([{ partyId: scenario.defendantPartyId, status: 'RUNNING' }]);
    const envelope = await one<{ status: string; fixedDays: number }>(`SELECT status::text AS status, "fixedDays" FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'REPLY_ORDER'`, [
      scenario.caseFileId,
      guarantorPartyId,
    ]);
    expect(envelope).toEqual({ status: 'READY', fixedDays: 10 });
  });

  it('gives the bailiff of a brief’s envelope the brief’s documents served, nothing else of the file (F4-08)', async () => {
    const { scenario } = s;
    const client = await as(scenario.users.defenseLawyer);
    const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${scenario.caseFileId}/brief-drafts`, { partyId: scenario.defendantPartyId, kind: 'REPLY' });
    if (!draft.data) throw new Error(describeResponse(draft));
    await client.post(`/api/v1/brief-drafts/${draft.data.draftId}/text`, { text: 'أولا: في الشكل.' });
    await client.post(`/api/v1/brief-drafts/${draft.data.draftId}/exhibits`, undefined, {
      query: { name: 'receipt.pdf', title: 'وصل', nature: 'PHOTOCOPY' },
      rawBody: Buffer.from(pdfBytes()),
      headers: { 'content-type': 'application/octet-stream' },
    });
    const filed = await client.post<{ briefId: string }>(casePath(scenario.caseFileId, 'case.brief.file'), { draftId: draft.data.draftId, secret: SECRET });
    if (!filed.data) throw new Error(describeResponse(filed));
    const served = await act(scenario.users.rapporteur, scenario.caseFileId, 'case.brief.serve', { briefId: filed.data.briefId, partyIds: [guarantorPartyId], secret: SECRET });
    expect(served.status, describeResponse(served)).toBe(200);
    const envelope = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'BRIEF'`, [scenario.caseFileId, guarantorPartyId]);
    const exhibit = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" = $1`, [filed.data.briefId]);
    expect((await envelopeAttachment(envelope.id, exhibit.id))?.id).toBe(exhibit.id);
    // Another document of the file is no attachment of the envelope.
    const other = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND ("briefId" IS NULL OR "briefId" <> $2) LIMIT 1`, [scenario.caseFileId, filed.data.briefId]);
    expect(await envelopeAttachment(envelope.id, other.id)).toBeNull();
    // An envelope of another purpose carries none.
    const reply = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'REPLY_ORDER' LIMIT 1`, [scenario.caseFileId]);
    expect(await envelopeAttachment(reply.id, exhibit.id)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The independent review of the lot (docs/security/phase-4-review.md, R4D-1 to R4D-11): the party served by the bailiff.

const DAY = 86_400_000;
const ago = (days: number) => new Date(clock.now().getTime() - days * DAY);

/** A file whose plaintiff has counsel and no account of its own: an order served on it waits for the bailiff. */
async function withoutAccount(): Promise<CaseScenario> {
  const { scenario } = await setup();
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = NULL WHERE id = $1`, [scenario.plaintiffPartyId]);
  await sql(`UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2 WHERE id = $1`, [scenario.caseFileId, ago(60)]);
  return scenario;
}

/** The envelope of an order for a party, dispatched long ago, its certificate filed: its effect waits for the rapporteur. */
async function certificateFiled(s: CaseScenario, partyId: string, purpose: string): Promise<string> {
  const { id } = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = $3 AND status = 'READY' ORDER BY "createdAt" DESC LIMIT 1`, [s.caseFileId, partyId, purpose]);
  await sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = $2 WHERE id = $1`, [id, ago(40)]);
  await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", "recordedByUserId", "recordedAt", source) VALUES ($1, $2, $3, now(), 'PAPER')`, [randomUUID(), id, s.users.registrationClerk.id]);
  await sql(`UPDATE "Envelope" SET status = 'CERTIFICATE_FILED' WHERE id = $1`, [id]);
  return id;
}

const assess = (s: CaseScenario, outcome: 'served' | 'refused', envelopeId: string, occurredAt: Date) =>
  act(s.users.rapporteur, s.caseFileId, `case.certificate.assess.${outcome}`, { envelopeId, occurredAt: occurredAt.toISOString(), secret: SECRET });

describe('lot 4د review: the party served by the bailiff', () => {
  it('lets the party charged deposit from the order on, whenever its certificate is assessed; then no limit opens (R4D-3)', async () => {
    const s = await withoutAccount();
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', expertiseOrder(s))).status).toBe(200);
    expect(await limits(s.caseFileId, 'INVESTIGATION_DEPOSIT')).toEqual([]);
    const envelopeId = await certificateFiled(s, s.plaintiffPartyId, 'INVESTIGATION_ORDER');
    // Not served yet as far as the court knows: nothing is abandoned.
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.abandon', { secret: SECRET })).status).toBe(403);
    const deposit = await act(s.users.plaintiffLawyer, s.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
    expect(deposit.status, describeResponse(deposit)).toBe(200);
    const assessed = await assess(s, 'served', envelopeId, ago(20));
    expect(assessed.status, describeResponse(assessed)).toBe(200);
    expect(await limits(s.caseFileId, 'INVESTIGATION_DEPOSIT')).toEqual([]);
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.abandon', { secret: SECRET })).status).toBe(403);
  });

  it('deems the order of a measure and the order granting time to reply served on the tenth day after a refusal (R4D-1; art. 85)', async () => {
    const s = await withoutAccount();
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', expertiseOrder(s))).status).toBe(200);
    const measure = await certificateFiled(s, s.plaintiffPartyId, 'INVESTIGATION_ORDER');
    expect((await assess(s, 'refused', measure, ago(12))).status).toBe(200);
    // The defendant's side: a guarantor without counsel, who refuses the order granting it time to reply.
    const other = await withoutAccount();
    const guarantor = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'السيد دال المفترض', 3)`, [guarantor, other.caseFileId]);
    expect((await act(other.users.rapporteur, other.caseFileId, 'case.order.reply-deadline', { partyIds: [guarantor], days: 1, secret: SECRET })).status).toBe(200);
    const reply = await certificateFiled(other, guarantor, 'REPLY_ORDER');
    expect((await assess(other, 'refused', reply, ago(14))).status).toBe(200);
    expect((await caseSnapshot(other.caseFileId, clock.now()))?.facts).not.toContain('REPLIES_LAPSED');

    // Served since by another order: that is another document, and this one keeps its tenth day (F4-10).
    expect((await act(other.users.rapporteur, other.caseFileId, 'case.order.reply-deadline', { partyIds: [guarantor], days: 1, secret: SECRET })).status).toBe(200);
    expect((await assess(other, 'served', await certificateFiled(other, guarantor, 'REPLY_ORDER'), ago(6))).status).toBe(200);
    expect(await runDeemedServices(clock.now())).toBe(2);
    for (const id of [measure, reply]) expect((await one<{ at: Date | null }>(`SELECT "deemedServedAt" AS at FROM "Envelope" WHERE id = $1`, [id])).at).not.toBeNull();
    expect((await limits(s.caseFileId, 'INVESTIGATION_DEPOSIT')).map((l) => l.partyId)).toEqual([s.plaintiffPartyId]);
    // The day granted ran from the tenth day, and is over: the file is held by the refusal no more.
    expect((await caseSnapshot(other.caseFileId, clock.now()))?.facts).toContain('REPLIES_LAPSED');
  });

  it('holds no file for an order granting time refused by a party whose service was exhausted (R4D-1)', async () => {
    const s = await withoutAccount();
    const guarantor = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'السيد هاء المفترض', 3)`, [guarantor, s.caseFileId]);
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.order.reply-deadline', { partyIds: [guarantor, s.defendantPartyId], days: 5, secret: SECRET })).status).toBe(200);
    await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY'`, [s.caseFileId]);
    const reply = await certificateFiled(s, guarantor, 'REPLY_ORDER');
    expect((await assess(s, 'refused', reply, ago(1))).status).toBe(200);
    expect((await caseSnapshot(s.caseFileId, clock.now()))?.facts).not.toContain('REPLIES_LAPSED');
    await sql(`UPDATE "CaseParty" SET facts = array_append(facts, 'SERVICE_EXHAUSTED') WHERE id = $1`, [guarantor]);
    expect((await caseSnapshot(s.caseFileId, clock.now()))?.facts).toContain('REPLIES_LAPSED');
  });

  it('prints the order the bailiff serves, and every order of the lot (R4D-2, R4D-4)', async () => {
    const s = await withoutAccount();
    const ordered = await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', expertiseOrder(s));
    await printOrderCopy(String(ordered.data?.documentId));
    const envelope = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'INVESTIGATION_ORDER'`, [s.caseFileId, s.plaintiffPartyId]);
    expect((await envelopeCopy(envelope.id))?.docType).toBe('ORDER_COPY');
    const withdrawn = await act(s.users.rapporteur, s.caseFileId, 'case.investigation.withdraw', { reason: 'تبين وجه الحكم في القضية', secret: SECRET });
    await printOrderCopy(String(withdrawn.data?.documentId));
    const granted = await act(s.users.rapporteur, s.caseFileId, 'case.order.reply-deadline', { partyIds: [s.defendantPartyId], days: 5, secret: SECRET });
    await printOrderCopy(String(granted.data?.documentId));
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER_COPY'`, [s.caseFileId])).toBe(3);
  });

  it('dispatches no order of a measure that ended (R4D-10), and keeps its expert out (R4D-6)', async () => {
    const s = await withoutAccount();
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', expertiseOrder(s))).status).toBe(200);
    expect((await act(s.users.plaintiffLawyer, s.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' })).status).toBe(200);
    const mission = async () => (await (await as(expertOfRoll)).get(`/api/v1/cases/${s.caseFileId}/available-actions`)).status;
    expect(await mission()).toBe(200);
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.withdraw', { reason: 'تبين وجه الحكم في القضية', secret: SECRET })).status).toBe(200);
    expect(await mission()).toBe(404);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY'`, [s.caseFileId])).toBe(0);
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'INVESTIGATION_ORDER'`, [s.caseFileId, s.plaintiffPartyId])).status).toBe('SUPERSEDED');
  });
});

describe('lot 4د review: what the other party reads, and the date of a measure', () => {
  it('tells the staff of an administration without counsel what became of the measure (F4-29; review of lot 5ب, R5B-7)', async () => {
    const { scenario: s } = await setup();
    const organizationId = randomUUID();
    await sql(`INSERT INTO "Organization" (id, name, kind) VALUES ($1, 'إدارة الاختبار', 'PUBLIC_ADMINISTRATION')`, [organizationId]);
    const supervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'measure-supervisor' });
    const visit = { kind: 'SITE_VISIT', source: 'ORDER', requestedByPartyId: null, points: ['الوقوف على حالة المحل.'], secret: SECRET };
    expect((await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', { ...visit, depositPartyId: s.plaintiffPartyId, amountCents: AMOUNT })).status).toBe(200);
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [s.defendantPartyId]);
    await sql(`UPDATE "CaseParty" SET "organizationId" = $2 WHERE id = $1`, [s.defendantPartyId, organizationId]);
    const res = await act(s.users.rapporteur, s.caseFileId, 'case.investigation.withdraw', { reason: 'تبين وجه الحكم في القضية', secret: SECRET });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.case.investigation-withdrawn'`, [supervisor.id, s.caseFileId])).toBe(1);
  });

  it('tells it neither the legal-aid reference (R4D-7) nor a payment that failed (R4D-8)', async () => {
    const { scenario: s } = await setup();
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-31/2026', '2026-10-01', now())`, [randomUUID(), s.caseFileId, s.defendantPartyId]);
    const visit = { kind: 'SITE_VISIT', source: 'ORDER', requestedByPartyId: null, points: ['الوقوف على حالة المحل.'], secret: SECRET };
    const aided = await act(s.users.rapporteur, s.caseFileId, 'case.investigation.order', { ...visit, depositPartyId: s.defendantPartyId, legalAidReference: 'MA-31/2026' });
    expect(aided.status, describeResponse(aided)).toBe(200);
    const file = await (await as(s.users.plaintiffLawyer)).get(`/api/v1/cases/${s.caseFileId}/documents/${String(aided.data?.documentId)}/file`);
    expect(JSON.stringify(file)).not.toContain('MA-31/2026');
    // A date before its order is no date of the measure (R4D-9).
    const early = Buffer.from(JSON.stringify({ secret: SECRET, heldOn: '2026-01-05' })).toString('base64url');
    const res = await (await as(s.users.rapporteur)).post(`/api/v1/cases/${s.caseFileId}/uploads/case.investigation.held`, undefined, {
      query: { name: 'minutes.pdf' },
      rawBody: Buffer.from(pdfBytes('minutes')),
      headers: { 'content-type': 'application/octet-stream', 'x-certificate': early },
    });
    expect(res.status, describeResponse(res)).toBe(422);

    const { scenario: other } = await setup();
    expect((await act(other.users.rapporteur, other.caseFileId, 'case.investigation.order', expertiseOrder(other))).status).toBe(200);
    expect((await act(other.users.plaintiffLawyer, other.caseFileId, 'case.investigation.deposit', { outcome: 'FAILED' })).status).toBe(402);
    const timelineOf = async (user: TestUser) => {
      const row = await one<{ role: RoleCode; courtId: string | null; panelId: string | null; organizationId: string | null }>(`SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
      const subject: UserSubject = { kind: 'user', userId: user.id, ...row, roleAssignmentId: user.roleAssignmentId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
      const snapshot = await caseSnapshot(other.caseFileId, clock.now());
      const view = snapshot ? await caseView(other.caseFileId, subject, snapshot) : null;
      if (!view) throw new Error('no view');
      return JSON.stringify(view.timeline);
    };
    expect(await timelineOf(other.users.rapporteur)).toContain('case.investigation.deposit-failed');
    expect(await timelineOf(other.users.defenseLawyer)).not.toContain('case.investigation.deposit-failed');
  });
});
