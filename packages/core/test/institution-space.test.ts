// Phase 3, lot 7, written before the code: the rules of the space of public-law persons and of the tenth day.
//   - who of an organisation sees a party of it (question 103): its supervisor, its deputy for service and the
//     state judicial agent, every party of the organisation; a unit's staff, the party allocated to its unit alone;
//     no one a party of another organisation;
//   - who is informed of a deposit in the institutional account: the same;
//   - the tenth day after a refusal is due (art. 85; F3-41): on that day, never before, never for a party whose
//     service was exhausted, never for a party served by a later envelope before it (F3-36).
import { describe, expect, it } from 'vitest';
import {
  authorize,
  deemedServiceDue,
  receivesInstitutionService,
  seesOrganizationParty,
  type AuthorizationContext,
  type CaseSnapshot,
  type RoleCode,
  type TimeLimitRule,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const context: AuthorizationContext = { mode: 'demo', demoToolsEnabled: false, now: NOW };
const ORG = '30000000-0000-4000-8000-000000000001';
const OTHER_ORG = '30000000-0000-4000-8000-000000000002';
const UNIT = '31000000-0000-4000-8000-000000000001';
const OTHER_UNIT = '31000000-0000-4000-8000-000000000002';
const PARTY = '70000000-0000-4000-8000-000000000002';

function staff(role: RoleCode, options: { organizationId?: string; unit?: string | null; deputy?: boolean } = {}): UserSubject {
  return {
    kind: 'user',
    userId: '40000000-0000-4000-8000-000000000009',
    role,
    roleAssignmentId: '80000000-0000-4000-8000-000000000001',
    courtId: null,
    panelId: null,
    organizationId: options.organizationId ?? ORG,
    organizationUnitId: options.unit ?? null,
    serviceDeputy: options.deputy ?? false,
    isDemoAccount: true,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

const party = (unit: string | null) => ({ organizationId: ORG, organizationUnitId: unit });

function snapshotWith(unit: string | null): CaseSnapshot {
  return {
    caseFileId: '60000000-0000-4000-8000-000000000001',
    kind: 'FIRST_INSTANCE',
    status: 'IN_NOTIFICATION',
    courtId: '10000000-0000-4000-8000-000000000001',
    panelId: null,
    administrativeCourt: true,
    rapporteurUserId: null,
    expertUserId: null,
    facts: [],
    parties: [{ partyId: PARTY, side: 'DEFENDANT', counselUserIds: [], litigantUserId: null, organizationId: ORG, organizationUnitId: unit, facts: [] }],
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

describe('who of an organisation sees a party of it (question 103)', () => {
  it('the supervisor, the deputy and the state judicial agent: every party of the organisation, allocated or not', () => {
    for (const unit of [null, UNIT]) {
      expect(seesOrganizationParty(staff('PUBLIC_ADMIN_SUPERVISOR'), party(unit))).toBe(true);
      expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION', { deputy: true }), party(unit))).toBe(true);
      expect(seesOrganizationParty(staff('STATE_JUDICIAL_AGENT'), party(unit))).toBe(true);
    }
  });

  it("a unit's staff: the party allocated to its unit alone, never one not allocated", () => {
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }), party(UNIT))).toBe(true);
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }), party(OTHER_UNIT))).toBe(false);
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }), party(null))).toBe(false);
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION'), party(null))).toBe(false);
  });

  it('no one a party of another organisation, nor any other role', () => {
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_SUPERVISOR', { organizationId: OTHER_ORG }), party(UNIT))).toBe(false);
    expect(seesOrganizationParty(staff('PUBLIC_ADMIN_LITIGATION', { organizationId: OTHER_ORG, unit: UNIT }), party(UNIT))).toBe(false);
    expect(seesOrganizationParty(staff('GARNISHEE_BANK'), party(UNIT))).toBe(false);
    expect(seesOrganizationParty(staff('LAWYER'), party(UNIT))).toBe(false);
  });

  it('the case page follows the same rule', () => {
    const resource = { kind: 'case' as const, snapshot: snapshotWith(UNIT) };
    expect(authorize(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }), 'case.view', resource, context).allowed).toBe(true);
    expect(authorize(staff('PUBLIC_ADMIN_LITIGATION', { unit: OTHER_UNIT }), 'case.view', resource, context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    const unallocated = { kind: 'case' as const, snapshot: snapshotWith(null) };
    expect(authorize(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }), 'case.view', unallocated, context)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(staff('PUBLIC_ADMIN_SUPERVISOR'), 'case.view', unallocated, context).allowed).toBe(true);
  });
});

