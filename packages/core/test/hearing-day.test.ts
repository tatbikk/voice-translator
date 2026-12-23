// Phase 5, lot 5أ, written before the code: the composition of the panel fixed for each hearing, how the hearing is held, the
// roll with its indicators and «ورقة الجلسة» (docs/phases/phase-5.md, «الشطر 5أ»; arts. 20, 21, 81, 88 to 91, 108 to 110,
// 119, 602 and 630; س62, س69, س141).
//   - The president of the hearing's own panel alone fixes its composition and decides how it is held; never once it was held,
//     its day is past or a decision was taken in it.
//   - A composition is its president and two other judges of the panel, or the one judge of a single-judge panel.
//   - The roll of a hearing is its panel's judges' and the hearing clerks' of its court; the sheet of a file, its judges' alone.
//   - The prosecution's conclusions that mention a brief not served are kept from whoever may not read that brief.
//   - The judge fixes the days of the deposit under the ceiling of the table; art. 602 still counts them whole.
import { describe, expect, it } from 'vitest';
import {
  authorize,
  benchHoldsRapporteur,
  compositionProblem,
  computeTimeLimit,
  documentVisible,
  hearingService,
  holdsActionRole,
  ROLE_CODES,
  type CaseSnapshot,
  type HearingSnapshot,
  type RoleCode,
  type TimeLimitRule,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-24T09:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PANEL = '10000000-0000-4000-8000-000000000004';
const OTHER_PANEL = '10000000-0000-4000-8000-000000000005';
const PLAINTIFF = '20000000-0000-4000-8000-000000000001';
const DEFENDANT = '20000000-0000-4000-8000-000000000002';
const GUARANTOR = '20000000-0000-4000-8000-000000000003';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

const user = (n: number, role: RoleCode, shape: { courtId?: string | null; panelId?: string | null } = {}): UserSubject => ({
  kind: 'user',
  userId: id(n),
  role,
  roleAssignmentId: id(n),
  courtId: shape.courtId === undefined ? COURT : shape.courtId,
  panelId: shape.panelId ?? null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const president = user(1, 'PANEL_PRESIDENT', { panelId: PANEL });
const member = user(2, 'PANEL_MEMBER', { panelId: PANEL });
const rapporteur = user(3, 'JUDGE_RAPPORTEUR', { panelId: PANEL });
const clerk = user(4, 'CLERK_HEARING');
const counsel = user(5, 'LAWYER', { courtId: null });

const hearing = (shape: Partial<HearingSnapshot> = {}): HearingSnapshot => ({
  hearingId: '40000000-0000-4000-8000-000000000001',
  courtId: COURT,
  panelId: PANEL,
  panelKind: 'COLLEGIAL',
  kind: 'ORDINARY',
  startsAt: new Date('2026-12-28T09:00:00Z'),
  openedAt: null,
  heldAt: null,
  decided: false,
  pronounces: false,
  composition: null,
  ...shape,
});
const decide = (subject: UserSubject, action: string, h: HearingSnapshot = hearing()) => {
  const d = authorize(subject, action, { kind: 'hearing', snapshot: h }, CONTEXT);
  return d.allowed ? 'ALLOWED' : d.reason;
};
const FIX = 'hearing.composition.fix';
const MODE = 'hearing.mode.decide';
const ROLL = 'hearing.roll.view';
const SHEET = 'case.hearing-sheet.view';

describe('lot 5أ: who fixes the composition and decides how the hearing is held (س141, art. 630)', () => {
  it('is the president of its panel alone; another role of the court is refused, another panel or court does not exist', () => {
    for (const action of [FIX, MODE]) {
      expect(decide(president, action), action).toBe('ALLOWED');
      for (const role of ROLE_CODES.filter((r) => r !== 'PANEL_PRESIDENT' && r !== 'JUDGE_IN_CHARGE')) {
        expect(decide(user(9, role, { panelId: PANEL }), action), `${action} ${role}`).toBe('ROLE_NOT_PERMITTED');
      }
      expect(decide(user(9, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), action), action).toBe('NOT_FOUND');
      expect(decide(user(9, 'PANEL_PRESIDENT', { panelId: PANEL, courtId: OTHER_COURT }), action), action).toBe('NOT_FOUND');
      expect(decide(user(9, 'PANEL_PRESIDENT'), action), action).toBe('NOT_FOUND');
    }
  });

  it('is the judge in charge of a single-judge panel, never of a panel of several', () => {
    const alone = user(6, 'JUDGE_IN_CHARGE', { panelId: PANEL });
    for (const action of [FIX, MODE]) {
      expect(decide(alone, action, hearing({ panelKind: 'SINGLE' }))).toBe('ALLOWED');
      expect(decide(alone, action)).toBe('NOT_FOUND');
    }
  });

  it('is closed once the hearing was held, its day is past, or a decision was taken in it', () => {
    const past = hearing({ startsAt: new Date('2026-12-23T09:00:00Z') });
    for (const action of [FIX, MODE]) {
      expect(decide(president, action, hearing({ heldAt: NOW })), action).toBe('CONDITION_NOT_MET');
      expect(decide(president, action, past), action).toBe('CONDITION_NOT_MET');
      expect(decide(president, action, hearing({ decided: true })), action).toBe('CONDITION_NOT_MET');
    }
  });

  it('on its very day the composition may still be fixed, how it is held no longer once it began', () => {
    const begun = hearing({ startsAt: new Date('2026-12-24T08:30:00Z') });
    expect(decide(president, FIX, begun)).toBe('ALLOWED');
    expect(decide(president, MODE, begun)).toBe('CONDITION_NOT_MET');
  });

  it('needs its hearing: no other resource stands for it', () => {
    expect(authorize(president, FIX, undefined, CONTEXT).allowed).toBe(false);
    expect(authorize(president, FIX, { kind: 'court', courtId: COURT, presidentDeputyUserIds: [] }, CONTEXT).allowed).toBe(false);
    expect(() => authorize(president, FIX, { kind: 'hearing', snapshot: hearing() }, { mode: 'demo', demoToolsEnabled: true })).toThrow(/platform time/);
  });
});

describe('lot 5أ: what a composition is (arts. 108 to 110; س141)', () => {
  const judges = [id(2), id(3), id(7)];
  const clerks = [id(4)];
  const problem = (shape: Partial<Parameters<typeof compositionProblem>[0]>) =>
    compositionProblem({ panelKind: 'COLLEGIAL', presidentUserId: id(1), memberUserIds: [id(2), id(3)], clerkUserId: id(4), eligibleJudges: judges, eligibleClerks: clerks, ...shape });

  it('is the president and two other judges of the panel, with a hearing clerk', () => {
    expect(problem({})).toBeNull();
    expect(problem({ memberUserIds: [id(2)] })).toBe('MEMBERS');
    expect(problem({ memberUserIds: [id(2), id(3), id(7)] })).toBe('MEMBERS');
    expect(problem({ memberUserIds: [] })).toBe('MEMBERS');
    expect(problem({ memberUserIds: [id(2), id(2)] })).toBe('MEMBERS');
  });

  it('never names the president twice, a judge of no standing in the panel, nor another clerk', () => {
    expect(problem({ memberUserIds: [id(1), id(2)], eligibleJudges: [...judges, id(1)] })).toBe('MEMBERS');
    expect(problem({ memberUserIds: [id(2), id(8)] })).toBe('JUDGE');
    expect(problem({ clerkUserId: id(9) })).toBe('CLERK');
    expect(problem({ clerkUserId: id(2), eligibleClerks: [id(2)] })).toBe('CLERK');
    expect(problem({ clerkUserId: id(1), eligibleClerks: [id(1)] })).toBe('CLERK');
  });

  it('is the one judge of a single-judge panel', () => {
    expect(problem({ panelKind: 'SINGLE', memberUserIds: [] })).toBeNull();
    expect(problem({ panelKind: 'SINGLE' })).toBe('MEMBERS');
  });

  it('tells whether the rapporteur of a file sits', () => {
    const composition = { version: 1, presidentUserId: id(1), memberUserIds: [id(2), id(3)], clerkUserId: id(4) };
    expect(benchHoldsRapporteur(composition, id(3))).toBe(true);
    expect(benchHoldsRapporteur(composition, id(1))).toBe(true);
    expect(benchHoldsRapporteur(composition, id(7))).toBe(false);
    expect(benchHoldsRapporteur(composition, id(4))).toBe(false);
    expect(benchHoldsRapporteur(composition, null)).toBe(false);
    expect(benchHoldsRapporteur(null, id(3))).toBe(false);
  });
});

describe('lot 5أ: who reads the roll of a hearing with its indicators, and the sheet of a file', () => {
  const file = (shape: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
    caseFileId: '10000000-0000-4000-8000-000000000001',
    kind: 'FIRST_INSTANCE',
    status: 'READY',
    courtId: COURT,
    panelId: PANEL,
    administrativeCourt: false,
    rapporteurUserId: id(3),
    expertUserId: null,
    facts: ['HEARING_SET', 'HEARING_UPCOMING', 'REFERRED_TO_PROSECUTION'],
    parties: [
      { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [id(5)], litigantUserId: null, organizationId: null, facts: [] },
      { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [id(6)], litigantUserId: null, organizationId: null, facts: [] },
      { partyId: GUARANTOR, side: 'GUARANTOR', counselUserIds: [id(7)], litigantUserId: null, organizationId: null, facts: [] },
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
  const reads = (subject: UserSubject, s: CaseSnapshot = file()) => {
    const d = authorize(subject, SHEET, { kind: 'case', snapshot: s }, CONTEXT);
    return d.allowed ? 'ALLOWED' : d.reason;
  };

  it('opens the roll to the judges of its panel and to the hearing clerks of its court, held or not', () => {
    for (const subject of [president, member, rapporteur, clerk]) {
      expect(decide(subject, ROLL), subject.role).toBe('ALLOWED');
      expect(decide(subject, ROLL, hearing({ heldAt: NOW })), subject.role).toBe('ALLOWED');
    }
  });

  it('is not there for another panel, another court, nor any other role', () => {
    expect(decide(user(9, 'PANEL_MEMBER', { panelId: OTHER_PANEL }), ROLL)).toBe('NOT_FOUND');
    expect(decide(user(9, 'JUDGE_RAPPORTEUR', { panelId: PANEL, courtId: OTHER_COURT }), ROLL)).toBe('NOT_FOUND');
    expect(decide(user(9, 'CLERK_HEARING', { courtId: OTHER_COURT }), ROLL)).toBe('NOT_FOUND');
    for (const role of ['COURT_PRESIDENT', 'CLERK_REGISTRATION', 'CLERK_NOTIFICATION', 'PUBLIC_PROSECUTOR', 'ROYAL_COMMISSIONER', 'LAWYER', 'LITIGANT', 'BAILIFF', 'EXPERT', 'SYSTEM_ADMIN'] as const) {
      expect(holdsActionRole(user(9, role), ROLL), role).toBe(false);
      expect(decide(user(9, role, { panelId: PANEL }), ROLL), role).toBe('ROLE_NOT_PERMITTED');
    }
  });

  it('opens the sheet of a file to its judges alone, once a hearing is set', () => {
    for (const subject of [president, member, rapporteur]) expect(reads(subject), subject.role).toBe('ALLOWED');
    for (const subject of [clerk, counsel, user(9, 'PUBLIC_PROSECUTOR'), user(9, 'COURT_PRESIDENT'), user(9, 'CLERK_REGISTRATION'), user(9, 'SYSTEM_ADMIN'), user(9, 'EXPERT'), user(9, 'PANEL_MEMBER', { panelId: OTHER_PANEL })]) {
      expect(reads(subject), subject.role).toBe('NOT_FOUND');
    }
    expect(reads(president, file({ facts: [] }))).toBe('NOT_FOUND');
  });

  it('keeps conclusions that mention a brief not served from whoever may not read it (F4-22; س69)', () => {
    const CONCLUSIONS = '50000000-0000-4000-8000-000000000001';
    const read = (subject: UserSubject, partyIds: string[]) =>
      documentVisible(subject, file({ withheldConclusions: partyIds.map((partyId) => ({ documentIds: [CONCLUSIONS], partyId })) }), 'CASE', CONCLUSIONS, id(9));
    const counselOf = (n: number) => user(n, 'LAWYER', { courtId: null });
    expect(read(counselOf(5), [DEFENDANT])).toBe(false);
    expect(read(counselOf(6), [DEFENDANT])).toBe(true);
    // Two briefs of two parties: neither reads the other's.
    for (const n of [5, 6, 7]) expect(read(counselOf(n), [DEFENDANT, GUARANTOR]), String(n)).toBe(false);
    for (const subject of [president, rapporteur, user(9, 'PUBLIC_PROSECUTOR')]) expect(read(subject, [DEFENDANT, GUARANTOR]), subject.role).toBe(true);
    expect(read(counselOf(5), [])).toBe(true);
  });
});

describe('lot 5أ: the service of a party for a hearing, as the roll shows it (arts. 85, 86 and 88)', () => {
  const at = (day: string) => new Date(`2026-12-${day}T10:00:00Z`);
  const envelope = (status: string, shape: { servedAt?: Date; deemedServedAt?: Date; supersededAt?: Date; createdAt?: Date } = {}) => ({
    status,
    createdAt: shape.createdAt ?? at('10'),
    servedAt: shape.servedAt ?? null,
    deemedServedAt: shape.deemedServedAt ?? null,
    supersededAt: shape.supersededAt ?? null,
  });

  it('says a party was not called when nothing calls it to this very hearing, or only a summons superseded', () => {
    expect(hearingService([], false)).toEqual({ state: 'NOT_CALLED', at: null });
    expect(hearingService([envelope('SERVED', { servedAt: at('12'), supersededAt: at('13') })], false)).toEqual({ state: 'NOT_CALLED', at: null });
  });

  it('counts a service done once, whatever came after it', () => {
    expect(hearingService([envelope('SERVED', { servedAt: at('12') }), envelope('FAILED_UNKNOWN', { createdAt: at('14') })], false)).toEqual({ state: 'SERVED', at: at('12') });
    expect(hearingService([envelope('REFUSED', { deemedServedAt: at('20') })], false)).toEqual({ state: 'DEEMED_SERVED', at: at('20') });
  });

  it('never takes an attempt for a service', () => {
    for (const status of ['READY', 'DISPATCHED', 'IN_PROGRESS']) expect(hearingService([envelope(status)], false).state, status).toBe('ON_ITS_WAY');
    expect(hearingService([envelope('CERTIFICATE_FILED')], false).state).toBe('CERTIFICATE_FILED');
    expect(hearingService([envelope('REFUSED')], false).state).toBe('REFUSED');
    for (const status of ['FAILED_UNKNOWN', 'FAILED_MOVED']) expect(hearingService([envelope(status)], false).state, status).toBe('FAILED');
    expect(hearingService([envelope('FAILED_MOVED'), envelope('READY', { createdAt: at('14') })], false).state).toBe('ON_ITS_WAY');
    expect(hearingService([envelope('FAILED_MOVED')], true).state).toBe('EXHAUSTED');
    // Exhausted for an earlier hearing, and called to this one since: the call stands.
    expect(hearingService([envelope('DISPATCHED')], true).state).toBe('ON_ITS_WAY');
  });
});

describe('IR-22: the days of the deposit the judge fixes, under the ceiling of the table (art. 119)', () => {
  const rule: TimeLimitRule = { code: 'INVESTIGATION_DEPOSIT', amount: 15, unit: 'DAYS', counting: 'FULL', ceiling: true, startsFrom: 'service', effectOnExpiry: 'depositLapsed', articles: [119, 602] };
  const settings = {
    electronicCounting: { value: 'AS_PAPER' as const, uncertain: false, articles: [602] },
    weekendIsHoliday: { value: false, uncertain: false, articles: [603] },
  };
  const calendar = { dates: [], weekendDays: [], uncertainDates: [], coversUntil: '2027-12-31' };
  const lastDay = (days?: number, r: TimeLimitRule = rule) =>
    computeTimeLimit({ rule: r, settings, calendar, trigger: new Date('2027-01-04T10:00:00Z'), electronic: false, ...(days === undefined ? {} : { days }) }).lastDay;

  it('counts the days fixed whole, as the table counts its own', () => {
    expect(lastDay()).toBe('2027-01-20');
    expect(lastDay(15)).toBe('2027-01-20');
    expect(lastDay(8)).toBe('2027-01-13');
    expect(lastDay(1)).toBe('2027-01-06');
  });

  it('refuses days above the ceiling, none, and days for a rule that is no ceiling', () => {
    for (const days of [16, 0, -1, 1.5]) expect(() => lastDay(days), String(days)).toThrow(/ceiling/);
    const { ceiling: _ceiling, ...fixed } = rule;
    expect(() => lastDay(8, fixed)).toThrow(/ceiling/);
  });
});
