// The declarative table of stations 3 and 4, corrected before any of it is
// executed (Phase 3 plan, «تصحيح الجدول التصريحي للمحطتين 3 و4»): the
// president's deputy (decision 87, IR-52), the reasons and the basis of each
// procedure (IR-53), the clerk's signature on the summons and the rapporteur's
// order for another channel (decision 86, IR-50), a new hearing and new summons
// once in notification or preparation (IR-46), the bailiff's signed certificate
// (IR-47), the minutes and the exhaustion of art. 86 and the declared automatic
// exit from notification (IR-48), the hearing roll told to the prosecution
// (IR-51), and every effect declared (IR-10).
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  AUTOMATIC_TRANSITIONS,
  CASE_VIEW_HOLDERS,
  PROCEDURE_ACTIONS,
  authorize,
  automaticTransitionsAfter,
  holdsCaseAct,
  awaitedScope,
  awaitsHolder,
  envelopeEffectViolations,
  resolveLegalBasis,
  type CaseSnapshot,
  type EnvelopeSnapshot,
  type PartyFact,
  type ProcedureAction,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const COURT = '22222222-2222-4222-8222-222222222222';
const DEPUTY = '33333333-3333-4333-8333-333333333333';
const B = '11111111-1111-4111-8111-111111111111';
const J = '11111111-1111-4111-8111-111111111112';
const A = '11111111-1111-4111-8111-111111111113';

function snapshotWith(overrides: Partial<CaseSnapshot> & { b?: PartyFact[]; j?: PartyFact[] } = {}): CaseSnapshot {
  const { b = [], j = [], ...rest } = overrides;
  return {
    caseFileId: '77777777-7777-4777-8777-777777777777',
    kind: 'FIRST_INSTANCE',
    status: 'REGISTERED',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: null,
    expertUserId: null,
    facts: [],
    parties: [
      { partyId: A, side: 'PLAINTIFF', counselUserIds: [], litigantUserId: null, organizationId: null, facts: ['SERVED'] },
      { partyId: B, side: 'DEFENDANT', counselUserIds: [], litigantUserId: null, organizationId: null, facts: b },
      { partyId: J, side: 'GUARANTOR', counselUserIds: [], litigantUserId: null, organizationId: null, facts: j },
    ],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSigners: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
    ...rest,
  };
}

