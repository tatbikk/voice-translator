// Phase 3, lot 5د, written before the code: a document addressed to one party (its summons, which carries its
// appearance code, memo row 18; the service copy of a warning, L4D-S2) is seen by the court of the file and by
// whoever stands for that party: its counsel, the litigant himself, the staff of its organisation. Never by the
// other party nor its counsel, nor by the prosecution or the royal commissioner; and with no party named, by the
// court alone.
import { describe, expect, it } from 'vitest';
import { authorize, documentVisible, type AuthorizationContext, type CaseSnapshot, type Resource, type RoleCode, type UserSubject } from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const context: AuthorizationContext = { mode: 'demo', demoToolsEnabled: false, now: NOW };

const COURT = '10000000-0000-4000-8000-000000000001';
const PANEL = '20000000-0000-4000-8000-000000000001';
const ORGANIZATION = '30000000-0000-4000-8000-000000000001';
const OTHER_ORGANIZATION = '30000000-0000-4000-8000-000000000002';
const PLAINTIFF_COUNSEL = '40000000-0000-4000-8000-000000000001';
const DEFENCE_COUNSEL = '40000000-0000-4000-8000-000000000003';
const RAPPORTEUR = '40000000-0000-4000-8000-000000000005';
const LITIGANT = '40000000-0000-4000-8000-000000000006';
const SOMEONE = '40000000-0000-4000-8000-000000000008';
const PLAINTIFF = '70000000-0000-4000-8000-000000000001';
const DEFENDANT = '70000000-0000-4000-8000-000000000002';
const GUARANTOR = '70000000-0000-4000-8000-000000000003';
const SUMMONS = '50000000-0000-4000-8000-000000000001';

const snapshot: CaseSnapshot = {
  caseFileId: '60000000-0000-4000-8000-000000000001',
  kind: 'FIRST_INSTANCE',
  status: 'IN_NOTIFICATION',
  courtId: COURT,
  panelId: PANEL,
  administrativeCourt: true,
  rapporteurUserId: RAPPORTEUR,
  expertUserId: null,
  facts: ['REFERRED_TO_PROSECUTION', 'REFERRED_TO_COMMISSIONER'],
  parties: [
    { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [PLAINTIFF_COUNSEL], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [DEFENCE_COUNSEL], litigantUserId: null, organizationId: ORGANIZATION, facts: [] },
    { partyId: GUARANTOR, side: 'GUARANTOR', counselUserIds: [], litigantUserId: LITIGANT, organizationId: null, facts: ['E_SERVICE_ACCEPTED'] },
  ],
  deadlines: [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsCodeHolderUserIds: [],
  cassationAccreditedUserIds: [],
  procedure: 'WRITTEN',
  presidentDeputyUserIds: [],
};

function holder(role: RoleCode, userId: string = SOMEONE, options: { courtId?: string | null; panelId?: string | null; organizationId?: string | null } = {}): UserSubject {
  return {
    kind: 'user',
    userId,
    role,
    roleAssignmentId: '80000000-0000-4000-8000-000000000001',
    courtId: options.courtId === undefined ? COURT : options.courtId,
    panelId: options.panelId ?? null,
    organizationId: options.organizationId ?? null,
    isDemoAccount: true,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

const addressed = (addresseePartyId: string | null): Resource => ({
  kind: 'case-document',
  snapshot,
  visibility: 'ADDRESSEE',
  documentId: SUMMONS,
  depositorUserId: null,
  addresseePartyId,
});
const read = (subject: UserSubject, resource: Resource) => authorize(subject, 'case.document.read', resource, context).allowed;

describe('a document addressed to one party (lot 5د)', () => {
  it('the court of the file reads it', () => {
    for (const subject of [
      holder('JUDGE_RAPPORTEUR', RAPPORTEUR, { panelId: PANEL }),
      holder('PANEL_PRESIDENT', SOMEONE, { panelId: PANEL }),
      holder('CLERK_NOTIFICATION'),
      holder('CLERK_REGISTRATION'),
      holder('COURT_PRESIDENT'),
    ]) {
      expect(read(subject, addressed(DEFENDANT)), subject.role).toBe(true);
    }
  });

  it('whoever stands for that party reads it: its counsel, the litigant himself, the staff of its organisation', () => {
    expect(read(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), addressed(DEFENDANT))).toBe(true);
    expect(read(holder('PUBLIC_ADMIN_LITIGATION', SOMEONE, { courtId: null, organizationId: ORGANIZATION }), addressed(DEFENDANT))).toBe(true);
    expect(read(holder('LITIGANT', LITIGANT, { courtId: null }), addressed(GUARANTOR))).toBe(true);
  });

  it('the other parties, their counsel, another organisation, the prosecution and the commissioner never do', () => {
    expect(read(holder('LAWYER', PLAINTIFF_COUNSEL, { courtId: null }), addressed(DEFENDANT))).toBe(false);
    expect(read(holder('LITIGANT', LITIGANT, { courtId: null }), addressed(DEFENDANT))).toBe(false);
    expect(read(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), addressed(PLAINTIFF))).toBe(false);
    expect(read(holder('PUBLIC_ADMIN_LITIGATION', SOMEONE, { courtId: null, organizationId: OTHER_ORGANIZATION }), addressed(DEFENDANT))).toBe(false);
    expect(read(holder('PUBLIC_ADMIN_LITIGATION', SOMEONE, { courtId: null, organizationId: ORGANIZATION }), addressed(PLAINTIFF))).toBe(false);
    expect(read(holder('PUBLIC_PROSECUTOR'), addressed(DEFENDANT))).toBe(false);
    expect(read(holder('ROYAL_COMMISSIONER'), addressed(DEFENDANT))).toBe(false);
  });

  it('with no party named, the court alone', () => {
    expect(documentVisible(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), snapshot, 'ADDRESSEE', SUMMONS, null, null)).toBe(false);
    expect(documentVisible(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), snapshot, 'ADDRESSEE', SUMMONS, null)).toBe(false);
    expect(documentVisible(holder('CLERK_NOTIFICATION'), snapshot, 'ADDRESSEE', SUMMONS, null, null)).toBe(true);
  });

  it('a party named that is not of the file: nobody but the court', () => {
    expect(read(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), addressed('70000000-0000-4000-8000-000000000099'))).toBe(false);
  });
});
