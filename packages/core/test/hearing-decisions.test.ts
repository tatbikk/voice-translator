// Phase 5, lot 5ب, written before the code: a hearing opened and closed by its president, the attendance its clerk marks, and the
// one decision taken in it on each file (docs/phases/phase-5.md, «الشطر 5ب»; arts. 6, 27, 88, 90, 100, 104, 106 and 108; س128, س131,
// س141, س142).
//   - A hearing is opened by the president who fixed its composition, on its day and from its hour, once; closed once, by him.
//   - Nobody decides nor marks a presence before it is opened, nor after it is closed; the clerk marks it, the president decides.
//   - No case is reserved over a party neither called nor heard (art. 6), a rapporteur who does not sit (art. 110), a party that
//     invokes the time to appear (art. 88), nor the prosecution's time still running (art. 20).
//   - Who attended is told of the next hearing orally (art. 90); who did not is summoned, warned when several are sued.
//   - A service before the hearing is lawful however late its certificate; one after it has no effect on it (art. 88, para. 3).
import { describe, expect, it } from 'vitest';
import {
  adjournmentCalls,
  attendanceProblem,
  authorize,
  PROCEDURE_ACTIONS,
  reservationObstacles,
  ROLE_CODES,
  summonsReach,
  unwarnedDefendants,
  type AttendedParty,
  type CaseFact,
  type CaseSnapshot,
  type CaseStatus,
  type HearingSnapshot,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-24T10:00:00Z');
const STARTS = new Date('2026-12-24T09:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PANEL = '10000000-0000-4000-8000-000000000004';
const OTHER_PANEL = '10000000-0000-4000-8000-000000000005';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = '20000000-0000-4000-8000-000000000001';
const D1 = '20000000-0000-4000-8000-000000000002';
const D2 = '20000000-0000-4000-8000-000000000003';
const context = (now = NOW) => ({ mode: 'demo' as const, demoToolsEnabled: true, now });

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
const secondPresident = user(9, 'PANEL_PRESIDENT', { panelId: PANEL });
const member = user(2, 'PANEL_MEMBER', { panelId: PANEL });
const rapporteur = user(3, 'JUDGE_RAPPORTEUR', { panelId: PANEL });
const clerk = user(4, 'CLERK_HEARING');
const otherClerk = user(5, 'CLERK_HEARING');
const counsel = user(6, 'LAWYER', { courtId: null });

const composition = { version: 1, presidentUserId: president.userId, memberUserIds: [member.userId, rapporteur.userId], clerkUserId: clerk.userId };
const hearing = (shape: Partial<HearingSnapshot> = {}): HearingSnapshot => ({
  hearingId: id(100),
  courtId: COURT,
  panelId: PANEL,
  panelKind: 'COLLEGIAL',
  kind: 'ORDINARY',
  startsAt: STARTS,
  openedAt: null,
  heldAt: null,
  decided: false,
  pronounces: false,
  composition,
  ...shape,
});
const file = (shape: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
  caseFileId: id(200),
  kind: 'FIRST_INSTANCE',
  status: 'READY',
  courtId: COURT,
  panelId: PANEL,
  administrativeCourt: false,
  rapporteurUserId: rapporteur.userId,
  expertUserId: null,
  bench: { presidentUserId: president.userId, memberUserIds: composition.memberUserIds, clerkUserId: clerk.userId },
  facts: ['HEARING_SET', 'HEARING_IN_SESSION', 'ATTENDANCE_RECORDED'],
  parties: [
    { partyId: P, side: 'PLAINTIFF', counselUserIds: [counsel.userId], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: D1, side: 'DEFENDANT', counselUserIds: [], litigantUserId: null, organizationId: null, facts: [] },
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
const may = (subject: UserSubject, code: string, snapshot: CaseSnapshot, now = NOW) => authorize(subject, code, { kind: 'case', snapshot }, context(now)).allowed;
const mayOn = (subject: UserSubject, code: string, snapshot: HearingSnapshot, now = NOW) => authorize(subject, code, { kind: 'hearing', snapshot }, context(now)).allowed;
const without = (...facts: CaseFact[]) => file({ facts: file().facts.filter((f) => !facts.includes(f)) });

const IN_SESSION = ['case.hearing.adjourn', 'case.hearing.return-to-rapporteur', 'case.hearing.reserve', 'case.hearing.reopen'] as const;

describe('lot 5ب: a hearing is opened and closed by its president', () => {
  it('opened on its day and from its hour, once, by the president of the composition fixed for it', () => {
    expect(mayOn(president, 'hearing.session.open', hearing())).toBe(true);
    expect(mayOn(president, 'hearing.session.open', hearing(), new Date('2026-12-24T08:59:00Z'))).toBe(false);
    expect(mayOn(president, 'hearing.session.open', hearing(), new Date('2026-12-25T09:30:00Z'))).toBe(false);
    for (const shape of [{ composition: null }, { openedAt: STARTS }, { openedAt: STARTS, heldAt: NOW }, { composition: { ...composition, presidentUserId: secondPresident.userId } }]) {
      expect(mayOn(president, 'hearing.session.open', hearing(shape)), JSON.stringify(shape)).toBe(false);
    }
    expect(mayOn(user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), 'hearing.session.open', hearing())).toBe(false);
    expect(mayOn(user(1, 'PANEL_PRESIDENT', { panelId: PANEL, courtId: OTHER_COURT }), 'hearing.session.open', hearing())).toBe(false);
    for (const role of ROLE_CODES.filter((r) => r !== 'PANEL_PRESIDENT')) {
      expect(mayOn(user(1, role, { panelId: PANEL }), 'hearing.session.open', hearing()), role).toBe(false);
      expect(mayOn(user(1, role, { panelId: PANEL }), 'hearing.session.raise', hearing({ openedAt: STARTS })), role).toBe(false);
    }
  });

  it('closed once it was opened, and once; past midnight too', () => {
    expect(mayOn(president, 'hearing.session.raise', hearing())).toBe(false);
    expect(mayOn(president, 'hearing.session.raise', hearing({ openedAt: STARTS }))).toBe(true);
    expect(mayOn(president, 'hearing.session.raise', hearing({ openedAt: STARTS }), new Date('2026-12-25T00:30:00Z'))).toBe(true);
    expect(mayOn(president, 'hearing.session.raise', hearing({ openedAt: STARTS, heldAt: NOW }))).toBe(false);
    expect(mayOn(secondPresident, 'hearing.session.raise', hearing({ openedAt: STARTS }))).toBe(false);
  });

  it('a hearing that is to pronounce a judgment stays in person (art. 109)', () => {
    const later = { startsAt: new Date('2026-12-30T09:00:00Z') };
    expect(mayOn(president, 'hearing.mode.decide', hearing(later))).toBe(true);
    expect(mayOn(president, 'hearing.mode.decide', hearing({ ...later, pronounces: true }))).toBe(false);
  });
});

describe('lot 5ب: who marks the presences and who decides', () => {
  it('the clerk of the composition alone marks the presences, while the hearing sits', () => {
    expect(may(clerk, 'case.hearing.attendance', file())).toBe(true);
    for (const other of [otherClerk, president, member, rapporteur, counsel]) expect(may(other, 'case.hearing.attendance', file()), other.role).toBe(false);
    expect(may(clerk, 'case.hearing.attendance', without('HEARING_IN_SESSION'))).toBe(false);
    expect(may(clerk, 'case.hearing.attendance', file({ bench: null }))).toBe(false);
  });

  it('the president of the composition alone decides, in session, the presences marked', () => {
    for (const code of IN_SESSION) {
      expect(may(president, code, file()), code).toBe(true);
      for (const other of [secondPresident, member, rapporteur, clerk, counsel, user(1, 'COURT_PRESIDENT')]) expect(may(other, code, file()), `${code} ${other.role}`).toBe(false);
      expect(may(president, code, without('HEARING_IN_SESSION')), code).toBe(false);
      expect(may(president, code, without('ATTENDANCE_RECORDED')), code).toBe(false);
      expect(may(president, code, file({ bench: null })), code).toBe(false);
      expect(may(user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), code, file()), code).toBe(false);
    }
  });

  it('the judge in charge presides over his own hearing', () => {
    const inCharge = user(3, 'JUDGE_IN_CHARGE', { panelId: PANEL });
    const alone = file({ bench: { presidentUserId: inCharge.userId, memberUserIds: [], clerkUserId: clerk.userId } });
    for (const code of IN_SESSION) expect(may(inCharge, code, alone), code).toBe(true);
  });

  it('a file not ready is adjourned or, in preparation, returned: never reserved', () => {
    const at = (status: CaseStatus) => file({ status });
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'] as const) {
      expect(may(president, 'case.hearing.adjourn', at(status)), status).toBe(true);
      expect(may(president, 'case.hearing.reserve', at(status)), status).toBe(false);
      expect(may(president, 'case.hearing.reopen', at(status)), status).toBe(false);
      expect(may(president, 'case.hearing.return-to-rapporteur', at(status)), status).toBe(status === 'IN_PREPARATION');
    }
  });

  it('nothing is reserved while the plea of incompetence waits for its judgment, nor once the court has none (art. 27)', () => {
    for (const fact of ['INCOMPETENCE_PENDING', 'COURT_INCOMPETENT'] as const) expect(may(president, 'case.hearing.reserve', file({ facts: [...file().facts, fact] })), fact).toBe(false);
  });

  it('a case reserved is reopened by the president who reserved it, out of any hearing, until its judgment is pronounced', () => {
    const reserved = file({ status: 'IN_DELIBERATION', facts: ['HEARING_SET', 'HEARING_UPCOMING'] });
    expect(may(president, 'case.hearing.reopen', reserved)).toBe(true);
    expect(may(secondPresident, 'case.hearing.reopen', reserved)).toBe(false);
    expect(may(president, 'case.hearing.reopen', { ...reserved, bench: null })).toBe(false);
    expect(may(president, 'case.hearing.reopen', { ...reserved, facts: [...reserved.facts, 'JUDGMENT_PRONOUNCED'] })).toBe(false);
    for (const code of ['case.hearing.adjourn', 'case.hearing.return-to-rapporteur', 'case.hearing.reserve']) expect(may(president, code, { ...reserved, facts: file().facts }), code).toBe(false);
  });

  it('the rapporteur lists a ready file again only when its hearing never sat (س142)', () => {
    expect(may(rapporteur, 'case.hearing.set', file({ facts: ['HEARING_SET', 'HEARING_UPCOMING'] }))).toBe(false);
    expect(may(rapporteur, 'case.hearing.set', file())).toBe(false);
    expect(may(rapporteur, 'case.hearing.set', file({ facts: ['HEARING_SET', 'HEARING_MISSED'] }))).toBe(true);
    expect(may(rapporteur, 'case.hearing.set', file({ status: 'IN_PREPARATION', facts: [] }))).toBe(true);
  });
});

const parties = [
  { partyId: P, counselUserIds: [counsel.userId] },
  { partyId: D1, counselUserIds: [] },
];
describe('lot 5ب: the presences', () => {
  const mark = (partyId: string, state: 'IN_PERSON' | 'BY_COUNSEL' | 'BY_AGENT' | 'ABSENT', extra: { counselUserId?: string; shortNotice?: boolean } = {}) => ({ partyId, state, counselUserId: null, shortNotice: false, ...extra });
  it('name every party of the file once, and a counsel who represents it', () => {
    expect(attendanceProblem({ entries: [mark(P, 'BY_COUNSEL', { counselUserId: counsel.userId }), mark(D1, 'ABSENT')], prosecution: null, referred: false }, parties)).toBeNull();
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON')], prosecution: null, referred: false }, parties)).toBe('PARTIES');
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON'), mark(P, 'IN_PERSON')], prosecution: null, referred: false }, parties)).toBe('PARTIES');
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON'), mark(D2, 'ABSENT')], prosecution: null, referred: false }, parties)).toBe('PARTIES');
    expect(attendanceProblem({ entries: [mark(P, 'BY_COUNSEL'), mark(D1, 'ABSENT')], prosecution: null, referred: false }, parties)).toBe('COUNSEL');
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON'), mark(D1, 'BY_COUNSEL', { counselUserId: counsel.userId })], prosecution: null, referred: false }, parties)).toBe('COUNSEL');
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON', { counselUserId: counsel.userId }), mark(D1, 'ABSENT')], prosecution: null, referred: false }, parties)).toBe('COUNSEL');
  });
  it('an absent party invokes nothing; the prosecution is marked on a file referred to her, and on no other', () => {
    const entries = [mark(P, 'IN_PERSON'), mark(D1, 'IN_PERSON')];
    expect(attendanceProblem({ entries: [mark(P, 'IN_PERSON'), mark(D1, 'ABSENT', { shortNotice: true })], prosecution: null, referred: false }, parties)).toBe('SHORT_NOTICE');
    expect(attendanceProblem({ entries, prosecution: 'PRESENT', referred: false }, parties)).toBe('PROSECUTION');
    expect(attendanceProblem({ entries, prosecution: null, referred: true }, parties)).toBe('PROSECUTION');
    expect(attendanceProblem({ entries, prosecution: 'ABSENT', referred: true }, parties)).toBeNull();
  });
});

const attended = (partyId: string, shape: Partial<AttendedParty> = {}): AttendedParty => ({ partyId, answering: partyId !== P, present: true, shortNotice: false, called: true, exhausted: false, concluded: false, warned: false, ...shape });
describe('lot 5ب: what stands against reserving a case', () => {
  const ask = (list: readonly AttendedParty[], shape: { rapporteurSits?: boolean; prosecutionTimeRunning?: boolean } = {}) =>
    reservationObstacles({ parties: list, rapporteurSits: true, prosecutionTimeRunning: false, ...shape }).map((o) => o.code);
  it('a party neither called, present nor heard (art. 6)', () => {
    expect(ask([attended(P), attended(D1, { present: false, called: false })])).toEqual(['PARTY_NOT_CALLED']);
    expect(ask([attended(P, { present: false, called: false }), attended(D1)])).toEqual([]);
    for (const shape of [{ present: true }, { called: true }, { exhausted: true }, { concluded: true }]) expect(ask([attended(P), attended(D1, { present: false, called: false, ...shape })]), JSON.stringify(shape)).toEqual([]);
  });
  it('the time to appear invoked, the rapporteur away, the time of the prosecution running', () => {
    expect(ask([attended(P), attended(D1, { shortNotice: true, called: false })])).toEqual(['SHORT_NOTICE_RAISED']);
    // «رغم عدم احترام الأجل» (art. 88, para. 2): invoked by one called in time, it stands against nothing (R5B-8).
    expect(ask([attended(P), attended(D1, { shortNotice: true })])).toEqual([]);
    expect(ask([attended(P), attended(D1)], { rapporteurSits: false })).toEqual(['RAPPORTEUR_NOT_SITTING']);
    expect(ask([attended(P), attended(D1)], { prosecutionTimeRunning: true })).toEqual(['PROSECUTION_TIME_RUNNING']);
  });
  it('tells of the defendants not warned when several are sued, and of none when one is (arts. 100 and 104)', () => {
    expect(unwarnedDefendants([attended(P), attended(D1, { present: false })])).toEqual([]);
    expect(unwarnedDefendants([attended(P), attended(D1), attended(D2, { present: false })])).toEqual([D1, D2]);
    expect(unwarnedDefendants([attended(P), attended(D1, { concluded: true }), attended(D2, { present: false, warned: true })])).toEqual([]);
  });
});

describe('lot 5ب: who is called to the hearing a case is adjourned to', () => {
  it('orally who attended, by a summons who did not, nobody whose service is exhausted', () => {
    expect(adjournmentCalls([attended(P), attended(D1, { present: false }), attended(D2, { present: false, called: false, exhausted: true })])).toEqual([
      { partyId: P, how: 'ORAL', warnings: [] },
      { partyId: D1, how: 'SUMMONS', warnings: ['ART_100', 'ART_104'] },
      { partyId: D2, how: 'EXHAUSTED', warnings: [] },
    ]);
  });
  it('warns when several are sued alone: of absence who was called, of silence who filed nothing', () => {
    expect(adjournmentCalls([attended(P, { present: false }), attended(D1, { present: false })])).toEqual([
      { partyId: P, how: 'SUMMONS', warnings: [] },
      { partyId: D1, how: 'SUMMONS', warnings: [] },
    ]);
    expect(adjournmentCalls([attended(P), attended(D1), attended(D2, { present: false, called: false, concluded: true })])).toEqual([
      { partyId: P, how: 'ORAL', warnings: [] },
      { partyId: D1, how: 'ORAL', warnings: ['ART_104'] },
      { partyId: D2, how: 'SUMMONS', warnings: [] },
    ]);
  });
});

describe('F4-03, F5-01: the effect of a summons once its hearing has come (art. 88, para. 3; س128)', () => {
  const envelope = (shape: Partial<Parameters<typeof summonsReach>[0]> = {}) => ({ purpose: 'SUMMONS', supersededAt: null, hearingId: id(100), hearingStartsAt: new Date('2026-12-30T09:00:00Z'), hearingLeft: false, ...shape });
  it('opens the time to appear before the hearing, nothing once it came, and has none when superseded or left in time', () => {
    expect(summonsReach(envelope(), NOW)).toBe('TO_COME');
    expect(summonsReach(envelope({ hearingStartsAt: STARTS }), NOW)).toBe('PAST');
    expect(summonsReach(envelope({ hearingStartsAt: NOW }), NOW)).toBe('PAST');
    expect(summonsReach(envelope({ hearingLeft: true }), NOW)).toBe('BARRED');
    expect(summonsReach(envelope({ hearingLeft: true, hearingStartsAt: STARTS }), NOW)).toBe('BARRED');
    expect(summonsReach(envelope({ supersededAt: NOW, hearingStartsAt: STARTS }), NOW)).toBe('BARRED');
    expect(summonsReach(envelope({ purpose: 'BRIEF', hearingId: null, hearingStartsAt: null }), NOW)).toBe('TO_COME');
  });
});

describe('review of lot 5ب: a summons to another hearing begins the service of its party anew (R5B-4)', () => {
  const declared = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);
  it('ends, for a party served for the hearing before, what that service established', () => {
    for (const code of ['case.summons.order', 'case.summons.reissue', 'case.hearing.adjourn']) {
      expect(declared(code)?.clearsParty, code).toEqual(['SERVED', 'DEEMED_SERVED', 'SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED']);
    }
  });
  it('opens the procedures of article 86 on a ready file, and the exhaustion wherever they are', () => {
    expect(declared('case.address.lookup')?.statuses).toContain('READY');
    expect(declared('case.service.failure-minutes')?.statuses).toContain('READY');
    expect(declared('case.service.exhausted')?.statuses).toEqual(['IN_NOTIFICATION', 'IN_PREPARATION', 'READY']);
  });
});
