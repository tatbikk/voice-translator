// Phase 5, lot 5ج, written before the code: the minutes of a file in a hearing and the register of the hearing
// (docs/phases/phase-5.md, «الشطر 5ج»; arts. 8, 91, 112 and 189 to 191; decision 164; س143).
//   - The clerk of the composition writes the minutes, signs them once the file was decided on, then its president, and nobody else;
//     signed by both, they are written no more, nor given back: a correction is an annex, by the same two.
//   - Before both signed, nobody but the two knows of them.
//   - Who withdraws attended, and withdraws what is his; who settles attended, on both sides, and says what was agreed.
//   - The register is signed by the clerk, then the president, once the hearing is closed.
import { describe, expect, it } from 'vitest';
import {
  authorize,
  awaitsHolder,
  declarationProblem,
  minutesDuties,
  minutesKnown,
  PROCEDURE_ACTIONS,
  registerSignerOf,
  ROLE_CODES,
  type AttendanceEntry,
  type CaseSnapshot,
  type HearingSnapshot,
  type MinutesDeclaration,
  type MinutesRow,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-24T10:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PANEL = '10000000-0000-4000-8000-000000000004';
const OTHER_PANEL = '10000000-0000-4000-8000-000000000005';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = '20000000-0000-4000-8000-000000000001';
const D = '20000000-0000-4000-8000-000000000002';
const G = '20000000-0000-4000-8000-000000000003';
const context = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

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
const otherClerk = user(5, 'CLERK_HEARING');
const counsel = user(6, 'LAWYER', { courtId: null });

const row = (shape: Partial<MinutesRow> = {}): MinutesRow => ({ clerkUserId: clerk.userId, presidentUserId: president.userId, courtId: COURT, panelId: PANEL, decided: true, stage: 'DRAFT', correctionPending: false, ...shape });
const file = (rows: readonly MinutesRow[], shape: Partial<CaseSnapshot> = {}): CaseSnapshot => {
  const duties = minutesDuties(rows);
  return {
    caseFileId: id(200),
    kind: 'FIRST_INSTANCE',
    status: 'READY',
    courtId: COURT,
    panelId: PANEL,
    administrativeCourt: false,
    rapporteurUserId: rapporteur.userId,
    expertUserId: null,
    // The file went to another hearing, which another bench holds: the minutes stay their own signers'.
    bench: { presidentUserId: id(77), memberUserIds: [], clerkUserId: id(78) },
    facts: ['HEARING_SET'],
    parties: [
      { partyId: P, side: 'PLAINTIFF', counselUserIds: [counsel.userId], litigantUserId: null, organizationId: null, facts: [] },
      { partyId: D, side: 'DEFENDANT', counselUserIds: [], litigantUserId: null, organizationId: null, facts: [] },
    ],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSigners: duties.signers,
    minutesToBeginUserIds: duties.beginners,
    minutesWriterUserIds: duties.writers,
    minutesClerkSignerUserIds: duties.clerkSigners,
    minutesCorrectorUserIds: duties.correctors,
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
    ...shape,
  };
};
const RECORD = 'case.minutes.record';
const SIGN = 'case.minutes.sign';
const RETURN = 'case.minutes.return';
const CORRECT = 'case.minutes.correct';
const ACTS = [RECORD, SIGN, RETURN, CORRECT] as const;
const may = (subject: UserSubject, code: string, snapshot: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot }, context).allowed;
const acts = (subject: UserSubject, snapshot: CaseSnapshot) => ACTS.filter((code) => may(subject, code, snapshot));

