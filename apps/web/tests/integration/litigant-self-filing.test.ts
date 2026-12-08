// Decision 120, lot 3 (docs/phases/phase-2.md, «إعادة ضبط المرحلة على التصور»;
// docs/security/phase-2-memo.md, rows 35 to 41 and 43 to 45), written before the
// code: a natural person without a lawyer files from his own account, for himself
// only, as the single plaintiff, and only where representation by a lawyer is not
// mandatory (Law 66.23, art. 38; Law 58.25, arts. 30 and 96). So:
//   - the server writes the plaintiff's name and national identity number from the
//     account, never from the browser; a card with another plaintiff, with nobody
//     ticked, or with a plaintiff who is not a natural person is refused at signing,
//     with no file, no number consumed and the refusal recorded (rows 35 and 37);
//   - a draft and its payment belong to the role assignment that opened them: another
//     litigant, a lawyer, and the same user under his other role meet a draft that does
//     not exist on every route, and nothing changes; the drafts list is the role's (row 36);
//   - once filed, no representation is created for him: his plaintiff party is linked to
//     his account and carries his acceptance of electronic service and his electronic
//     address, and he opens his file; another litigant does not (row 37);
//   - an account not verified is refused the signature, the payment and its settlement (row 38);
//   - the declaration of art. 627 is explicit in the request of the signature, never
//     assumed; it is recorded by an event with its date and time (row 39);
//   - the commercial register lookup stays closed to litigants (row 40);
//   - no event carries his name or his identity number (row 41);
//   - LAWYER_REQUIRED: a case of the written procedure, a general case above the ceiling
//     of art. 30, or one with a claim not valued, is refused at signing, at payment and at
//     settlement, and nothing is registered; a lawyer still files every type (rows 43 to 45);
//   - a litigant holds fewer open drafts than a lawyer.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SECURITY_POLICY, type UserSubject } from '@mahkama/core';
import { draftsOf } from '@/server/filings/lists';
import { setCommercialRegisterForTests } from '@/server/registers/commercial';
import { forgetRuleCache } from '@/server/rules/store';
import { MODEL_CASE_APPLICATION_TEXT } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { capturingEvents, count, one, sql, type EventRow } from '../helpers/db';
import { createCourt, createUser, roleAssignmentOf, theCourt, type CourtFixture, type TestUser } from '../helpers/factories';
import { attestAll, getDraft, giveSigningSecret, openPayment, pasteApplication, runJobs, settle, updateDraft, upload, type DraftView, type FiledCase } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

interface Cast {
  readonly litigant: TestUser;
  /** a litigant for the refusals of his own card, and one for LAWYER_REQUIRED: each holds few open drafts */
  readonly ownLitigant: TestUser;
  readonly requiredLitigant: TestUser;
  readonly otherLitigant: TestUser;
  readonly dual: TestUser;
  readonly unverified: TestUser;
  readonly lawyer: TestUser;
}
let cast: Cast;
let general: CourtFixture;
const secrets = new Map<string, string>();
const identity = new Map<string, string>();
const clients = new Map<string, Client>();

async function as(name: keyof Cast | 'dualLawyer'): Promise<Client> {
  let client = clients.get(name);
  if (!client) {
    client = name === 'dual' ? await login(cast.dual, { role: 'LITIGANT' }) : name === 'dualLawyer' ? await login(cast.dual, { role: 'LAWYER' }) : await login(cast[name]);
    clients.set(name, client);
  }
  return client;
}

beforeEach(async () => {
  await sql(`DELETE FROM "RateLimitHit" WHERE key LIKE 'uploads:%' OR key LIKE 'filing-writes:%' OR key LIKE 'filing-pastes:%'`);
});

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  // A general first-instance court: the cases of the oral procedure and the claims of art. 30 are its own.
  general = await createCourt();
  await sql(`UPDATE "Court" SET specialty = 'GENERAL' WHERE id = $1`, [general.id]);
  cast = {
    litigant: await createUser({ roles: ['LITIGANT'], label: 'self-litigant' }),
    ownLitigant: await createUser({ roles: ['LITIGANT'], label: 'own-card-litigant' }),
    requiredLitigant: await createUser({ roles: ['LITIGANT'], label: 'required-litigant' }),
    otherLitigant: await createUser({ roles: ['LITIGANT'], label: 'other-litigant' }),
    dual: await createUser({ roles: ['LITIGANT', 'LAWYER'], label: 'dual-role' }),
    unverified: await createUser({ roles: ['LITIGANT'], label: 'unverified-litigant' }),
    lawyer: await createUser({ roles: ['LAWYER'], label: 'self-lawyer' }),
  };
  let n = 0;
  for (const user of [cast.litigant, cast.ownLitigant, cast.requiredLitigant, cast.otherLitigant, cast.dual, cast.unverified, cast.lawyer]) {
    n += 1;
    const number = `ITEST-CIN-${String(1000 + n)}`;
    trackSensitive('name', number);
    identity.set(user.id, number);
    await sql(`UPDATE "User" SET "nationalIdNumber" = $2 WHERE id = $1`, [user.id, number]);
    secrets.set(user.id, await giveSigningSecret(user.id));
  }
}, 120_000);

