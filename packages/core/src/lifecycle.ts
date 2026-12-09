// The account's lifecycle (Phase 3, شطر 5ب; decisions 130 and 131): disabling an account and enabling it again,
// withdrawing a capacity, and a lawyer's standing on his bar's roll. The law says nothing of them (open questions
// 91 to 93); the conception wants accounts «تُعطّل فور انتهاء المهام أو الانتقال» (line 419) and the platform
// entered «حصراً عبر الحساب المهني للمحامي» kept current «في حالة توقيف محامٍ معين أو تشطيب عليه» (line 155).
import type { RoleCode } from './roles';

/** A lawyer's standing on his bar's roll (the database's BarStanding). */
export const BAR_STANDINGS = ['PRACTISING', 'SUSPENDED', 'STRUCK_OFF'] as const;
export type BarStanding = (typeof BAR_STANDINGS)[number];

/** The roles that hold a standing on a professional roll: the lawyer alone today (art. 625). */
export const ROLES_WITH_BAR_STANDING: readonly RoleCode[] = ['LAWYER'];

/** The closed lists of reasons of each act, as the event log and the screen carry them (codes, never free text). */
export const LIFECYCLE_REASONS = {
  /** «تعطيل الحساب»: the end of duties, a transfer (conception, line 419), the holder's own request, a security incident */
  disable: ['END_OF_DUTIES', 'TRANSFER', 'HOLDER_REQUEST', 'SECURITY_INCIDENT'],
  /** «إعادة تفعيل الحساب»: duties resumed, a disabling made in error, a security incident cleared */
  enable: ['RESUMPTION_OF_DUTIES', 'ERROR_CORRECTION', 'SECURITY_CLEARED'],
  /** «سحب الصفة» */
  revoke: ['END_OF_DUTIES', 'TRANSFER', 'HOLDER_REQUEST', 'ERROR_CORRECTION'],
  /** «تغيير وضعية المحامي»: the bar's decision, or the correction of an error */
  standing: ['BAR_DECISION', 'ERROR_CORRECTION'],
} as const;
export type LifecycleAct = keyof typeof LIFECYCLE_REASONS;
export type LifecycleReason = (typeof LIFECYCLE_REASONS)[LifecycleAct][number];
/** Every reason code, once. */
export const ALL_LIFECYCLE_REASONS: readonly LifecycleReason[] = [...new Set(Object.values(LIFECYCLE_REASONS).flat())];

export function lifecycleReasonAllowed(act: LifecycleAct, reason: string): reason is LifecycleReason {
  return (LIFECYCLE_REASONS[act] as readonly string[]).includes(reason);
}

/** What the lifecycle reads of a role assignment. */
export interface RoleInUse {
  readonly role: RoleCode;
  readonly revoked: boolean;
  readonly accountDisabled: boolean;
  readonly barStanding: BarStanding;
}

/**
 * Whether a role may be used at all: to sign in with it, to act under it, and to be served in its account. A
 * withdrawn capacity, a disabled account, and a lawyer who does not practise (open question 91) use none.
 */
export function roleUsable(assignment: RoleInUse): boolean {
  if (assignment.revoked || assignment.accountDisabled) return false;
  return !ROLES_WITH_BAR_STANDING.includes(assignment.role) || assignment.barStanding === 'PRACTISING';
}

/** Whether the standing of this role may be recorded: a lawyer's alone. */
export function holdsBarStanding(role: RoleCode): boolean {
  return ROLES_WITH_BAR_STANDING.includes(role);
}

/**
 * Whether a user is served in his account as a party's counsel (arts. 78, 625 and 629) or as the litigant who
 * accepted electronic service (art. 627): by a usable role of that kind (decision 131). Otherwise his party is
 * served as one without an account: by the bailiff, or the other channel the rapporteur orders (art. 83).
 */
export function servedInAccount(as: 'COUNSEL' | 'LITIGANT', assignments: readonly RoleInUse[]): boolean {
  const role: RoleCode = as === 'COUNSEL' ? 'LAWYER' : 'LITIGANT';
  return assignments.some((a) => a.role === role && roleUsable(a));
}

/** The roles in which a judge is the rapporteur of a file (art. 628): their files wait for «تغيير» when he leaves. */
export const RAPPORTEUR_ROLES: readonly RoleCode[] = ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'];

export function holdsRapporteurRole(role: RoleCode): boolean {
  return RAPPORTEUR_ROLES.includes(role);
}
