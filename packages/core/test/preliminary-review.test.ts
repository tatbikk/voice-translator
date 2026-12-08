// Phase 3, lot 4c, written before the code: «الفحص الأولي» of a registered file by its rapporteur
// (study, station 4; the conception, line 69): a deterministic checklist (level one, decision 95)
// of the statements of art. 77, the signature of the application, the court fee (art. 619) and the
// judicial agent of art. 605. It warns, never blocks (decision 55): the warning to cure is the
// judge's («إنذار بتدارك البيانات»). And who sees each part: the checklist is the rapporteur's;
// the related files his and the president's (decision 64); the alert of art. 605 his and the
// registry office's (the conception, line 409).
import { describe, expect, it } from 'vitest';
import {
  preliminaryReview,
  ruleInForce,
  seesJudicialAgentAlert,
  seesPreliminaryReview,
  seesRelatedFiles,
  type CaseSnapshot,
  type CaseTypeRuleSet,
  type ReferralRuleSet,
  type ReviewInput,
  type ReviewParty,
  type RoleCode,
  type UserSubject,
} from '../src/index';
import { readRules } from './rules/md-tables';

const referrals = ruleInForce(readRules<ReferralRuleSet[]>('referrals.json'), '2026-12-08');
const caseTypes = ruleInForce(readRules<CaseTypeRuleSet[]>('case-types.json'), '2026-12-08');
if (!referrals || !caseTypes) throw new Error('no table in force');
const type = (code: string) => caseTypes.types.find((t) => t.code === code) ?? null;

const company = (key: string, side: string, extra: Partial<ReviewParty> = {}): ReviewParty => ({
  key,
  side,
  personKind: 'LEGAL',
  quality: 'شركة مدعية',
  idNumber: 'RC-1',
  legalForm: 'شركة مساهمة',
  legalRepresentative: 'ممثلها القانوني',
  registeredOffice: { source: 'COMMERCIAL_REGISTER' },
  email: 'contact@example.test',
  ...extra,
});

const complete = (): ReviewInput => ({
  parties: [company('p', 'PLAINTIFF'), company('d', 'DEFENDANT', { quality: 'شركة مدعى عليها' })],
  summary: 'أداء دين تجاري',
  claims: [{ nature: 'DEBT', amountCents: 48_600_000 }],
  caseType: type('8201'),
  referrals,
  applicationSignature: 'SIGNED',
  courtFee: 'PAID',
});

const codes = (input: ReviewInput) => preliminaryReview(input).map((c) => `${c.code}${c.partyKey ? `:${c.partyKey}` : ''}`);

describe('«الفحص الأولي»: the checklist (lot 4c)', () => {
  it('finds nothing in a complete file', () => {
    expect(preliminaryReview(complete())).toEqual([]);
  });

  it('names each missing statement of art. 77, by party', () => {
    const input = complete();
    expect(codes({ ...input, parties: [company('p', 'PLAINTIFF', { quality: undefined, idNumber: undefined }), input.parties[1]!] })).toEqual([
      'PARTY_QUALITY_MISSING:p',
      'PLAINTIFF_ID_MISSING:p',
    ]);
    expect(codes({ ...input, parties: [input.parties[0]!] })).toEqual(['NO_DEFENDANT']);
    expect(codes({ ...input, summary: ' ' })).toEqual(['SUMMARY_MISSING']);
    expect(codes({ ...input, claims: [{ nature: 'DEBT', amountCents: null }] })).toEqual(['CLAIM_AMOUNT_MISSING']);
    expect(codes({ ...input, claims: [] })).toEqual(['NO_CLAIM']);
  });

  it('names an application not signed (art. 77), and one filed on paper, whose signature is read on the original', () => {
    expect(preliminaryReview({ ...complete(), applicationSignature: 'NOT_SIGNED' })).toEqual([
      expect.objectContaining({ code: 'APPLICATION_NOT_SIGNED', article: 77 }),
    ]);
    expect(preliminaryReview({ ...complete(), applicationSignature: 'ON_PAPER' })).toEqual([
      expect.objectContaining({ code: 'APPLICATION_SIGNATURE_ON_PAPER', article: 77 }),
    ]);
  });

  it('names a court fee not paid (art. 619), and nothing when none is due', () => {
    expect(preliminaryReview({ ...complete(), courtFee: 'NOT_PAID' })).toEqual([expect.objectContaining({ code: 'COURT_FEE_NOT_PAID', article: 619 })]);
    expect(preliminaryReview({ ...complete(), courtFee: 'NONE_DUE' })).toEqual([]);
  });

  it('recalls the judicial agent of the Kingdom when a public debtor is sued for a debt (art. 605), and not once he is a party', () => {
    const state = (key: string, kind: ReviewParty['publicEntityKind']): ReviewParty => ({ key, side: 'DEFENDANT', personKind: 'PUBLIC', quality: 'الدولة', legalRepresentative: 'رئيس الحكومة', registeredOffice: { source: 'DECLARED' }, email: 'x@example.test', publicEntityKind: kind });
    const input = { ...complete(), parties: [company('p', 'PLAINTIFF'), state('d', 'STATE')] };
    expect(codes(input)).toEqual(['STATE_JUDICIAL_AGENT_MISSING']);
    expect(codes({ ...input, parties: [...input.parties, state('a', 'STATE_JUDICIAL_AGENT')] })).toEqual([]);
  });

  it('only warns: every finding is a warning, cited to its article', () => {
    const findings = preliminaryReview({
      ...complete(),
      parties: [company('p', 'PLAINTIFF', { quality: undefined })],
      summary: '',
      claims: [],
      applicationSignature: 'NOT_SIGNED',
      courtFee: 'NOT_PAID',
    });
    expect(findings.length).toBeGreaterThan(4);
    for (const f of findings) {
      expect(f.level, f.code).toBe('WARNING');
      expect(f.article, f.code).not.toBeNull();
    }
  });
});

