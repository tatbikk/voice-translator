import 'server-only';
import { ROLES_WITH_BAR_STANDING, roleUsable, servedInAccount, WHOLE_ORGANISATION_ROLES, type RoleInUse, type ServiceChannelParty } from '@mahkama/core';
import type { Prisma, RoleAssignment, User } from '@/generated/prisma/client';

// Which role assignments may be used, and who is served in his account (Phase 3, شطر 5ب; decisions 130 and 131).
// The rule is the core's (roleUsable, servedInAccount); this module only reads the database for it.

type Db = Pick<Prisma.TransactionClient, 'roleAssignment'>;

/**
 * The database filter of a usable role assignment: not withdrawn, of an enabled account, and practising when it
 * holds a standing on a professional roll. The same rule as the core's roleUsable, for queries that list roles.
 */
export const USABLE_ROLE = {
  revokedAt: null,
  user: { disabledAt: null },
  OR: [{ role: { notIn: [...ROLES_WITH_BAR_STANDING] } }, { barStanding: 'PRACTISING' }],
} satisfies Prisma.RoleAssignmentWhereInput;

/** What the core reads of a role assignment and its account. */
export function roleInUse(assignment: Pick<RoleAssignment, 'role' | 'revokedAt' | 'barStanding'>, user: Pick<User, 'disabledAt'>): RoleInUse {
  return { role: assignment.role, revoked: assignment.revokedAt !== null, accountDisabled: user.disabledAt !== null, barStanding: assignment.barStanding };
}

/** Whether this role assignment of this account may be used: to sign in with it, act under it, be served in it. */
export function usable(assignment: Pick<RoleAssignment, 'role' | 'revokedAt' | 'barStanding'>, user: Pick<User, 'disabledAt'>): boolean {
  return roleUsable(roleInUse(assignment, user));
}

/** The role assignments of the users given, as the core reads them, by user. */
async function assignmentsOf(db: Db, userIds: readonly string[]): Promise<Map<string, RoleInUse[]>> {
  const out = new Map<string, RoleInUse[]>();
  if (userIds.length === 0) return out;
  const rows = await db.roleAssignment.findMany({
    where: { userId: { in: [...new Set(userIds)] } },
    select: { userId: true, role: true, revokedAt: true, barStanding: true, user: { select: { disabledAt: true } } },
  });
  for (const row of rows) {
    const list = out.get(row.userId) ?? [];
    list.push(roleInUse(row, row.user));
    out.set(row.userId, list);
  }
  return out;
}

/**
 * A party as the law reads it to serve it, without the accounts that no longer receive service: counsel whose
 * account is disabled, whose capacity is withdrawn or who no longer practises, and a litigant whose account is
 * disabled (decision 131). Such a party is served as one without that account (art. 83).
 */
export async function withServiceableAccounts(db: Db, party: ServiceChannelParty): Promise<ServiceChannelParty> {
  // The institutional account receives service only while its organisation has staff whose role stands and whose
  // account is enabled (review of lot 5د, 5D-R-1), and who reach every file of it: its supervisor, the state judicial
  // agent, or the deputy for service (lot 7; core institution.ts), so that a deposit always informs someone. Otherwise
  // the party is served as one without it.
  const organizationId =
    party.organizationId !== null &&
    (await db.roleAssignment.count({
      where: { AND: [USABLE_ROLE, { organizationId: party.organizationId, OR: [{ role: { in: [...WHOLE_ORGANISATION_ROLES] } }, { serviceDeputy: true }] }] },
    })) > 0
      ? party.organizationId
      : null;
  const ids = [...party.counselUserIds, ...(party.litigantUserId ? [party.litigantUserId] : [])];
  if (ids.length === 0) return { ...party, organizationId };
  const assignments = await assignmentsOf(db, ids);
  return {
    ...party,
    organizationId,
    counselUserIds: party.counselUserIds.filter((u) => servedInAccount('COUNSEL', assignments.get(u) ?? [])),
    litigantUserId: party.litigantUserId !== null && servedInAccount('LITIGANT', assignments.get(party.litigantUserId) ?? []) ? party.litigantUserId : null,
  };
}
