// Phase 4, lot 4ك, written before the code: the tools of the spaces (docs/phases/phase-4.md, «الشطر 4ك»; arts. 102, 105, 602 and
// 621; س67, س124, س125).
//   - The private notes and the calculator are the judges' of the file alone: its rapporteur and its panel.
//   - An order in the judge's own words is the rapporteur's; only the office it names records what became of it; it opens no
//     limit and moves no file.
//   - The whole file is downloaded by a party or by whoever represents it (art. 102), never by an assistant nor the court's side.
//   - The sums of the calculator are exact to the cent, whatever their size.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  addDays,
  addMonths,
  authorize,
  availableActions,
  computeTimeLimit,
  dailyCompensation,
  effectViolations,
  liquidateDebt,
  moroccoDay,
  PROCEDURE_ACTIONS,
  simpleInterest,
  sumOfAmounts,
  WRITTEN_ORDER_OFFICES,
  type CaseSnapshot,
  type CaseStatus,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-23T09:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PANEL = '10000000-0000-4000-8000-000000000004';
const PLAINTIFF = '20000000-0000-4000-8000-000000000001';
const DEFENDANT = '20000000-0000-4000-8000-000000000002';
const PLAINTIFF_LAWYER = '30000000-0000-4000-8000-000000000001';
const DEFENSE_LAWYER = '30000000-0000-4000-8000-000000000002';
const RAPPORTEUR = '30000000-0000-4000-8000-000000000003';
const LITIGANT = '30000000-0000-4000-8000-000000000004';
const SOMEONE = '30000000-0000-4000-8000-000000000009';
const ORGANIZATION = '40000000-0000-4000-8000-000000000001';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

const snapshot = (shape: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
  caseFileId: '10000000-0000-4000-8000-000000000001',
  kind: 'FIRST_INSTANCE',
  status: 'IN_PREPARATION',
  courtId: COURT,
  panelId: PANEL,
  administrativeCourt: false,
  rapporteurUserId: RAPPORTEUR,
  expertUserId: null,
  facts: ['REFERRED_TO_PROSECUTION'],
  parties: [
    { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [PLAINTIFF_LAWYER], litigantUserId: null, organizationId: ORGANIZATION, facts: [] },
    { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [DEFENSE_LAWYER], litigantUserId: LITIGANT, organizationId: null, facts: ['E_SERVICE_ACCEPTED'] },
  ],
  deadlines: [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsCodeHolderUserIds: [],
  cassationAccreditedUserIds: [],
  procedure: 'WRITTEN',
  presidentDeputyUserIds: [],
  ...shape,
});
const NO_COURT: readonly RoleCode[] = ['LAWYER', 'LAWYER_ASSISTANT', 'LITIGANT', 'SYSTEM_ADMIN', 'RULES_LEGAL_VALIDATOR', 'PUBLIC_ADMIN_SUPERVISOR', 'EXPERT'];
const user = (userId: string, role: RoleCode, extra: Partial<UserSubject> = {}): UserSubject => ({
  kind: 'user',
  userId,
  role,
  roleAssignmentId: `50000000-0000-4000-8000-${userId.slice(-12)}`,
  courtId: NO_COURT.includes(role) ? null : COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
  ...extra,
});
const may = (subject: UserSubject, action: string, file: CaseSnapshot = snapshot()) => authorize(subject, action, { kind: 'case', snapshot: file }, CONTEXT);
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const assistant = user(SOMEONE, 'LAWYER_ASSISTANT', { organizationId: ORGANIZATION, delegatingLawyerUserIds: [PLAINTIFF_LAWYER] });

describe('lot 4ك: the private notes and the calculator are the judges’ of the file (س67)', () => {
  for (const action of ['case.judge-notes.write', 'case.calculator.use']) {
    it(`${action}: the rapporteur and the judges of the panel`, () => {
      expect(may(rapporteur, action).allowed).toBe(true);
      expect(may(user(SOMEONE, 'PANEL_PRESIDENT', { panelId: PANEL }), action).allowed).toBe(true);
      expect(may(user(SOMEONE, 'PANEL_MEMBER', { panelId: PANEL }), action).allowed).toBe(true);
    });

    it(`${action}: nobody else, whatever he may read of the file`, () => {
      const refused: UserSubject[] = [
        user(SOMEONE, 'JUDGE_RAPPORTEUR'),
        user(SOMEONE, 'PANEL_MEMBER', { panelId: '10000000-0000-4000-8000-00000000000f' }),
        user(SOMEONE, 'PANEL_MEMBER', { panelId: PANEL, courtId: OTHER_COURT }),
        user(SOMEONE, 'COURT_PRESIDENT'),
        user(SOMEONE, 'CHIEF_CLERK'),
        user(SOMEONE, 'CLERK_REGISTRATION'),
        user(SOMEONE, 'CLERK_HEARING'),
        user(SOMEONE, 'PUBLIC_PROSECUTOR'),
        user(PLAINTIFF_LAWYER, 'LAWYER'),
        assistant,
        user(LITIGANT, 'LITIGANT'),
        user(SOMEONE, 'SYSTEM_ADMIN'),
        user(SOMEONE, 'RULES_LEGAL_VALIDATOR'),
        user(SOMEONE, 'EXPERT'),
      ];
      for (const subject of refused) expect(may(subject, action), subject.role).toMatchObject({ allowed: false, reason: 'NOT_FOUND' });
      // The rapporteur replaced no longer opens the file, nor what he wrote on it.
      expect(may(rapporteur, action, snapshot({ rapporteurUserId: SOMEONE, panelId: null })).allowed).toBe(false);
    });
  }

  it('neither is a button of the action bar, nor an act of the procedure', () => {
    const codes = availableActions(rapporteur, { kind: 'case', snapshot: snapshot() }, CONTEXT).map((a) => a.code);
    for (const action of ['case.judge-notes.write', 'case.calculator.use', 'case.file.download']) {
      expect(codes).not.toContain(action);
      expect(ACTIONS[action]?.procedure).toBeUndefined();
    }
  });
});

