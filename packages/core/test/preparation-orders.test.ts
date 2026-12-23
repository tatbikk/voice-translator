// Phase 4, lot 4ح, written before the code: the orders of the preparation (docs/phases/phase-4.md, «الشطر 4ح»; arts. 105, 122,
// 619 and 631; س114, س115, س116): a document held by a party or by another, the original of a document filed electronically,
// a court fee to complete.
//   - A request for a document is known to the court and to the party that made it alone, until it is ordered.
//   - Each order is the rapporteur's, signed; its limit runs from its service, never from the order.
//   - Only the party an order is addressed to answers it; the registry and the cashier record what came at the counter.
//   - Meeting one order leaves the limit of another running.
import { describe, expect, it } from 'vitest';
import {
  authorize,
  DEADLINE_CODES,
  effectViolations,
  PROCEDURE_ACTIONS,
  preparationOrderVisible,
  productionRequestVisible,
  SERVICE_ENVELOPE_PURPOSES,
  type CaseFact,
  type CaseSnapshot,
  type CaseStatus,
  type PartyFact,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-23T09:00:00Z');
const COURT = '10000000-0000-4000-8000-000000000002';
const OTHER_COURT = '10000000-0000-4000-8000-000000000003';
const PLAINTIFF = '20000000-0000-4000-8000-000000000001';
const DEFENDANT = '20000000-0000-4000-8000-000000000002';
const PLAINTIFF_LAWYER = '30000000-0000-4000-8000-000000000001';
const DEFENSE_LAWYER = '30000000-0000-4000-8000-000000000002';
const RAPPORTEUR = '30000000-0000-4000-8000-000000000003';
const ORDER = '60000000-0000-4000-8000-000000000001';
const OTHER_ORDER = '60000000-0000-4000-8000-000000000002';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };

