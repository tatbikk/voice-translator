// Phase 4, lot 4ز, written before the code: the file presented to the prosecution, and the plea that the court has no
// jurisdiction over the subject matter (docs/phases/phase-4.md, «الشطر 4ز»; arts. 18 to 21, 27, 106 and 602; س39, س107, س112, س113).
//   - What is presented is read by the prosecution of the file's court alone, a brief not served included, until the case is
//     reserved for deliberation; it opens nothing to an opponent.
//   - Her time to read runs from her receipt of the file, once she asked for it and the rapporteur fixed it.
//   - The eight days run only from the rapporteur's own act; the case is never declared ready before the plea is ruled on, nor
//     after the court held it has no jurisdiction.
//   - A plea made in a brief a party may not read yet is not told to it.
import { describe, expect, it } from 'vitest';
import {
  authorize,
  briefVisible,
  DEADLINE_CODES,
  documentVisible,
  incompetenceVisible,
  PROCEDURE_ACTIONS,
  type CaseFact,
  type CaseSnapshot,
  type CaseStatus,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-22T09:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PLAINTIFF = '20000000-0000-4000-8000-000000000001';
const DEFENDANT = '20000000-0000-4000-8000-000000000002';
const PLAINTIFF_LAWYER = '30000000-0000-4000-8000-000000000001';
const DEFENSE_LAWYER = '30000000-0000-4000-8000-000000000002';
const RAPPORTEUR = '30000000-0000-4000-8000-000000000003';
const BRIEF = '40000000-0000-4000-8000-000000000001';
const LATER_BRIEF = '40000000-0000-4000-8000-000000000002';
const EXHIBIT = '50000000-0000-4000-8000-000000000001';
const LATER_EXHIBIT = '50000000-0000-4000-8000-000000000002';
const ORDER = '50000000-0000-4000-8000-000000000003';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

const REFERRED: CaseFact[] = ['REFERRED_TO_PROSECUTION'];
const PRESENTED: CaseFact[] = [...REFERRED, 'PRESENTED_TO_PROSECUTION'];
const RECEIVED: CaseFact[] = [...PRESENTED, 'PROSECUTION_RECEIVED'];
const ASKED: CaseFact[] = [...RECEIVED, 'PROSECUTION_TIME_ASKED', 'PROSECUTION_TIME_PENDING'];

const snapshot = (facts: CaseFact[] = [], shape: { status?: CaseStatus; presented?: boolean; kind?: CaseSnapshot['kind'] } = {}): CaseSnapshot => ({
  caseFileId: '10000000-0000-4000-8000-000000000001',
  kind: shape.kind ?? 'FIRST_INSTANCE',
  status: shape.status ?? 'IN_PREPARATION',
  courtId: COURT,
  panelId: null,
  administrativeCourt: false,
  rapporteurUserId: RAPPORTEUR,
  expertUserId: null,
  presentation: shape.presented ? { briefIds: [BRIEF], documentIds: [EXHIBIT], orderDocumentIds: [ORDER] } : null,
  facts,
  parties: [
    { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [PLAINTIFF_LAWYER], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [DEFENSE_LAWYER], litigantUserId: null, organizationId: null, facts: [] },
  ],
  deadlines: [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsCodeHolderUserIds: [],
  cassationAccreditedUserIds: [],
  procedure: 'WRITTEN',
  presidentDeputyUserIds: [],
});
const user = (userId: string, role: RoleCode, courtId: string | null = role === 'LAWYER' ? null : COURT): UserSubject => ({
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
const prosecutor = user('30000000-0000-4000-8000-000000000004', 'PUBLIC_PROSECUTOR');
const elsewhere = user('30000000-0000-4000-8000-000000000005', 'PUBLIC_PROSECUTOR', OTHER_COURT);
const plaintiffCounsel = user(PLAINTIFF_LAWYER, 'LAWYER');
const defenseCounsel = user(DEFENSE_LAWYER, 'LAWYER');
const clerk = user('30000000-0000-4000-8000-000000000006', 'CLERK_REGISTRATION');
const president = user('30000000-0000-4000-8000-000000000007', 'COURT_PRESIDENT');
const can = (subject: UserSubject, code: string, s: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot: s }, CONTEXT).allowed;
const declared = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);
const exhibitRead = (subject: UserSubject, s: CaseSnapshot, id = EXHIBIT) => documentVisible(subject, s, 'PARTY_AND_COURT', id, DEFENSE_LAWYER, null, DEFENDANT);
const briefRead = (subject: UserSubject, s: CaseSnapshot, id = BRIEF) => briefVisible(subject, s, { id, partyId: DEFENDANT, servedAt: null });

describe('lot 4ز: what the prosecution reads of a file presented to her (art. 20, para. 2; س112)', () => {
  it('reads a brief not served and its exhibits only once presented to her, never one filed since', () => {
    expect(briefRead(prosecutor, snapshot(REFERRED))).toBe(false);
    expect(exhibitRead(prosecutor, snapshot(REFERRED))).toBe(false);
    const s = snapshot(PRESENTED, { presented: true });
    expect(briefRead(prosecutor, s)).toBe(true);
    expect(exhibitRead(prosecutor, s)).toBe(true);
    expect(briefRead(prosecutor, s, LATER_BRIEF)).toBe(false);
    expect(exhibitRead(prosecutor, s, LATER_EXHIBIT)).toBe(false);
  });

  it('is closed to the prosecution of another court, to a file not referred, and once the case is reserved for deliberation', () => {
    expect(briefRead(elsewhere, snapshot(PRESENTED, { presented: true }))).toBe(false);
    expect(exhibitRead(elsewhere, snapshot(PRESENTED, { presented: true }))).toBe(false);
    expect(briefRead(prosecutor, snapshot([], { presented: true }))).toBe(false);
    for (const status of ['IN_DELIBERATION', 'JUDGMENT_ISSUED', 'CLOSED'] as const) {
      expect(briefRead(prosecutor, snapshot(PRESENTED, { presented: true, status })), status).toBe(false);
      expect(exhibitRead(prosecutor, snapshot(PRESENTED, { presented: true, status })), status).toBe(false);
    }
  });

  it('opens nothing to an opponent, nor any document of another visibility', () => {
    const s = snapshot(PRESENTED, { presented: true });
    expect(briefRead(plaintiffCounsel, s)).toBe(false);
    expect(exhibitRead(plaintiffCounsel, s)).toBe(false);
    for (const visibility of ['PANEL', 'JUDGE', 'DEPOSITOR_AND_COURT', 'ADDRESSEE'] as const) expect(documentVisible(prosecutor, s, visibility, EXHIBIT, DEFENSE_LAWYER), visibility).toBe(false);
  });

  it('shows her the orders that present the file and fix her time, and to no party', () => {
    const s = snapshot(PRESENTED, { presented: true });
    expect(documentVisible(prosecutor, s, 'DEPOSITOR_AND_COURT', ORDER, RAPPORTEUR)).toBe(true);
    expect(documentVisible(plaintiffCounsel, s, 'DEPOSITOR_AND_COURT', ORDER, RAPPORTEUR)).toBe(false);
  });
});

describe('lot 4ز: the file presented, received, and the time to read it (art. 20)', () => {
  it('is presented by the rapporteur alone, once referred, until the case is reserved for deliberation', () => {
    const code = 'case.prosecution.present';
    expect(can(rapporteur, code, snapshot(REFERRED))).toBe(true);
    expect(can(rapporteur, code, snapshot())).toBe(false);
    for (const status of ['REGISTERED', 'IN_DELIBERATION', 'JUDGMENT_ISSUED'] as const) expect(can(rapporteur, code, snapshot(REFERRED, { status })), status).toBe(false);
    for (const other of [prosecutor, plaintiffCounsel, clerk, president]) expect(can(other, code, snapshot(REFERRED)), other.role).toBe(false);
    expect(declared(code)).toMatchObject({ signature: true, closes: ['PROSECUTION_REVIEW'], notifies: ['PROSECUTION_OF_COURT'], articles: [20] });
  });

  it('is received by the prosecution of the court, once, once presented; then she may ask for time, once', () => {
    expect(can(prosecutor, 'case.prosecution.receive', snapshot(REFERRED))).toBe(false);
    expect(can(prosecutor, 'case.prosecution.receive', snapshot(PRESENTED))).toBe(true);
    expect(can(prosecutor, 'case.prosecution.receive', snapshot(RECEIVED))).toBe(false);
    expect(can(elsewhere, 'case.prosecution.receive', snapshot(PRESENTED))).toBe(false);
    expect(can(rapporteur, 'case.prosecution.receive', snapshot(PRESENTED))).toBe(false);
    expect(can(prosecutor, 'case.prosecution.request-time', snapshot(PRESENTED))).toBe(false);
    expect(can(prosecutor, 'case.prosecution.request-time', snapshot(RECEIVED))).toBe(true);
    expect(can(prosecutor, 'case.prosecution.request-time', snapshot(ASKED))).toBe(false);
    expect(can(prosecutor, 'case.prosecution.request-time', snapshot([...RECEIVED, 'PROSECUTION_CONCLUDED']))).toBe(false);
  });

  it('has her time fixed by the rapporteur on her request alone: neither the presentation nor her receipt opens a limit', () => {
    const code = 'case.prosecution.grant-time';
    expect(can(rapporteur, code, snapshot(RECEIVED))).toBe(false);
    expect(can(rapporteur, code, snapshot(ASKED))).toBe(true);
    expect(can(prosecutor, code, snapshot(ASKED))).toBe(false);
    expect(declared(code)).toMatchObject({ signature: true, awaited: true, opens: ['PROSECUTION_REVIEW'] });
    for (const other of ['case.prosecution.present', 'case.prosecution.receive', 'case.prosecution.request-time']) expect(declared(other)?.opens, other).toEqual([]);
  });

  it('is met by her conclusions, told to the rapporteur and to the president of the panel, late or not', () => {
    expect(declared('case.prosecution.conclusions')).toMatchObject({ meets: ['PROSECUTION_REVIEW'] });
    expect(declared('case.prosecution.conclusions')?.notifies).toEqual(expect.arrayContaining(['RAPPORTEUR', 'PANEL_PRESIDENT']));
    expect(can(prosecutor, 'case.prosecution.conclusions', snapshot(RECEIVED))).toBe(true);
    expect(can(prosecutor, 'case.prosecution.conclusions', snapshot(RECEIVED, { status: 'IN_DELIBERATION' }))).toBe(false);
  });
});

describe('lot 4ز: the plea that the court has no jurisdiction over the subject matter (art. 27)', () => {
  const CONFIRM = 'case.incompetence.confirm';
  const RAISE = 'case.incompetence.raise';
  const JUDGE = 'case.incompetence.record-judgment';
  const PENDING: CaseFact[] = ['BRIEF_FILED', 'INCOMPETENCE_RAISED', 'INCOMPETENCE_PENDING'];

  it('is confirmed, or raised, by the rapporteur alone, before a court of first instance, once', () => {
    expect(can(rapporteur, CONFIRM, snapshot(['BRIEF_FILED']))).toBe(true);
    expect(can(rapporteur, CONFIRM, snapshot())).toBe(false);
    expect(can(rapporteur, RAISE, snapshot([], { status: 'RAPPORTEUR_ASSIGNED' }))).toBe(true);
    for (const code of [CONFIRM, RAISE]) {
      expect(can(rapporteur, code, snapshot(PENDING)), code).toBe(false);
      expect(can(rapporteur, code, snapshot(['BRIEF_FILED', 'INCOMPETENCE_RAISED'])), code).toBe(false);
      expect(can(rapporteur, code, snapshot(['BRIEF_FILED'], { kind: 'APPEAL' })), code).toBe(false);
      expect(can(rapporteur, code, snapshot(['BRIEF_FILED'], { status: 'IN_DELIBERATION' })), code).toBe(false);
      for (const other of [prosecutor, plaintiffCounsel, defenseCounsel, clerk, president]) expect(can(other, code, snapshot(['BRIEF_FILED', ...REFERRED])), `${code} ${other.role}`).toBe(false);
      expect(declared(code), code).toMatchObject({ signature: true, opens: ['INCOMPETENCE_RULING'], level: 'HUMAN_DECISION' });
      expect(declared(code)?.sets, code).toEqual(expect.arrayContaining(['REFERRED_TO_PROSECUTION', 'PRESENTED_TO_PROSECUTION', 'INCOMPETENCE_RAISED', 'INCOMPETENCE_PENDING']));
      expect(declared(code)?.articles, code).toEqual([20, 27]);
    }
    expect(declared(RAISE)?.reasonRequired).toBe(true);
  });

  it('opens the eight days by these two acts alone: no other act, nor any automatic one', () => {
    expect((DEADLINE_CODES as readonly string[]).includes('INCOMPETENCE_RULING')).toBe(true);
    expect(PROCEDURE_ACTIONS.filter((a) => a.opens.includes('INCOMPETENCE_RULING') || a.opensOnService.includes('INCOMPETENCE_RULING')).map((a) => a.code).sort()).toEqual([CONFIRM, RAISE]);
    // The plea made in a brief is told to nobody but the prosecution: its opponent may not read the brief yet (س74).
    expect(declared(CONFIRM)?.notifies).toEqual(['PROSECUTION_OF_COURT']);
  });

  it('is ruled on by the judgment the rapporteur enters, only while it waits', () => {
    expect(can(rapporteur, JUDGE, snapshot())).toBe(false);
    expect(can(rapporteur, JUDGE, snapshot(PENDING))).toBe(true);
    expect(can(rapporteur, JUDGE, snapshot(['INCOMPETENCE_RAISED']))).toBe(false);
    for (const other of [prosecutor, plaintiffCounsel, clerk]) expect(can(other, JUDGE, snapshot([...PENDING, ...REFERRED])), other.role).toBe(false);
    expect(declared(JUDGE)).toMatchObject({ signature: true, awaited: true, meets: ['INCOMPETENCE_RULING'], clears: ['INCOMPETENCE_PENDING'] });
  });

  it('holds the case back from being declared ready until it is ruled on, and for good once the court has no jurisdiction', () => {
    expect(can(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED']))).toBe(true);
    expect(can(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED', ...PENDING]))).toBe(false);
    expect(can(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED', 'INCOMPETENCE_RAISED']))).toBe(true);
    expect(can(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED', 'INCOMPETENCE_RAISED', 'COURT_INCOMPETENT']))).toBe(false);
    expect(can(rapporteur, 'case.investigation.order', snapshot(['INCOMPETENCE_RAISED', 'COURT_INCOMPETENT']))).toBe(false);
  });

  it('is never left undecided by a case reserved for deliberation (review R4G-6)', () => {
    for (const fact of ['INCOMPETENCE_PENDING', 'COURT_INCOMPETENT'] as const) expect(declared('case.hearing.reserve')?.when, fact).toContainEqual({ notFact: fact });
  });

  it('keeps from an opponent the conclusions of the prosecution on a plea he may not know of (review R4G-2)', () => {
    const s = { ...snapshot(PRESENTED, { presented: true }), withheldConclusions: [{ documentIds: [EXHIBIT], partyId: DEFENDANT }] };
    const read = (subject: UserSubject) => documentVisible(subject, s, 'CASE', EXHIBIT, prosecutor.userId);
    expect(read(plaintiffCounsel)).toBe(false);
    for (const subject of [defenseCounsel, rapporteur, prosecutor]) expect(read(subject), subject.role).toBe(true);
    expect(documentVisible(plaintiffCounsel, s, 'CASE', ORDER, null)).toBe(true);
  });

  it('is not told to a party that may not read the brief it was made in, until it is served or ruled on', () => {
    const plea = (servedAt: Date | null, judged = false) => ({ brief: { id: BRIEF, partyId: DEFENDANT, servedAt }, judged });
    const s = snapshot(PRESENTED, { presented: true });
    expect(incompetenceVisible(plaintiffCounsel, s, plea(null))).toBe(false);
    expect(incompetenceVisible(defenseCounsel, s, plea(null))).toBe(true);
    expect(incompetenceVisible(rapporteur, s, plea(null))).toBe(true);
    expect(incompetenceVisible(prosecutor, s, plea(null))).toBe(true);
    expect(incompetenceVisible(elsewhere, s, plea(null))).toBe(false);
    expect(incompetenceVisible(plaintiffCounsel, s, plea(NOW))).toBe(true);
    expect(incompetenceVisible(plaintiffCounsel, s, plea(null, true))).toBe(true);
    expect(incompetenceVisible(plaintiffCounsel, s, { brief: null, judged: false })).toBe(true);
    expect(incompetenceVisible(user('30000000-0000-4000-8000-000000000009', 'LAWYER'), s, { brief: null, judged: true })).toBe(false);
  });
});
