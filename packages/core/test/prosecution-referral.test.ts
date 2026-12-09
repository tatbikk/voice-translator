// Phase 3, lot 4ز, written before the code: «إحالة على النيابة العامة» for the rapporteur (IR-13; art. 19,
// item 4, and arts. 18 and 20; plan of lot 4, decision 12). What the core decides of it:
//   - the act: held by the rapporteur of the file alone, in the statuses of station 4, a human decision,
//     signed and reasoned; it informs the prosecution of the court (decision 61: information) and makes
//     the file a file referred to it (REFERRED_TO_PROSECUTION), opening no limit and moving no status;
//   - its ground: one of the grounds the referral table in force knows for the prosecution (art. 18 as a
//     principal party, art. 20 as a file communicated to it), each with its article and item; never the
//     royal commissioner's (art. 101), nor a ground or an item the table does not hold;
//   - its basis: art. 19 (the court refers of its own motion) and the article of the ground chosen;
//   - its event: identifiers and codes, never the reason the rapporteur wrote.
import { describe, expect, it } from 'vitest';
import {
  PROCEDURE_ACTIONS,
  authorize,
  courtReferralBasis,
  courtReferralGrounds,
  ruleInForce,
  validateEventDetails,
  type CaseSnapshot,
  type ReferralRuleSet,
  type RoleCode,
  type UserSubject,
} from '../src/index';
import { readRules } from './rules/md-tables';

const CODE = 'case.prosecution.refer';
const NOW = new Date('2027-03-15T09:30:00Z');
const COURT = '22222222-2222-4222-8222-222222222222';
const RAPPORTEUR = '11111111-1111-4111-8111-111111111111';
const OTHER = '11111111-1111-4111-8111-111111111112';
const FILE = '77777777-7777-4777-8777-777777777777';
const DOC = '55555555-5555-4555-8555-555555555555';
const REFERRAL = '66666666-6666-4666-8666-666666666666';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

const tables = readRules<ReferralRuleSet[]>('referrals.json');
const action = () => {
  const found = PROCEDURE_ACTIONS.find((a) => a.code === CODE);
  if (!found) throw new Error(`no action ${CODE}`);
  return found;
};

function snapshot(overrides: Partial<CaseSnapshot> = {}): CaseSnapshot {
  return {
    caseFileId: FILE,
    kind: 'FIRST_INSTANCE',
    status: 'RAPPORTEUR_ASSIGNED',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: RAPPORTEUR,
    expertUserId: null,
    facts: [],
    parties: [],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
    ...overrides,
  };
}