const snapshot = (facts: CaseFact[] = [], shape: { status?: CaseStatus; defendant?: PartyFact[]; deadlines?: CaseSnapshot['deadlines'] } = {}): CaseSnapshot => ({
  caseFileId: '10000000-0000-4000-8000-000000000001',
  kind: 'FIRST_INSTANCE',
  status: shape.status ?? 'IN_PREPARATION',
  courtId: COURT,
  panelId: null,
  administrativeCourt: false,
  rapporteurUserId: RAPPORTEUR,
  expertUserId: null,
  facts,
  parties: [
    { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [PLAINTIFF_LAWYER], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [DEFENSE_LAWYER], litigantUserId: null, organizationId: null, facts: shape.defendant ?? [] },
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
const user = (userId: string, role: RoleCode, courtId: string | null = role === 'LAWYER' ? null : COURT): UserSubject => ({
  kind: 'user', userId, role, roleAssignmentId: userId, courtId, panelId: null, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED',
});
const rapporteur = user(RAPPORTEUR, 'JUDGE_RAPPORTEUR');
const plaintiffCounsel = user(PLAINTIFF_LAWYER, 'LAWYER');
const defenseCounsel = user(DEFENSE_LAWYER, 'LAWYER');
const clerk = user('30000000-0000-4000-8000-000000000006', 'CLERK_REGISTRATION');
const clerkElsewhere = user('30000000-0000-4000-8000-000000000008', 'CLERK_REGISTRATION', OTHER_COURT);
const cashier = user('30000000-0000-4000-8000-000000000007', 'CLERK_CASHIER');
const prosecutor = user('30000000-0000-4000-8000-000000000009', 'PUBLIC_PROSECUTOR');
const can = (subject: UserSubject, code: string, s: CaseSnapshot) => authorize(subject, code, { kind: 'case', snapshot: s }, CONTEXT).allowed;
const declared = (code: string) => PROCEDURE_ACTIONS.find((a) => a.code === code);

describe('lot 4ح: a document held by a party or by another (art. 122)', () => {
  it('is asked for by a party, ordered or refused by the rapporteur alone, signed, in preparation', () => {
    expect(can(plaintiffCounsel, 'case.production.request', snapshot())).toBe(true);
    for (const other of [rapporteur, clerk, user('30000000-0000-4000-8000-0000000000aa', 'LAWYER')]) expect(can(other, 'case.production.request', snapshot())).toBe(false);
    for (const code of ['case.order.produce-document', 'case.production.refuse']) {
      expect(can(rapporteur, code, snapshot(['PRODUCTION_REQUESTED'])), code).toBe(true);
      for (const other of [plaintiffCounsel, defenseCounsel, clerk]) expect(can(other, code, snapshot(['PRODUCTION_REQUESTED'])), code).toBe(false);
      // Once ready, a request may still be refused, never granted (review R4H-5).
      expect(can(rapporteur, code, snapshot(['PRODUCTION_REQUESTED'], { status: 'READY' })), code).toBe(code === 'case.production.refuse');
      for (const status of ['IN_NOTIFICATION', 'IN_DELIBERATION'] as const) expect(can(rapporteur, code, snapshot(['PRODUCTION_REQUESTED'], { status })), `${code} ${status}`).toBe(false);
      expect(declared(code)?.signature, code).toBe(true);
    }
    // Of his own motion he orders a party to produce a document (art. 105); there is nothing to refuse without a request.
    expect(can(rapporteur, 'case.order.produce-document', snapshot())).toBe(true);
    expect(can(rapporteur, 'case.production.refuse', snapshot())).toBe(false);
    expect(declared('case.production.refuse')?.reasonRequired).toBe(true);
    // No form beyond writing is asked of the request.
    expect(declared('case.production.request')?.signature).toBe(false);
  });

  it('is answered by the party ordered alone, and recorded at the counter by the registry of the court', () => {
    const ordered = snapshot(['PRODUCTION_AWAITED'], { defendant: ['PRODUCTION_ORDERED', 'PRODUCTION_TO_ANSWER'] });
    for (const code of ['case.production.file', 'case.production.impediment']) {
      expect(can(defenseCounsel, code, ordered), code).toBe(true);
      for (const other of [plaintiffCounsel, rapporteur, clerk]) expect(can(other, code, ordered), code).toBe(false);
      expect(can(defenseCounsel, code, snapshot()), code).toBe(false);
    }
    // An impediment stated once; the document may still be produced after it.
    const stated = snapshot(['PRODUCTION_AWAITED'], { defendant: ['PRODUCTION_ORDERED'] });
    expect(can(defenseCounsel, 'case.production.impediment', stated)).toBe(false);
    expect(can(defenseCounsel, 'case.production.file', stated)).toBe(true);
    expect(can(clerk, 'case.production.record-paper', ordered)).toBe(true);
    expect(can(clerk, 'case.production.record-paper', snapshot())).toBe(false);
    for (const other of [clerkElsewhere, rapporteur, defenseCounsel, cashier]) expect(can(other, 'case.production.record-paper', ordered)).toBe(false);
  });

  it('runs against another than the parties only from the service the rapporteur records', () => {
    const code = 'case.production.record-third-service';
    expect(can(rapporteur, code, snapshot(['PRODUCTION_AWAITED']))).toBe(false);
    expect(can(rapporteur, code, snapshot(['PRODUCTION_AWAITED', 'THIRD_PARTY_TO_SERVE']))).toBe(true);
    expect(can(clerk, code, snapshot(['PRODUCTION_AWAITED', 'THIRD_PARTY_TO_SERVE']))).toBe(false);
    expect(declared(code)?.opens).toEqual(['DOCUMENT_PRODUCTION']);
    expect(declared('case.order.produce-document')?.opens).toEqual([]);
  });

  it('keeps a request from everyone but the court and the party that made it, and an order to its party and its asker', () => {
    const s = snapshot(['PRODUCTION_REQUESTED', 'REFERRED_TO_PROSECUTION']);
    expect(productionRequestVisible(rapporteur, s, PLAINTIFF)).toBe(true);
    expect(productionRequestVisible(plaintiffCounsel, s, PLAINTIFF)).toBe(true);
    for (const other of [defenseCounsel, prosecutor, clerkElsewhere]) expect(productionRequestVisible(other, s, PLAINTIFF)).toBe(false);
    const order = { partyId: DEFENDANT, requesterPartyId: PLAINTIFF };
    for (const reader of [rapporteur, clerk, plaintiffCounsel, defenseCounsel]) expect(preparationOrderVisible(reader, s, order)).toBe(true);
    for (const other of [prosecutor, clerkElsewhere]) expect(preparationOrderVisible(other, s, order)).toBe(false);
    expect(preparationOrderVisible(plaintiffCounsel, s, { partyId: DEFENDANT, requesterPartyId: null })).toBe(false);
  });
});

describe('lot 4ح: the original of a document (art. 631), and a fee to complete (art. 619)', () => {
  it('orders the original signed, answers it by its party once, and receives it at the registry', () => {
    expect(can(rapporteur, 'case.order.produce-original', snapshot())).toBe(false);
    expect(can(rapporteur, 'case.order.produce-original', snapshot(['ELECTRONIC_DOCUMENT']))).toBe(true);
    expect(declared('case.order.produce-original')).toMatchObject({ signature: true, opensOnService: ['ORIGINAL_PRODUCTION'] });
    const ordered = snapshot(['ORIGINAL_AWAITED'], { defendant: ['ORIGINAL_TO_ANSWER'] });
    expect(can(defenseCounsel, 'case.original.answer', ordered)).toBe(true);
    expect(can(plaintiffCounsel, 'case.original.answer', ordered)).toBe(false);
    expect(can(defenseCounsel, 'case.original.answer', snapshot(['ORIGINAL_AWAITED']))).toBe(false);
    expect(can(clerk, 'case.original.receive', ordered)).toBe(true);
    for (const other of [clerkElsewhere, rapporteur, defenseCounsel]) expect(can(other, 'case.original.receive', ordered)).toBe(false);
  });

  it('warns to complete a fee signed, paid by the party warned alone or recorded by the cashier', () => {
    expect(declared('case.order.complete-fee')).toMatchObject({ signature: true, articles: [619], opensOnService: ['FEE_COMPLETION'] });
    expect(can(rapporteur, 'case.order.complete-fee', snapshot([], { status: 'RAPPORTEUR_ASSIGNED' }))).toBe(true);
    for (const other of [clerk, cashier, plaintiffCounsel]) expect(can(other, 'case.order.complete-fee', snapshot())).toBe(false);
    const warned = snapshot(['FEE_AWAITED'], { defendant: ['FEE_WARNED'] });
    expect(can(defenseCounsel, 'case.fee.complete', warned)).toBe(true);
    expect(can(plaintiffCounsel, 'case.fee.complete', warned)).toBe(false);
    expect(can(defenseCounsel, 'case.fee.complete', snapshot())).toBe(false);
    expect(can(cashier, 'case.fee.record-completion', warned)).toBe(true);
    for (const other of [clerk, rapporteur, defenseCounsel]) expect(can(other, 'case.fee.record-completion', warned)).toBe(false);
  });

  it('knows its limits and the purposes of its envelopes', () => {
    expect(DEADLINE_CODES).toEqual(expect.arrayContaining(['DOCUMENT_PRODUCTION', 'ORIGINAL_PRODUCTION', 'FEE_COMPLETION']));
    expect(SERVICE_ENVELOPE_PURPOSES).toEqual(expect.arrayContaining(['PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING']));
  });

  it('meets the limit of one order and leaves that of another of the same party running', () => {
    const file = declared('case.production.file');
    if (!file) throw new Error('not declared');
    const endsAt = new Date(NOW.getTime() + 86_400_000);
    const running = (preparationOrderId: string) => ({ code: 'DOCUMENT_PRODUCTION' as const, partyId: DEFENDANT, endsAt, status: 'RUNNING' as const, preparationOrderId });
    const before = snapshot([], { deadlines: [running(ORDER), running(OTHER_ORDER)] });
    const after = snapshot([], { deadlines: [{ ...running(ORDER), status: 'MET' }, running(OTHER_ORDER)] });
    expect(effectViolations(file, before, after, [], NOW, undefined, ORDER)).toEqual([]);
    expect(effectViolations(file, before, before, [], NOW, undefined, ORDER)).toEqual([{ kind: 'NOT_CLOSED', code: 'DOCUMENT_PRODUCTION', partyId: DEFENDANT }]);
  });
});