describe('who is informed of a deposit in the institutional account (art. 629)', () => {
  const assignment = (role: RoleCode, unit: string | null, deputy = false) => ({ role, organizationUnitId: unit, serviceDeputy: deputy });
  it('the supervisor, the deputy, and the staff of the unit the file is allocated to', () => {
    expect(receivesInstitutionService(assignment('PUBLIC_ADMIN_SUPERVISOR', null), UNIT)).toBe(true);
    expect(receivesInstitutionService(assignment('PUBLIC_ADMIN_LITIGATION', null, true), UNIT)).toBe(true);
    expect(receivesInstitutionService(assignment('PUBLIC_ADMIN_LITIGATION', UNIT), UNIT)).toBe(true);
    expect(receivesInstitutionService(assignment('PUBLIC_ADMIN_LITIGATION', OTHER_UNIT), UNIT)).toBe(false);
    expect(receivesInstitutionService(assignment('PUBLIC_ADMIN_LITIGATION', UNIT), null)).toBe(false);
  });
});

describe('the tenth day after a refusal is due (art. 85; F3-36 and F3-41)', () => {
  const rule = { code: 'DEEMED_SERVICE_AFTER_REFUSAL', amount: 10, uncertain: true } as unknown as TimeLimitRule;
  const refusedAt = new Date('2027-03-01T10:00:00Z');
  const base = { refusedAt, rule, partyFacts: [] as string[], servedAfterRefusal: false };

  it('on the tenth day, from the date of the refusal, never before', () => {
    expect(deemedServiceDue({ ...base, now: new Date('2027-03-10T12:00:00Z') })).toEqual({ due: false, reason: 'NOT_YET' });
    const due = deemedServiceDue({ ...base, now: new Date('2027-03-11T08:00:00Z') });
    expect(due.due).toBe(true);
    if (due.due) expect(due.tenth.day).toBe('2027-03-11');
  });

  it('never for a party whose service was exhausted, nor one served by a later envelope', () => {
    const now = new Date('2027-03-20T08:00:00Z');
    expect(deemedServiceDue({ ...base, now, partyFacts: ['SERVICE_EXHAUSTED'] })).toEqual({ due: false, reason: 'EXHAUSTED' });
    expect(deemedServiceDue({ ...base, now, servedAfterRefusal: true })).toEqual({ due: false, reason: 'SERVED_LATER' });
  });
});

// Lot 8, written before the code (F3-45, review R7-8): «سجل الاطلاع» is an action of the table, decided by the core like
// the others: whoever reaches every file of the organisation (its supervisor, his deputy for service, the state judicial
// agent) reads it; a unit's staff, a staff member attached to no unit, and another organisation's staff do not.
describe('«سجل الاطلاع» (F3-45)', () => {
  const organisation = { kind: 'organization' as const, organizationId: ORG };
  const reads = (subject: UserSubject) => authorize(subject, 'organization.opening-log.view', organisation, context).allowed;

  it('its supervisor, his deputy for service and the state judicial agent read it', () => {
    expect(reads(staff('PUBLIC_ADMIN_SUPERVISOR'))).toBe(true);
    expect(reads(staff('PUBLIC_ADMIN_LITIGATION', { deputy: true }))).toBe(true);
    expect(reads(staff('STATE_JUDICIAL_AGENT'))).toBe(true);
  });

  it("a unit's staff, staff attached to no unit, and another organisation's supervisor do not", () => {
    expect(reads(staff('PUBLIC_ADMIN_LITIGATION', { unit: UNIT }))).toBe(false);
    expect(reads(staff('PUBLIC_ADMIN_LITIGATION'))).toBe(false);
    expect(reads(staff('PUBLIC_ADMIN_SUPERVISOR', { organizationId: OTHER_ORG }))).toBe(false);
  });
});
