// Phase 3, lot 4d, written before the code: «إنذار بتدارك البيانات» (art. 77; plan of lot 4,
// decisions 1, 2 and 5; memo rows 40, 41, 45 and 46). What the core decides of it:
//   - the act opens no time limit: the judge's limit runs from the service of its envelope, and the
//     act leaves envelopes ready for the notification office (ENVELOPES_READY);
//   - the number of days the judge fixes is a whole number within a bound;
//   - which defects of the checklist the warning names (those art. 77 lets the judge warn of), and
//     whom it addresses by default: the claimant the defect concerns, the claimants when it concerns
//     the application as a whole or the other side's statements in it;
//   - the original channel of each addressee comes from the law, never from anyone's choice
//     (arts. 83, 626 to 629; decision 106);
//   - an envelope still «جاهز» is the court's alone (memo row 40).
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  CURE_DEFECT_CODES,
  CURE_DEFECTS_DAYS,
  cureDefectChecks,
  cureDefectsAddressees,
  cureDefectsDaysValid,
  envelopeVisible,
  originalServiceChannel,
  type CaseSnapshot,
  type FilingCheck,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const COURT = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const someone = '11111111-1111-4111-8111-111111111112';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const D1 = '44444444-4444-4444-8444-444444444443';

const check = (code: FilingCheck['code'], partyKey: string | null = null, article: number | null = 77): FilingCheck => ({
  code,
  level: 'WARNING',
  article,
  section: null,
  partyKey,
  documentId: null,
  uncertain: false,
});

const parties = [
  { key: P1, side: 'PLAINTIFF' },
  { key: P2, side: 'PLAINTIFF' },
  { key: D1, side: 'DEFENDANT' },
];

describe('the act in the table (memo row 41)', () => {
  it('opens no limit itself, declares the one its service opens, and leaves envelopes ready', () => {
    const cure = ACTIONS['case.order.cure-defects']?.procedure;
    expect(cure?.opens).toEqual([]);
    expect(cure?.opensOnService).toEqual(['CURE_DEFECTS']);
    expect(cure?.sets).toEqual(['ENVELOPES_READY']);
    expect(cure?.nextStatus ?? null).toBeNull();
    expect(cure?.signature).toBe(true);
  });
});

describe('the days the judge fixes', () => {
  it('are a whole number from one day to the bound', () => {
    expect(CURE_DEFECTS_DAYS.min).toBe(1);
    expect(CURE_DEFECTS_DAYS.max).toBe(90);
    for (const ok of [1, 8, 15, 90]) expect(cureDefectsDaysValid(ok), String(ok)).toBe(true);
    for (const bad of [0, -1, 1.5, 91, Number.NaN, Number.POSITIVE_INFINITY]) expect(cureDefectsDaysValid(bad), String(bad)).toBe(false);
  });
});

describe('the defects the warning names', () => {
  it('keeps the statements of art. 77 and the unsigned application, not the court fee, art. 605 nor a paper filing to check', () => {
    const checks = [
      check('PARTY_QUALITY_MISSING', P1),
      check('APPLICATION_NOT_SIGNED'),
      check('APPLICATION_SIGNATURE_ON_PAPER'),
      check('COURT_FEE_NOT_PAID', null, 619),
      check('STATE_JUDICIAL_AGENT_MISSING', null, 605),
      check('SUMMARY_MISSING'),
    ];
    expect(cureDefectChecks(checks).map((c) => c.code)).toEqual(['PARTY_QUALITY_MISSING', 'APPLICATION_NOT_SIGNED', 'SUMMARY_MISSING']);
    expect(CURE_DEFECT_CODES).not.toContain('COURT_FEE_NOT_PAID');
    expect(CURE_DEFECT_CODES).not.toContain('STATE_JUDICIAL_AGENT_MISSING');
    expect(CURE_DEFECT_CODES).not.toContain('FILER_DATA_MISSING');
  });

  it('names no claim amount: art. 77 does not list the claims’ amounts «تحت طائلة عدم القبول» (review of lot 4d, C-1)', () => {
    expect(CURE_DEFECT_CODES).not.toContain('CLAIM_AMOUNT_MISSING');
    expect(cureDefectChecks([check('CLAIM_AMOUNT_MISSING'), check('NO_CLAIM')]).map((c) => c.code)).toEqual(['NO_CLAIM']);
    expect(cureDefectsAddressees([check('CLAIM_AMOUNT_MISSING')], parties)).toEqual([]);
  });
});

