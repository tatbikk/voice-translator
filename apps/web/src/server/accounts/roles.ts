import 'server-only';
import { getDb } from '../db';
import { USABLE_ROLE } from './usable';

export interface RoleView {
  readonly id: string;
  readonly role: string;
  readonly courtName: string | null;
  readonly courtDegree: 'FIRST_INSTANCE' | 'APPEAL' | null;
  readonly verificationStatus: 'VERIFIED_SIMULATED' | 'VERIFIED' | 'UNVERIFIED';
}

/** The role assignments a user may use, with their court (a lawyer who no longer practises uses none, شطر 5ب). */
export async function rolesOf(userId: string): Promise<RoleView[]> {
  const rows = await getDb().roleAssignment.findMany({
    where: { userId, ...USABLE_ROLE },
    include: { court: { select: { name: true, degree: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    courtName: r.court?.name ?? null,
    courtDegree: r.court?.degree ?? null,
    verificationStatus: r.verificationStatus,
  }));
}