// ---------------------------------------------------------------------------

const refusals = (events: readonly EventRow[]) => events.filter((e) => e.action === 'access.denied' || e.action === 'filing.refused');

async function expectRefused(fn: () => Promise<ApiResponse>, status: number, code?: string): Promise<EventRow[]> {
  const { result, events } = await capturingEvents(fn);
  expect(result.status, describeResponse(result)).toBe(status);
  if (code) expect(result.code).toBe(code);
  expect(refusals(events).length, 'the refusal is recorded').toBeGreaterThan(0);
  return events;
}

type Card = DraftView['draft']['card'];
type Party = Card['parties'][number];
type Claim = Card['claims'][number];

const SELF: Party = { key: 'self', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'اسم كتبه المتصفح', idNumber: 'TYPED-0000', quality: 'مدعية', representedByFiler: true };
const DEFENDANT: Party = {
  key: 'defendant',
  side: 'DEFENDANT',
  personKind: 'NATURAL',
  name: 'السيد المدعى عليه',
  quality: 'مدعى عليه',
  domicile: { value: 'الدار البيضاء، حي المثال، رقم 9', locality: 'casablanca', source: 'DECLARED' },
};
const NO_AMOUNT: Claim = { key: 'alimony', nature: 'OTHER', amountCents: null, description: 'نفقة' };

const card = (parties: readonly Party[] = [SELF, DEFENDANT], claims: readonly Claim[] = [NO_AMOUNT]): Card => ({ parties: [...parties], summary: 'طلب نفقة.', claims: [...claims] });

function expectOk(res: ApiResponse, what: string): void {
  expect(res.status, `${what}: ${describeResponse(res)}`).toBe(200);
}

/** A litigant's draft ready to sign: the case type, the general court, the application, the card attested. */
async function prepareSelfDraft(client: Client, options: { caseType?: string; card?: Card; courtId?: string } = {}): Promise<string> {
  const created = await client.post<{ draftId: string }>('/api/v1/filings', {});
  expectOk(created, 'new filing');
  const draftId = created.data!.draftId;
  expectOk(await updateDraft(client, draftId, { caseType: options.caseType ?? '1602', courtId: options.courtId ?? general.id }), 'case type and court');
  expectOk(await pasteApplication(client, draftId, MODEL_CASE_APPLICATION_TEXT), 'paste application');
  await runJobs();
  expectOk(await updateDraft(client, draftId, { card: options.card ?? card() }), 'case card');
  await attestAll(client, draftId);
  return draftId;
}

const signSelf = (client: Client, draftId: string, secret: string, declaration: Record<string, unknown> = { eServiceAccepted: true }) =>
  client.post<{ signatureId: string; registered: FiledCase | null }>(`/api/v1/filings/${draftId}/submit`, { secret, ...declaration });

const blockingCodes = (view: DraftView) => view.checks.filter((c) => c.level === 'BLOCKING').map((c) => c.code);
const caseFiles = () => count('SELECT count(*) FROM "CaseFile"');
const sequences = async () => (await sql<{ s: string | null }>('SELECT coalesce(sum("lastNumber"), 0)::text AS s FROM "CaseSequence"'))[0]?.s ?? '0';
const signaturesOf = (draftId: string) => count('SELECT count(*) FROM "FilingSignature" WHERE "draftId" = $1', [draftId]);
const intentsOf = (draftId: string) => count('SELECT count(*) FROM "PaymentIntent" WHERE "draftId" = $1', [draftId]);
const statusOf = async (draftId: string) => (await one<{ status: string }>('SELECT status::text AS status FROM "FilingDraft" WHERE id = $1', [draftId])).status;

// ---------------------------------------------------------------------------

