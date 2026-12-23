// «حساب المكتب»: the firm of a lawyer, an office or a professional civil company («الشركة المدنية المهنية للمحاماة»; art. 625;
// conception, line 173; study: «فيفوض إليهم التحضير والاطلاع دون التوقيع والإيداع»; Phase 4, lot 4ي; س28 and س120). Deny by
// default: an assistant reads the files of the lawyers who delegated him, and prepares their drafts; he holds no act of
// the procedure, no signature, no payment. A member of a firm, its manager included, opens no file of his colleague.
import type { RoleCode } from './roles';
import type { UserSubject } from './subject';

export const LAW_FIRM_KINDS = ['OFFICE', 'PROFESSIONAL_COMPANY'] as const;
export type LawFirmKind = (typeof LAW_FIRM_KINDS)[number];

const ASSISTANT: RoleCode = 'LAWYER_ASSISTANT';

/** Whether a role assignment of this role is one a lawyer of its firm may delegate. */
export const isLawyerAssistantRole = (role: RoleCode): boolean => role === ASSISTANT;

/** The lawyers the subject assists now; none for any other role, whatever the server read. */
export function delegatingLawyers(subject: UserSubject): readonly string[] {
  return subject.role === ASSISTANT ? (subject.delegatingLawyerUserIds ?? []) : [];
}

/** Whether the subject assists a counsel of the party. */
export function assistsCounselOf(subject: UserSubject, party: { readonly counselUserIds: readonly string[] }): boolean {
  const lawyers = delegatingLawyers(subject);
  return party.counselUserIds.some((id) => lawyers.includes(id));
}

/** Whether the subject prepared this draft for a lawyer who still delegates him: the only drafts of another he meets. */
export function preparesDraftOf(subject: UserSubject, draft: { readonly ownerUserId: string; readonly preparedByUserId?: string | null }): boolean {
  return draft.preparedByUserId === subject.userId && delegatingLawyers(subject).includes(draft.ownerUserId);
}

/** The lawyer the subject would act as to file what he prepares: one who delegated him; never a subject the server acts under. */
export function asDelegatingLawyer(subject: UserSubject, lawyerUserId: string): UserSubject | null {
  if (!delegatingLawyers(subject).includes(lawyerUserId)) return null;
  const { delegatingLawyerUserIds: _none, ...rest } = subject;
  return { ...rest, role: 'LAWYER', userId: lawyerUserId };
}
