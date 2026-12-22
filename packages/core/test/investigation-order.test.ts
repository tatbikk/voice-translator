// Phase 4, lot 4د, written before the code: what the core decides of «الأمر بإجراء تحقيق» and of the deposit of its sum
// (docs/phases/phase-4.md, «الشطر 4د»; decision 147; arts. 105, 116 to 119, 123 and 126):
//   - «الأمر بإجراء تحقيق» (case.investigation.order): the rapporteur's, signed, in preparation, none ongoing; its
//     service opens the deposit limit (15 days, art. 119) and, for an expertise, the challenge limit (art. 126);
//   - «إيداع مبلغ التحقيق» (case.investigation.deposit): the counsel of the party charged with it, or that party itself,
//     while its limit runs, or the party the rapporteur authorized; once;
//   - «الإذن للطرف الآخر بالإيداع» and «صرف النظر عن الإجراء»: the rapporteur's, signed, once the limit ran out with nothing
//     deposited (art. 119, paras. 2 and 3);
//   - «تسجيل إنجاز الإجراء» (case.investigation.held): the rapporteur's, signed, for a measure that is not an expertise,
//     once its sum is deposited or owed by nobody (MEASURE_TO_RECORD, derived); it writes INVESTIGATION_HELD;
//   - «التراجع عن الإجراء» (case.investigation.withdraw, art. 118): the rapporteur's, signed, while the measure runs;
//   - the expert of the order reaches the file only once its mission is open (the deposit made);
//   - the events name identifiers and counts, never the points of the mission, an amount's payer text or a reason.
import { describe, expect, it } from 'vitest';
import {
  PROCEDURE_ACTIONS,
  SERVICE_ENVELOPE_PURPOSES,
  authorize,
  missionExpertOf,
  validateEventDetails,
  type CaseFact,
  type CaseSnapshot,
  type DeadlineCode,
  type PartyFact,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const COURT = '22222222-2222-4222-8222-222222222222';
const RAPPORTEUR = '11111111-1111-4111-8111-111111111111';
const LAWYER = '11111111-1111-4111-8111-111111111113';
const OTHER_LAWYER = '11111111-1111-4111-8111-111111111114';
const LITIGANT = '11111111-1111-4111-8111-111111111115';
const EXPERT = '11111111-1111-4111-8111-111111111116';
const FILE = '77777777-7777-4777-8777-777777777777';
const PARTY = '33333333-3333-4333-8333-333333333333';
const OTHER = '33333333-3333-4333-8333-333333333334';
const ID = '55555555-5555-4555-8555-555555555555';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

interface Shape {
  readonly facts?: CaseFact[];
  readonly status?: CaseSnapshot['status'];
  readonly partyFacts?: PartyFact[];
  readonly otherFacts?: PartyFact[];
  readonly deposit?: 'RUNNING' | 'ELAPSED' | null;
  readonly expertUserId?: string | null;
}

function snapshot(shape: Shape = {}): CaseSnapshot {
  const deadlines =
    shape.deposit === undefined || shape.deposit === null
      ? []
      : [{ code: 'INVESTIGATION_DEPOSIT' as DeadlineCode, partyId: PARTY, status: 'RUNNING' as const, endsAt: new Date(NOW.getTime() + (shape.deposit === 'RUNNING' ? 1 : -1) * 86_400_000) }];
  return {
    caseFileId: FILE,
    kind: 'FIRST_INSTANCE',
    status: shape.status ?? 'IN_EXPERTISE',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: RAPPORTEUR,
    expertUserId: shape.expertUserId ?? null,
    facts: shape.facts ?? ['INVESTIGATION_ONGOING'],
    parties: [
      { partyId: PARTY, side: 'PLAINTIFF', counselUserIds: [LAWYER], litigantUserId: LITIGANT, organizationId: null, facts: [...(shape.partyFacts ?? ['DEPOSIT_DUE']), 'E_SERVICE_ACCEPTED'] },
      { partyId: OTHER, side: 'DEFENDANT', counselUserIds: [OTHER_LAWYER], litigantUserId: null, organizationId: null, facts: shape.otherFacts ?? [] },
    ],
    deadlines,
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
  };
}

const user = (userId: string, role: RoleCode): UserSubject => ({
  kind: 'user',
  userId,
  role,
  roleAssignmentId: userId,
  courtId: role === 'LAWYER' || role === 'LITIGANT' || role === 'EXPERT' ? null : COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const counsel = user(LAWYER, 'LAWYER');
const otherCounsel = user(OTHER_LAWYER, 'LAWYER');
const litigant = user(LITIGANT, 'LITIGANT');
const expert = user(EXPERT, 'EXPERT');
const declaredOf = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);
const allowed = (subject: UserSubject, code: string, s: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot: s }, CONTEXT).allowed;

describe('lot 4د: «الأمر بإجراء تحقيق»', () => {
  const declared = declaredOf('case.investigation.order');

  it('is the rapporteur’s, signed, in preparation, never while a measure runs', () => {
    const preparing = snapshot({ status: 'IN_PREPARATION', facts: [], partyFacts: [] });
    expect(allowed(rapporteur, 'case.investigation.order', preparing)).toBe(true);
    for (const other of [counsel, litigant, expert]) expect(allowed(other, 'case.investigation.order', preparing)).toBe(false);
    expect(allowed(rapporteur, 'case.investigation.order', snapshot({ status: 'IN_PREPARATION', facts: ['INVESTIGATION_ONGOING'] }))).toBe(false);
    expect(declared?.signature).toBe(true);
    expect(declared?.nextStatus).toBe('IN_EXPERTISE');
    expect(declared?.sets).toContain('INVESTIGATION_ONGOING');
  });

  it('opens the deposit and challenge limits on service, never from the order itself (art. 119: «من تاريخ تبليغه الأمر»)', () => {
    expect(declared?.opensOnService).toEqual(expect.arrayContaining(['INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE']));
    expect(declared?.opens ?? []).not.toContain('INVESTIGATION_DEPOSIT');
    expect(SERVICE_ENVELOPE_PURPOSES).toEqual(expect.arrayContaining(['INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'REPLY_ORDER']));
  });
});

describe('lot 4د: «إيداع مبلغ التحقيق» (art. 119)', () => {
  it('is the charged party’s counsel’s or its own while the limit runs', () => {
    const running = snapshot({ deposit: 'RUNNING' });
    expect(allowed(counsel, 'case.investigation.deposit', running)).toBe(true);
    expect(allowed(litigant, 'case.investigation.deposit', running)).toBe(true);
    for (const other of [otherCounsel, rapporteur, expert]) expect(allowed(other, 'case.investigation.deposit', running)).toBe(false);
  });

  it('is open to the party charged before its service is known, never the abandoning of the measure (review R4D-3)', () => {
    const waiting = snapshot({ partyFacts: ['DEPOSIT_AWAITED'] });
    expect(allowed(counsel, 'case.investigation.deposit', waiting)).toBe(true);
    expect(allowed(otherCounsel, 'case.investigation.deposit', waiting)).toBe(false);
    expect(allowed(rapporteur, 'case.investigation.abandon', waiting)).toBe(false);
  });

  it('is refused once the limit ran out, unless the rapporteur authorized the other party, and once made', () => {
    expect(allowed(counsel, 'case.investigation.deposit', snapshot({ deposit: 'ELAPSED' }))).toBe(false);
    const authorized = snapshot({ deposit: 'ELAPSED', facts: ['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'], otherFacts: ['DEPOSIT_AUTHORIZED'] });
    expect(allowed(otherCounsel, 'case.investigation.deposit', authorized)).toBe(true);
    expect(allowed(counsel, 'case.investigation.deposit', authorized)).toBe(false);
    expect(allowed(counsel, 'case.investigation.deposit', snapshot({ deposit: 'RUNNING', facts: ['INVESTIGATION_ONGOING', 'DEPOSIT_MADE'] }))).toBe(false);
    expect(declaredOf('case.investigation.deposit')?.meets).toContain('INVESTIGATION_DEPOSIT');
  });
});

describe('lot 4د: the other party authorized, the measure abandoned (art. 119, paras. 2 and 3)', () => {
  it('only once the limit ran out with nothing deposited, the rapporteur’s, signed', () => {
    for (const code of ['case.investigation.authorize-other-party', 'case.investigation.abandon']) {
      expect(allowed(rapporteur, code, snapshot({ deposit: 'RUNNING' })), code).toBe(false);
      expect(allowed(rapporteur, code, snapshot({ deposit: 'ELAPSED' })), code).toBe(true);
      expect(allowed(rapporteur, code, snapshot({ deposit: 'ELAPSED', facts: ['INVESTIGATION_ONGOING', 'DEPOSIT_MADE'] })), code).toBe(false);
      expect(allowed(counsel, code, snapshot({ deposit: 'ELAPSED' })), code).toBe(false);
      expect(declaredOf(code)?.signature, code).toBe(true);
    }
    expect(declaredOf('case.investigation.abandon')?.clears).toContain('INVESTIGATION_ONGOING');
    expect(declaredOf('case.investigation.abandon')?.nextStatus).toBe('IN_PREPARATION');
  });
});

describe('lot 4د: «تسجيل إنجاز الإجراء» and «التراجع عن الإجراء»', () => {
  it('records a measure held only when one waits for it (not an expertise, its sum settled)', () => {
    expect(allowed(rapporteur, 'case.investigation.held', snapshot())).toBe(false);
    const ready = snapshot({ facts: ['INVESTIGATION_ONGOING', 'MEASURE_TO_RECORD'] });
    expect(allowed(rapporteur, 'case.investigation.held', ready)).toBe(true);
    expect(allowed(counsel, 'case.investigation.held', ready)).toBe(false);
    const held = declaredOf('case.investigation.held');
    expect(held?.signature).toBe(true);
    expect(held?.sets).toContain('INVESTIGATION_HELD');
    expect(held?.clears).toContain('INVESTIGATION_ONGOING');
    expect(held?.nextStatus).toBe('IN_PREPARATION');
  });

  it('withdraws a measure while it runs and its report is not deposited (art. 118)', () => {
    expect(allowed(rapporteur, 'case.investigation.withdraw', snapshot())).toBe(true);
    expect(allowed(rapporteur, 'case.investigation.withdraw', snapshot({ facts: ['INVESTIGATION_ONGOING', 'REPORT_DEPOSITED'] }))).toBe(false);
    expect(allowed(rapporteur, 'case.investigation.withdraw', snapshot({ facts: [] }))).toBe(false);
    expect(allowed(counsel, 'case.investigation.withdraw', snapshot())).toBe(false);
    const declared = declaredOf('case.investigation.withdraw');
    expect(declared?.signature).toBe(true);
    expect(declared?.reasonRequired).toBe(true);
    expect(declared?.clears).toContain('INVESTIGATION_ONGOING');
  });
});

describe('lot 4د: the expert reaches the file only on an open mission', () => {
  it('is no expert of the file before the deposit, and is once it is made (and, from lot 4هـ, served on him and accepted)', () => {
    const served = { missionNotifiedAt: NOW, acceptedAt: NOW };
    expect(missionExpertOf({ expertUserId: EXPERT, depositedAt: null, ...served })).toBeNull();
    expect(missionExpertOf({ expertUserId: EXPERT, depositedAt: NOW, ...served })).toBe(EXPERT);
    expect(missionExpertOf({ expertUserId: null, depositedAt: NOW, ...served })).toBeNull();
    // The measure given up closes it again (review R4D-6).
    expect(missionExpertOf({ expertUserId: EXPERT, depositedAt: NOW, ...served, withdrawnAt: NOW })).toBeNull();
    expect(allowed(expert, 'case.view', snapshot({ expertUserId: null }))).toBe(false);
  });
});

describe('lot 4د: the events tell no text', () => {
  it('names identifiers and counts, never the points, the operative part or a reason', () => {
    const ordered = { caseFileId: FILE, investigationId: ID, documentId: ID, kind: 'EXPERTISE', source: 'ORDER', points: 3, legalAid: false, envelopes: 3 };
    expect(() => validateEventDetails('case.investigation.ordered', ordered)).not.toThrow();
    expect(() => validateEventDetails('case.investigation.ordered', { ...ordered, mission: 'سؤال' })).toThrow();
    expect(() => validateEventDetails('case.investigation.deposited', { caseFileId: FILE, investigationId: ID, paymentId: ID, partyId: PARTY, amountCents: 800000 })).not.toThrow();
    expect(() => validateEventDetails('case.investigation.withdrawn', { caseFileId: FILE, investigationId: ID, documentId: ID })).not.toThrow();
    expect(() => validateEventDetails('case.investigation.withdrawn', { caseFileId: FILE, investigationId: ID, documentId: ID, reason: 'سبب' })).toThrow();
    for (const action of ['case.investigation.abandoned', 'case.investigation.held', 'case.investigation.other-party-authorized'] as const) {
      expect(() => validateEventDetails(action, { caseFileId: FILE, investigationId: ID, documentId: ID }), action).not.toThrow();
    }
  });
});
