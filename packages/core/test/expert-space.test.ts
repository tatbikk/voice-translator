// Phase 4, lot 4هـ, written before the code: «فضاء الخبير» (docs/phases/phase-4.md, «الشطر 4هـ»; arts. 119, 120, 124 to
// 127, 625 and 631; س47, س65, س66, س75).
//   - The expert named by the order accepts or declines from his appointment (relation APPOINTED_EXPERT), and reads nothing.
//   - His mission opens (relation EXPERT) once the sum is settled, the mission served on him by the rapporteur, and
//     accepted: never before, and never after he declined or the measure ended.
//   - On an open mission he reads the documents the rapporteur chose and no other, until his report; then his own alone.
//   - The mission served once, the parties summoned, the minutes, the report: each to its holder, under its condition.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  appointedExpertOf,
  authorize,
  briefVisible,
  missionBriefVisible,
  missionExpertOf,
  PROCEDURE_ACTIONS,
  SERVICE_ENVELOPE_PURPOSES,
  validateEventDetails,
  type CaseFact,
  type CaseSnapshot,
  type Resource,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-22T09:00:00Z');
const FILE = '10000000-0000-4000-8000-000000000001';
const COURT = '10000000-0000-4000-8000-000000000002';
const PARTY = '20000000-0000-4000-8000-000000000001';
const LAWYER = '30000000-0000-4000-8000-000000000001';
const RAPPORTEUR = '30000000-0000-4000-8000-000000000002';
const EXPERT = '30000000-0000-4000-8000-000000000003';
const OTHER_EXPERT = '30000000-0000-4000-8000-000000000004';
const CHOSEN = '40000000-0000-4000-8000-000000000001';
const HIDDEN = '40000000-0000-4000-8000-000000000002';
const OWN = '40000000-0000-4000-8000-000000000003';
const ORDER_COPY = '40000000-0000-4000-8000-000000000004';
const BRIEF = '50000000-0000-4000-8000-000000000001';
const OTHER_BRIEF = '50000000-0000-4000-8000-000000000002';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

interface Shape {
  readonly facts?: CaseFact[];
  readonly status?: CaseSnapshot['status'];
  readonly appointed?: string | null;
  readonly expert?: string | null;
}

