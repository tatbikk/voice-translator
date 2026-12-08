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
  resolveLegalBasis,
  type CaseSnapshot,
  type PartyFact,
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
    minutesNextSignerUserIds: [],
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
    expect(action('case.hearing.set').statuses).toEqual(['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION']);
    expect(action('case.hearing.set').sets).toEqual(['HEARING_SET']);
    expect(action('case.summons.reissue')).toMatchObject({ statuses: ['IN_NOTIFICATION', 'IN_PREPARATION'], signature: true, sets: ['ENVELOPES_READY'] });
    expect(action('case.summons.order')).toMatchObject({ nextStatus: 'IN_NOTIFICATION', sets: ['ENVELOPES_READY'] });
  });

  it('distributes no summons the clerk has not signed, and lets the rapporteur alone order another channel, signed and reasoned (decision 86, IR-50)', () => {
    expect(action('case.envelopes.dispatch')).toMatchObject({ signature: true, level: 'HUMAN_DECISION' });
    expect(action('case.service.order-channel')).toMatchObject({ signature: true, reasonRequired: true, articles: [83] });
    expect(action('case.service.order-channel').holders.flatMap((h) => h.relations)).toEqual(['RAPPORTEUR']);
  });

  it('gives no effect to a certificate the bailiff did not sign, and files it (IR-47); three outcomes, one for impossible service whatever its ground (decision 105)', () => {
    for (const outcome of ['served', 'refused', 'failed']) {
      expect(action(`envelope.certificate.${outcome}`), outcome).toMatchObject({ signature: true, files: 'DELIVERY_CERTIFICATE' });
    }
    expect(PROCEDURE_ACTIONS.filter((a) => a.code.startsWith('envelope.certificate.')).map((a) => a.code).sort()).toEqual(
      ['envelope.certificate.failed', 'envelope.certificate.refused', 'envelope.certificate.served'],
    );
    expect(action('case.certificate.record-paper').files).toBe('DELIVERY_CERTIFICATE');
    expect(action('envelope.certificate.served').setsParty).toEqual(['SERVED']);
    expect(action('envelope.certificate.refused').opens).toEqual(['DEEMED_SERVICE_AFTER_REFUSAL']);
    expect(action('envelope.certificate.failed')).toMatchObject({ setsParty: ['SERVICE_FAILED'], articles: [85, 86] });
  });

  it('lets the plaintiff or his lawyer designate the bailiff, never the notification office (art. 87, decision 101)', () => {
    const designate = action('case.bailiff.designate');
    expect(designate).toMatchObject({ articles: [87], awaited: true, clears: ['BAILIFF_TO_DESIGNATE'] });
    expect(designate.when).toEqual(expect.arrayContaining([{ fact: 'BAILIFF_TO_DESIGNATE' }, { clientParty: { sides: ['PLAINTIFF'] } }]));
    expect(designate.holders.flatMap((h) => h.roles).sort()).toEqual(['LAWYER', 'LITIGANT']);
    expect(action('case.envelopes.dispatch').holders.flatMap((h) => h.roles)).toEqual(['CLERK_NOTIFICATION']);
  });

  it('has the bailiff accept or decline an envelope before he starts (conception, line 297; decision 101)', () => {
    for (const code of ['envelope.accept', 'envelope.decline']) {
      expect(action(code), code).toMatchObject({ resource: 'envelope', articles: [87, 634] });
      expect(action(code).envelopeWhen, code).toEqual([{ envelopeStatus: 'DISPATCHED' }, { notEnvelopeFact: 'ACCEPTED' }]);
    }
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
      automaticTransitionsAfter('envelope.certificate.served', snapshotWith({ status: 'IN_NOTIFICATION', b, j })).map((t) => t.code);
    expect(after(['SERVED'], ['SERVED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['DEEMED_SERVED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_EXHAUSTED'])).toEqual(['auto.service.complete']);
    expect(after(['SERVED'], ['SERVICE_FAILED'])).toEqual([]);
    expect(after(['SERVED'], [])).toEqual([]);
    const complete = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.service.complete');
    expect(complete).toMatchObject({ statuses: ['IN_NOTIFICATION'], nextStatus: 'IN_PREPARATION', level: 'SCRIPT' });
    // Only in notification: a file already in preparation stays there.
    expect(automaticTransitionsAfter('envelope.certificate.served', snapshotWith({ status: 'IN_PREPARATION', b: ['SERVED'], j: ['SERVED'] }))).toEqual([]);
  });

  it('follows only the acts that may complete service', () => {
    const complete = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.service.complete');
    expect([...(complete?.after ?? [])].sort()).toEqual(['case.certificate.record-paper', 'case.envelopes.dispatch', 'case.service.exhausted', 'envelope.certificate.served'].sort());
    for (const code of complete?.after ?? []) expect(PROCEDURE_ACTIONS.some((a) => a.code === code), code).toBe(true);
  });

  it('updates the hearing roll and tells the prosecution of the court each time a hearing is set (art. 90)', () => {
    const roll = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.hearing.roll');
    expect(roll).toMatchObject({ after: ['case.hearing.set'], articles: [90], notifies: ['PROSECUTION_OF_COURT'], files: 'HEARING_ROLL', nextStatus: null });
    expect(automaticTransitionsAfter('case.hearing.set', snapshotWith({ status: 'IN_NOTIFICATION' })).map((t) => t.code)).toEqual(['auto.hearing.roll']);
  });
});
