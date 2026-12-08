// Decision 115, lot 3 (docs/phases/phase-2.md, «إعادة ضبط المرحلة على التصور»;
// docs/security/phase-2-memo.md, rows 35 to 41 and 43 to 45), written before the
// code: a natural person without a lawyer files from his own account, for himself
// only, as the single plaintiff, and only where representation by a lawyer is not
// mandatory. Law 66.23 on the legal profession, art. 38: lawyers alone represent
// the parties in every case except, first, the cases under the oral procedure of
// the code of civil procedure; Law 58.25, art. 96, lists them, item 1 being the
// cases the first-instance courts judge in first and last instance under art. 30
// (claims up to 10,000 dirhams). The rule is dated, sourced data: the procedure of
// each case type (rules/case-types.json) and the ceiling of art. 30
// (rules/jurisdiction.json), read by the blocking check LAWYER_REQUIRED.
import { describe, expect, it } from 'vitest';
import {
  CARD_SECTIONS,
  authorize,
  filerCounselByDefault,
  preSignatureChecks,
  ruleInForce,
  selfFilingGround,
  type AuthorizationContext,
  type CaseTypeRuleSet,
  type FilingCard,
  type JurisdictionRuleSet,
  type ReferralRuleSet,
  type Resource,
  type RoleCode,
  type Subject,
} from '../src/index';
import { readRules } from './rules/md-tables';

const NOW = new Date('2026-12-08T12:00:00Z');
const context: AuthorizationContext = { mode: 'demo', demoToolsEnabled: true, now: NOW };
// The tables in force from the day of decision 115, lot 3.
const ON = '2026-12-08';
const referrals = ruleInForce(readRules<ReferralRuleSet[]>('referrals.json'), ON)!;
const jurisdiction = ruleInForce(readRules<JurisdictionRuleSet[]>('jurisdiction.json'), ON)!;
const caseTypes = ruleInForce(readRules<CaseTypeRuleSet[]>('case-types.json'), ON)!;
const typeOf = (code: string) => {
  const found = caseTypes.types.find((t) => t.code === code);
  if (!found) throw new Error(`no case type ${code} in force on ${ON}`);
  return found;
};

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ASSIGNMENT = '33333333-3333-4333-8333-333333333333';
const OTHER_ASSIGNMENT = '66666666-6666-4666-8666-666666666666';

function subject(role: RoleCode, options: { userId?: string; roleAssignmentId?: string; verification?: 'VERIFIED_SIMULATED' | 'VERIFIED' | 'UNVERIFIED' } = {}): Subject {
  return {
    kind: 'user',
    userId: options.userId ?? USER,
    role,
    roleAssignmentId: options.roleAssignmentId ?? ASSIGNMENT,
    courtId: null,
    panelId: null,
    organizationId: null,
    isDemoAccount: true,
    roleCount: 2,
    verificationStatus: options.verification ?? 'VERIFIED_SIMULATED',
  };
}

const draft = (overrides: Partial<Extract<Resource, { kind: 'filing-draft' }>> = {}): Resource => ({
  kind: 'filing-draft',
  ownerUserId: USER,
  ownerRoleAssignmentId: ASSIGNMENT,
  channel: 'ELECTRONIC',
  courtId: null,
  status: 'DRAFT',
  paid: false,
  signed: false,
  ...overrides,
});

const intent = (overrides: Partial<Extract<Resource, { kind: 'payment-intent' }>> = {}): Resource => ({
  kind: 'payment-intent',
  ownerUserId: USER,
  ownerRoleAssignmentId: ASSIGNMENT,
  status: 'PENDING',
  ...overrides,
});

// ---------------------------------------------------------------------------
// Who files (memo rows 36, 38 and 40)

