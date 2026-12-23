// Phase 4, lot 4ج, written before the code: what the core decides of «تبليغ المذكرة», «منح أجل للتعقيب» and «اعتبار
// القضية جاهزة» (docs/phases/phase-4.md, «الشطر 4ج»; decision 103; arts. 6, 103, 104 and 106):
//   - «تبليغ المذكرة» (case.brief.serve): the rapporteur's alone, signed, while a brief waits for its service
//     (BRIEF_UNSERVED, derived), in the statuses of preparation, never once the file is ready;
//   - «منح أجل للتعقيب» (case.order.reply-deadline): the rapporteur's, signed, opening REPLY;
//   - «اعتبار القضية جاهزة» (case.declare-ready): only once the replies' limits have run out (REPLIES_LAPSED) or the
//     case was investigated (INVESTIGATION_HELD), no investigation ongoing; signed; it meets the month counter;
//   - the month counter (RETURN_TO_HEARING) opens after the first brief of the defendant's side, once;
//   - the events name identifiers, counts and hashes, never a text or a reason.
import { describe, expect, it } from 'vitest';
import { AUTOMATIC_TRANSITIONS, PROCEDURE_ACTIONS, SERVICE_ENVELOPE_PURPOSES, authorize, validateEventDetails, type CaseFact, type CaseSnapshot, type RoleCode, type UserSubject } from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const COURT = '22222222-2222-4222-8222-222222222222';
const RAPPORTEUR = '11111111-1111-4111-8111-111111111111';
const LAWYER = '11111111-1111-4111-8111-111111111113';
const FILE = '77777777-7777-4777-8777-777777777777';
const PARTY = '33333333-3333-4333-8333-333333333333';
const ID = '55555555-5555-4555-8555-555555555555';
const HASH = 'a'.repeat(64);
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