describe('whom it addresses by default', () => {
  it('a claimant whose statement is missing', () => {
    expect(cureDefectsAddressees([check('PLAINTIFF_ID_MISSING', P2)], parties)).toEqual([P2]);
  });

  it('every claimant, for a defect of the application as a whole or of the other side’s statements in it', () => {
    expect(cureDefectsAddressees([check('SUMMARY_MISSING')], parties)).toEqual([P1, P2]);
    expect(cureDefectsAddressees([check('PARTY_ADDRESS_MISSING', D1)], parties)).toEqual([P1, P2]);
  });

  it('an appellant as a claimant, each party once, in the order of the parties', () => {
    const appeal = [
      { key: D1, side: 'RESPONDENT' },
      { key: P1, side: 'APPELLANT' },
    ];
    expect(cureDefectsAddressees([check('PARTY_QUALITY_MISSING', P1), check('NO_CLAIM'), check('PARTY_QUALITY_MISSING', D1)], appeal)).toEqual([P1]);
  });

  it('nobody when the checklist names no defect: the judge chooses', () => {
    expect(cureDefectsAddressees([check('COURT_FEE_NOT_PAID', null, 619)], parties)).toEqual([]);
  });
});

describe('the original channel of an addressee (plan decision 5, memo row 45)', () => {
  const base = { counselUserIds: [] as string[], litigantUserId: null, eServiceAccepted: false, organizationId: null, publicEntityKind: null };

  it('counsel’s account when the party is represented (arts. 78, 625 and 629)', () => {
    expect(originalServiceChannel({ ...base, counselUserIds: [someone], litigantUserId: ME, eServiceAccepted: true })).toBe('COUNSEL_ACCOUNT');
  });

  it('the litigant’s account only when he accepted electronic service (art. 627)', () => {
    expect(originalServiceChannel({ ...base, litigantUserId: ME, eServiceAccepted: true })).toBe('LITIGANT_ACCOUNT');
    expect(originalServiceChannel({ ...base, litigantUserId: ME, eServiceAccepted: false })).toBe('BAILIFF');
  });

  it('the institutional account of an administration (art. 626), never of a local authority (decision 106)', () => {
    expect(originalServiceChannel({ ...base, organizationId: someone, publicEntityKind: 'STATE' })).toBe('INSTITUTION_ACCOUNT');
    expect(originalServiceChannel({ ...base, organizationId: someone, publicEntityKind: 'LOCAL_AUTHORITY' })).toBe('BAILIFF');
  });

  it('no institutional account for a party linked to an organisation that is not a public-law person (review of lot 4d, S-1)', () => {
    expect(originalServiceChannel({ ...base, organizationId: someone, publicEntityKind: null })).toBe('BAILIFF');
    expect(originalServiceChannel({ ...base, organizationId: null, publicEntityKind: 'STATE' })).toBe('BAILIFF');
  });

  it('otherwise the bailiff (art. 83)', () => {
    expect(originalServiceChannel(base)).toBe('BAILIFF');
  });
});

describe('who sees an envelope (memo row 40)', () => {
  const subject = (role: RoleCode, userId = ME, courtId: string | null = COURT): UserSubject => ({
    kind: 'user',
    userId,
    role,
    roleAssignmentId: '33333333-3333-4333-8333-333333333333',
    courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: true,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  });
  const file: CaseSnapshot = {
    caseFileId: '77777777-7777-4777-8777-777777777777',
    kind: 'FIRST_INSTANCE',
    status: 'RAPPORTEUR_ASSIGNED',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: someone,
    expertUserId: null,
    facts: ['ENVELOPES_READY'],
    parties: [{ partyId: P1, side: 'PLAINTIFF', counselUserIds: [ME], litigantUserId: null, organizationId: null, facts: [] }],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
  };

  it('a ready envelope to the court’s side alone: the rapporteur and the notification office', () => {
    expect(envelopeVisible(subject('JUDGE_RAPPORTEUR', someone), file, 'READY')).toBe(true);
    expect(envelopeVisible(subject('CLERK_NOTIFICATION'), file, 'READY')).toBe(true);
  });

  it('never to counsel, a litigant, the prosecution or a bailiff while it is ready', () => {
    for (const role of ['LAWYER', 'LITIGANT', 'PUBLIC_PROSECUTOR', 'BAILIFF'] as const) {
      expect(envelopeVisible(subject(role, ME, null), file, 'READY'), role).toBe(false);
    }
  });

  it('once dispatched, to whoever sees the services of the file', () => {
    expect(envelopeVisible(subject('LAWYER', ME, null), file, 'DISPATCHED')).toBe(true);
    expect(envelopeVisible(subject('LAWYER', ME, null), file, 'SERVED')).toBe(true);
  });
});