describe('lot 4ك: «تنزيل الملف» (art. 102: «للأطراف أو من ينوب عنهم»)', () => {
  it('counsel, the litigant served in his account and the public-law party', () => {
    expect(may(user(PLAINTIFF_LAWYER, 'LAWYER'), 'case.file.download').allowed).toBe(true);
    expect(may(user(LITIGANT, 'LITIGANT'), 'case.file.download').allowed).toBe(true);
    expect(may(user(SOMEONE, 'PUBLIC_ADMIN_SUPERVISOR', { organizationId: ORGANIZATION }), 'case.file.download').allowed).toBe(true);
  });

  it('no lawyer of another file, no assistant, nobody of the court nor of the prosecution', () => {
    const refused = [user(SOMEONE, 'LAWYER'), assistant, rapporteur, user(SOMEONE, 'CLERK_REGISTRATION'), user(SOMEONE, 'COURT_PRESIDENT'), user(SOMEONE, 'PUBLIC_PROSECUTOR'), user(SOMEONE, 'SYSTEM_ADMIN'), user(SOMEONE, 'LITIGANT'), user(SOMEONE, 'EXPERT')];
    for (const subject of refused) expect(may(subject, 'case.file.download'), subject.role).toMatchObject({ allowed: false, reason: 'NOT_FOUND' });
  });
});

describe('lot 4ك: «تقويم الآجال» (conception, line 177)', () => {
  it('is the lawyer’s and his assistant’s', () => {
    expect(authorize(user(SOMEONE, 'LAWYER'), 'deadlines.calendar.view', undefined, CONTEXT).allowed).toBe(true);
    expect(authorize(assistant, 'deadlines.calendar.view', undefined, CONTEXT).allowed).toBe(true);
    for (const role of ['LITIGANT', 'JUDGE_RAPPORTEUR', 'CLERK_HEARING', 'SYSTEM_ADMIN', 'EXPERT'] as const) {
      expect(authorize(user(SOMEONE, role), 'deadlines.calendar.view', undefined, CONTEXT).allowed, role).toBe(false);
    }
  });
});

describe('lot 4ك: «أمر بصيغة القاضي» (art. 105; س124)', () => {
  const ORDER = 'case.order.written';
  const RECORD = 'case.order.record-execution';
  const act = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);
  const waiting = (office: RoleCode) => snapshot({ facts: ['WRITTEN_ORDER_AWAITED'], writtenOrderOffices: [office] });

  it('is the rapporteur’s alone, signed, while he prepares the file', () => {
    expect(act(ORDER)).toMatchObject({ signature: true, level: 'HUMAN_DECISION', nextStatus: null });
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE', 'READY'] as CaseStatus[]) expect(may(rapporteur, ORDER, snapshot({ status })).allowed, status).toBe(true);
    for (const status of ['REGISTERED', 'IN_DELIBERATION', 'JUDGMENT_ISSUED', 'CLOSED'] as CaseStatus[]) expect(may(rapporteur, ORDER, snapshot({ status })).allowed, status).toBe(false);
    for (const subject of [user(SOMEONE, 'JUDGE_RAPPORTEUR'), user(SOMEONE, 'PANEL_PRESIDENT', { panelId: PANEL }), user(SOMEONE, 'COURT_PRESIDENT'), user(SOMEONE, 'CLERK_REGISTRATION'), user(PLAINTIFF_LAWYER, 'LAWYER')]) {
      expect(may(subject, ORDER).allowed, subject.role).toBe(false);
    }
  });

  it('opens, meets and closes no limit, serves nobody and moves no file', () => {
    for (const code of [ORDER, RECORD]) {
      const declared = act(code);
      expect([declared?.opens, declared?.opensOnService, declared?.meets, declared?.closes, declared?.setsParty].flat(), code).toEqual([]);
      expect(declared?.nextStatus, code).toBeNull();
    }
  });

  it('its execution is recorded by the office it names, and by no other', () => {
    expect([...WRITTEN_ORDER_OFFICES].sort()).toEqual(['CLERK_HEARING', 'CLERK_NOTIFICATION', 'CLERK_REGISTRATION']);
    for (const office of WRITTEN_ORDER_OFFICES) {
      for (const role of WRITTEN_ORDER_OFFICES) expect(may(user(SOMEONE, role), RECORD, waiting(office)).allowed, `${role} for ${office}`).toBe(role === office);
      expect(may(user(SOMEONE, office, { courtId: OTHER_COURT }), RECORD, waiting(office)).allowed).toBe(false);
      expect(may(user(SOMEONE, office), RECORD).allowed, 'no order waits').toBe(false);
    }
    for (const subject of [rapporteur, user(PLAINTIFF_LAWYER, 'LAWYER'), user(SOMEONE, 'CLERK_CASHIER'), user(SOMEONE, 'COURT_PRESIDENT')]) expect(may(subject, RECORD, waiting('CLERK_REGISTRATION')).allowed, subject.role).toBe(false);
  });

  it('leaves the file as declared: an order waits after it', () => {
    const declared = act(ORDER);
    if (!declared) throw new Error('no act');
    const after = snapshot({ facts: ['REFERRED_TO_PROSECUTION', 'WRITTEN_ORDER_AWAITED'], writtenOrderOffices: ['CLERK_HEARING'] });
    expect(effectViolations(declared, snapshot(), after, [], NOW)).toEqual([]);
    expect(effectViolations(declared, snapshot(), snapshot(), [], NOW)).not.toEqual([]);
  });
});

