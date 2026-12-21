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
import { beforeAll, describe, expect, it } from 'vitest';
import { envelopeAttachment } from '@/server/envelopes/box';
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
const factsOf = async (fileId: string) => (await one<{ facts: string[] }>(`SELECT facts FROM "CaseFile" WHERE id = $1`, [fileId])).facts;
const limits = (fileId: string, code: string) =>
  sql<{ partyId: string | null; status: string }>(`SELECT "partyId", status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = $2`, [fileId, code]);
/** The date of the measure and the signing secret, in the upload's header (never in its address). */
const held = Buffer.from(JSON.stringify({ secret: SECRET, heldOn: '2026-12-10' })).toString('base64url');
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
    expect((await client.get(`/api/v1/cases/${s.scenario.caseFileId}`)).status).toBe(404);
    // Not even the acts of his mission: he knows nothing of the file yet.
    expect((await client.get(`/api/v1/cases/${s.scenario.caseFileId}/available-actions`)).status).toBe(404);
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
    // The expert knows the file now, from his own space (the acts of his mission), never its whole page.
    expect((await (await as(expertOfRoll)).get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(200);
    expect((await (await as(expertOfRoll)).get(`/api/v1/cases/${scenario.caseFileId}`)).status).toBe(404);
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