describe('a litigant files for himself in a case of the oral procedure', () => {
  it('opens his draft with himself as the plaintiff, from his account', async () => {
    const client = await as('litigant');
    const created = await client.post<{ draftId: string }>('/api/v1/filings', {});
    expectOk(created, 'new filing');
    const view = await getDraft(client, created.data!.draftId);
    const plaintiffs = view.draft.card.parties.filter((p) => p.side === 'PLAINTIFF');
    expect(plaintiffs).toHaveLength(1);
    expect(plaintiffs[0]).toMatchObject({ personKind: 'NATURAL', name: cast.litigant.fullName, idNumber: identity.get(cast.litigant.id), representedByFiler: true });
  });

  it('writes his name and identity number from the account, whatever the browser sends (memo row 35)', async () => {
    const client = await as('litigant');
    const draftId = await prepareSelfDraft(client);
    const view = await getDraft(client, draftId);
    const self = view.draft.card.parties.find((p) => p.representedByFiler === true);
    expect(self?.name).toBe(cast.litigant.fullName);
    expect(self?.idNumber).toBe(identity.get(cast.litigant.id));
    expect(blockingCodes(view)).toEqual([]);
  });

  it('refuses the signature without the declaration of art. 627, and records it (memo row 39)', async () => {
    const client = await as('litigant');
    const draftId = await prepareSelfDraft(client);
    const secret = secrets.get(cast.litigant.id)!;
    await expectRefused(() => signSelf(client, draftId, secret, {}), 422, 'ESERVICE_DECLARATION_REQUIRED');
    await expectRefused(() => signSelf(client, draftId, secret, { eServiceAccepted: false }), 422, 'ESERVICE_DECLARATION_REQUIRED');
    expect(await signaturesOf(draftId)).toBe(0);
    // The secret was not spent on a refused declaration: the signature still goes through.
    expectOk(await signSelf(client, draftId, secret), 'sign with the declaration');
  });

  it('records the declaration with its date and time, and files without any representation: his party is linked to his account with his acceptance, and he opens his file (memo rows 37, 39 and 41)', async () => {
    const client = await as('litigant');
    const { result: filed, events } = await capturingEvents(async () => {
      const draftId = await prepareSelfDraft(client);
      const signed = await signSelf(client, draftId, secrets.get(cast.litigant.id)!);
      expectOk(signed, 'sign');
      const { intentId } = await openPayment(client, draftId);
      const settled = await settle(client, intentId, 'SUCCEEDED');
      expectOk(settled, 'pay');
      expect(settled.data!.registered, 'the payment that succeeds registers the file').not.toBeNull();
      await runJobs();
      return { draftId, signatureId: signed.data!.signatureId, ...settled.data!.registered! };
    });

    // The declaration: an event of its own, with the signature it goes with, dated by the event itself.
    const declared = events.filter((e) => e.action === 'filing.eservice.declared');
    expect(declared).toHaveLength(1);
    expect(declared[0]!.details).toMatchObject({ draftId: filed.draftId, signatureId: filed.signatureId });
    expect(declared[0]!.actorUserId).toBe(cast.litigant.id);
    const signature = await one<{ eServiceAcceptedAt: Date | null; signerRole: string }>(`SELECT "eServiceAcceptedAt", "signerRole" FROM "FilingSignature" WHERE id = $1`, [filed.signatureId]);
    expect(signature.signerRole).toBe('LITIGANT');
    expect(signature.eServiceAcceptedAt).not.toBeNull();

    // No representation: he is not his own lawyer.
    expect(await count(`SELECT count(*) FROM "Representation" r JOIN "CaseParty" p ON p.id = r."partyId" WHERE p."caseFileId" = $1`, [filed.caseFileId])).toBe(0);
    const plaintiffs = await sql<{ id: string; displayName: string; idNumber: string | null; litigantUserId: string | null; eServiceAcceptedAt: Date | null; personKind: string }>(
      `SELECT id, "displayName", "idNumber", "litigantUserId", "eServiceAcceptedAt", "personKind"::text AS "personKind" FROM "CaseParty" WHERE "caseFileId" = $1 AND side = 'PLAINTIFF'`,
      [filed.caseFileId],
    );
    expect(plaintiffs).toHaveLength(1);
    expect(plaintiffs[0]).toMatchObject({ displayName: cast.litigant.fullName, idNumber: identity.get(cast.litigant.id), litigantUserId: cast.litigant.id, personKind: 'NATURAL' });
    expect(plaintiffs[0]!.eServiceAcceptedAt?.getTime()).toBe(signature.eServiceAcceptedAt?.getTime());
    // His electronic address is the account's, from the platform.
    const electronic = await sql<{ value: string; source: string }>(`SELECT value, source::text AS source FROM "PartyAddress" WHERE "partyId" = $1 AND kind = 'ELECTRONIC'`, [plaintiffs[0]!.id]);
    expect(electronic).toEqual([{ value: cast.litigant.email, source: 'PLATFORM' }]);
    // No other party is linked to his account.
    expect(await count(`SELECT count(*) FROM "CaseParty" WHERE "caseFileId" = $1 AND "litigantUserId" IS NOT NULL`, [filed.caseFileId])).toBe(1);

    // He opens his file; another litigant meets a file that does not exist.
    expectOk(await client.get(`/api/v1/cases/${filed.caseFileId}/available-actions`), 'his file');
    const other = await as('otherLitigant');
    expect((await other.get(`/api/v1/cases/${filed.caseFileId}/available-actions`)).status).toBe(404);

    // No event carries his name or his identity number (memo row 41).
    const text = JSON.stringify(events.map((e) => e.details));
    expect(text).not.toContain(cast.litigant.fullName);
    expect(text).not.toContain(identity.get(cast.litigant.id)!);
    expect(text).not.toContain(cast.litigant.email);
  });
});