describe('lot 4ك: the sums of the calculator', () => {
  it('counts simple interest by days on a year of 365, to the nearest cent', () => {
    // 486,000.00 dirhams at 3 % for 90 days: 48,600,000 × 300 × 90 ÷ 3,650,000 = 359,506.849… cents
    expect(simpleInterest({ principalCents: 48_600_000, annualRateBasisPoints: 300, from: '2026-09-01', to: '2026-11-30' })).toEqual({ days: 90, cents: 359_507 });
    expect(simpleInterest({ principalCents: 100, annualRateBasisPoints: 300, from: '2026-09-01', to: '2026-09-01' })).toEqual({ days: 0, cents: 0 });
  });

  it('stays exact on the largest sums, where a product of numbers is not', () => {
    const input = { principalCents: 9_999_999_999_999, annualRateBasisPoints: 9_999, from: '1927-01-01', to: '2026-12-31' };
    const { days, cents } = simpleInterest(input);
    const numerator = 9_999_999_999_999n * 9_999n * BigInt(days);
    expect(BigInt(cents)).toBe((numerator * 2n + 3_650_000n) / 7_300_000n);
    expect(liquidateDebt({ ...input, damagesCents: 0, costsCents: 0, paidCents: 0 }).interestCents).toBe(cents);
  });

  it('counts a compensation by days, the first day in and the last day out, and a total', () => {
    expect(dailyCompensation({ dailyCents: 10_000, from: '2026-12-01', to: '2026-12-11' })).toEqual({ days: 10, cents: 100_000 });
    expect(sumOfAmounts([48_600_000, 359_507, -100_000])).toBe(48_859_507);
    expect(sumOfAmounts([])).toBe(0);
  });

  it('refuses what is no sum of the platform: a period that ends before it starts, a negative or fractional sum', () => {
    expect(() => simpleInterest({ principalCents: 100, annualRateBasisPoints: 300, from: '2026-09-02', to: '2026-09-01' })).toThrow();
    expect(() => simpleInterest({ principalCents: -1, annualRateBasisPoints: 300, from: '2026-09-01', to: '2026-09-02' })).toThrow();
    expect(() => simpleInterest({ principalCents: 1.5, annualRateBasisPoints: 300, from: '2026-09-01', to: '2026-09-02' })).toThrow();
    expect(() => dailyCompensation({ dailyCents: 100, from: addDays(moroccoDay(NOW), 1), to: moroccoDay(NOW) })).toThrow();
  });
});

describe('a day out of the calendar of four digits (review of lot 4ك, R4K-1)', () => {
  it('is no day the engine counts from or to: it stops, never turns without end', () => {
    expect(() => addDays('9999-12-31', 1)).toThrow(RangeError);
    expect(() => addDays('0099-01-01', 1)).toThrow(RangeError);
    expect(() => addMonths('9999-12-31', 1)).toThrow(RangeError);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('and a calendar with no working day gives no limit', () => {
    const calendar = { dates: [], weekendDays: [0, 1, 2, 3, 4, 5, 6], uncertainDates: [], coversUntil: null };
    const settings = { electronicCounting: { value: 'CONTINUOUS', uncertain: false }, weekendIsHoliday: { value: true, uncertain: false } };
    const rule = { code: 'X', amount: 3, unit: 'DAYS', counting: 'FULL', startsFrom: 'service', effectOnExpiry: '', articles: [602] };
    expect(() => computeTimeLimit({ rule, settings, trigger: new Date('2026-12-01T10:00:00Z'), electronic: false, calendar } as unknown as Parameters<typeof computeTimeLimit>[0])).toThrow(RangeError);
  });
});