describe('who sees «الفحص الأولي» (lot 4c)', () => {
  const COURT = '22222222-2222-4222-8222-222222222222';
  const OTHER_COURT = '22222222-2222-4222-8222-222222222223';
  const ME = '11111111-1111-4111-8111-111111111111';
  const someone = '11111111-1111-4111-8111-111111111112';
  const subject = (role: RoleCode, courtId: string | null = COURT): UserSubject => ({
    kind: 'user',
    userId: ME,
    role,
    roleAssignmentId: '33333333-3333-4333-8333-333333333333',
    courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: true,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  });
  const file = (overrides: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
    caseFileId: '77777777-7777-4777-8777-777777777777',
    kind: 'FIRST_INSTANCE',
    status: 'RAPPORTEUR_ASSIGNED',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: someone,
    expertUserId: null,
    facts: [],
    parties: [{ partyId: '44444444-4444-4444-8444-444444444444', side: 'PLAINTIFF', counselUserIds: [], litigantUserId: null, organizationId: null, facts: [] }],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
    ...overrides,
  });
  const mine = file({ rapporteurUserId: ME });
  const counselled = file({ parties: [{ partyId: '44444444-4444-4444-8444-444444444444', side: 'PLAINTIFF', counselUserIds: [ME], litigantUserId: null, organizationId: null, facts: [] }] });

  it('gives the checklist to the file’s rapporteur alone', () => {
    expect(seesPreliminaryReview(subject('JUDGE_RAPPORTEUR'), mine)).toBe(true);
    expect(seesPreliminaryReview(subject('JUDGE_RAPPORTEUR'), file())).toBe(false);
    expect(seesPreliminaryReview(subject('COURT_PRESIDENT'), file())).toBe(false);
    expect(seesPreliminaryReview(subject('LAWYER', null), counselled)).toBe(false);
  });

  it('gives the related files to the rapporteur, the president of the file’s court and his deputy, never to counsel', () => {
    expect(seesRelatedFiles(subject('JUDGE_RAPPORTEUR'), mine)).toBe(true);
    expect(seesRelatedFiles(subject('COURT_PRESIDENT'), file())).toBe(true);
    expect(seesRelatedFiles(subject('COURT_PRESIDENT', OTHER_COURT), file())).toBe(false);
    expect(seesRelatedFiles(subject('PANEL_PRESIDENT'), file({ status: 'REGISTERED', rapporteurUserId: null, presidentDeputyUserIds: [ME] }))).toBe(true);
    expect(seesRelatedFiles(subject('PANEL_MEMBER'), file())).toBe(false);
    expect(seesRelatedFiles(subject('LAWYER', null), counselled)).toBe(false);
  });

  it('gives the alert of art. 605 to the rapporteur and the registry office of the file’s court, never to counsel', () => {
    expect(seesJudicialAgentAlert(subject('JUDGE_RAPPORTEUR'), mine)).toBe(true);
    expect(seesJudicialAgentAlert(subject('CLERK_REGISTRATION'), file())).toBe(true);
    expect(seesJudicialAgentAlert(subject('CLERK_REGISTRATION', OTHER_COURT), file())).toBe(false);
    expect(seesJudicialAgentAlert(subject('CLERK_HEARING'), file())).toBe(false);
    expect(seesJudicialAgentAlert(subject('LAWYER', null), counselled)).toBe(false);
  });
});
