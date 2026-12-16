// Phase 4, lot 4ب (س74), written before the code: a brief filed and not yet served, and its exhibits, are read by
// the judges and staff of the file's court and by whoever stands for the party that filed it (its counsel, the
// litigant, its administration within its scope); never by the other parties, their counsel, the prosecution or the
// royal commissioner. Once served (lot 4ج) whoever knows the file reads it. The single authorization function decides
// it, on the document's visibility and the party that filed it.
import { describe, expect, it } from 'vitest';
import { authorize, briefVisible, documentVisible, type AuthorizationContext, type CaseSnapshot, type Resource, type RoleCode, type UserSubject } from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const context: AuthorizationContext = { mode: 'demo', demoToolsEnabled: false, now: NOW };

const COURT = '10000000-0000-4000-8000-000000000001';
const OTHER_COURT = '10000000-0000-4000-8000-000000000002';
const PANEL = '20000000-0000-4000-8000-000000000001';
const ORGANIZATION = '30000000-0000-4000-8000-000000000001';
const DEPOSITOR = '40000000-0000-4000-8000-000000000001';
const CO_COUNSEL = '40000000-0000-4000-8000-000000000002';
const DEFENCE_COUNSEL = '40000000-0000-4000-8000-000000000003';
const FORMER_COUNSEL = '40000000-0000-4000-8000-000000000004';
const RAPPORTEUR = '40000000-0000-4000-8000-000000000005';
const LITIGANT = '40000000-0000-4000-8000-000000000006';
const EXPERT = '40000000-0000-4000-8000-000000000007';
const SOMEONE = '40000000-0000-4000-8000-000000000008';
const ORIGINAL = '50000000-0000-4000-8000-000000000001';
const FIXED_COPY = '50000000-0000-4000-8000-000000000002';

/** A file of an administrative court, referred to the prosecution and to the royal commissioner, in preparation. */
const snapshot: CaseSnapshot = {
  caseFileId: '60000000-0000-4000-8000-000000000001',
  kind: 'FIRST_INSTANCE',
  status: 'IN_PREPARATION',
  courtId: COURT,
  panelId: PANEL,
  administrativeCourt: true,
  rapporteurUserId: RAPPORTEUR,
  expertUserId: EXPERT,
  facts: ['REFERRED_TO_PROSECUTION', 'REFERRED_TO_COMMISSIONER'],
  parties: [
    { partyId: '70000000-0000-4000-8000-000000000001', side: 'PLAINTIFF', counselUserIds: [DEPOSITOR, CO_COUNSEL], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: '70000000-0000-4000-8000-000000000002', side: 'DEFENDANT', counselUserIds: [DEFENCE_COUNSEL], litigantUserId: null, organizationId: ORGANIZATION, facts: [] },
    { partyId: '70000000-0000-4000-8000-000000000003', side: 'GUARANTOR', counselUserIds: [], litigantUserId: LITIGANT, organizationId: null, facts: ['E_SERVICE_ACCEPTED'] },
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

const PLAINTIFF = '70000000-0000-4000-8000-000000000001';
const DEFENDANT = '70000000-0000-4000-8000-000000000002';
const EXHIBIT = '50000000-0000-4000-8000-000000000003';
const exhibit = (depositorPartyId: string | null): Resource => ({
  kind: 'case-document',
  snapshot,
  visibility: 'PARTY_AND_COURT',
  documentId: EXHIBIT,
  depositorUserId: DEPOSITOR,
  depositorPartyId,
});
const read = (subject: UserSubject, resource: Resource) => authorize(subject, 'case.document.read', resource, context);

const READERS: readonly [string, UserSubject][] = [
  ['the rapporteur judge', holder('JUDGE_RAPPORTEUR', RAPPORTEUR, { panelId: PANEL })],
  ['the registry clerk of the court', holder('CLERK_REGISTRATION')],
  ['the court president', holder('COURT_PRESIDENT')],
  ['the lawyer who filed it', holder('LAWYER', DEPOSITOR, { courtId: null })],
  ['another counsel of the same plaintiff', holder('LAWYER', CO_COUNSEL, { courtId: null })],
];
const KEPT_FROM: readonly [string, UserSubject][] = [
  ['the counsel of the defendant', holder('LAWYER', DEFENCE_COUNSEL, { courtId: null })],
  ['the administration that is the defendant', holder('PUBLIC_ADMIN_SUPERVISOR', SOMEONE, { courtId: null, organizationId: ORGANIZATION })],
  ['a litigant who is another party', holder('LITIGANT', LITIGANT, { courtId: null })],
  ['the prosecution of the court, the file referred to it', holder('PUBLIC_PROSECUTOR')],
  ['the royal commissioner of the court', holder('ROYAL_COMMISSIONER')],
  ['the registry clerk of another court', holder('CLERK_REGISTRATION', SOMEONE, { courtId: OTHER_COURT })],
  ['the expert of the file', holder('EXPERT', EXPERT, { courtId: null })],
];

describe('lot 4ب: an exhibit of a brief not yet served (visibility PARTY_AND_COURT)', () => {
  for (const [who, subject] of READERS) {
    it(`is read by ${who}`, () => {
      expect(documentVisible(subject, snapshot, 'PARTY_AND_COURT', EXHIBIT, DEPOSITOR, null, PLAINTIFF)).toBe(true);
      expect(read(subject, exhibit(PLAINTIFF))).toMatchObject({ allowed: true });
    });
  }
  for (const [who, subject] of KEPT_FROM) {
    it(`is not read by ${who}`, () => {
      expect(documentVisible(subject, snapshot, 'PARTY_AND_COURT', EXHIBIT, DEPOSITOR, null, PLAINTIFF)).toBe(false);
      expect(read(subject, exhibit(PLAINTIFF))).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    });
  }
  it('is read by the court alone when the filing party is not stated', () => {
    expect(read(holder('LAWYER', DEPOSITOR, { courtId: null }), exhibit(null))).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(read(holder('CLERK_REGISTRATION'), exhibit(null))).toMatchObject({ allowed: true });
  });
  it('is read by the defendant’s administration when the defendant filed it', () => {
    expect(read(holder('PUBLIC_ADMIN_SUPERVISOR', SOMEONE, { courtId: null, organizationId: ORGANIZATION }), exhibit(DEFENDANT))).toMatchObject({ allowed: true });
  });
});

describe('lot 4ب: the brief itself', () => {
  for (const [who, subject] of READERS) {
    it(`is read by ${who} before its service`, () => {
      expect(briefVisible(subject, snapshot, { partyId: PLAINTIFF, servedAt: null })).toBe(true);
    });
  }
  for (const [who, subject] of KEPT_FROM) {
    it(`is not read by ${who} before its service`, () => {
      expect(briefVisible(subject, snapshot, { partyId: PLAINTIFF, servedAt: null })).toBe(false);
    });
  }
  it('is read by the opponent once served', () => {
    expect(briefVisible(holder('LAWYER', DEFENCE_COUNSEL, { courtId: null }), snapshot, { partyId: PLAINTIFF, servedAt: NOW })).toBe(true);
  });
  it('is never read by the system administrator, served or not', () => {
    expect(briefVisible(holder('SYSTEM_ADMIN', SOMEONE, { courtId: null }), snapshot, { partyId: PLAINTIFF, servedAt: NOW })).toBe(false);
  });
});
