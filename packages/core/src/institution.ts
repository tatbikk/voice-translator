// The space of public-law persons («فضاء الإدارات والمؤسسات والجماعات الترابية»; art. 626; conception, line 405;
// study, «واجهة الإدارة العمومية والوكيل القضائي للمملكة»; Phase 3, lot 7). Who of an organisation sees a party of
// it, and who is informed of a deposit in its institutional account. Deny by default (question 103, provisional
// choice): the supervisor of the institutional account, the staff member he named to receive service, and the
// state judicial agent see every party of their organisation; a unit's staff, the party whose file is allocated to
// its unit alone; a party not allocated, none of the staff. Service itself is the deposit in the institutional
// account (art. 629), never the internal allocation.
import type { RoleCode } from './roles';
import type { UserSubject } from './subject';

/** The roles of an organisation's staff whose scope is the whole organisation. */
export const WHOLE_ORGANISATION_ROLES: readonly RoleCode[] = ['PUBLIC_ADMIN_SUPERVISOR', 'STATE_JUDICIAL_AGENT'];
const WHOLE_ORGANISATION = WHOLE_ORGANISATION_ROLES;
/** The role whose scope is its unit, unless the supervisor named it his deputy for service. */
const UNIT_STAFF: RoleCode = 'PUBLIC_ADMIN_LITIGATION';

/** Whether a role assignment of this role may be attached to a unit or named deputy for service (Phase 3, lot 7). */
export const isUnitStaffRole = (role: RoleCode): boolean => role === UNIT_STAFF;

/** The roles of an organisation's space (art. 626). */
export const INSTITUTION_ROLES: readonly RoleCode[] = [...WHOLE_ORGANISATION, UNIT_STAFF];

export interface OrganisationParty {
  readonly organizationId: string | null;
  /** the unit of that organisation the party's file is allocated to, if any */
  readonly organizationUnitId?: string | null;
}

/** What of a staff member's role assignment decides his scope. */
export interface InstitutionAssignment {
  readonly role: RoleCode;
  readonly organizationUnitId: string | null;
  readonly serviceDeputy: boolean;
}

function inScope(assignment: InstitutionAssignment, partyUnitId: string | null): boolean {
  if (WHOLE_ORGANISATION.includes(assignment.role)) return true;
  if (assignment.role !== UNIT_STAFF) return false;
  if (assignment.serviceDeputy) return true;
  return assignment.organizationUnitId !== null && partyUnitId !== null && assignment.organizationUnitId === partyUnitId;
}

/** Whether the subject, staff of an organisation, sees this party of it (question 103). */
export function seesOrganizationParty(subject: UserSubject, party: OrganisationParty): boolean {
  if (subject.organizationId === null || party.organizationId === null || subject.organizationId !== party.organizationId) return false;
  return inScope(
    { role: subject.role, organizationUnitId: subject.organizationUnitId ?? null, serviceDeputy: subject.serviceDeputy ?? false },
    party.organizationUnitId ?? null,
  );
}

/** Whether a staff member of the organisation is informed of a deposit for its party in the institutional account (art. 629). */
export function receivesInstitutionService(assignment: InstitutionAssignment, partyUnitId: string | null): boolean {
  return inScope(assignment, partyUnitId);
}

/** Whether the subject acts for the organisation as its supervisor or his deputy for service: allocates its files. */
export function allocatesOrganisationFiles(subject: UserSubject): boolean {
  if (subject.organizationId === null) return false;
  return subject.role === 'PUBLIC_ADMIN_SUPERVISOR' || (subject.role === UNIT_STAFF && subject.serviceDeputy === true);
}

/**
 * What of its organisation's files the subject reaches, for the query of a list (independent review IR-11): the
 * same scope as seesOrganizationParty, so that the list selects no file the core would not grant, and none it would.
 */
export type OrganisationReach =
  | { readonly kind: 'NONE' }
  | { readonly kind: 'ALL'; readonly organizationId: string }
  | { readonly kind: 'UNIT'; readonly organizationId: string; readonly unitId: string };

export function organisationReach(subject: UserSubject): OrganisationReach {
  const organizationId = subject.organizationId;
  if (organizationId === null) return { kind: 'NONE' };
  const assignment = { role: subject.role, organizationUnitId: subject.organizationUnitId ?? null, serviceDeputy: subject.serviceDeputy ?? false };
  if (WHOLE_ORGANISATION.includes(assignment.role) || (assignment.role === UNIT_STAFF && assignment.serviceDeputy)) return { kind: 'ALL', organizationId };
  if (assignment.role === UNIT_STAFF && assignment.organizationUnitId !== null) return { kind: 'UNIT', organizationId, unitId: assignment.organizationUnitId };
  return { kind: 'NONE' };
}