const user = (userId: string, role: RoleCode): UserSubject => ({
  kind: 'user',
  userId,
  role,
  roleAssignmentId: `ra-${role}`,
  courtId: COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const allowed = (subject: UserSubject, file: CaseSnapshot) => authorize(subject, CODE, { kind: 'case', snapshot: file }, CONTEXT).allowed;

describe('the act in the declarative table (IR-13, plan decision 12)', () => {
  it('is the rapporteur’s, in the statuses of station 4, a human decision, signed and reasoned, resting on arts. 18, 19 and 20', () => {
    const a = action();
    expect(a.station).toBe(4);
    expect(a.resource).toBe('case');
    expect(a.statuses).toEqual(['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION']);
    expect(a.holders.map((h) => h.relations)).toEqual([['RAPPORTEUR']]);
    expect(a.level).toBe('HUMAN_DECISION');
    expect(a.articles).toEqual([18, 19, 20]);
    expect(a.signature).toBe(true);
    expect(a.reasonRequired).toBe(true);
  });

  it('informs the prosecution of the court, makes the file referred to it, and neither moves the file nor opens a limit', () => {
    const a = action();
    expect(a.notifies).toEqual(['PROSECUTION_OF_COURT']);
    expect(a.sets).toEqual(['REFERRED_TO_PROSECUTION']);
    expect(a.nextStatus).toBeNull();
    expect(a.opens).toEqual([]);
    expect(a.opensOnService).toEqual([]);
    expect(a.files).toBeNull();
    expect(a.awaited).toBe(false);
  });

  it('is allowed to the rapporteur of the file in station 4, in first instance and in appeal', () => {
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'] as const) {
      expect(allowed(user(RAPPORTEUR, 'JUDGE_RAPPORTEUR'), snapshot({ status })), status).toBe(true);
    }
    expect(allowed(user(RAPPORTEUR, 'COUNSELLOR_RAPPORTEUR'), snapshot({ kind: 'APPEAL' }))).toBe(true);
    // A file already referred on another ground may still be referred on this one (the server checks the ground).
    expect(allowed(user(RAPPORTEUR, 'JUDGE_RAPPORTEUR'), snapshot({ facts: ['REFERRED_TO_PROSECUTION'] }))).toBe(true);
  });

  it('is refused to another rapporteur, the prosecution, the registry and the president, and outside station 4', () => {
    expect(allowed(user(OTHER, 'JUDGE_RAPPORTEUR'), snapshot())).toBe(false);
    for (const role of ['PUBLIC_PROSECUTOR', 'CLERK_REGISTRATION', 'COURT_PRESIDENT', 'PANEL_PRESIDENT'] as const) {
      expect(allowed(user(OTHER, role), snapshot({ facts: ['REFERRED_TO_PROSECUTION'] })), role).toBe(false);
    }
    for (const status of ['REGISTERED', 'READY', 'IN_DELIBERATION', 'JUDGMENT_ISSUED'] as const) {
      expect(allowed(user(RAPPORTEUR, 'JUDGE_RAPPORTEUR'), snapshot({ status })), status).toBe(false);
    }
  });
});

describe('the grounds of the referral table in force (rules/referrals.json)', () => {
  it('are the prosecution’s grounds of the table, each with its article and item: art. 18, item 4, and art. 20, item 1', () => {
    const inForce = ruleInForce(tables, '2026-12-09');
    expect(inForce).toBeDefined();
    expect(courtReferralGrounds(inForce!)).toEqual([
      { ground: 'PRINCIPAL_PARTY', article: 18, item: 4 },
      { ground: 'COMMUNICATION', article: 20, item: 1 },
    ]);
  });

  it('never the royal commissioner’s (art. 101), and only the items the table holds, each once', () => {
    for (const table of tables) {
      const grounds = courtReferralGrounds(table);
      expect(grounds.map((g) => g.ground)).not.toContain('ADMINISTRATIVE_COURT');
      expect(grounds.map((g) => `${g.ground}:${String(g.item)}`)).toEqual([...new Set(grounds.map((g) => `${g.ground}:${String(g.item)}`))]);
    }
    // A table naming other items of art. 18 offers them; one naming none offers none.
    const table = tables.at(-1)!;
    const wider: ReferralRuleSet = {
      ...table,
      prosecution: { ...table.prosecution, principalParty: { article: 18, capacityStatuses: { INCAPABLE: 4, ABSENT: 3 } } },
    };
    expect(courtReferralGrounds(wider).filter((g) => g.ground === 'PRINCIPAL_PARTY').map((g) => g.item)).toEqual([3, 4]);
    const none: ReferralRuleSet = { ...table, prosecution: { ...table.prosecution, principalParty: { article: 18, capacityStatuses: {} } } };
    expect(courtReferralGrounds(none).map((g) => g.ground)).toEqual(['COMMUNICATION']);
  });

  it('rests the act on art. 19 and the article of its ground', () => {
    expect(courtReferralBasis({ ground: 'PRINCIPAL_PARTY', article: 18, item: 4 })).toEqual({ kind: 'LAW', law: '58.25', articles: [18, 19] });
    expect(courtReferralBasis({ ground: 'COMMUNICATION', article: 20, item: 1 })).toEqual({ kind: 'LAW', law: '58.25', articles: [19, 20] });
  });
});

describe('the event of the act: identifiers and codes, never the reason', () => {
  const details = { caseFileId: FILE, referralId: REFERRAL, documentId: DOC, ruleVersion: '2026-11-26.1', ground: 'PRINCIPAL_PARTY', article: 18, item: 4 };

  it('records the referral, its order, the table and its ground', () => {
    expect(validateEventDetails('case.prosecution.referred', details)).toBeTruthy();
    expect(validateEventDetails('case.prosecution.referred', { ...details, ground: 'COMMUNICATION', article: 20, item: 1 })).toBeTruthy();
  });

  it('refuses the reason, a name, or a ground that is not the prosecution’s', () => {
    expect(() => validateEventDetails('case.prosecution.referred', { ...details, reason: 'قاصر طرف في الدعوى' })).toThrow();
    expect(() => validateEventDetails('case.prosecution.referred', { ...details, ground: 'ADMINISTRATIVE_COURT' })).toThrow();
    expect(() => validateEventDetails('case.prosecution.referred', { ...details, referralId: 'شركة باء' })).toThrow();
  });
});