describe('lot 5ج: whose turn the minutes are', () => {
  it('are written by the clerk from the presences on, signed by him once decided, then by the president alone', () => {
    expect(acts(clerk, file([row({ stage: 'NONE', decided: false })]))).toEqual([RECORD]);
    expect(acts(clerk, file([row({ decided: false })]))).toEqual([RECORD]);
    expect(acts(clerk, file([row({ stage: 'NONE' })]))).toEqual([RECORD]);
    expect(acts(clerk, file([row()]))).toEqual([RECORD, SIGN]);
    for (const stage of ['NONE', 'DRAFT'] as const) expect(acts(president, file([row({ stage })])), stage).toEqual([]);
    const submitted = file([row({ stage: 'SUBMITTED' })]);
    expect([acts(clerk, submitted), acts(president, submitted)]).toEqual([[], [SIGN, RETURN]]);
  });

  it('are closed once both signed: nothing but an annex, by the clerk, one at a time', () => {
    const signed = file([row({ stage: 'SIGNED' })]);
    expect([acts(clerk, signed), acts(president, signed)]).toEqual([[CORRECT], []]);
    const pending = file([row({ stage: 'SIGNED', correctionPending: true })]);
    expect([acts(clerk, pending), acts(president, pending)]).toEqual([[], [SIGN, RETURN]]);
  });

  it('are nobody else’s, of the panel, of the court or of another, nor of any other role', () => {
    for (const rows of [[row()], [row({ stage: 'SUBMITTED' })], [row({ stage: 'SIGNED' })], [row({ stage: 'NONE' })]]) {
      const snapshot = file(rows);
      for (const subject of [member, rapporteur, otherClerk, counsel, user(9, 'PANEL_PRESIDENT', { panelId: PANEL }), user(9, 'COURT_PRESIDENT'), user(9, 'CLERK_REGISTRATION'), user(9, 'SYSTEM_ADMIN')]) expect(acts(subject, snapshot), subject.role).toEqual([]);
      // The same person under another role, another court or another panel.
      expect(acts(user(4, 'CLERK_HEARING', { courtId: OTHER_COURT }), snapshot)).toEqual([]);
      expect(acts(user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), snapshot)).toEqual([]);
      expect(acts(user(1, 'PANEL_PRESIDENT', { panelId: PANEL, courtId: OTHER_COURT }), snapshot)).toEqual([]);
      for (const role of ROLE_CODES.filter((r) => r !== 'CLERK_HEARING')) expect(acts(user(4, role, { panelId: PANEL }), snapshot), role).toEqual([]);
      for (const role of ROLE_CODES.filter((r) => r !== 'PANEL_PRESIDENT' && r !== 'JUDGE_IN_CHARGE')) expect(acts(user(1, role, { panelId: PANEL }), snapshot), role).toEqual([]);
    }
  });

  it('stay due whatever became of the file since, several hearings at once', () => {
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE', 'READY', 'IN_DELIBERATION', 'JUDGMENT_ISSUED', 'UNDER_APPEAL', 'CLOSED'] as const) {
      expect(acts(president, file([row({ stage: 'SUBMITTED' })], { status })), status).toEqual([SIGN, RETURN]);
    }
    const two = file([row({ stage: 'SUBMITTED' }), row({ clerkUserId: otherClerk.userId, decided: false, stage: 'NONE' })]);
    expect([acts(clerk, two), acts(otherClerk, two), acts(president, two)]).toEqual([[], [RECORD], [SIGN, RETURN]]);
  });

  it('stay the president’s of the hearing once the file went to another panel, and never the new one’s (review R5C-1)', () => {
    const newPresident = user(9, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL });
    for (const rows of [[row({ stage: 'SUBMITTED' })], [row({ stage: 'SIGNED', correctionPending: true })]]) {
      const moved = file(rows, { panelId: OTHER_PANEL });
      expect([acts(president, moved), acts(newPresident, moved)]).toEqual([[SIGN, RETURN], []]);
      // The minutes alone: nothing else of a file that is his panel’s no more.
      expect(may(president, 'case.view', moved)).toBe(false);
      expect(may(president, 'case.document.read', moved)).toBe(false);
      expect(acts(user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), moved)).toEqual([]);
    }
    expect(acts(president, file([row()], { panelId: OTHER_PANEL }))).toEqual([]);
  });

  it('await the clerk of the hearing nobody began the minutes of, not another’s (review R5C-4)', () => {
    const record = PROCEDURE_ACTIONS.find((a) => a.code === RECORD)!;
    const awaits = (subject: UserSubject, rows: readonly MinutesRow[]) => awaitsHolder(record, { kind: 'case', snapshot: file(rows) }, NOW, subject);
    const two = [row({ stage: 'NONE' }), row({ clerkUserId: otherClerk.userId, decided: false, stage: 'NONE' })];
    expect([awaits(clerk, two), awaits(otherClerk, two)]).toEqual([true, false]);
    expect([awaits(clerk, [row()]), awaits(clerk, [row({ stage: 'NONE', decided: false })])]).toEqual([false, false]);
  });

  it('are signed, and given back without a signature', () => {
    const of = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);
    expect([of(RECORD)?.signature, of(SIGN)?.signature, of(RETURN)?.signature, of(CORRECT)?.signature]).toEqual([false, true, false, true]);
    expect(of(SIGN)?.awaited).toBe(true);
    for (const code of ACTS) {
      expect(of(code)?.articles, code).toContain(91);
      expect([of(code)?.nextStatus, of(code)?.level], code).toEqual([null, 'HUMAN_DECISION']);
    }
  });
});