const judge = (userId: string): UserSubject => ({
  kind: 'user',
  userId,
  role: 'PANEL_MEMBER',
  roleAssignmentId: 'ra-deputy',
  courtId: COURT,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };
const action = (code: string) => {
  const found = PROCEDURE_ACTIONS.find((a) => a.code === code);
  if (!found) throw new Error(`no action ${code}`);
  return found;
};

describe('station 3: the president or his deputy by a dated delegation (decision 87, IR-52)', () => {
  it('lets a judge of the court whose delegation is in force assign, and nobody once it ended', () => {
    const inForce = { kind: 'case' as const, snapshot: snapshotWith({ presidentDeputyUserIds: [DEPUTY] }) };
    const ended = { kind: 'case' as const, snapshot: snapshotWith() };
    for (const code of ['case.rapporteur.confirm', 'case.rapporteur.assign-other']) {
      expect(authorize(judge(DEPUTY), code, inForce, CONTEXT).allowed, code).toBe(true);
      expect(authorize(judge(DEPUTY), code, ended, CONTEXT).allowed, code).toBe(false);
      expect(authorize({ ...judge(DEPUTY), courtId: 'another-court' }, code, inForce, CONTEXT).allowed, `${code}, another court`).toBe(false);
    }
    expect(CASE_VIEW_HOLDERS.some((h) => h.relations.includes('PRESIDENT_DEPUTY'))).toBe(true);
  });

  it('relates the deputy to a file only while it waits for its rapporteur: an assigned file, and «تغيير القاضي المقرر», are not his (owner\'s decision, review S-02, decision 114)', () => {
    const assigned = { kind: 'case' as const, snapshot: snapshotWith({ presidentDeputyUserIds: [DEPUTY], status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: 'judge-a' }) };
    expect(authorize(judge(DEPUTY), 'case.view', assigned, CONTEXT)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(judge(DEPUTY), 'case.rapporteur.change', assigned, CONTEXT).allowed).toBe(false);
    expect(action('case.rapporteur.change').holders.some((h) => h.relations.includes('PRESIDENT_DEPUTY'))).toBe(false);
    // A file registered whose rapporteur is assigned is not waiting either.
    const registeredAssigned = { kind: 'case' as const, snapshot: snapshotWith({ presidentDeputyUserIds: [DEPUTY], rapporteurUserId: 'judge-a' }) };
    expect(authorize(judge(DEPUTY), 'case.view', registeredAssigned, CONTEXT)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    const waiting = { kind: 'case' as const, snapshot: snapshotWith({ presidentDeputyUserIds: [DEPUTY] }) };
    expect(authorize(judge(DEPUTY), 'case.view', waiting, CONTEXT).allowed).toBe(true);
  });

  it('tells the judge assigned and the registry; a change, the former rapporteur too, never the parties (conception, lines 202 and 213)', () => {
    expect(action('case.rapporteur.confirm').notifies).toEqual(['RAPPORTEUR', 'REGISTRY']);
    expect(action('case.rapporteur.assign-other').notifies).toEqual(['RAPPORTEUR', 'REGISTRY']);
    expect(action('case.rapporteur.change').notifies).toEqual(['FORMER_RAPPORTEUR', 'RAPPORTEUR', 'REGISTRY']);
  });

  it('asks a reason to assign another judge than the rule proposes, and to change the rapporteur (IR-53)', () => {
    expect(action('case.rapporteur.assign-other').reasonRequired).toBe(true);
    expect(action('case.rapporteur.change').reasonRequired).toBe(true);
    expect(action('case.rapporteur.confirm').reasonRequired).toBe(false);
  });

  it('cites the article of each procedure: 101 in writing, 97 orally, 352 on appeal, with 628 (IR-53)', () => {
    for (const code of ['case.rapporteur.confirm', 'case.rapporteur.assign-other', 'case.rapporteur.change']) {
      const basis = (snapshot: CaseSnapshot) => resolveLegalBasis(ACTIONS[code]!, { kind: 'case', snapshot });
      expect(basis(snapshotWith())).toMatchObject({ kind: 'LAW', articles: [101, 628] });
      expect(basis(snapshotWith({ procedure: 'ORAL' }))).toMatchObject({ kind: 'LAW', articles: [97, 628] });
      expect(basis(snapshotWith({ kind: 'APPEAL' }))).toMatchObject({ kind: 'LAW', articles: [352, 628] });
    }
  });
});

describe('station 4: hearing, summons and service', () => {
  it('sets a new hearing and summons again once in notification or preparation (IR-46)', () => {
    // A ready file too, only when its hearing never sat (lot 5ب, س142; hearing-decisions.test.ts).
    expect(action('case.hearing.set').statuses).toEqual(['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'READY']);
    expect(action('case.hearing.set').sets).toEqual(['HEARING_SET']);
    expect(action('case.summons.reissue')).toMatchObject({ statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], signature: true, sets: ['ENVELOPES_READY'] });
    expect(action('case.summons.order')).toMatchObject({ nextStatus: 'IN_NOTIFICATION', sets: ['ENVELOPES_READY'] });
  });

  it('distributes no summons the clerk has not signed, and lets the rapporteur alone order another channel, signed and reasoned (decision 86, IR-50)', () => {
    expect(action('case.envelopes.dispatch')).toMatchObject({ signature: true, level: 'HUMAN_DECISION' });
    // The warning's envelopes are dispatched once ready, the file still «معين مقرره» (شطر 5أ, decision 127).
    expect(action('case.envelopes.dispatch').statuses[0]).toBe('RAPPORTEUR_ASSIGNED');
    expect(action('case.envelopes.dispatch').statuses).toEqual(expect.arrayContaining(['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION']));
    expect(action('case.service.order-channel')).toMatchObject({ signature: true, reasonRequired: true, articles: [83] });
    expect(action('case.service.order-channel').holders.flatMap((h) => h.relations)).toEqual(['RAPPORTEUR']);
  });

  it('files the certificate as its scan, signed, with no effect of its own; the rapporteur draws it, signed, in three outcomes (decision 142)', () => {
    expect(action('envelope.certificate.file')).toMatchObject({ signature: true, files: 'DELIVERY_CERTIFICATE', envelopeNext: 'DONE', setsParty: [], opens: [] });
    expect(action('envelope.certificate.file').notifies).toEqual(['DESIGNATOR', 'REGISTRY', 'RAPPORTEUR']);
    expect(action('case.certificate.record-paper')).toMatchObject({ signature: true, files: 'DELIVERY_CERTIFICATE', when: [{ fact: 'PAPER_CERTIFICATE_PENDING' }], setsParty: [], opens: [] });
    expect(action('case.certificate.record-paper').holders.map((holder) => holder.roles)).toEqual([['CLERK_NOTIFICATION']]);
    expect(action('case.certificate.record-paper').statuses).toContain('RAPPORTEUR_ASSIGNED');
    expect(PROCEDURE_ACTIONS.filter((a) => a.code.startsWith('envelope.certificate.') || a.code.startsWith('case.certificate.')).map((a) => a.code).sort()).toEqual(
      ['case.certificate.assess.failed', 'case.certificate.assess.refused', 'case.certificate.assess.served', 'case.certificate.record-paper', 'envelope.certificate.file'],
    );
    for (const outcome of ['served', 'refused', 'failed'] as const) {
      const assess = action(`case.certificate.assess.${outcome}`);
      expect(assess, outcome).toMatchObject({ signature: true, when: [{ fact: 'CERTIFICATE_TO_ASSESS' }], level: 'HUMAN_DECISION' });
      expect(assess.holders.flatMap((h) => h.relations), outcome).toEqual(['RAPPORTEUR']);
    }
    expect(action('case.certificate.assess.served').setsParty).toEqual(['SERVED']);
    expect(action('case.certificate.assess.refused').opens).toEqual(['DEEMED_SERVICE_AFTER_REFUSAL']);
    expect(action('case.certificate.assess.failed')).toMatchObject({ setsParty: ['SERVICE_FAILED'], articles: [85, 86] });
  });

  it('lets the plaintiff or his lawyer designate the bailiff, never the notification office (art. 87, decision 101)', () => {
    const designate = action('case.bailiff.designate');
    expect(designate).toMatchObject({ articles: [87], awaited: true, clears: ['BAILIFF_TO_DESIGNATE'] });
    expect(designate.when).toEqual(expect.arrayContaining([{ fact: 'BAILIFF_TO_DESIGNATE' }, { clientParty: { sides: ['PLAINTIFF'] } }]));
    expect(designate.holders.flatMap((h) => h.roles).sort()).toEqual(['LAWYER', 'LITIGANT']);
    expect(action('case.envelopes.dispatch').holders.flatMap((h) => h.roles)).toEqual(['CLERK_NOTIFICATION']);
  });

  it('has the bailiff accept or decline an envelope before he starts (conception, line 297; decision 101)', () => {
    for (const code of ['envelope.accept', 'envelope.decline']) expect(action(code), code).toMatchObject({ resource: 'envelope', articles: [87, 634] });
    expect(action('envelope.accept').envelopeWhen).toEqual([{ envelopeStatus: 'DISPATCHED' }, { notEnvelopeFact: 'ACCEPTED' }]);
    // Declining sends the envelope back to whoever designated the bailiff for service (art. 87); enforcement is Phase 7's.
    expect(action('envelope.decline').envelopeWhen).toEqual([{ purpose: 'SERVICE' }, { envelopeStatus: 'DISPATCHED' }, { notEnvelopeFact: 'ACCEPTED' }]);
    expect(action('envelope.start').envelopeWhen).toEqual([{ envelopeStatus: 'DISPATCHED' }, { envelopeFact: 'ACCEPTED' }]);
  });

  it('looks the address up on art. 86 and 610, once per party (IR-53)', () => {
    expect(action('case.address.lookup')).toMatchObject({ articles: [86, 610], setsParty: ['ADDRESS_LOOKED_UP'] });
  });

  it('has the clerk sign the minutes of art. 86, and the rapporteur establish that service is exhausted (IR-48)', () => {
    expect(action('case.service.failure-minutes')).toMatchObject({ signature: true, files: 'SERVICE_MINUTES', setsParty: ['SERVICE_MINUTED'], articles: [86] });
    expect(action('case.service.failure-minutes').holders.flatMap((h) => h.roles)).toEqual(['CLERK_NOTIFICATION']);
    expect(action('case.service.exhausted')).toMatchObject({ signature: true, setsParty: ['SERVICE_EXHAUSTED'], articles: [86] });
  });

  it('asks no reason without a signature: a reason is written in a signed order', () => {
    for (const a of PROCEDURE_ACTIONS.filter((x) => x.reasonRequired)) expect(a.signature, a.code).toBe(true);
  });
});

describe('the three levels of the conception (decision 95)', () => {
  it('gives every act one of the three levels', () => {
    for (const a of PROCEDURE_ACTIONS) expect(['HUMAN_DECISION', 'SCRIPT', 'AI_ASSIST'], a.code).toContain(a.level);
    for (const t of AUTOMATIC_TRANSITIONS) expect(t.level, t.code).toBe('SCRIPT');
  });

  it('gives an AI proposal no procedural effect: no state, time limit, fact, notice or document before a person confirms it', () => {
    for (const a of PROCEDURE_ACTIONS.filter((x) => x.level === 'AI_ASSIST')) {
      expect(a, a.code).toMatchObject({ nextStatus: null, opens: [], meets: [], closes: [], sets: [], setsParty: [], clears: [], notifies: [], files: null, signature: false });
    }
  });
});

describe('the automatic transitions, declared in the table (IR-48, IR-51)', () => {
  it('moves the file to preparation once every defendant and guarantor is served, deemed served, or exhausted', () => {
    const after = (b: PartyFact[], j: PartyFact[]) =>
      automaticTransitionsAfter('case.certificate.assess.served', snapshotWith({ status: 'IN_NOTIFICATION', b, j }), NOW).map((t) => t.code);
    expect(after(['SERVED'], ['SERVED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['DEEMED_SERVED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_EXHAUSTED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['SERVICE_FAILED'])).toEqual([]);
    expect(after(['SERVED'], [])).toEqual([]);
    const complete = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.service.complete');
    expect(complete).toMatchObject({ statuses: ['IN_NOTIFICATION'], nextStatus: 'IN_PREPARATION', level: 'SCRIPT' });
    // Only in notification: a file already in preparation stays there.
    expect(automaticTransitionsAfter('case.certificate.assess.served', snapshotWith({ status: 'IN_PREPARATION', b: ['SERVED'], j: ['SERVED'] }), NOW)).toEqual([]);
  });

  it('follows only the acts that may complete service', () => {
    const complete = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.service.complete');
    expect([...(complete?.after ?? [])].sort()).toEqual(['auto.service.deemed', 'case.certificate.assess.served', 'case.envelopes.dispatch', 'case.service.exhausted'].sort());
    // An act of the table, or the transition of the tenth day the worker applies (lot 6ج).
    for (const code of complete?.after ?? []) expect(PROCEDURE_ACTIONS.some((a) => a.code === code) || AUTOMATIC_TRANSITIONS.some((t) => t.code === code), code).toBe(true);
  });

  it('updates the hearing roll and tells the prosecution of the court each time a hearing is set (art. 90)', () => {
    const roll = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.hearing.roll');
    // The roll is the hearing's, not a document of one file (lot 4هـ, plan decision 4): it records a new
    // version of the roll of each hearing the act changed, and files nothing in the file.
    // «اعتبار القضية جاهزة» sets the hearing the case is listed in too (art. 106; lot 4ج).
    expect(roll).toMatchObject({ after: ['case.hearing.set', 'case.declare-ready', 'case.hearing.adjourn', 'case.hearing.reserve', 'case.hearing.reopen'], articles: [90], notifies: ['PROSECUTION_OF_COURT'], records: ['HEARING_ROLL'], files: null, nextStatus: null });
    expect(AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.service.complete')?.records).toEqual([]);
    expect(automaticTransitionsAfter('case.hearing.set', snapshotWith({ status: 'IN_NOTIFICATION' }), NOW).map((t) => t.code)).toEqual(['auto.hearing.roll']);
  });

  it('asks the platform time: a deadline is never read at an assumed instant (review R6)', () => {
    // @ts-expect-error the instant is required
    expect(() => automaticTransitionsAfter('case.hearing.set', snapshotWith({ status: 'IN_NOTIFICATION' }))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// What the independent review of the corrected table found (review R1, R3, R4),
// written before the fix.

const RAPPORTEUR = '44444444-4444-4444-8444-444444444444';
const CLERK = '55555555-5555-4555-8555-555555555555';
const BAILIFF = '66666666-6666-4666-8666-666666666666';
const staffOf = (userId: string, role: UserSubject['role']): UserSubject => ({ ...judge(userId), role, roleAssignmentId: `ra-${role}` });
const rapporteurJudge = staffOf(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const notificationClerk = staffOf(CLERK, 'CLERK_NOTIFICATION');
const bailiffSubject: UserSubject = { ...judge(BAILIFF), role: 'BAILIFF', roleAssignmentId: 'ra-bailiff', courtId: COURT };
const onCase = (snapshot: CaseSnapshot) => ({ kind: 'case' as const, snapshot });

/** The snapshot after an act, built from its declaration alone: its next status, the facts it sets and ends, and the party facts it sets for one party. */
function afterAct(code: string, before: CaseSnapshot, partyId: string | null = null): CaseSnapshot {
  const a = action(code);
  return {
    ...before,
    status: a.nextStatus ?? before.status,
    facts: [...new Set([...before.facts.filter((f) => !a.clears.includes(f)), ...a.sets])],
    parties: before.parties.map((p) => (p.partyId === partyId ? { ...p, facts: [...new Set([...p.facts, ...a.setsParty])] } : p)),
  };
}

describe('impossible service leads, from declared effects alone, to the look-up, the minutes, exhaustion and the exit (review R1)', () => {
  it('asks no file fact that no act sets: the guarantor the bailiff could not serve is enough to look his address up', () => {
    const notified = snapshotWith({ status: 'IN_NOTIFICATION', rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', 'HEARING_SET'], b: ['SERVED'] });
    const failed = afterAct('case.certificate.assess.failed', notified, J);
    expect(authorize(rapporteurJudge, 'case.address.lookup', onCase(failed), CONTEXT).allowed).toBe(true);
    const lookedUp = afterAct('case.address.lookup', failed, J);
    expect(authorize(rapporteurJudge, 'case.address.lookup', onCase(lookedUp), CONTEXT).allowed, 'once per party').toBe(false);
    expect(authorize(notificationClerk, 'case.service.failure-minutes', onCase(lookedUp), CONTEXT).allowed).toBe(true);
    const minuted = afterAct('case.service.failure-minutes', lookedUp, J);
    expect(authorize(rapporteurJudge, 'case.service.exhausted', onCase(minuted), CONTEXT).allowed).toBe(true);
    const exhausted = afterAct('case.service.exhausted', minuted, J);
    expect(automaticTransitionsAfter('case.service.exhausted', exhausted, NOW).map((t) => t.code)).toEqual(['auto.service.complete']);
  });

  it('establishes exhaustion only after the minutes of the procedures (art. 86, paras 3 and 4)', () => {
    const lookedUp = snapshotWith({ status: 'IN_NOTIFICATION', rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', 'HEARING_SET'], b: ['SERVED'], j: ['SERVICE_FAILED', 'ADDRESS_LOOKED_UP'] });
    expect(authorize(rapporteurJudge, 'case.service.exhausted', onCase(lookedUp), CONTEXT).allowed).toBe(false);
    expect(authorize(rapporteurJudge, 'case.service.exhausted', onCase(afterAct('case.service.failure-minutes', lookedUp, J)), CONTEXT).allowed).toBe(true);
  });

  it('looks up no address for a party served or deemed served since, nor for one whose service was exhausted', () => {
    for (const later of ['SERVED', 'DEEMED_SERVED', 'SERVICE_EXHAUSTED'] as const) {
      const snapshot = snapshotWith({ status: 'IN_NOTIFICATION', rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', 'HEARING_SET'], b: ['SERVED'], j: ['SERVICE_FAILED', later] });
      expect(authorize(rapporteurJudge, 'case.address.lookup', onCase(snapshot), CONTEXT).allowed, later).toBe(false);
    }
  });

  it('writes no minutes and establishes no exhaustion while a summons of the party is pending, a refusal awaiting its tenth day included (review of lot 6ج, R6C-3)', () => {
    const at = (j: PartyFact[]) => onCase(snapshotWith({ status: 'IN_NOTIFICATION', rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', 'HEARING_SET'], b: ['SERVED'], j }));
    expect(authorize(notificationClerk, 'case.service.failure-minutes', at(['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_PENDING']), CONTEXT).allowed).toBe(false);
    expect(authorize(rapporteurJudge, 'case.service.exhausted', at(['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED', 'SERVICE_PENDING']), CONTEXT).allowed).toBe(false);
    expect(authorize(rapporteurJudge, 'case.service.exhausted', at(['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED']), CONTEXT).allowed).toBe(true);
  });

  it('shows a procedure under way to its holders on the file, whatever its step, and grants nothing by it (review of lot 6ج)', () => {
    const lookedUp = snapshotWith({ status: 'IN_NOTIFICATION', rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', 'HEARING_SET'], b: ['SERVED'], j: ['SERVICE_FAILED', 'ADDRESS_LOOKED_UP'] });
    expect(holdsCaseAct(rapporteurJudge, lookedUp, 'case.address.lookup')).toBe(true);
    expect(authorize(rapporteurJudge, 'case.address.lookup', onCase(lookedUp), CONTEXT).allowed).toBe(false);
    expect(holdsCaseAct(notificationClerk, lookedUp, 'case.service.failure-minutes')).toBe(true);
    expect(holdsCaseAct(notificationClerk, lookedUp, 'case.address.lookup')).toBe(false);
    expect(holdsCaseAct(staffOf('77777777-7777-4777-8777-777777777777', 'JUDGE_RAPPORTEUR'), lookedUp, 'case.address.lookup'), 'another rapporteur').toBe(false);
    expect(holdsCaseAct({ ...notificationClerk, courtId: 'another-court' }, lookedUp, 'case.service.failure-minutes'), 'a clerk of another court').toBe(false);
    expect(holdsCaseAct(rapporteurJudge, lookedUp, 'case.view'), 'an access, not an act').toBe(false);
  });

  it('reads the ground of impossible service on the party, not on the file', () => {
    const conditions = JSON.stringify(action('case.address.lookup').when);
    expect(conditions).not.toContain('SERVICE_FAILED_ADDRESS');
  });
});

describe('«تعيين الجلسة» awaits the rapporteur only before the first hearing, and stays available after (review R3)', () => {
  const at = (status: CaseSnapshot['status'], facts: CaseSnapshot['facts']) =>
    onCase(snapshotWith({ status, rapporteurUserId: RAPPORTEUR, facts: ['REGISTRATION_STAMPED', ...facts] }));
  const hearing = action('case.hearing.set');

  it('awaits him while no hearing is set', () => {
    expect(awaitsHolder(hearing, at('RAPPORTEUR_ASSIGNED', []), NOW, rapporteurJudge)).toBe(true);
  });

  it('does not await him once a hearing is set, though he may still set a new one (IR-46)', () => {
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'] as const) {
      const resource = at(status, ['HEARING_SET']);
      expect(authorize(rapporteurJudge, 'case.hearing.set', resource, CONTEXT).allowed, status).toBe(true);
      expect(awaitsHolder(hearing, resource, NOW, rapporteurJudge), status).toBe(false);
    }
  });

  it('selects in «ينتظر إجراء مني» only the files where no hearing is set, or whose hearing never sat', () => {
    const scope = awaitedScope(rapporteurJudge);
    // The branch of «تعيين الجلسة» carries the condition; no branch awaits the rapporteur on every file in notification.
    expect(scope.some((b) => b.statuses?.includes('RAPPORTEUR_ASSIGNED') && b.when.some((c) => JSON.stringify(c) === JSON.stringify({ anyOf: [{ notFact: 'HEARING_SET' }, { fact: 'HEARING_MISSED' }] })))).toBe(true);
    expect(scope.filter((b) => b.statuses?.includes('IN_NOTIFICATION') && b.when.length === 0)).toEqual([]);
  });

  it('awaits an act with no further condition as before', () => {
    expect(awaitsHolder(action('case.summons.order'), at('RAPPORTEUR_ASSIGNED', ['HEARING_SET']), NOW, rapporteurJudge)).toBe(true);
    expect(awaitsHolder(action('case.order.cure-defects'), at('RAPPORTEUR_ASSIGNED', []), NOW, rapporteurJudge)).toBe(false);
  });
});

describe('the bailiff accepts or declines an envelope with a declared effect (review R4, decision 101)', () => {
  const envelope = (overrides: Partial<EnvelopeSnapshot> = {}): EnvelopeSnapshot => ({
    envelopeId: '88888888-8888-4888-8888-888888888888',
    caseFileId: '77777777-7777-4777-8777-777777777777',
    courtId: COURT,
    purpose: 'SERVICE',
    agentUserId: BAILIFF,
    status: 'DISPATCHED',
    facts: [],
    deadlines: [],
    ...overrides,
  });
  /** The envelope after an act, built from its declaration alone. */
  const afterEnvelope = (a: ProcedureAction, before: EnvelopeSnapshot): EnvelopeSnapshot => ({
    ...before,
    status: a.envelopeNext ?? before.status,
    facts: [...new Set([...before.facts, ...a.setsEnvelope])],
    agentUserId: a.releasesAgent ? null : before.agentUserId,
  });
  const may = (code: string, e: EnvelopeSnapshot) => authorize(bailiffSubject, code, { kind: 'envelope', snapshot: e }, CONTEXT).allowed;

  it('declares what each answer does to the envelope and to the file', () => {
    expect(action('envelope.accept')).toMatchObject({ setsEnvelope: ['ACCEPTED'], envelopeNext: null, releasesAgent: false, sets: [] });
    // The clerk signed the summons once (art. 84, decision 104): a declined envelope stays dispatched, without its bailiff.
    expect(action('envelope.decline')).toMatchObject({ setsEnvelope: [], envelopeNext: null, releasesAgent: true, sets: ['BAILIFF_TO_DESIGNATE'] });
    expect(action('envelope.start')).toMatchObject({ envelopeNext: 'IN_PROGRESS', releasesAgent: false });
    expect(action('envelope.certificate.file')).toMatchObject({ envelopeNext: 'DONE', releasesAgent: false });
  });

  it('lets an accepted envelope be started, and never declined after', () => {
    const accepted = afterEnvelope(action('envelope.accept'), envelope());
    expect(may('envelope.decline', accepted)).toBe(false);
    expect(may('envelope.accept', accepted)).toBe(false);
    expect(may('envelope.start', accepted)).toBe(true);
    const started = afterEnvelope(action('envelope.start'), accepted);
    expect(may('envelope.certificate.file', started)).toBe(true);
  });

  it('sends a declined envelope back without its bailiff, who can neither accept it nor decline it again, and asks no new signature', () => {
    const declined = afterEnvelope(action('envelope.decline'), envelope());
    expect(declined).toMatchObject({ status: 'DISPATCHED', agentUserId: null });
    for (const code of ['envelope.accept', 'envelope.decline', 'envelope.start']) expect(may(code, declined), code).toBe(false);
  });

  it('checks the envelope after the act against the declaration', () => {
    const before = envelope();
    expect(envelopeEffectViolations(action('envelope.accept'), before, afterEnvelope(action('envelope.accept'), before))).toEqual([]);
    expect(envelopeEffectViolations(action('envelope.accept'), before, before)).toEqual([{ kind: 'ENVELOPE_FACT', fact: 'ACCEPTED' }]);
    expect(envelopeEffectViolations(action('envelope.decline'), before, before)).toEqual([{ kind: 'AGENT', expected: null, actual: BAILIFF }]);
    expect(envelopeEffectViolations(action('envelope.decline'), before, { ...before, status: 'READY', agentUserId: null })).toEqual([{ kind: 'ENVELOPE_STATUS', expected: 'DISPATCHED', actual: 'READY' }]);
    expect(envelopeEffectViolations(action('envelope.start'), before, before)).toEqual([{ kind: 'ENVELOPE_STATUS', expected: 'IN_PROGRESS', actual: 'DISPATCHED' }]);
    expect(envelopeEffectViolations(action('envelope.accept'), before, { ...before, facts: ['ACCEPTED'], agentUserId: null })).toEqual([{ kind: 'AGENT', expected: BAILIFF, actual: null }]);
  });

  it('lets the bailiff accept an enforcement envelope and start it, and not decline it before Phase 7 says to whom it goes back', () => {
    const enforcement = envelope({ purpose: 'ENFORCEMENT' });
    expect(may('envelope.accept', enforcement)).toBe(true);
    expect(may('envelope.decline', enforcement)).toBe(false);
    expect(may('envelope.start', afterEnvelope(action('envelope.accept'), enforcement))).toBe(true);
  });

  it('gives a file act no envelope effect', () => {
    for (const a of PROCEDURE_ACTIONS.filter((x) => x.resource !== 'envelope')) {
      expect(a, a.code).toMatchObject({ envelopeNext: null, setsEnvelope: [], releasesAgent: false });
    }
  });
});

describe('who each act of station 4 informs, as its confirmation window says (review R4)', () => {
  it('declares the recipients of every act whose window names some', () => {
    expect(action('envelope.accept').notifies).toEqual(['DESIGNATOR', 'NOTIFICATION_OFFICE']);
    expect(action('envelope.decline').notifies).toEqual(['DESIGNATOR', 'NOTIFICATION_OFFICE', 'RAPPORTEUR']);
    expect(action('envelope.start').notifies).toEqual([]);
    expect(action('envelope.certificate.file').notifies).toEqual(['DESIGNATOR', 'REGISTRY', 'RAPPORTEUR']);
    expect(action('case.bailiff.designate').notifies).toEqual(['DESIGNATED_BAILIFF', 'NOTIFICATION_OFFICE']);
    expect(action('case.address.lookup').notifies).toEqual(['REGISTRY']);
    expect(action('case.service.failure-minutes').notifies).toEqual(['RAPPORTEUR']);
    expect(action('case.service.exhausted').notifies).toEqual(['REGISTRY', 'COUNSEL']);
  });
});

describe('the limit of a warning to cure (art. 77), from its service (Phase 3, lot 4a)', () => {
  // «ينذر ... داخل أجل يحدده»: the limit the judge fixes runs from the service of the warning, which
  // happens after the act (lots 5 and 6): the act cannot open it, its service does.
  it('is not opened by «إنذار بتدارك البيانات» itself, which declares it opened by the service of its envelope', () => {
    const cure = action('case.order.cure-defects');
    expect(cure.opens).toEqual([]);
    expect(cure.opensOnService).toEqual(['CURE_DEFECTS']);
  });

  it('is declared opened by service only where the act leaves an envelope to serve, and no act both opens a limit and leaves it to service', () => {
    for (const a of PROCEDURE_ACTIONS) {
      for (const code of a.opensOnService) expect(a.opens, a.code).not.toContain(code);
    }
    // The summons too, from lot 5د: the time to appear runs from the service of each summons (arts. 88 and 89).
    expect(PROCEDURE_ACTIONS.filter((a) => a.opensOnService.length > 0).map((a) => a.code)).toEqual(['case.order.cure-defects', 'case.summons.order', 'case.summons.reissue', 'case.order.reply-deadline', 'case.order.produce-document', 'case.order.produce-original', 'case.order.complete-fee', 'case.preparation-order.serve-again', 'case.investigation.order', 'case.expert.replace', 'case.investigation.serve-again', 'case.expert.fix-fees', 'case.hearing.adjourn']);
    // Lot 4د: the order granting time to reply (F4-09) and the order of a measure (art. 119) are served by art. 83 too;
    // lot 4و: the order that replaces its expert, the same served again, and the one that fixes his fees (arts. 125, 86 and 196).
    for (const code of ['case.summons.order', 'case.summons.reissue']) {
      expect(action(code).opensOnService, code).toEqual(['APPEARANCE_IN_DISTRICT', 'APPEARANCE_IN_KINGDOM', 'APPEARANCE_ABROAD']);
    }
  });
});
