// Review P1-S-14 (its rest) and IR-54 (its second half), decision 93: what the
// case page shows each role is one table of the core, read from the interface
// book («العناصر المشتركة»: one structure, eight tabs, what shows varies with the
// role), not rules scattered in the server. And a party's own fields are its own
// for whoever is that party: a litigant by its account, a public administration
// by its organization.
import { describe, expect, it } from 'vitest';
import {
  CASE_PAGE,
  CASE_TABS,
  CASE_VIEW_HOLDERS,
  RESTRICTED_PARTY_FIELDS,
  ROLE_CODES,
  caseTabsFor,
  partyFieldsFor,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const subject = (role: RoleCode, extra: Partial<UserSubject> = {}): UserSubject => ({
  kind: 'user',
  userId: 'u-1',
  role,
  roleAssignmentId: 'ra-1',
  courtId: 'court-1',
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
  ...extra,
});

const viewers = new Set(CASE_VIEW_HOLDERS.flatMap((h) => h.roles));
const party = (litigantUserId: string | null, organizationId: string | null) => ({ litigantUserId, organizationId });

describe('the table of the case page (review P1-S-14, decision 93)', () => {
  it('has a row for every role that may open a case file, and for no other', () => {
    expect(Object.keys(CASE_PAGE).sort()).toEqual([...viewers].sort());
    for (const role of ROLE_CODES.filter((r) => !viewers.has(r))) expect(caseTabsFor(subject(role)), role).toEqual([]);
  });

  it('holds the eight tabs of the interface book, then «الإشعارات» of the conception (line 164), in that order', () => {
    expect([...CASE_TABS]).toEqual(['timeline', 'documents', 'parties', 'claims', 'services', 'deadlines', 'payments', 'decisions', 'notifications']);
  });

  it('gives every role that may open a file the tab «الإشعارات»: its own notifications about the file (the conception, line 164)', () => {
    for (const [role, row] of Object.entries(CASE_PAGE)) expect(row.tabs, role).toContain('notifications');
  });

  it('shows only the tabs of the table, in their order', () => {
    for (const [role, row] of Object.entries(CASE_PAGE)) {
      expect(row.tabs.every((tab) => CASE_TABS.includes(tab)), role).toBe(true);
      expect([...row.tabs], role).toEqual(CASE_TABS.filter((tab) => row.tabs.includes(tab)));
    }
  });

  it('shows the litigant and the public administration the services they receive, the documents, the payments and the decisions (interface book, their interfaces)', () => {
    for (const role of ['LITIGANT', 'PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'] as const) {
      expect(caseTabsFor(subject(role)), role).toEqual(expect.arrayContaining(['timeline', 'documents', 'services', 'deadlines', 'payments', 'decisions']));
    }
  });

  it('gives the court’s side and counsel the restricted fields of every party', () => {
    for (const role of ['JUDGE_RAPPORTEUR', 'PANEL_PRESIDENT', 'COURT_PRESIDENT', 'CLERK_REGISTRATION', 'CLERK_NOTIFICATION', 'PUBLIC_PROSECUTOR', 'ROYAL_COMMISSIONER', 'LAWYER'] as const) {
      expect(partyFieldsFor(subject(role), party(null, null)), role).toEqual(RESTRICTED_PARTY_FIELDS);
    }
  });

  it('gives a litigant the restricted fields of the party it is, by its account, and of no other', () => {
    expect(partyFieldsFor(subject('LITIGANT'), party('u-1', null))).toEqual(RESTRICTED_PARTY_FIELDS);
    expect(partyFieldsFor(subject('LITIGANT'), party('u-2', null))).toEqual([]);
    expect(partyFieldsFor(subject('LITIGANT'), party(null, null))).toEqual([]);
  });

  it('gives a public administration the restricted fields of the party that is its organization, and of no other (IR-54)', () => {
    for (const role of ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'] as const) {
      const admin = subject(role, { organizationId: 'org-1', userId: 'u-9' });
      expect(partyFieldsFor(admin, party(null, 'org-1')), role).toEqual(RESTRICTED_PARTY_FIELDS);
      expect(partyFieldsFor(admin, party(null, 'org-2')), role).toEqual([]);
      expect(partyFieldsFor(admin, party(null, null)), role).toEqual([]);
      // An administration with no organization is no party's.
      expect(partyFieldsFor(subject(role, { organizationId: null }), party(null, null)), role).toEqual([]);
    }
  });

  it('gives a role that may not open the file nothing, whatever the party', () => {
    for (const role of ['SYSTEM_ADMIN', 'BAILIFF', 'EXPERT', 'GARNISHEE_BANK'] as const) {
      expect(partyFieldsFor(subject(role, { userId: 'u-1', organizationId: 'org-1' }), party('u-1', 'org-1')), role).toEqual([]);
    }
  });
});