describe('lot 5ج: who knows of the minutes', () => {
  const pending = { clerkUserId: clerk.userId, presidentUserId: president.userId, courtId: COURT, panelId: PANEL, signed: false };
  const everyone = [clerk, president, member, rapporteur, otherClerk, counsel, user(9, 'COURT_PRESIDENT'), user(9, 'CLERK_REGISTRATION')];
  it('before both signed, the two alone; after, whoever opens the file', () => {
    const snapshot = file([row({ stage: 'SUBMITTED' })]);
    expect(everyone.filter((u) => minutesKnown(u, snapshot, pending)).map((u) => u.userId)).toEqual([clerk.userId, president.userId]);
    expect(everyone.every((u) => minutesKnown(u, snapshot, { ...pending, signed: true }))).toBe(true);
    for (const subject of [user(9, 'LAWYER', { courtId: null }), user(9, 'CLERK_HEARING', { courtId: OTHER_COURT }), user(9, 'SYSTEM_ADMIN'), user(9, 'PUBLIC_PROSECUTOR'), user(9, 'EXPERT', { courtId: null })]) {
      expect(minutesKnown(subject, snapshot, { ...pending, signed: true }), subject.role).toBe(false);
    }
    // The same two, once they hold the role no more.
    expect(minutesKnown(user(4, 'LAWYER', { courtId: null }), snapshot, pending)).toBe(false);
    expect(minutesKnown(user(4, 'CLERK_HEARING', { courtId: OTHER_COURT }), snapshot, pending)).toBe(false);
    expect(minutesKnown(user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), snapshot, pending)).toBe(false);
    // The file gone to another panel: still its president’s, never the new one’s (review R5C-1).
    const moved = file([row({ stage: 'SUBMITTED' })], { panelId: OTHER_PANEL });
    expect([minutesKnown(president, moved, pending), minutesKnown(user(9, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL }), moved, pending)]).toEqual([true, false]);
  });
});

describe('lot 5ج: a withdrawal or a settlement stated in the hearing (arts. 8 and 189)', () => {
  const CLAIM = id(500);
  const COUNTER = id(501);
  const at = (partyId: string, state: AttendanceEntry['state']): AttendanceEntry => ({ partyId, state, counselUserId: state === 'BY_COUNSEL' ? counsel.userId : null, shortNotice: false });
  const parties = [
    { partyId: P, side: 'PLAINTIFF' as const, claims: [{ claimId: CLAIM, incidental: false }] },
    { partyId: D, side: 'DEFENDANT' as const, claims: [{ claimId: COUNTER, incidental: true }] },
    { partyId: G, side: 'GUARANTOR' as const, claims: [] },
  ];
  const attendance = [at(P, 'BY_COUNSEL'), at(D, 'IN_PERSON'), at(G, 'ABSENT')];
  const said = (shape: Partial<MinutesDeclaration>): MinutesDeclaration => ({ kind: 'ACTION_WITHDRAWN', partyIds: [P], origin: 'ORIGINAL', claimId: null, specialPowerPartyIds: [], text: null, ...shape });
  const problem = (shape: Partial<MinutesDeclaration>) => declarationProblem(said(shape), { attendance, parties });

  it('is a party’s of the file, who attended', () => {
    expect(problem({})).toBeNull();
    expect(problem({ partyIds: [id(999)] })).toBe('PARTY');
    expect(problem({ partyIds: [] })).toBe('PARTY');
    expect(problem({ partyIds: [P, D] })).toBe('PARTY');
    expect(problem({ kind: 'CONCILIATION', origin: null, partyIds: [P, P], text: 'اتفقا' })).toBe('PARTY');
    expect(problem({ kind: 'CONCILIATION', origin: null, partyIds: [P, G], text: 'اتفقا' })).toBe('ABSENT');
    expect(declarationProblem(said({}), { attendance: [at(P, 'ABSENT'), at(D, 'IN_PERSON'), at(G, 'IN_PERSON')], parties })).toBe('ABSENT');
  });

  it('withdraws the action its party brought, original or incidental, or the claim it made: never another’s', () => {
    expect(problem({ partyIds: [D] })).toBe('CLAIM');
    expect(problem({ partyIds: [D], origin: 'INCIDENTAL' })).toBeNull();
    expect(problem({ origin: 'INCIDENTAL' })).toBe('CLAIM');
    expect(problem({ origin: null })).toBe('CLAIM');
    const claim = { kind: 'CLAIM_WITHDRAWN', origin: null } as const;
    expect(problem({ ...claim, claimId: CLAIM })).toBeNull();
    expect(problem({ ...claim, claimId: COUNTER })).toBe('CLAIM');
    expect(problem({ ...claim, partyIds: [D], claimId: COUNTER })).toBeNull();
    expect(problem(claim)).toBe('CLAIM');
    expect(problem({ claimId: CLAIM })).toBe('CLAIM');
  });

  it('settles between the two sides, saying what was agreed', () => {
    const settled = { kind: 'CONCILIATION', origin: null, partyIds: [P, D] } as const;
    expect(problem({ ...settled, text: 'أداء المبلغ على ثلاثة أقساط' })).toBeNull();
    expect([problem(settled), problem({ ...settled, text: '   ' })]).toEqual(['TEXT', 'TEXT']);
    expect(problem({ ...settled, text: 'اتفقا', origin: 'ORIGINAL' })).toBe('CLAIM');
    const both = [at(P, 'IN_PERSON'), at(D, 'IN_PERSON'), at(G, 'IN_PERSON')];
    expect(declarationProblem(said({ ...settled, partyIds: [D, G], text: 'اتفقا' }), { attendance: both, parties })).toBe('SIDES');
    expect(declarationProblem(said({ ...settled, partyIds: [P], text: 'اتفقا' }), { attendance: both, parties })).toBe('SIDES');
  });

  it('notes a special power of who stood for a party, never of one who attended itself', () => {
    expect(problem({ specialPowerPartyIds: [P] })).toBeNull();
    expect(problem({ specialPowerPartyIds: [D] })).toBe('POWER');
    expect(problem({ kind: 'CONCILIATION', origin: null, partyIds: [P, D], text: 'اتفقا', specialPowerPartyIds: [D] })).toBe('POWER');
  });
});