function snapshot(facts: CaseFact[], status: CaseSnapshot['status'] = 'IN_PREPARATION'): CaseSnapshot {
  return {
    caseFileId: FILE,
    kind: 'FIRST_INSTANCE',
    status,
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: RAPPORTEUR,
    expertUserId: null,
    facts,
    parties: [{ partyId: PARTY, side: 'DEFENDANT', counselUserIds: [LAWYER], litigantUserId: null, organizationId: null, facts: [] }],
    deadlines: [],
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
  courtId: COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const counsel = user(LAWYER, 'LAWYER');
const allowed = (subject: UserSubject, code: string, s: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot: s }, CONTEXT).allowed;
const action = (code: string) => {
  const found = PROCEDURE_ACTIONS.find((a) => a.code === code);
  if (!found) throw new Error(`no action ${code}`);
  return found;
};

describe('lot 4ج: «تبليغ المذكرة»', () => {
  it('is the rapporteur’s, signed, a human decision, only while a brief waits for its service', () => {
    const serve = action('case.brief.serve');
    expect([serve.signature, serve.level, serve.articles]).toEqual([true, 'HUMAN_DECISION', [103, 630]]);
    expect(allowed(rapporteur, 'case.brief.serve', snapshot(['BRIEF_UNSERVED']))).toBe(true);
    expect(allowed(rapporteur, 'case.brief.serve', snapshot([]))).toBe(false);
    expect(allowed(counsel, 'case.brief.serve', snapshot(['BRIEF_UNSERVED']))).toBe(false);
  });

  it('is never available once the file is ready (art. 106, para. 2)', () => {
    expect(action('case.brief.serve').statuses).not.toContain('READY');
    expect(allowed(rapporteur, 'case.brief.serve', snapshot(['BRIEF_UNSERVED'], 'READY'))).toBe(false);
  });

  it('serves by envelopes of service, which the file’s bailiff receives (art. 87)', () => {
    expect(SERVICE_ENVELOPE_PURPOSES).toEqual(expect.arrayContaining(['BRIEF', 'READY_NOTICE']));
  });
});

describe('lot 4ج: «منح أجل للتعقيب»', () => {
  it('is the rapporteur’s, signed, and opens REPLY on the service of its order (F4-09, lot 4د)', () => {
    const reply = action('case.order.reply-deadline');
    expect([reply.signature, reply.opens, reply.opensOnService, reply.holders.map((h) => h.relations)]).toEqual([true, [], ['REPLY'], [['RAPPORTEUR']]]);
    expect(allowed(counsel, 'case.order.reply-deadline', snapshot([]))).toBe(false);
  });

  it('is met by a brief of the party it runs against', () => {
    expect(action('case.brief.file').meets).toContain('REPLY');
    expect(action('case.brief.file-paper').meets).toContain('REPLY');
  });
});

describe('lot 4ج: «اعتبار القضية جاهزة» (art. 106)', () => {
  it('is not available before the replies’ limits ran out or the case was investigated', () => {
    expect(allowed(rapporteur, 'case.declare-ready', snapshot([]))).toBe(false);
    expect(allowed(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED']))).toBe(true);
    expect(allowed(rapporteur, 'case.declare-ready', snapshot(['INVESTIGATION_HELD']))).toBe(true);
    expect(allowed(rapporteur, 'case.declare-ready', snapshot(['REPORT_DEPOSITED']))).toBe(true);
    expect(allowed(rapporteur, 'case.declare-ready', snapshot(['REPLIES_LAPSED', 'INVESTIGATION_ONGOING']))).toBe(false);
    expect(allowed(counsel, 'case.declare-ready', snapshot(['REPLIES_LAPSED']))).toBe(false);
    // PH4-R-1: never while a party still has time to reply, whatever was investigated before.
    for (const fact of ['INVESTIGATION_HELD', 'REPORT_DEPOSITED', 'REPLIES_LAPSED'] as const) expect(allowed(rapporteur, 'case.declare-ready', snapshot([fact, 'REPLY_TIME_OPEN'])), fact).toBe(false);
  });

  it('is signed, makes the file ready and meets the month counter', () => {
    const ready = action('case.declare-ready');
    expect([ready.signature, ready.nextStatus, ready.meets]).toEqual([true, 'READY', ['RETURN_TO_HEARING']]);
  });
});

describe('lot 4ج: the month counter (art. 104, para. 3; س105)', () => {
  it('opens after the first brief of the defendant’s side, once', () => {
    const auto = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.preparation.month');
    expect(auto?.opens).toEqual(['RETURN_TO_HEARING']);
    expect(auto?.after).toEqual(expect.arrayContaining(['case.brief.file', 'case.brief.file-paper']));
    expect(auto?.when).toEqual(expect.arrayContaining([{ fact: 'DEFENDANT_CONCLUDED' }, { notFact: 'PREPARATION_MONTH_OPENED' }]));
  });
});

describe('lot 4ج: the events', () => {
  it('name identifiers, counts and hashes, never a text', () => {
    expect(() => validateEventDetails('case.brief.served', { caseFileId: FILE, briefId: ID, documentId: ID, parties: 2, electronic: 1 })).not.toThrow();
    expect(() => validateEventDetails('case.brief.served', { caseFileId: FILE, briefId: ID, documentId: ID, parties: 2, electronic: 1, text: 'نص' })).toThrow();
    expect(() => validateEventDetails('case.declared-ready', { caseFileId: FILE, documentId: ID, hearingId: ID, unservedBriefs: 1, envelopes: 3 })).not.toThrow();
    expect(() => validateEventDetails('case.declared-ready', { caseFileId: FILE, documentId: ID, hearingId: ID, unservedBriefs: 1, envelopes: 3, reason: 'سبب' })).toThrow();
    expect(() => validateEventDetails('case.brief.filed', { caseFileId: FILE, briefId: ID, partyId: PARTY, channel: 'ELECTRONIC', paragraphs: 2, documents: 1, textSha256: HASH })).not.toThrow();
    expect(() => validateEventDetails('case.counsel.appeared', { caseFileId: FILE, partyId: PARTY, representationId: ID, partyKey: 'ID_NUMBER', characters: 40, textSha256: HASH })).not.toThrow();
  });
});