const snapshot = (shape: Shape = {}): CaseSnapshot => ({
  caseFileId: FILE,
  kind: 'FIRST_INSTANCE',
  status: shape.status ?? 'IN_EXPERTISE',
  courtId: COURT,
  panelId: null,
  administrativeCourt: false,
  rapporteurUserId: RAPPORTEUR,
  appointedExpertUserId: shape.appointed === undefined ? EXPERT : shape.appointed,
  expertUserId: shape.expert === undefined ? null : shape.expert,
  mission: { documentIds: [CHOSEN], briefIds: [BRIEF], orderDocumentIds: [ORDER_COPY], ownDocumentIds: [OWN] },
  facts: shape.facts ?? ['INVESTIGATION_ONGOING'],
  parties: [{ partyId: PARTY, side: 'PLAINTIFF', counselUserIds: [LAWYER], litigantUserId: null, organizationId: null, facts: [] }],
  deadlines: [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsCodeHolderUserIds: [],
  cassationAccreditedUserIds: [],
  procedure: 'WRITTEN',
  presidentDeputyUserIds: [],
});

const user = (userId: string, role: RoleCode): UserSubject => ({
  kind: 'user',
  userId,
  role,
  roleAssignmentId: userId,
  courtId: role === 'LAWYER' || role === 'EXPERT' ? null : COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const counsel = user(LAWYER, 'LAWYER');
const expert = user(EXPERT, 'EXPERT');
const otherExpert = user(OTHER_EXPERT, 'EXPERT');
const decide = (subject: UserSubject, code: string, resource: Resource) => authorize(subject, code, resource, CONTEXT);
const allowed = (subject: UserSubject, code: string, s: CaseSnapshot) => decide(subject, code, { kind: 'case', snapshot: s }).allowed;
const reads = (subject: UserSubject, s: CaseSnapshot, documentId: string) => decide(subject, 'case.mission.document.read', { kind: 'mission-document', snapshot: s, documentId });
const declaredOf = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);

/** The facts of a mission open and accepted. */
const OPEN: CaseFact[] = ['INVESTIGATION_ONGOING', 'DEPOSIT_MADE', 'MISSION_NOTIFIED', 'MISSION_ACCEPTED'];
const open = (facts: CaseFact[] = [], shape: Shape = {}) => snapshot({ facts: [...OPEN, ...facts], expert: EXPERT, ...shape });

describe('lot 4هـ: who the expert of the file is', () => {
  const whole = { expertUserId: EXPERT, depositedAt: NOW, missionNotifiedAt: NOW, acceptedAt: NOW };

  it('is appointed from the order until he declines or the measure ends', () => {
    expect(appointedExpertOf({ expertUserId: EXPERT, depositedAt: null })).toBe(EXPERT);
    expect(appointedExpertOf({ expertUserId: null, depositedAt: NOW })).toBeNull();
    expect(appointedExpertOf({ expertUserId: EXPERT, depositedAt: null, declinedAt: NOW })).toBeNull();
    expect(appointedExpertOf({ expertUserId: EXPERT, depositedAt: null, abandonedAt: NOW })).toBeNull();
    expect(appointedExpertOf({ expertUserId: EXPERT, depositedAt: NOW, withdrawnAt: NOW })).toBeNull();
    expect(appointedExpertOf(null)).toBeNull();
  });

  it('holds an open mission only with the sum settled, the mission served and accepted (acceptance condition 5; art. 625)', () => {
    expect(missionExpertOf(whole)).toBe(EXPERT);
    expect(missionExpertOf({ ...whole, depositedAt: null })).toBeNull();
    // Under legal aid nobody owes the sum: the mission opens by its service (س47).
    expect(missionExpertOf({ ...whole, depositedAt: null, legalAidGrantId: FILE })).toBe(EXPERT);
    expect(missionExpertOf({ ...whole, missionNotifiedAt: null })).toBeNull();
    expect(missionExpertOf({ ...whole, acceptedAt: null })).toBeNull();
    expect(missionExpertOf({ ...whole, declinedAt: NOW })).toBeNull();
    expect(missionExpertOf({ ...whole, withdrawnAt: NOW })).toBeNull();
    expect(missionExpertOf({ ...whole, abandonedAt: NOW })).toBeNull();
  });
});

describe('lot 4هـ: «قبول المهمة» and «الاعتذار عن المهمة» (art. 126; س65)', () => {
  it('are the appointed expert’s alone, before or after the deposit, once', () => {
    for (const code of ['case.expert.accept', 'case.expert.decline']) {
      expect(allowed(expert, code, snapshot()), code).toBe(true);
      expect(allowed(expert, code, snapshot({ facts: ['INVESTIGATION_ONGOING', 'DEPOSIT_MADE'] })), code).toBe(true);
      for (const other of [otherExpert, counsel, rapporteur]) expect(allowed(other, code, snapshot()), code).toBe(false);
      expect(allowed(expert, code, snapshot({ facts: ['INVESTIGATION_ONGOING', 'MISSION_ACCEPTED'] })), code).toBe(false);
      expect(allowed(expert, code, snapshot({ appointed: null, facts: ['INVESTIGATION_ONGOING', 'MISSION_DECLINED'] })), code).toBe(false);
    }
    expect(declaredOf('case.expert.accept')?.signature).toBe(true);
    expect(declaredOf('case.expert.decline')?.reasonRequired).toBe(true);
    expect(declaredOf('case.expert.decline')?.signature).toBe(true);
  });
});

describe('lot 4هـ: «تبليغ المأمورية إلى الخبير» (arts. 124 and 625; س75)', () => {
  const code = 'case.expert.transmit-mission';

  it('is the rapporteur’s, signed, once the sum is settled, once', () => {
    const ready = snapshot({ facts: ['INVESTIGATION_ONGOING', 'MISSION_READY'] });
    expect(allowed(rapporteur, code, ready)).toBe(true);
    for (const other of [expert, counsel]) expect(allowed(other, code, ready)).toBe(false);
    expect(allowed(rapporteur, code, snapshot())).toBe(false);
    expect(allowed(rapporteur, code, snapshot({ facts: ['INVESTIGATION_ONGOING', 'MISSION_READY', 'MISSION_NOTIFIED'] }))).toBe(false);
    const declared = declaredOf(code);
    expect(declared?.signature).toBe(true);
    expect(declared?.opens).toEqual(['EXPERT_REPORT']);
    expect(declared?.sets).toContain('MISSION_NOTIFIED');
  });
});

describe('lot 4هـ: what the expert reads (art. 625; the prompt, rule 8)', () => {
  it('is never the case page, its documents nor its briefs, whatever the state of his mission', () => {
    for (const s of [snapshot(), open(), open(['REPORT_DEPOSITED'], { status: 'IN_PREPARATION' })]) {
      expect(decide(expert, 'case.view', { kind: 'case', snapshot: s })).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      expect(decide(expert, 'case.document.read', { kind: 'case-document', snapshot: s, visibility: 'CASE', documentId: CHOSEN, depositorUserId: LAWYER })).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      expect(briefVisible(expert, s, { partyId: PARTY, servedAt: NOW })).toBe(false);
    }
  });

  it('is his mission: its documents and no other, once it is open and until his report', () => {
    expect(reads(expert, open(), CHOSEN).allowed).toBe(true);
    expect(reads(expert, open(), ORDER_COPY).allowed).toBe(true);
    expect(missionBriefVisible(expert, open(), BRIEF)).toBe(true);
    expect(reads(expert, open(), HIDDEN)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(missionBriefVisible(expert, open(), OTHER_BRIEF)).toBe(false);
    // Before it is open: appointed only.
    expect(reads(expert, snapshot({ facts: ['INVESTIGATION_ONGOING', 'DEPOSIT_MADE', 'MISSION_NOTIFIED'] }), CHOSEN)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(missionBriefVisible(expert, snapshot(), BRIEF)).toBe(false);
    for (const other of [otherExpert, counsel, rapporteur]) expect(reads(other, open(), CHOSEN)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    // His report deposited: what he filed and the orders given to him, no more the file's documents.
    const reported = open(['REPORT_DEPOSITED'], { status: 'IN_PREPARATION' });
    expect(reads(expert, reported, CHOSEN)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(missionBriefVisible(expert, reported, BRIEF)).toBe(false);
    expect(reads(expert, reported, OWN).allowed).toBe(true);
    expect(reads(expert, reported, ORDER_COPY).allowed).toBe(true);
  });

  it('opens the notice of his appointment, and no other expert’s', () => {
    expect(allowed(expert, 'case.mission.view', snapshot())).toBe(true);
    for (const other of [otherExpert, counsel, rapporteur]) expect(allowed(other, 'case.mission.view', snapshot())).toBe(false);
    expect(allowed(expert, 'case.mission.view', snapshot({ appointed: null }))).toBe(false);
    expect(ACTIONS['expert.missions.list'].holders).toEqual(['EXPERT']);
  });
});

describe('lot 4هـ: the expertise carried out (art. 127)', () => {
  it('summons the parties on an open mission only, signed, and opens no limit by itself', () => {
    const code = 'case.expert.summon-parties';
    expect(allowed(expert, code, open())).toBe(true);
    // Again, by a new date: until the report.
    expect(allowed(expert, code, open(['EXPERT_PARTIES_SUMMONED']))).toBe(true);
    expect(allowed(expert, code, open(['EXPERT_PARTIES_SUMMONED', 'REPORT_DEPOSITED']))).toBe(false);
    expect(allowed(expert, code, snapshot({ facts: ['INVESTIGATION_ONGOING', 'MISSION_ACCEPTED'] }))).toBe(false);
    for (const other of [otherExpert, counsel, rapporteur]) expect(allowed(other, code, open())).toBe(false);
    expect(declaredOf(code)?.signature).toBe(true);
    expect(declaredOf(code)?.opens).toEqual([]);
    expect(SERVICE_ENVELOPE_PURPOSES).toEqual(expect.arrayContaining(['EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT']));
  });

  it('files the minutes of a meeting summoned and not minuted yet', () => {
    const code = 'case.expert.attendance-minutes';
    expect(allowed(expert, code, open())).toBe(false);
    expect(allowed(expert, code, open(['EXPERT_PARTIES_SUMMONED', 'EXPERT_SESSION_OPEN']))).toBe(true);
    expect(allowed(counsel, code, open(['EXPERT_PARTIES_SUMMONED', 'EXPERT_SESSION_OPEN']))).toBe(false);
    expect(declaredOf(code)?.signature).toBe(true);
    expect(declaredOf(code)?.files).toBe('EXPERT_MINUTES');
  });

  it('lets the rapporteur alone shorten the five days, signed, with the reason of the urgency', () => {
    const code = 'case.expert.authorize-short-notice';
    const running = snapshot({ facts: ['INVESTIGATION_ONGOING', 'EXPERT_STANDING', 'DEPOSIT_MADE', 'MISSION_NOTIFIED'] });
    expect(allowed(rapporteur, code, running)).toBe(true);
    expect(allowed(rapporteur, code, snapshot())).toBe(false);
    for (const other of [expert, counsel]) expect(allowed(other, code, running)).toBe(false);
    expect(declaredOf(code)?.signature).toBe(true);
    expect(declaredOf(code)?.reasonRequired).toBe(true);
  });

  it('deposits the report once, after the minutes, and ends the measure: «تم تحقيق الدعوى» (arts. 106 and 124)', () => {
    const code = 'case.expert.deposit-report';
    expect(allowed(expert, code, open(['EXPERT_PARTIES_SUMMONED']))).toBe(false);
    expect(allowed(expert, code, open(['EXPERT_PARTIES_SUMMONED', 'ATTENDANCE_MINUTES_FILED']))).toBe(true);
    expect(allowed(expert, code, open(['ATTENDANCE_MINUTES_FILED', 'REPORT_DEPOSITED']))).toBe(false);
    for (const other of [otherExpert, counsel, rapporteur]) expect(allowed(other, code, open(['ATTENDANCE_MINUTES_FILED']))).toBe(false);
    const declared = declaredOf(code);
    expect(declared?.signature).toBe(true);
    expect(declared?.nextStatus).toBe('IN_PREPARATION');
    expect(declared?.meets).toContain('EXPERT_REPORT');
    expect(declared?.sets).toContain('INVESTIGATION_HELD');
    expect(declared?.clears).toContain('INVESTIGATION_ONGOING');
  });

  it('drafts the report for himself alone, on an open mission, before it is deposited', () => {
    const draft = (s: CaseSnapshot, ownerUserId: string, filed = false): Resource => ({ kind: 'report-draft', snapshot: s, ownerUserId, filed });
    expect(decide(expert, 'case.mission.report-draft.edit', draft(open(), EXPERT)).allowed).toBe(true);
    expect(decide(expert, 'case.mission.report-draft.edit', draft(open(), OTHER_EXPERT)).allowed).toBe(false);
    expect(decide(expert, 'case.mission.report-draft.edit', draft(open(), EXPERT, true)).allowed).toBe(false);
    expect(decide(expert, 'case.mission.report-draft.edit', draft(snapshot(), EXPERT)).allowed).toBe(false);
    expect(decide(expert, 'case.mission.report-draft.edit', draft(open(['REPORT_DEPOSITED']), EXPERT)).allowed).toBe(false);
    for (const other of [otherExpert, counsel, rapporteur]) expect(decide(other, 'case.mission.report-draft.edit', draft(open(), other.userId)).allowed).toBe(false);
    expect(allowed(expert, 'case.mission.report-draft.create', open())).toBe(true);
    expect(allowed(expert, 'case.mission.report-draft.create', snapshot())).toBe(false);
    expect(allowed(expert, 'case.mission.report-draft.create', open(['REPORT_DEPOSITED']))).toBe(false);
  });
});

describe('lot 4هـ: money (arts. 119 and 120)', () => {
  it('lets the expert ask once for higher fees, with his reasons, and gives him no act that records a payment', () => {
    const code = 'case.expert.request-fee-raise';
    expect(allowed(expert, code, open())).toBe(true);
    expect(allowed(expert, code, open(['FEE_RAISE_REQUESTED']))).toBe(false);
    expect(allowed(expert, code, open(['REPORT_DEPOSITED']))).toBe(false);
    expect(allowed(expert, code, snapshot())).toBe(false);
    for (const other of [otherExpert, counsel, rapporteur]) expect(allowed(other, code, open())).toBe(false);
    expect(declaredOf(code)?.reasonRequired).toBe(true);
    expect(declaredOf(code)?.signature).toBe(true);
    const held = PROCEDURE_ACTIONS.filter((a) => a.holders.some((h) => h.roles.includes('EXPERT'))).map((a) => a.code);
    expect(held.filter((c) => /pay|deposit(?!-report)|collect/.test(c))).toEqual([]);
  });
});

describe('lot 4هـ: the events tell no text', () => {
  it('names identifiers, counts and hashes, never a reason, a place or a paragraph', () => {
    const declined = { caseFileId: FILE, investigationId: FILE };
    expect(() => validateEventDetails('case.expert.declined', declined)).not.toThrow();
    expect(() => validateEventDetails('case.expert.declined', { ...declined, reason: 'سبب' })).toThrow();
    const summoned = { caseFileId: FILE, investigationId: FILE, sessionId: FILE, documentId: FILE, envelopes: 4, shortNotice: false };
    expect(() => validateEventDetails('case.expert.parties-summoned', summoned)).not.toThrow();
    expect(() => validateEventDetails('case.expert.parties-summoned', { ...summoned, place: 'مكتب الخبير' })).toThrow();
  });
});

describe('lot 4هـ, review: the time to challenge the expert outlives his report (arts. 123 and 126; R4E-2)', () => {
  it('leaves the challenge open to counsel while his limit runs, the file back in preparation', () => {
    const code = 'case.expert.challenge';
    const withLimit = (status: CaseSnapshot['status'], endsAt: Date): CaseSnapshot => {
      return { ...snapshot({ status, facts: ['EXPERT_STANDING', 'REPORT_DEPOSITED', 'INVESTIGATION_HELD'] }), deadlines: [{ code: 'EXPERT_CHALLENGE', partyId: PARTY, endsAt, status: 'RUNNING' }] };
    };
    const later = new Date(NOW.getTime() + 86_400_000);
    expect(allowed(counsel, code, withLimit('IN_PREPARATION', later))).toBe(true);
    expect(allowed(counsel, code, withLimit('IN_EXPERTISE', later))).toBe(true);
    expect(allowed(counsel, code, withLimit('IN_PREPARATION', new Date(NOW.getTime() - 1)))).toBe(false);
    expect(allowed(expert, code, withLimit('IN_PREPARATION', later))).toBe(false);
  });
});