describe('lot 5ج: the register of the hearing (arts. 91 and 112)', () => {
  const hearing = (shape: Partial<HearingSnapshot> = {}): HearingSnapshot => ({
    hearingId: id(100),
    courtId: COURT,
    panelId: PANEL,
    panelKind: 'COLLEGIAL',
    kind: 'ORDINARY',
    startsAt: new Date('2026-12-24T09:00:00Z'),
    openedAt: new Date('2026-12-24T09:05:00Z'),
    heldAt: new Date('2026-12-24T09:50:00Z'),
    decided: true,
    pronounces: false,
    composition: { version: 1, presidentUserId: president.userId, memberUserIds: [member.userId, rapporteur.userId], clerkUserId: clerk.userId },
    registerSignatures: 0,
    ...shape,
  });
  const reason = (subject: UserSubject, snapshot: HearingSnapshot) => {
    const d = authorize(subject, 'hearing.register.sign', { kind: 'hearing', snapshot }, context);
    return d.allowed ? 'ALLOWED' : d.reason;
  };

  it('is signed by the clerk, then the president, each once, after the hearing is closed', () => {
    expect([registerSignerOf(hearing()), registerSignerOf(hearing({ registerSignatures: 1 })), registerSignerOf(hearing({ registerSignatures: 2 }))]).toEqual([clerk.userId, president.userId, null]);
    expect([reason(clerk, hearing()), reason(president, hearing())]).toEqual(['ALLOWED', 'CONDITION_NOT_MET']);
    expect([reason(clerk, hearing({ registerSignatures: 1 })), reason(president, hearing({ registerSignatures: 1 }))]).toEqual(['CONDITION_NOT_MET', 'ALLOWED']);
    expect([reason(clerk, hearing({ registerSignatures: 2 })), reason(president, hearing({ registerSignatures: 2 }))]).toEqual(['CONDITION_NOT_MET', 'CONDITION_NOT_MET']);
    expect(reason(clerk, hearing({ heldAt: null }))).toBe('CONDITION_NOT_MET');
    expect(reason(clerk, hearing({ composition: null }))).toBe('NOT_FOUND');
  });

  it('is nobody else’s', () => {
    for (const subject of [otherClerk, user(9, 'PANEL_PRESIDENT', { panelId: PANEL }), user(4, 'CLERK_HEARING', { courtId: OTHER_COURT }), user(1, 'PANEL_PRESIDENT', { panelId: OTHER_PANEL })]) expect(reason(subject, hearing()), subject.role).toBe('NOT_FOUND');
    for (const role of ROLE_CODES.filter((r) => r !== 'CLERK_HEARING' && r !== 'PANEL_PRESIDENT' && r !== 'JUDGE_IN_CHARGE')) expect(reason(user(4, role, { panelId: PANEL }), hearing()), role).toBe('ROLE_NOT_PERMITTED');
  });
});
