// Phase 4, lot 4و, written before the code: the expert challenged, replaced, his report returned, his fees (docs/phases/
// phase-4.md, «الشطر 4و»; arts. 86, 106, 118 to 120, 123 to 128 and 195 to 197; س65, س109, س110, س111).
//   - A challenge pending suspends the expert: his mission is closed to him, act and document; upheld, it removes him.
//   - An expert replaced, removed or who withdrew holds nothing of the mission; one who reported keeps his report alone.
//   - The report returned puts the file back in expertise; the case is never ready meanwhile, nor while an expert may still
//     be challenged (F4-15).
//   - The fees: fixed by the rapporteur, objected to within the limit of each, paid by the cashier on the judge's leave.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  appointedExpertOf,
  authorize,
  CHALLENGE_GROUNDS,
  missionExpertOf,
  PROCEDURE_ACTIONS,
  REPLACEMENT_GROUNDS,
  SERVICE_ENVELOPE_PURPOSES,
  type CaseFact,
  type CaseSnapshot,
  type PartyFact,
  type RoleCode,
  type RunningDeadline,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-22T09:00:00Z');
const LATER = new Date('2026-12-30T00:00:00Z');
const PAST = new Date('2026-12-10T00:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PARTY = '20000000-0000-4000-8000-000000000001';
const OTHER_PARTY = '20000000-0000-4000-8000-000000000002';
const LAWYER = '30000000-0000-4000-8000-000000000001';
const RAPPORTEUR = '30000000-0000-4000-8000-000000000002';
const EXPERT = '30000000-0000-4000-8000-000000000003';
const FORMER = '30000000-0000-4000-8000-000000000004';
const REPORT = '40000000-0000-4000-8000-000000000001';
const CHOSEN = '40000000-0000-4000-8000-000000000002';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

interface Shape {
  readonly status?: CaseSnapshot['status'];
  readonly appointed?: string | null;
  readonly expert?: string | null;
  readonly deadlines?: RunningDeadline[];
  readonly partyFacts?: PartyFact[];
  readonly filing?: CaseSnapshot['filingExperts'];
}
const snapshot = (facts: CaseFact[] = [], shape: Shape = {}): CaseSnapshot => ({
  caseFileId: '10000000-0000-4000-8000-000000000001',
  kind: 'FIRST_INSTANCE',
  status: shape.status ?? 'IN_EXPERTISE',
  courtId: COURT,
  panelId: null,
  administrativeCourt: false,
  rapporteurUserId: RAPPORTEUR,
  appointedExpertUserId: shape.appointed === undefined ? EXPERT : shape.appointed,
  expertUserId: shape.expert === undefined ? EXPERT : shape.expert,
  mission: { documentIds: [CHOSEN], briefIds: [], orderDocumentIds: [], ownDocumentIds: [] },
  filingExperts: shape.filing ?? [],
  facts,
  parties: [
    { partyId: PARTY, side: 'PLAINTIFF', counselUserIds: [LAWYER], litigantUserId: null, organizationId: null, facts: shape.partyFacts ?? [] },
    { partyId: OTHER_PARTY, side: 'DEFENDANT', counselUserIds: [], litigantUserId: null, organizationId: null, facts: [] },
  ],
  deadlines: shape.deadlines ?? [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsCodeHolderUserIds: [],
  cassationAccreditedUserIds: [],
  procedure: 'WRITTEN',
  presidentDeputyUserIds: [],
});
const user = (userId: string, role: RoleCode, courtId: string | null = role === 'LAWYER' || role === 'EXPERT' ? null : COURT): UserSubject => ({
  kind: 'user',
  userId,
  role,
  roleAssignmentId: userId,
  courtId,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const counsel = user(LAWYER, 'LAWYER');
const expert = user(EXPERT, 'EXPERT');
const former = user(FORMER, 'EXPERT');
const cashier = user('30000000-0000-4000-8000-000000000005', 'CLERK_CASHIER');
const president = user('30000000-0000-4000-8000-000000000006', 'COURT_PRESIDENT');
const can = (subject: UserSubject, code: string, s: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot: s }, CONTEXT).allowed;
const limit = (code: RunningDeadline['code'], partyId: string | null, endsAt: Date): RunningDeadline => ({ code, partyId, endsAt });
const declared = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);

const STANDING: CaseFact[] = ['INVESTIGATION_ONGOING', 'EXPERT_STANDING', 'DEPOSIT_MADE', 'MISSION_NOTIFIED', 'MISSION_ACCEPTED'];
const REPORTED: CaseFact[] = ['EXPERT_STANDING', 'DEPOSIT_MADE', 'MISSION_NOTIFIED', 'MISSION_ACCEPTED', 'INVESTIGATION_HELD', 'REPORT_DEPOSITED'];

describe('lot 4و: who the expert is, challenged, removed or replaced (arts. 125 and 126)', () => {
  const whole = { expertUserId: EXPERT, depositedAt: NOW, missionNotifiedAt: NOW, acceptedAt: NOW };

  it('is suspended by a challenge pending: still appointed, his mission closed', () => {
    expect(missionExpertOf(whole)).toBe(EXPERT);
    expect(appointedExpertOf({ ...whole, challengePending: true })).toBe(EXPERT);
    expect(missionExpertOf({ ...whole, challengePending: true })).toBeNull();
  });

  it('is nobody once the challenge is upheld, once he withdrew, or once he is replaced', () => {
    for (const end of [{ challengeUpheldAt: NOW }, { recusedAt: NOW }, { replacedAt: NOW }]) {
      expect(appointedExpertOf({ ...whole, ...end })).toBeNull();
      expect(missionExpertOf({ ...whole, ...end })).toBeNull();
    }
  });

  it('states the ten grounds of art. 126 and the four of a replacement', () => {
    expect(CHALLENGE_GROUNDS).toHaveLength(10);
    expect([...REPLACEMENT_GROUNDS]).toEqual(['DECLINED', 'CHALLENGED', 'LATE', 'IMPEDED']);
  });
});

describe('lot 4و: «طلب تجريح الخبير» (art. 126)', () => {
  const open = [limit('EXPERT_CHALLENGE', PARTY, LATER)];

  it('is a party’s within its own limit, never of an expert named by agreement, removed, or challenged by it already', () => {
    expect(can(counsel, 'case.expert.challenge', snapshot(STANDING, { deadlines: open }))).toBe(true);
    expect(can(counsel, 'case.expert.challenge', snapshot(REPORTED, { status: 'IN_PREPARATION', deadlines: open }))).toBe(true);
    expect(can(counsel, 'case.expert.challenge', snapshot(STANDING, { deadlines: [limit('EXPERT_CHALLENGE', PARTY, PAST)] }))).toBe(false);
    expect(can(counsel, 'case.expert.challenge', snapshot(STANDING, { deadlines: [limit('EXPERT_CHALLENGE', OTHER_PARTY, LATER)] }))).toBe(false);
    expect(can(counsel, 'case.expert.challenge', snapshot([...STANDING, 'EXPERT_BY_AGREEMENT'], { deadlines: open }))).toBe(false);
    expect(can(counsel, 'case.expert.challenge', snapshot(['INVESTIGATION_ONGOING'], { deadlines: open }))).toBe(false);
    expect(can(counsel, 'case.expert.challenge', snapshot(STANDING, { deadlines: open, partyFacts: ['EXPERT_CHALLENGED'] }))).toBe(false);
    for (const other of [rapporteur, expert, cashier, president]) expect(can(other, 'case.expert.challenge', snapshot(STANDING, { deadlines: open }))).toBe(false);
  });

  it('is ruled on by what the rapporteur enters, once pending; upheld, the file is in expertise again', () => {
    for (const code of ['case.expert.challenge.uphold', 'case.expert.challenge.dismiss']) {
      expect(can(rapporteur, code, snapshot([...STANDING, 'CHALLENGE_PENDING']))).toBe(true);
      expect(can(rapporteur, code, snapshot(STANDING))).toBe(false);
      for (const other of [counsel, expert, president, cashier]) expect(can(other, code, snapshot([...STANDING, 'CHALLENGE_PENDING']))).toBe(false);
      expect(declared(code)?.signature).toBe(true);
    }
    expect(declared('case.expert.challenge.uphold')).toMatchObject({ nextStatus: 'IN_EXPERTISE' });
    expect(declared('case.expert.challenge.uphold')?.closes).toEqual(expect.arrayContaining(['CHALLENGE_RULING', 'EXPERT_REPORT', 'EXPERT_CHALLENGE']));
    expect(declared('case.expert.challenge')?.opens).toEqual(['CHALLENGE_RULING']);
  });

  it('suspends every act of the expert’s work, and the service of his mission', () => {
    const suspended = snapshot([...STANDING, 'CHALLENGE_PENDING', 'EXPERT_SESSION_OPEN', 'ATTENDANCE_MINUTES_FILED'], { expert: null });
    for (const code of ['case.expert.summon-parties', 'case.expert.attendance-minutes', 'case.expert.deposit-report', 'case.expert.request-fee-raise', 'case.expert.request-extension']) {
      expect(can(expert, code, suspended), code).toBe(false);
    }
    expect(authorize(expert, 'case.mission.document.read', { kind: 'mission-document', snapshot: suspended, documentId: CHOSEN }, CONTEXT)).toMatchObject({ allowed: false, reason: 'NOT_FOUND' });
    expect(can(rapporteur, 'case.expert.transmit-mission', snapshot(['INVESTIGATION_ONGOING', 'EXPERT_STANDING', 'MISSION_READY', 'CHALLENGE_PENDING']))).toBe(false);
    // He withdraws by himself, as the law asks (art. 126), suspended or not.
    expect(can(expert, 'case.expert.recuse', suspended)).toBe(true);
    expect(can(expert, 'case.expert.recuse', snapshot(['INVESTIGATION_ONGOING', 'EXPERT_STANDING'], { expert: null }))).toBe(false);
  });
});

describe('lot 4و: «استبدال الخبير» and the limit of the report (arts. 124 and 125)', () => {
  it('is the rapporteur’s, of an expertise under way: the expert standing, or gone; never over a report that stands', () => {
    expect(can(rapporteur, 'case.expert.replace', snapshot(STANDING))).toBe(true);
    for (const gone of ['MISSION_DECLINED', 'EXPERT_RECUSED', 'CHALLENGE_UPHELD'] as const) expect(can(rapporteur, 'case.expert.replace', snapshot(['INVESTIGATION_ONGOING', gone], { appointed: null, expert: null }))).toBe(true);
    expect(can(rapporteur, 'case.expert.replace', snapshot(['INVESTIGATION_ONGOING']))).toBe(false);
    expect(can(rapporteur, 'case.expert.replace', snapshot(REPORTED, { status: 'IN_PREPARATION' }))).toBe(false);
    expect(can(rapporteur, 'case.expert.replace', snapshot([...REPORTED, 'REPORT_RETURNED', 'INVESTIGATION_ONGOING']))).toBe(true);
    for (const other of [counsel, expert, president]) expect(can(other, 'case.expert.replace', snapshot(STANDING))).toBe(false);
    // The parties are told, never summoned to it; the time to challenge the new expert runs from its service.
    expect(declared('case.expert.replace')).toMatchObject({ signature: true, reasonRequired: true });
    expect(declared('case.expert.replace')?.opensOnService).toContain('EXPERT_CHALLENGE');
  });

  it('extends the report’s limit by the rapporteur alone; the expert asks once', () => {
    expect(can(expert, 'case.expert.request-extension', snapshot(STANDING))).toBe(true);
    expect(can(expert, 'case.expert.request-extension', snapshot([...STANDING, 'EXTENSION_ASKED']))).toBe(false);
    expect(can(expert, 'case.expert.extend-deadline', snapshot(STANDING))).toBe(false);
    expect(can(rapporteur, 'case.expert.extend-deadline', snapshot(STANDING))).toBe(true);
    expect(can(rapporteur, 'case.expert.extend-deadline', snapshot(['INVESTIGATION_ONGOING', 'EXPERT_STANDING']))).toBe(false);
    expect(can(rapporteur, 'case.expert.refuse-extension', snapshot([...STANDING, 'EXTENSION_ASKED', 'EXTENSION_PENDING']))).toBe(true);
    expect(can(rapporteur, 'case.expert.refuse-extension', snapshot(STANDING))).toBe(false);
  });
});

describe('lot 4و: «إرجاع التقرير إلى الخبير» (art. 128) and «اعتبار القضية جاهزة» (art. 106; F4-15)', () => {
  it('returns a report deposited, once until it is completed; the file is in expertise meanwhile', () => {
    const reported = snapshot(REPORTED, { status: 'IN_PREPARATION' });
    expect(can(rapporteur, 'case.expert.return-report', reported)).toBe(true);
    expect(can(counsel, 'case.expert.return-report', reported)).toBe(false);
    expect(can(rapporteur, 'case.expert.return-report', snapshot([...REPORTED, 'REPORT_RETURNED'], { status: 'IN_PREPARATION' }))).toBe(false);
    expect(can(rapporteur, 'case.expert.return-report', snapshot([], { status: 'IN_PREPARATION' }))).toBe(false);
    expect(declared('case.expert.return-report')).toMatchObject({ signature: true, reasonRequired: true, nextStatus: 'IN_EXPERTISE', opens: ['EXPERT_REPORT'] });
  });

  it('is completed by its expert alone, only once returned; no other act of his work with it, nor a new fee', () => {
    const returned = snapshot([...REPORTED, 'REPORT_RETURNED', 'INVESTIGATION_ONGOING', 'ATTENDANCE_MINUTES_FILED']);
    expect(can(expert, 'case.expert.supplement', returned)).toBe(true);
    expect(can(former, 'case.expert.supplement', returned)).toBe(false);
    expect(can(expert, 'case.expert.supplement', snapshot(REPORTED, { status: 'IN_PREPARATION' }))).toBe(false);
    for (const code of ['case.expert.deposit-report', 'case.expert.request-fee-raise']) expect(can(expert, code, returned), code).toBe(false);
    expect(declared('case.expert.supplement')).toMatchObject({ nextStatus: 'IN_PREPARATION', meets: ['EXPERT_REPORT'] });
  });

  it('declares no case ready while an expert may be challenged, or an order of expertise waits for its service', () => {
    expect(can(rapporteur, 'case.declare-ready', snapshot(REPORTED, { status: 'IN_PREPARATION' }))).toBe(true);
    expect(can(rapporteur, 'case.declare-ready', snapshot([...REPORTED, 'CHALLENGE_WINDOW_OPEN'], { status: 'IN_PREPARATION' }))).toBe(false);
    expect(can(rapporteur, 'case.declare-ready', snapshot([...REPORTED, 'INVESTIGATION_ONGOING'], { status: 'IN_PREPARATION' }))).toBe(false);
    // A report returned is no investigation carried out: the snapshot no longer says so (art. 128).
    expect(can(rapporteur, 'case.declare-ready', snapshot(['EXPERT_STANDING'], { status: 'IN_PREPARATION' }))).toBe(false);
  });
});

describe('lot 4و: the fees (arts. 119, 120 and 195 to 197)', () => {
  const at = (facts: CaseFact[], shape: Shape = {}) => snapshot([...REPORTED, ...facts], { status: 'IN_PREPARATION', ...shape });

  it('are fixed by the rapporteur once a report stands, in every status up to the judgment', () => {
    expect(can(rapporteur, 'case.expert.fix-fees', at(['FEES_TO_FIX']))).toBe(true);
    expect(can(rapporteur, 'case.expert.fix-fees', at(['FEES_TO_FIX'], { status: 'READY' }))).toBe(true);
    expect(can(rapporteur, 'case.expert.fix-fees', at(['FEES_TO_FIX'], { status: 'IN_EXPERTISE' }))).toBe(true);
    expect(can(rapporteur, 'case.expert.fix-fees', at([]))).toBe(false);
    for (const other of [expert, counsel, cashier, president]) expect(can(other, 'case.expert.fix-fees', at(['FEES_TO_FIX']))).toBe(false);
    expect(declared('case.expert.fix-fees')).toMatchObject({ signature: true, reasonRequired: true });
    // Every limit runs from a service, the expert's from his account at once (arts. 196 and 197).
    expect(declared('case.expert.fix-fees')?.opens).toEqual([]);
    expect(declared('case.expert.fix-fees')?.opensOnService).toEqual(['FEE_OBJECTION']);
  });

  it('are objected to by a party within its own limit, by the expert within his, and by nobody else', () => {
    const own = [limit('FEE_OBJECTION', PARTY, LATER)];
    expect(can(counsel, 'case.expert.object-fees', at(['FEES_ORDERED'], { deadlines: own }))).toBe(true);
    expect(can(counsel, 'case.expert.object-fees', at(['FEES_ORDERED'], { deadlines: [limit('FEE_OBJECTION', PARTY, PAST)] }))).toBe(false);
    // The expert's limit gives a party none, nor a party's to the expert.
    expect(can(counsel, 'case.expert.object-fees', at(['FEES_ORDERED'], { deadlines: [limit('FEE_OBJECTION', null, LATER)] }))).toBe(false);
    const reporting = { filing: [{ userId: EXPERT, documentIds: [REPORT] }] };
    expect(can(expert, 'case.expert.object-own-fees', at(['FEES_ORDERED'], { ...reporting, deadlines: [limit('FEE_OBJECTION', null, LATER)] }))).toBe(true);
    expect(can(expert, 'case.expert.object-own-fees', at(['FEES_ORDERED'], { ...reporting, deadlines: own }))).toBe(false);
    expect(can(former, 'case.expert.object-own-fees', at(['FEES_ORDERED'], { ...reporting, deadlines: [limit('FEE_OBJECTION', null, LATER)] }))).toBe(false);
  });

  it('are ruled on by the president of the file’s court (art. 197)', () => {
    expect(can(president, 'case.expert.rule-fee-objection', at(['FEES_ORDERED', 'FEE_OBJECTION_PENDING']))).toBe(true);
    expect(can(president, 'case.expert.rule-fee-objection', at(['FEES_ORDERED']))).toBe(false);
    expect(can(user('30000000-0000-4000-8000-000000000007', 'COURT_PRESIDENT', OTHER_COURT), 'case.expert.rule-fee-objection', at(['FEES_ORDERED', 'FEE_OBJECTION_PENDING']))).toBe(false);
    for (const other of [rapporteur, counsel, expert, cashier]) expect(can(other, 'case.expert.rule-fee-objection', at(['FEES_ORDERED', 'FEE_OBJECTION_PENDING']))).toBe(false);
  });

  it('are paid by the cashier alone, and only on the judge’s authorization, itself given once they are settled', () => {
    expect(can(rapporteur, 'case.expert.authorize-payment', at(['FEES_ORDERED', 'FEES_SETTLED']))).toBe(true);
    expect(can(rapporteur, 'case.expert.authorize-payment', at(['FEES_ORDERED']))).toBe(false);
    expect(can(cashier, 'case.expert.authorize-payment', at(['FEES_ORDERED', 'FEES_SETTLED']))).toBe(false);
    expect(can(cashier, 'case.expert.pay-fees', at(['FEES_ORDERED', 'FEES_PAYABLE']))).toBe(true);
    expect(can(cashier, 'case.expert.pay-fees', at(['FEES_ORDERED', 'FEES_SETTLED']))).toBe(false);
    for (const other of [rapporteur, expert, counsel, president]) expect(can(other, 'case.expert.pay-fees', at(['FEES_ORDERED', 'FEES_PAYABLE']))).toBe(false);
    // Money leaves the court on a person's decision, signed: never a script's.
    expect(ACTIONS['case.expert.pay-fees']).toMatchObject({ level: 'HUMAN_DECISION' });
    expect(declared('case.expert.pay-fees')?.signature).toBe(true);
  });

  it('give the expert no act that records a payment (art. 120)', () => {
    const his = PROCEDURE_ACTIONS.filter((a) => a.holders.some((h) => h.roles.includes('EXPERT'))).map((a) => a.code);
    expect(his.filter((code) => /pay|deposit(?!-report)/.test(code))).toEqual([]);
  });
});

describe('lot 4و: the cashier’s record of a deposit, and a service that fails during the expertise (F4-14, F4-16)', () => {
  it('records a deposit by the cashier alone, for a party charged or authorized, once', () => {
    for (const fact of ['DEPOSIT_DUE', 'DEPOSIT_AWAITED', 'DEPOSIT_AUTHORIZED'] as const) {
      const due = snapshot(['INVESTIGATION_ONGOING', 'EXPERT_STANDING'], { partyFacts: [fact], expert: null });
      expect(can(cashier, 'case.investigation.record-deposit', due), fact).toBe(true);
      for (const other of [rapporteur, counsel, expert, president]) expect(can(other, 'case.investigation.record-deposit', due)).toBe(false);
    }
    expect(can(cashier, 'case.investigation.record-deposit', snapshot(['INVESTIGATION_ONGOING']))).toBe(false);
    expect(can(cashier, 'case.investigation.record-deposit', snapshot(['INVESTIGATION_ONGOING', 'DEPOSIT_MADE'], { partyFacts: ['DEPOSIT_DUE'] }))).toBe(false);
  });

  it('establishes exhausted, by the rapporteur, a service of the measure that failed, once the address was looked up', () => {
    const failed = (partyFacts: PartyFact[], status: CaseSnapshot['status'] = 'IN_EXPERTISE') => snapshot(STANDING, { partyFacts, status });
    expect(can(rapporteur, 'case.address.lookup', failed(['SERVED', 'MEASURE_SERVICE_FAILED']))).toBe(true);
    expect(can(rapporteur, 'case.address.lookup', failed(['SERVED']))).toBe(false);
    expect(can(rapporteur, 'case.expert.service-exhausted', failed(['MEASURE_SERVICE_FAILED']))).toBe(false);
    expect(can(rapporteur, 'case.expert.service-exhausted', failed(['MEASURE_SERVICE_FAILED', 'ADDRESS_LOOKED_UP']))).toBe(true);
    expect(can(rapporteur, 'case.expert.service-exhausted', failed(['MEASURE_SERVICE_FAILED', 'ADDRESS_LOOKED_UP'], 'IN_PREPARATION'))).toBe(true);
    expect(can(rapporteur, 'case.expert.service-exhausted', failed(['ADDRESS_LOOKED_UP']))).toBe(false);
    expect(can(rapporteur, 'case.expert.service-exhausted', failed(['MEASURE_SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'MEASURE_EXHAUSTED']))).toBe(false);
    for (const other of [expert, counsel, cashier]) expect(can(other, 'case.expert.service-exhausted', failed(['MEASURE_SERVICE_FAILED', 'ADDRESS_LOOKED_UP']))).toBe(false);
  });
});

describe('lot 4و: what an expert who reported keeps (F4-17; art. 625)', () => {
  const s = snapshot(STANDING, { filing: [{ userId: FORMER, documentIds: [REPORT] }] });
  const reads = (subject: UserSubject, documentId: string) => authorize(subject, 'case.mission.document.read', { kind: 'mission-document', snapshot: s, documentId }, CONTEXT).allowed;

  it('is his own report, under a later measure too, and no other document', () => {
    expect(reads(former, REPORT)).toBe(true);
    expect(reads(former, CHOSEN)).toBe(false);
    expect(reads(expert, REPORT)).toBe(false);
    expect(authorize(former, 'case.view', { kind: 'case', snapshot: s }, CONTEXT)).toMatchObject({ allowed: false, reason: 'NOT_FOUND' });
    for (const code of ['case.expert.summon-parties', 'case.expert.accept', 'case.expert.supplement']) expect(can(former, code, s), code).toBe(false);
  });

  it('serves the order fixing the fees as any other order of the file (art. 196)', () => {
    expect(SERVICE_ENVELOPE_PURPOSES).toContain('FEE_ORDER');
  });
});

// Independent review of the lot, written before the repairs (docs/security/phase-4-review.md, «الشطر 4و»).
describe('lot 4و, review: no other measure buries a challenge (art. 126; R4F-1)', () => {
  it('orders none while the expert of the last may still be challenged, or his challenge waits', () => {
    expect(can(rapporteur, 'case.investigation.order', snapshot(REPORTED, { status: 'IN_PREPARATION' }))).toBe(true);
    expect(can(rapporteur, 'case.investigation.order', snapshot([...REPORTED, 'CHALLENGE_WINDOW_OPEN'], { status: 'IN_PREPARATION' }))).toBe(false);
  });
});