describe('a litigant files electronically from his own account', () => {
  it('opens a new draft, but no paper filing (art. 76 and 628)', () => {
    expect(authorize(subject('LITIGANT'), 'filing.new', { kind: 'new-filing' }, context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'filing.paper', { kind: 'new-filing' }, context).allowed).toBe(false);
    for (const role of ['LAWYER_ASSISTANT', 'CLERK_CASHIER', 'SYSTEM_ADMIN'] as const) {
      expect(authorize(subject(role), 'filing.new', { kind: 'new-filing' }, context).allowed, role).toBe(false);
    }
  });

  it('lists, reads, edits, signs and pays his own draft, and settles his own payment', () => {
    expect(authorize(subject('LITIGANT'), 'filing.drafts.list', undefined, context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'filing.draft.read', draft(), context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'filing.draft.edit', draft(), context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'filing.draft.submit', draft(), context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'filing.draft.pay', draft({ signed: true }), context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'payment.view', intent(), context).allowed).toBe(true);
    expect(authorize(subject('LITIGANT'), 'payment.simulate', intent(), context).allowed).toBe(true);
  });

  it('is refused the commercial register lookup: no harvesting with a litigant account (memo row 40)', () => {
    expect(authorize(subject('LITIGANT'), 'registers.commercial.lookup', undefined, context)).toEqual({ allowed: false, reason: 'ROLE_NOT_PERMITTED' });
    expect(authorize(subject('LAWYER'), 'registers.commercial.lookup', undefined, context).allowed).toBe(true);
    expect(authorize(subject('CLERK_REGISTRATION'), 'registers.commercial.lookup', undefined, context).allowed).toBe(true);
  });

  it('is refused the signature and the payment while his account is not verified (memo row 38)', () => {
    const unverified = subject('LITIGANT', { verification: 'UNVERIFIED' });
    expect(authorize(unverified, 'filing.draft.submit', draft(), context)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
    expect(authorize(unverified, 'filing.draft.pay', draft({ signed: true }), context)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
    expect(authorize(unverified, 'payment.simulate', intent(), context)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
    // He still prepares his draft.
    expect(authorize(unverified, 'filing.draft.edit', draft(), context).allowed).toBe(true);
  });
});

describe('a draft and its payment belong to the role assignment that opened them (memo row 36)', () => {
  it('answers another litigant, a lawyer and the same user under his other role as for a draft that does not exist', () => {
    // Another user.
    expect(authorize(subject('LITIGANT', { userId: OTHER, roleAssignmentId: OTHER_ASSIGNMENT }), 'filing.draft.read', draft(), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    // The same user, under the other role he holds: the litigant's draft is not the lawyer's, and the reverse.
    const asLawyer = subject('LAWYER', { roleAssignmentId: OTHER_ASSIGNMENT });
    for (const action of ['filing.draft.read', 'filing.draft.edit', 'filing.draft.submit'] as const) {
      expect(authorize(asLawyer, action, draft(), context), action).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    }
    expect(authorize(asLawyer, 'filing.draft.pay', draft({ signed: true }), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    const asLitigant = subject('LITIGANT', { roleAssignmentId: OTHER_ASSIGNMENT });
    expect(authorize(asLitigant, 'filing.draft.read', draft(), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    // A paper draft is the registry clerk's, never a litigant's.
    expect(authorize(subject('LITIGANT'), 'filing.draft.read', draft({ channel: 'PAPER' }), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });

  it('answers the payment page in the same way', () => {
    expect(authorize(subject('LITIGANT', { roleAssignmentId: OTHER_ASSIGNMENT }), 'payment.view', intent(), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(subject('LAWYER', { roleAssignmentId: OTHER_ASSIGNMENT }), 'payment.simulate', intent(), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(subject('LITIGANT', { userId: OTHER }), 'payment.simulate', intent(), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });

  it('keeps the lawyer and the registry clerk on their own drafts', () => {
    expect(authorize(subject('LAWYER'), 'filing.draft.read', draft(), context).allowed).toBe(true);
    expect(authorize(subject('LAWYER'), 'filing.draft.read', draft({ ownerRoleAssignmentId: OTHER_ASSIGNMENT }), context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });
});

// ---------------------------------------------------------------------------
// The checks of a litigant's filing (memo rows 35, 37, 43 to 45)

const SELF = { key: 'self', side: 'PLAINTIFF' as const, personKind: 'NATURAL' as const, name: 'السيدة طاء', idNumber: 'DEMO-CIN-0001', representedByFiler: true };
const DEFENDANT = { key: 'dal', side: 'DEFENDANT' as const, personKind: 'NATURAL' as const, name: 'السيد دال', domicile: { value: 'الدار البيضاء، حي المثال، رقم 9', locality: 'casablanca', source: 'DECLARED' as const } };
const card = (overrides: Partial<FilingCard> = {}): FilingCard => ({
  parties: [SELF, DEFENDANT],
  summary: 'طلب نفقة.',
  claims: [{ key: 'c1', nature: 'OTHER', amountCents: null }],
  ...overrides,
});
const LITIGANT_FILER = { kind: 'LITIGANT' as const, fullName: 'السيدة طاء', identityNumber: 'DEMO-CIN-0001' };
const LAWYER_FILER = { professionalNumber: 'DEMO-AV-0001', professionalBody: 'هيئة المحامين النموذجية', email: 'avocat@demo.example' };

const checks = (overrides: Partial<Parameters<typeof preSignatureChecks>[0]> = {}) =>
  preSignatureChecks({
    channel: 'ELECTRONIC',
    card: card(),
    attested: [...CARD_SECTIONS],
    application: { present: true, fixedCopyReady: true },
    documents: [],
    filer: LITIGANT_FILER,
    caseType: typeOf('1602'),
    courtSpecialty: 'GENERAL',
    courtDegree: 'FIRST_INSTANCE',
    referrals,
    jurisdiction,
    ...overrides,
  });
const codes = (list: ReturnType<typeof preSignatureChecks>) => list.map((c) => c.code);
const blocking = (list: ReturnType<typeof preSignatureChecks>) => list.filter((c) => c.level === 'BLOCKING').map((c) => c.code);

describe('the checks before a litigant signs', () => {
  it('lets him file for himself, the single natural-person plaintiff, in a case of the oral procedure', () => {
    expect(blocking(checks())).toEqual([]);
  });

  it('blocks a card where he is not the plaintiff he ticks (art. 76; memo row 35)', () => {
    expect(blocking(checks({ card: card({ parties: [{ ...SELF, representedByFiler: false }, DEFENDANT] }) }))).toContain('LITIGANT_NOT_PLAINTIFF');
    expect(blocking(checks({ card: card({ parties: [{ ...SELF, representedByFiler: undefined }, DEFENDANT] }) }))).toContain('LITIGANT_NOT_PLAINTIFF');
  });

  it('blocks a card with another plaintiff beside him (memo row 37)', () => {
    const other = { ...SELF, key: 'other', name: 'السيد غيره', idNumber: 'DEMO-CIN-0002', representedByFiler: false };
    expect(blocking(checks({ card: card({ parties: [SELF, other, DEFENDANT] }) }))).toContain('LITIGANT_OTHER_PLAINTIFF');
    expect(blocking(checks({ card: card({ parties: [SELF, { ...other, representedByFiler: true }, DEFENDANT] }) }))).toContain('LITIGANT_OTHER_PLAINTIFF');
  });

  it('blocks a plaintiff who is not a natural person: a company or a public-law person files through its representative or a lawyer (s79)', () => {
    const company = { ...SELF, personKind: 'LEGAL' as const };
    expect(blocking(checks({ card: card({ parties: [company, DEFENDANT] }) }))).toContain('LITIGANT_NOT_NATURAL_PERSON');
  });

  it('blocks a filing while the account holds no national identity number to bind him by', () => {
    expect(blocking(checks({ filer: { ...LITIGANT_FILER, identityNumber: null } }))).toContain('LITIGANT_IDENTITY_MISSING');
  });

  it('never asks the lawyer’s statements of a litigant (art. 77: «في حالة تقديم الدعوى بواسطة محام»)', () => {
    const list = codes(checks());
    expect(list).not.toContain('FILER_REPRESENTS_NO_PLAINTIFF');
    expect(list).not.toContain('FILER_DATA_MISSING');
  });

  it('keeps the lawyer’s path as it was', () => {
    const model = card({ parties: [{ ...SELF, representedByFiler: false }, DEFENDANT] });
    expect(blocking(checks({ filer: LAWYER_FILER, card: model }))).toContain('FILER_REPRESENTS_NO_PLAINTIFF');
    expect(codes(checks({ filer: { ...LAWYER_FILER, email: null } }))).toContain('FILER_DATA_MISSING');
    // A lawyer may file every type, at any value: LAWYER_REQUIRED is never his.
    expect(codes(checks({ filer: LAWYER_FILER, caseType: typeOf('1201'), card: card({ claims: [{ key: 'c1', nature: 'DEBT', amountCents: 50_000_000 }] }) }))).not.toContain('LAWYER_REQUIRED');
    expect(codes(checks({ filer: LAWYER_FILER, caseType: typeOf('8201'), courtSpecialty: 'COMMERCIAL' }))).not.toContain('LAWYER_REQUIRED');
    // Nor on paper, where the registry clerk enters the filing.
    expect(codes(checks({ channel: 'PAPER', filer: null, caseType: typeOf('1201') }))).not.toContain('LAWYER_REQUIRED');
  });

  it('starts a new plaintiff of a litigant’s card unticked: he ticks himself only', () => {
    expect(filerCounselByDefault('ELECTRONIC', 'PLAINTIFF', 'LITIGANT')).toBe(false);
    expect(filerCounselByDefault('ELECTRONIC', 'PLAINTIFF', 'LAWYER')).toBe(true);
    expect(filerCounselByDefault('ELECTRONIC', 'PLAINTIFF')).toBe(true);
  });
});

describe('LAWYER_REQUIRED: a litigant files alone only where a lawyer is not mandatory (Law 66.23, art. 38; Law 58.25, art. 96)', () => {
  const lawyerRequired = (overrides: Partial<Parameters<typeof preSignatureChecks>[0]>) => checks(overrides).find((c) => c.code === 'LAWYER_REQUIRED');

  it('allows every case type of the oral procedure, whatever its claims', () => {
    for (const [code, item] of [['1301', 5], ['1501', 4], ['1602', 2], ['1702', 3]] as const) {
      expect(typeOf(code).procedure, code).toEqual({ kind: 'ORAL', article: 96, item });
      expect(lawyerRequired({ caseType: typeOf(code) }), code).toBeUndefined();
      expect(lawyerRequired({ caseType: typeOf(code), card: card({ claims: [{ key: 'c1', nature: 'DEBT', amountCents: 90_000_000 }] }) }), code).toBeUndefined();
    }
  });

  it('blocks a case of the written procedure', () => {
    for (const code of ['1603', '1703', '1801']) {
      expect(typeOf(code).procedure, code).toEqual({ kind: 'WRITTEN', article: 95 });
      const found = lawyerRequired({ caseType: typeOf(code), card: card({ claims: [{ key: 'c1', nature: 'OTHER', amountCents: null }] }) });
      expect(found, code).toMatchObject({ level: 'BLOCKING', article: null });
    }
    expect(lawyerRequired({ caseType: typeOf('8201'), courtSpecialty: 'COMMERCIAL' })).toMatchObject({ level: 'BLOCKING' });
    expect(lawyerRequired({ caseType: typeOf('4001'), courtSpecialty: 'ADMINISTRATIVE' })).toMatchObject({ level: 'BLOCKING' });
  });

  it('allows a general case before a general first-instance court when every claim is valued and their total is within the ceiling of art. 30', () => {
    expect(jurisdiction.lastInstance).toEqual({ article: 30, ceilingCents: 1_000_000, caseTypes: ['1201'] });
    const civil = typeOf('1201');
    const valued = (...amounts: number[]) => card({ claims: amounts.map((amountCents, i) => ({ key: `c${String(i)}`, nature: 'DEBT' as const, amountCents })) });
    expect(lawyerRequired({ caseType: civil, card: valued(1_000_000) })).toBeUndefined();
    expect(lawyerRequired({ caseType: civil, card: valued(600_000, 400_000) })).toBeUndefined();
    // Above the ceiling, even by one centime, or in total.
    expect(lawyerRequired({ caseType: civil, card: valued(1_000_001) })).toMatchObject({ level: 'BLOCKING' });
    expect(lawyerRequired({ caseType: civil, card: valued(600_000, 400_001) })).toMatchObject({ level: 'BLOCKING' });
  });

  it('blocks a general case with a claim not valued, or with no claim', () => {
    const civil = typeOf('1201');
    expect(lawyerRequired({ caseType: civil, card: card({ claims: [{ key: 'c1', nature: 'DEBT', amountCents: 500_000 }, { key: 'c2', nature: 'LEGAL_INTEREST', amountCents: null }] }) })).toMatchObject({ level: 'BLOCKING' });
    expect(lawyerRequired({ caseType: civil, card: card({ claims: [{ key: 'c1', nature: 'DEBT', amountCents: 0 }] }) })).toMatchObject({ level: 'BLOCKING' });
    expect(lawyerRequired({ caseType: civil, card: card({ claims: [] }) })).toMatchObject({ level: 'BLOCKING' });
  });

  it('reads the ground from the dated tables only', () => {
    expect(selfFilingGround({ caseType: typeOf('1602'), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [], jurisdiction })).toBe('ORAL_PROCEDURE');
    expect(selfFilingGround({ caseType: typeOf('1201'), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [{ amountCents: 900_000 }], jurisdiction })).toBe('LAST_INSTANCE');
    // A table without the ceiling of art. 30 allows no small claim, and a type without its procedure is written.
    const { lastInstance: _ceiling, ...withoutCeiling } = jurisdiction;
    expect(selfFilingGround({ caseType: typeOf('1201'), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [{ amountCents: 900_000 }], jurisdiction: withoutCeiling })).toBeNull();
    const { procedure: _procedure, ...withoutProcedure } = typeOf('1602');
    expect(selfFilingGround({ caseType: withoutProcedure, courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [], jurisdiction })).toBeNull();
    // The small claim of art. 30 is a general first-instance court's: not a commercial one's.
    expect(selfFilingGround({ caseType: typeOf('8201'), courtSpecialty: 'COMMERCIAL', courtDegree: 'FIRST_INSTANCE', claims: [{ amountCents: 900_000 }], jurisdiction })).toBeNull();
  });
});

// The review of decision 115 (docs/security/phase-2-rebaseline-review.md), written before the fix.
describe('the review of decision 115: the ground of a litigant who files alone, stated whole', () => {
  const lawyerRequired = (overrides: Partial<Parameters<typeof preSignatureChecks>[0]>) => checks(overrides).find((c) => c.code === 'LAWYER_REQUIRED');
  const oneDirham = card({ claims: [{ key: 'c1', nature: 'DEBT', amountCents: 100 }] });

  it('C115-01: the claims of art. 30 are those of the types the table values; a written type that is no money claim is not exempt by a small amount', () => {
    for (const code of ['1603', '1703', '1801']) {
      expect(selfFilingGround({ caseType: typeOf(code), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [{ amountCents: 100 }], jurisdiction }), code).toBeNull();
      expect(lawyerRequired({ caseType: typeOf(code), card: oneDirham }), code).toMatchObject({ level: 'BLOCKING' });
    }
    expect(lawyerRequired({ caseType: typeOf('1201'), card: oneDirham })).toBeUndefined();
    // A table that lists no type allows no claim on this ground.
    const { lastInstance } = jurisdiction;
    expect(lastInstance).toBeDefined();
    const none = { ...jurisdiction, lastInstance: { ...lastInstance!, caseTypes: [] } };
    expect(selfFilingGround({ caseType: typeOf('1201'), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [{ amountCents: 100 }], jurisdiction: none })).toBeNull();
  });

  it('C115-04: the procedure is oral before the first-instance courts only (art. 95), and before a court of the type’s own specialty', () => {
    expect(selfFilingGround({ caseType: typeOf('1702'), courtSpecialty: 'COMMERCIAL', courtDegree: 'FIRST_INSTANCE', claims: [], jurisdiction })).toBeNull();
    expect(selfFilingGround({ caseType: typeOf('1702'), courtSpecialty: 'ADMINISTRATIVE', courtDegree: 'FIRST_INSTANCE', claims: [], jurisdiction })).toBeNull();
    expect(selfFilingGround({ caseType: typeOf('1702'), courtSpecialty: 'GENERAL', courtDegree: 'APPEAL', claims: [], jurisdiction })).toBeNull();
    expect(selfFilingGround({ caseType: typeOf('1702'), courtSpecialty: 'GENERAL', courtDegree: null, claims: [], jurisdiction })).toBeNull();
    expect(selfFilingGround({ caseType: typeOf('1201'), courtSpecialty: 'GENERAL', courtDegree: 'APPEAL', claims: [{ amountCents: 100 }], jurisdiction })).toBeNull();
    expect(selfFilingGround({ caseType: typeOf('1702'), courtSpecialty: 'GENERAL', courtDegree: 'FIRST_INSTANCE', claims: [], jurisdiction })).toBe('ORAL_PROCEDURE');
    // The check before signature reads the court's degree too: unknown, no ground.
    expect(lawyerRequired({ caseType: typeOf('1702'), courtDegree: undefined })).toMatchObject({ level: 'BLOCKING' });
  });

  it('SEC-115-03: blocks his own plaintiff filed through an agent, or as incapable or absent: a litigant files for himself only', () => {
    const through = (party: Partial<typeof SELF> & Record<string, unknown>) => blocking(checks({ card: card({ parties: [{ ...SELF, ...party }, DEFENDANT] }) }));
    expect(through({ agent: { name: 'السيد غيره' } })).toContain('LITIGANT_THROUGH_AGENT');
    expect(through({ capacityStatus: 'INCAPABLE' })).toContain('LITIGANT_THROUGH_AGENT');
    expect(through({ capacityStatus: 'ABSENT' })).toContain('LITIGANT_THROUGH_AGENT');
    expect(through({ capacityStatus: 'FULL' })).not.toContain('LITIGANT_THROUGH_AGENT');
    expect(blocking(checks())).toEqual([]);
    // A lawyer's plaintiff keeps his agent and his capacity: the check is the litigant's alone.
    const represented = card({ parties: [{ ...SELF, agent: { name: 'السيد غيره' }, capacityStatus: 'INCAPABLE' }, DEFENDANT] });
    expect(codes(checks({ filer: LAWYER_FILER, card: represented }))).not.toContain('LITIGANT_THROUGH_AGENT');
  });

  it('F2: a draft whose case type is no longer in force says so, and blocks, rather than asking for a type as if none were chosen', () => {
    const withdrawn = checks({ filer: LAWYER_FILER, caseType: null, caseTypeCode: '1601', card: card({ parties: [{ ...SELF, representedByFiler: true }, DEFENDANT] }) });
    expect(withdrawn.find((c) => c.code === 'CASE_TYPE_WITHDRAWN')).toMatchObject({ level: 'BLOCKING' });
    expect(codes(withdrawn)).not.toContain('CASE_TYPE_MISSING');
    expect(codes(checks({ filer: LAWYER_FILER, caseType: null, caseTypeCode: null }))).toContain('CASE_TYPE_MISSING');
    expect(codes(checks({ filer: LAWYER_FILER, caseType: null }))).toContain('CASE_TYPE_MISSING');
  });
});