describe('a litigant files for nobody but himself (memo rows 35 and 37)', () => {
  async function expectBlockedAtSigning(draftId: string, code: string): Promise<void> {
    const client = await as('ownLitigant');
    expect(blockingCodes(await getDraft(client, draftId))).toContain(code);
    const files = await caseFiles();
    const numbers = await sequences();
    await expectRefused(() => signSelf(client, draftId, secrets.get(cast.ownLitigant.id)!), 409, 'DRAFT_INCOMPLETE');
    expect(await signaturesOf(draftId)).toBe(0);
    expect(await caseFiles()).toBe(files);
    expect(await sequences()).toBe(numbers);
  }

  it('refuses a card with another plaintiff beside him', async () => {
    const other = { ...SELF, key: 'other', name: 'مدع آخر', idNumber: 'OTHER-0001', representedByFiler: false } as Party;
    await expectBlockedAtSigning(await prepareSelfDraft(await as('ownLitigant'), { card: card([SELF, other, DEFENDANT]) }), 'LITIGANT_OTHER_PLAINTIFF');
  });

  it('refuses a card where he does not tick himself as the plaintiff', async () => {
    await expectBlockedAtSigning(await prepareSelfDraft(await as('ownLitigant'), { card: card([{ ...SELF, representedByFiler: false }, DEFENDANT]) }), 'LITIGANT_NOT_PLAINTIFF');
  });

  it('refuses a plaintiff who is not a natural person', async () => {
    const company = { key: 'self', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة', idNumber: 'RC-0001', representedByFiler: true } as Party;
    await expectBlockedAtSigning(await prepareSelfDraft(await as('ownLitigant'), { card: card([company, DEFENDANT]) }), 'LITIGANT_NOT_NATURAL_PERSON');
  });

  it('refuses to tick a defendant as himself: the card’s schema refuses it', async () => {
    const client = await as('ownLitigant');
    const draftId = await prepareSelfDraft(client);
    await expectRefused(() => updateDraft(client, draftId, { card: card([SELF, { ...DEFENDANT, representedByFiler: true }]) }), 422, 'INVALID_INPUT');
  });
});

describe('a draft and its payment belong to the role assignment that opened them (memo row 36)', () => {
  async function expectNothingReachable(client: Client, draftId: string, intentId: string | null): Promise<void> {
    const before = await one<{ updatedAt: Date; card: unknown }>(`SELECT "updatedAt", card FROM "FilingDraft" WHERE id = $1`, [draftId]);
    await expectRefused(() => client.get(`/api/v1/filings/${draftId}`), 404);
    await expectRefused(() => updateDraft(client, draftId, { caseType: '1702' }), 404);
    await expectRefused(() => pasteApplication(client, draftId, 'نص'), 404);
    await expectRefused(() => upload(client, draftId, { kind: 'EXHIBIT', name: 'e.pdf', bytes: pdfBytes('exhibit'), title: 'وثيقة', nature: 'ORIGINAL' }), 404);
    await expectRefused(() => client.post(`/api/v1/filings/${draftId}/payment`, {}), 404);
    await expectRefused(() => client.post(`/api/v1/filings/${draftId}/submit`, { secret: 'x', eServiceAccepted: true }), 404);
    if (intentId) await expectRefused(() => settle(client, intentId, 'SUCCEEDED'), 404);
    const after = await one<{ updatedAt: Date; card: unknown }>(`SELECT "updatedAt", card FROM "FilingDraft" WHERE id = $1`, [draftId]);
    expect(after).toEqual(before);
    if (intentId) expect((await one<{ status: string }>(`SELECT status::text AS status FROM "PaymentIntent" WHERE id = $1`, [intentId])).status).toBe('PENDING');
  }

  it('answers another litigant and a lawyer as for a draft that does not exist, and changes nothing', async () => {
    const owner = await as('litigant');
    const draftId = await prepareSelfDraft(owner);
    expectOk(await signSelf(owner, draftId, secrets.get(cast.litigant.id)!), 'sign');
    const { intentId } = await openPayment(owner, draftId);
    await expectNothingReachable(await as('otherLitigant'), draftId, intentId);
    await expectNothingReachable(await as('lawyer'), draftId, intentId);
  });

  it('keeps a dual-role user’s litigant draft from his lawyer session, and his lawyer draft from his litigant session', async () => {
    const asLitigant = await as('dual');
    const asLawyer = await as('dualLawyer');
    const litigantDraft = await prepareSelfDraft(asLitigant);
    expectOk(await signSelf(asLitigant, litigantDraft, secrets.get(cast.dual.id)!), 'sign as litigant');
    const { intentId } = await openPayment(asLitigant, litigantDraft);
    await expectNothingReachable(asLawyer, litigantDraft, intentId);

    const created = await asLawyer.post<{ draftId: string }>('/api/v1/filings', {});
    expectOk(created, 'lawyer draft');
    await expectNothingReachable(asLitigant, created.data!.draftId, null);

    // Each list is the role's own.
    const owned = await one<{ ownerRoleAssignmentId: string }>(`SELECT "ownerRoleAssignmentId" FROM "FilingDraft" WHERE id = $1`, [litigantDraft]);
    expect(owned.ownerRoleAssignmentId).toBe(roleAssignmentOf(cast.dual, 'LITIGANT'));
    const listOf = async (role: 'LITIGANT' | 'LAWYER') => {
      const subject: UserSubject = {
        kind: 'user',
        userId: cast.dual.id,
        role,
        roleAssignmentId: roleAssignmentOf(cast.dual, role),
        courtId: null,
        panelId: null,
        organizationId: null,
        isDemoAccount: false,
        roleCount: 2,
        verificationStatus: 'VERIFIED_SIMULATED',
      };
      return (await draftsOf(subject, { mode: 'demo', demoToolsEnabled: true })).rows.map((d) => d.id);
    };
    expect(await listOf('LITIGANT')).toContain(litigantDraft);
    expect(await listOf('LITIGANT')).not.toContain(created.data!.draftId);
    expect(await listOf('LAWYER')).toContain(created.data!.draftId);
    expect(await listOf('LAWYER')).not.toContain(litigantDraft);
  });
});

describe('an account not verified is refused the signature and the payment (memo row 38)', () => {
  const setVerification = (user: TestUser, status: 'UNVERIFIED' | 'VERIFIED_SIMULATED') =>
    sql(`UPDATE "RoleAssignment" SET "verificationStatus" = $2::"VerificationStatus" WHERE id = $1`, [user.roleAssignmentId, status]);

  it('refuses the signature, then the payment, then its settlement, each recorded', async () => {
    const client = await as('unverified');
    const secret = secrets.get(cast.unverified.id)!;
    const draftId = await prepareSelfDraft(client);
    await setVerification(cast.unverified, 'UNVERIFIED');
    try {
      await expectRefused(() => signSelf(client, draftId, secret), 403);
      expect(await signaturesOf(draftId)).toBe(0);

      await setVerification(cast.unverified, 'VERIFIED_SIMULATED');
      expectOk(await signSelf(client, draftId, secret), 'sign once verified');
      await setVerification(cast.unverified, 'UNVERIFIED');
      await expectRefused(() => client.post(`/api/v1/filings/${draftId}/payment`, {}), 403);
      expect(await intentsOf(draftId)).toBe(0);

      await setVerification(cast.unverified, 'VERIFIED_SIMULATED');
      const { intentId } = await openPayment(client, draftId);
      await setVerification(cast.unverified, 'UNVERIFIED');
      const files = await caseFiles();
      await expectRefused(() => settle(client, intentId, 'SUCCEEDED'), 403);
      expect(await caseFiles()).toBe(files);
      expect(await statusOf(draftId)).toBe('DRAFT');
    } finally {
      await setVerification(cast.unverified, 'VERIFIED_SIMULATED');
    }
  });
});

describe('the commercial register stays closed to litigants (memo row 40)', () => {
  it('refuses the lookup, and records the refusal', async () => {
    await expectRefused(async () => (await as('litigant')).get('/api/v1/registers/commercial', { query: { number: 'RC-DEMO-1001' } }), 403);
  });
});

describe('LAWYER_REQUIRED: a litigant files alone only where a lawyer is not mandatory (memo rows 43 to 45)', () => {
  const valued = (...amounts: number[]): Claim[] => amounts.map((amountCents, i) => ({ key: `c${String(i)}`, nature: 'DEBT', amountCents }));

  async function expectLawyerRequired(draftId: string): Promise<void> {
    const client = await as('requiredLitigant');
    const view = await getDraft(client, draftId);
    expect(view.checks.find((c) => c.code === 'LAWYER_REQUIRED')?.level).toBe('BLOCKING');
    const files = await caseFiles();
    const numbers = await sequences();
    await expectRefused(() => signSelf(client, draftId, secrets.get(cast.requiredLitigant.id)!), 409, 'DRAFT_INCOMPLETE');
    // Unsigned, the draft opens no payment: the core refuses it (decision 120, memo row 30).
    await expectRefused(() => client.post(`/api/v1/filings/${draftId}/payment`, {}), 403);
    expect(await signaturesOf(draftId)).toBe(0);
    expect(await intentsOf(draftId)).toBe(0);
    expect(await caseFiles()).toBe(files);
    expect(await sequences()).toBe(numbers);
  }

  it('refuses a case of the written procedure', async () => {
    await expectLawyerRequired(await prepareSelfDraft(await as('requiredLitigant'), { caseType: '1603' }));
    await expectLawyerRequired(await prepareSelfDraft(await as('requiredLitigant'), { caseType: '1703' }));
  });

  it('refuses a general case above the ceiling of art. 30, and one with a claim not valued', async () => {
    await expectLawyerRequired(await prepareSelfDraft(await as('requiredLitigant'), { caseType: '1201', card: card([SELF, DEFENDANT], valued(600_000, 400_001)) }));
    await expectLawyerRequired(await prepareSelfDraft(await as('requiredLitigant'), { caseType: '1201', card: card([SELF, DEFENDANT], [...valued(500_000), NO_AMOUNT]) }));
  });

  it('refuses a commercial case before a commercial court, whatever its value', async () => {
    const court = await theCourt();
    await expectLawyerRequired(await prepareSelfDraft(await as('requiredLitigant'), { caseType: '8201', courtId: court.id, card: card([SELF, DEFENDANT], valued(500_000)) }));
  });

  it('allows a general case within the ceiling, every claim valued', async () => {
    const client = await as('requiredLitigant');
    const draftId = await prepareSelfDraft(client, { caseType: '1201', card: card([SELF, DEFENDANT], valued(600_000, 400_000)) });
    expect((await getDraft(client, draftId)).checks.map((c) => c.code)).not.toContain('LAWYER_REQUIRED');
    expectOk(await signSelf(client, draftId, secrets.get(cast.requiredLitigant.id)!), 'sign');
  });

  it('checks again at payment and at settlement: a table in force that no longer allows it stops both, and nothing is registered', async () => {
    const client = await as('requiredLitigant');
    const draftId = await prepareSelfDraft(client, { caseType: '1201', card: card([SELF, DEFENDANT], valued(900_000)) });
    expectOk(await signSelf(client, draftId, secrets.get(cast.requiredLitigant.id)!), 'sign');
    // The ceiling of the table in force lowered behind the draft's back: nothing the signature is bound to changes.
    const lower = async (ceilingCents: number) => {
      await sql(
        `UPDATE "RuleSet" SET content = jsonb_set(content, '{lastInstance,ceilingCents}', to_jsonb($1::int)) WHERE kind = 'JURISDICTION' AND "validTo" IS NULL`,
        [ceilingCents],
      );
      forgetRuleCache();
    };
    try {
      await lower(100);
      await expectRefused(() => client.post(`/api/v1/filings/${draftId}/payment`, {}), 409, 'DRAFT_INCOMPLETE');
      expect(await intentsOf(draftId)).toBe(0);

      await lower(1_000_000);
      const { intentId } = await openPayment(client, draftId);
      await lower(100);
      const files = await caseFiles();
      await expectRefused(() => settle(client, intentId, 'SUCCEEDED'), 409, 'PAYMENT_LAPSED');
      expect(await caseFiles()).toBe(files);
      expect(await statusOf(draftId)).toBe('DRAFT');
      expect(await count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1`, [draftId])).toBe(0);
    } finally {
      await lower(1_000_000);
    }
  });

  it('lets a lawyer file every type: a case of the written procedure before the general court', async () => {
    const client = await as('lawyer');
    const plaintiff = { ...SELF, name: 'موكل المحامي', idNumber: 'CLIENT-0001' } as Party;
    const draftId = await prepareSelfDraft(client, { caseType: '1603', card: card([plaintiff, DEFENDANT], valued(90_000_000)) });
    expect((await getDraft(client, draftId)).checks.map((c) => c.code)).not.toContain('LAWYER_REQUIRED');
    expectOk(await client.post(`/api/v1/filings/${draftId}/submit`, { secret: secrets.get(cast.lawyer.id)! }), 'lawyer signs');
    const { intentId } = await openPayment(client, draftId);
    const settled = await settle(client, intentId, 'SUCCEEDED');
    expectOk(settled, 'pay');
    expect(settled.data!.registered).not.toBeNull();
    // The lawyer acts for his client: the plaintiff keeps the name the card gives, and the lawyer is his counsel.
    const party = await one<{ displayName: string; litigantUserId: string | null; n: string }>(
      `SELECT p."displayName", p."litigantUserId", (SELECT count(*) FROM "Representation" r WHERE r."partyId" = p.id)::text AS n
       FROM "CaseParty" p WHERE p."caseFileId" = $1 AND p.side = 'PLAINTIFF'`,
      [settled.data!.registered!.caseFileId],
    );
    expect(party).toEqual({ displayName: 'موكل المحامي', litigantUserId: null, n: '1' });
  });
});

describe('a litigant holds fewer open drafts than a lawyer', () => {
  it('refuses a draft beyond the litigant’s cap', async () => {
    const user = await createUser({ roles: ['LITIGANT'], label: 'cap-litigant' });
    const client = await login(user);
    const cap = SECURITY_POLICY.filing.maxOpenDraftsLitigant;
    expect(cap).toBeLessThan(SECURITY_POLICY.filing.maxOpenDrafts);
    for (let i = 0; i < cap; i += 1) expectOk(await client.post('/api/v1/filings', {}), `draft ${String(i + 1)}`);
    await expectRefused(() => client.post('/api/v1/filings', {}), 409, 'DRAFT_LIMIT');
  });
});

// ---------------------------------------------------------------------------
// The review of decision 120 (docs/security/phase-2-rebaseline-review.md), written before the fixes.

describe('the review of decision 120: what a litigant files and what he sees', () => {
  let reviewer: TestUser;
  let reviewerSecret: string;
  beforeAll(async () => {
    reviewer = await createUser({ roles: ['LITIGANT'], label: 'review-litigant' });
    const number = 'ITEST-CIN-2001';
    trackSensitive('name', number);
    identity.set(reviewer.id, number);
    await sql(`UPDATE "User" SET "nationalIdNumber" = $2 WHERE id = $1`, [reviewer.id, number]);
    reviewerSecret = await giveSigningSecret(reviewer.id);
  });
  let reviewerClient: Client | null = null;
  const asReviewer = async () => (reviewerClient ??= await login(reviewer));
  const valued = (...amounts: number[]): Claim[] => amounts.map((amountCents, i) => ({ key: `c${String(i)}`, nature: 'DEBT', amountCents }));
  // Each test leaves no open draft behind: the litigant's cap is small.
  const closeOpenDrafts = () => sql(`DELETE FROM "FilingDraft" WHERE "ownerUserId" = $1 AND status = 'DRAFT' AND NOT EXISTS (SELECT 1 FROM "PaymentIntent" i WHERE i."draftId" = "FilingDraft".id) AND NOT EXISTS (SELECT 1 FROM "FilingSignature" s WHERE s."draftId" = "FilingDraft".id)`, [reviewer.id]).catch(() => undefined);

  it('C115-01: a written-procedure type that is no money claim needs a lawyer, whatever small amount is typed (1603, 1703, 1801)', async () => {
    for (const caseType of ['1603', '1703', '1801']) {
      const client = await asReviewer();
      const draftId = await prepareSelfDraft(client, { caseType, card: card([SELF, DEFENDANT], valued(100)) });
      const view = await getDraft(client, draftId);
      expect(view.checks.find((c) => c.code === 'LAWYER_REQUIRED')?.level, caseType).toBe('BLOCKING');
      const files = await caseFiles();
      await expectRefused(() => signSelf(client, draftId, reviewerSecret), 409, 'DRAFT_INCOMPLETE');
      expect(await signaturesOf(draftId)).toBe(0);
      expect(await caseFiles()).toBe(files);
      await closeOpenDrafts();
    }
  });

  it('SEC-115-03: his own plaintiff filed through an agent, or as incapable, is refused at signing', async () => {
    for (const party of [{ ...SELF, agent: { name: 'السيد الوكيل' } }, { ...SELF, capacityStatus: 'INCAPABLE' }] as Party[]) {
      const client = await asReviewer();
      const draftId = await prepareSelfDraft(client, { card: card([party, DEFENDANT]) });
      expect(blockingCodes(await getDraft(client, draftId))).toContain('LITIGANT_THROUGH_AGENT');
      await expectRefused(() => signSelf(client, draftId, reviewerSecret), 409, 'DRAFT_INCOMPLETE');
      expect(await signaturesOf(draftId)).toBe(0);
      await closeOpenDrafts();
    }
  });

  it('SEC-115-02: a litigant’s card never asks the commercial register: an address claimed from it is kept as declared, with no place', async () => {
    const calls: string[] = [];
    setCommercialRegisterForTests({
      component: { id: 'commercial-register', nameKey: 'components.commercialRegister.name', descriptionKey: 'components.commercialRegister.description', replacementKey: 'components.commercialRegister.replacement', implementation: 'test' },
      lookup: async (number) => {
        await Promise.resolve();
        calls.push(number);
        return { number, name: 'شركة الاختبار', legalForm: null, legalRepresentative: null, registeredOffice: 'الدار البيضاء، شارع الاختبار، رقم 1', locality: 'casablanca', branch: null, email: null };
      },
    });
    try {
      const company = {
        key: 'company',
        side: 'DEFENDANT',
        personKind: 'LEGAL',
        name: 'شركة الاختبار',
        idNumber: 'RC-TEST-0001',
        registeredOffice: { value: 'الدار البيضاء، شارع الاختبار، رقم 1', source: 'COMMERCIAL_REGISTER' },
      } as Party;
      const client = await asReviewer();
      const draftId = await prepareSelfDraft(client, { card: card([SELF, company]) });
      const saved = (await getDraft(client, draftId)).draft.card.parties.find((p) => p.key === 'company');
      expect(saved?.registeredOffice?.source).toBe('DECLARED');
      expect(saved?.registeredOffice?.locality).toBeUndefined();
      expect(calls).toEqual([]);
    } finally {
      setCommercialRegisterForTests(null);
      await closeOpenDrafts();
    }
  });

  it('C115-03: the signing screen shows the e-mail and phone his declaration names, and his card carries those, whatever the browser sends', async () => {
    const client = await asReviewer();
    const typed = { ...SELF, email: 'typed-elsewhere@example.test', phone: '+212 600 000 001' } as Party;
    const draftId = await prepareSelfDraft(client, { card: card([typed, DEFENDANT]) });
    const view = await getDraft(client, draftId);
    expect(view.filer).toMatchObject({ kind: 'LITIGANT', email: reviewer.email, phone: reviewer.phone });
    const self = view.draft.card.parties.find((p) => p.representedByFiler === true);
    expect(self?.email).toBe(reviewer.email);
    expect(self?.phone).toBe(reviewer.phone);
    // Signed and paid: the party registered carries the very values the card showed.
    expectOk(await signSelf(client, draftId, reviewerSecret), 'sign');
    const { intentId } = await openPayment(client, draftId);
    const settled = await settle(client, intentId, 'SUCCEEDED');
    expectOk(settled, 'pay');
    const addresses = await sql<{ kind: string; value: string }>(
      `SELECT a.kind::text AS kind, a.value FROM "PartyAddress" a JOIN "CaseParty" p ON p.id = a."partyId"
        WHERE p."caseFileId" = $1 AND p."litigantUserId" = $2 AND a.kind IN ('ELECTRONIC', 'PHONE') ORDER BY a.kind`,
      [settled.data!.registered!.caseFileId, reviewer.id],
    );
    expect(addresses).toEqual([
      { kind: 'ELECTRONIC', value: reviewer.email },
      { kind: 'PHONE', value: reviewer.phone },
    ]);
  });

  it('NEW-2: the e-mail and phone registered for him are those of the card he signed, even when his account holds a phone the card refuses', async () => {
    // An account made before the account and the card shared one format: a space after the plus sign.
    const odd = await createUser({ roles: ['LITIGANT'], label: 'odd-phone-litigant' });
    const number = 'ITEST-CIN-2002';
    trackSensitive('name', number);
    trackSensitive('phone', '+ 212 600 000 009');
    await sql(`UPDATE "User" SET "nationalIdNumber" = $2, phone = '+ 212 600 000 009' WHERE id = $1`, [odd.id, number]);
    const oddSecret = await giveSigningSecret(odd.id);
    const client = await login(odd);
    const draftId = await prepareSelfDraft(client);
    const signedCard = (await getDraft(client, draftId)).draft.card.parties.find((p) => p.representedByFiler === true);
    expect(signedCard?.email).toBe(odd.email);
    expectOk(await signSelf(client, draftId, oddSecret), 'sign');
    const { intentId } = await openPayment(client, draftId);
    const settled = await settle(client, intentId, 'SUCCEEDED');
    expectOk(settled, 'pay');
    const addresses = await sql<{ kind: string; value: string }>(
      `SELECT a.kind::text AS kind, a.value FROM "PartyAddress" a JOIN "CaseParty" p ON p.id = a."partyId"
        WHERE p."caseFileId" = $1 AND p."litigantUserId" = $2 AND a.kind IN ('ELECTRONIC', 'PHONE') ORDER BY a.kind`,
      [settled.data!.registered!.caseFileId, odd.id],
    );
    const fromCard = [
      ...(signedCard?.email ? [{ kind: 'ELECTRONIC', value: signedCard.email }] : []),
      ...(signedCard?.phone ? [{ kind: 'PHONE', value: signedCard.phone }] : []),
    ];
    expect(addresses).toEqual(fromCard);
  });

  it('C115-05: the first screen names the types of art. 30 the table lists, not every case before a first-instance court', async () => {
    const client = await asReviewer();
    const created = await client.post<{ draftId: string }>('/api/v1/filings', {});
    expectOk(created, 'new filing');
    const view = await getDraft(client, created.data!.draftId);
    expect(view.filer).toMatchObject({ kind: 'LITIGANT', lastInstanceCaseTypes: ['1201'] });
    await closeOpenDrafts();
  });
});
