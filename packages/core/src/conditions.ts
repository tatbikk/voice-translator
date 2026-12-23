// Named, pure predicates used by the action table. A failed condition maps to
// the refusal reason the caller sees: ownership failures answer "not found" so
// that a refusal never reveals that a resource exists.
import { allocatesOrganisationFiles, organisationReach } from './institution';
import { delegatingLawyers, isLawyerAssistantRole, preparesDraftOf } from './law-firm';
import { holdsBarStanding } from './lifecycle';
import { DEPUTY_ROLES } from './procedure/conditions';
import { compositionOpen, followsHearing, modeOpen, presidesHearing, sessionClosable, sessionOpenable } from './procedure/hearing-day';
import { registerTurn, signsRegister } from './procedure/hearing-minutes';
import type { AuthorizationContext, Resource, Subject } from './subject';

export type ConditionCode =
  | 'RESOURCE_OWNED_BY_SUBJECT'
  | 'HAS_MULTIPLE_ROLES'
  | 'DEMO_TOOLS_ENABLED'
  | 'TARGET_IS_DEMO_ACCOUNT'
  | 'TARGET_NOT_ACTIVATED'
  | 'TARGET_NOT_DISABLED'
  | 'TARGET_DISABLED'
  | 'TARGET_NOT_SELF'
  | 'ROLE_NOT_REVOKED'
  | 'ROLE_HOLDS_BAR_STANDING'
  | 'DEMO_TARGET_OPEN_TO_LIFECYCLE'
  | 'DEMO_MODE'
  | 'DRAFT_OWNED_BY_SUBJECT'
  | 'BRIEF_DRAFT_OWNED'
  | 'DRAFT_OPEN'
  | 'PAPER_DRAFT_PAID'
  | 'DRAFT_NOT_PAID'
  | 'ELECTRONIC_DRAFT_SIGNED'
  | 'INTENT_OWNED_BY_SUBJECT'
  | 'INTENT_PENDING'
  | 'FILER_IDENTITY_VERIFIED'
  | 'COURT_OF_SUBJECT'
  | 'PRESIDENT_OR_DEPUTY'
  | 'DELEGATION_NOT_ENDED'
  | 'ORGANIZATION_OF_SUBJECT'
  | 'TARGET_IS_UNIT_STAFF'
  | 'ALLOCATES_ORGANISATION_FILES'
  | 'REACHES_EVERY_ORGANISATION_FILE'
  | 'ASSISTS_A_LAWYER'
  | 'ASSISTANT_OF_OWN_FIRM'
  | 'DELEGATION_OF_SUBJECT_OR_HIS_FIRM'
  | 'ASSISTANT_DELEGATION_RUNNING'
  | 'FOLLOWS_HEARING'
  | 'PRESIDES_HEARING'
  | 'COMPOSITION_OPEN'
  | 'SESSION_OPENABLE'
  | 'SESSION_CLOSABLE'
  | 'HEARING_MODE_OPEN'
  | 'SIGNS_REGISTER'
  | 'REGISTER_TURN';

export type ConditionFailure = 'NOT_FOUND' | 'CONDITION_NOT_MET' | 'MODE_NOT_PERMITTED';

interface ConditionDefinition {
  readonly onFail: ConditionFailure;
  readonly test: (subject: Subject, resource: Resource | undefined, context: AuthorizationContext) => boolean;
}

/** The platform's time, without which nothing that depends on the day of a hearing is decided. */
function platformTime(context: AuthorizationContext): Date {
  if (!context.now) throw new Error('authorize: platform time is required for a hearing');
  return context.now;
}

export const CONDITIONS: Readonly<Record<ConditionCode, ConditionDefinition>> = {
  RESOURCE_OWNED_BY_SUBJECT: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' && resource?.kind === 'notification' && resource.ownerUserId === subject.userId,
  },
  HAS_MULTIPLE_ROLES: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject) => subject.kind === 'user' && subject.roleCount > 1,
  },
  DEMO_TOOLS_ENABLED: {
    onFail: 'MODE_NOT_PERMITTED',
    test: (_subject, _resource, context) => context.mode === 'demo' && context.demoToolsEnabled,
  },
  TARGET_IS_DEMO_ACCOUNT: {
    // A non-demo account is answered exactly like an unknown one.
    onFail: 'NOT_FOUND',
    test: (_subject, resource) => resource?.kind === 'demo-account' && resource.isDemo,
  },
  TARGET_NOT_ACTIVATED: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'account' && !resource.activated,
  },
  TARGET_NOT_DISABLED: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'account' && !resource.disabled,
  },
  // Phase 3, شطر 5ب (decision 130): the account's lifecycle.
  TARGET_DISABLED: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'account' && resource.disabled,
  },
  TARGET_NOT_SELF: {
    // Nobody disables his own account nor withdraws his own capacity: the administration would lock itself out.
    onFail: 'CONDITION_NOT_MET',
    test: (subject, resource) =>
      subject.kind === 'user' && (resource?.kind === 'account' || resource?.kind === 'role-assignment') && resource.userId !== subject.userId,
  },
  ROLE_NOT_REVOKED: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'role-assignment' && !resource.revoked,
  },
  ROLE_HOLDS_BAR_STANDING: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'role-assignment' && holdsBarStanding(resource.role),
  },
  DEMO_TARGET_OPEN_TO_LIFECYCLE: {
    // In the demo environment every visitor may act as the demo administrator: of the demo accounts, only those
    // set apart for it are disabled, changed or lose a capacity, so the demo never loses its staff (F3-R-07).
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource, context) =>
      (resource?.kind === 'account' || resource?.kind === 'role-assignment') && (context.mode !== 'demo' || !resource.isDemo || resource.lifecycleDemo),
  },
  DEMO_MODE: {
    // The page «مكونات بيئة العرض» exists in the demo environment only.
    onFail: 'MODE_NOT_PERMITTED',
    test: (_subject, _resource, context) => context.mode === 'demo',
  },
  DRAFT_OWNED_BY_SUBJECT: {
    // A filing draft is its author's alone (Phase 2 memo, row 2): a lawyer's
    // electronic draft, or a registry clerk's paper draft at the clerk's court.
    // Anyone else meets a draft that does not exist.
    onFail: 'NOT_FOUND',
    // Bound to the role assignment that opened it (decision 120; memo row 36): a user who holds two
    // roles meets, under the other, a draft that does not exist, so that a litigant's draft is never
    // signed as a lawyer's, nor the reverse.
    test: (subject, resource) => {
      if (subject.kind !== 'user' || resource?.kind !== 'filing-draft') return false;
      // What an assistant prepares for the lawyer who delegated him (lot 4ي): his own preparations alone, electronic only.
      if (subject.role === 'LAWYER_ASSISTANT') return resource.channel === 'ELECTRONIC' && preparesDraftOf(subject, resource);
      if (resource.ownerUserId !== subject.userId) return false;
      if (resource.ownerRoleAssignmentId !== subject.roleAssignmentId) return false;
      if (resource.channel === 'ELECTRONIC') return subject.role === 'LAWYER' || subject.role === 'LITIGANT';
      return subject.role === 'CLERK_REGISTRATION' && subject.courtId !== null && subject.courtId === resource.courtId;
    },
  },
  BRIEF_DRAFT_OWNED: {
    // A brief being drafted is its author's alone, not yet filed (lot 4ب): counsel's electronic draft, the registration
    // clerk's paper draft. Anyone else meets a draft that does not exist.
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      resource?.kind === 'brief-draft' &&
      !resource.filed &&
      // Or prepared by the assistant for the lawyer who delegated him (lot 4ي).
      (subject.role === 'LAWYER_ASSISTANT'
        ? resource.channel === 'ELECTRONIC' && preparesDraftOf(subject, resource)
        : resource.ownerUserId === subject.userId && (resource.channel === 'ELECTRONIC' ? subject.role === 'LAWYER' : subject.role === 'CLERK_REGISTRATION')),
  },
  DRAFT_OPEN: {
    onFail: 'CONDITION_NOT_MET',
    // What the lawyer signed or paid is not his assistant's to change (lot 4ي): the change would void the signature.
    test: (subject, resource) =>
      resource?.kind === 'filing-draft' &&
      resource.status === 'DRAFT' &&
      !(subject.kind === 'user' && subject.role === 'LAWYER_ASSISTANT' && (resource.signed || resource.paid)),
  },
  PAPER_DRAFT_PAID: {
    // «لا يتم الإيداع بلا أداء» (prompt, «الأداء»; Phase 2 memo, row 3). On paper the clerk's
    // «المصادقة على البطاقة وتسليم الوصل» follows the counter payment (decisions 59 and 60). On the
    // electronic channel the lawyer signs before «أداء الرسوم القضائية», and the payment that succeeds
    // registers the file (decision 120): signing needs no payment.
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'filing-draft' && (resource.channel === 'ELECTRONIC' || resource.paid),
  },
  DRAFT_NOT_PAID: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'filing-draft' && !resource.paid,
  },
  ELECTRONIC_DRAFT_SIGNED: {
    // No payment opens for an electronic draft whose signature does not stand (decision 120; memo row 30).
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'filing-draft' && (resource.channel === 'PAPER' || resource.signed),
  },
  INTENT_OWNED_BY_SUBJECT: {
    // Whoever opened it, under the role assignment that owns its draft (decision 120; memo row 36).
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      resource?.kind === 'payment-intent' &&
      resource.ownerUserId === subject.userId &&
      resource.ownerRoleAssignmentId === subject.roleAssignmentId,
  },
  INTENT_PENDING: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'payment-intent' && resource.status === 'PENDING',
  },
  FILER_IDENTITY_VERIFIED: {
    // A litigant whose identity is not verified neither signs nor pays (decision 120; memo row 38): he
    // would file in a name he does not prove. The lawyer's and the clerk's roles are verified when granted.
    onFail: 'CONDITION_NOT_MET',
    test: (subject) => subject.kind === 'user' && (subject.role !== 'LITIGANT' || subject.verificationStatus !== 'UNVERIFIED'),
  },
  COURT_OF_SUBJECT: {
    // The president acts in his own court only: another court, or its delegation, does not exist for him.
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      (resource?.kind === 'court' || resource?.kind === 'court-delegation') &&
      subject.courtId !== null &&
      subject.courtId === resource.courtId,
  },
  PRESIDENT_OR_DEPUTY: {
    // The court's president, or the judge he delegated while the delegation is in force (decision 87).
    // To anyone else the court's assignment screen does not exist.
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      resource?.kind === 'court' &&
      (subject.role === 'COURT_PRESIDENT' || (DEPUTY_ROLES.includes(subject.role) && resource.presidentDeputyUserIds.includes(subject.userId))),
  },
  DELEGATION_NOT_ENDED: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'court-delegation' && !resource.ended,
  },
  // Phase 3, lot 7: the space of an organisation is its own staff's; another organisation, or its staff, does not exist for them.
  ORGANIZATION_OF_SUBJECT: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      (resource?.kind === 'organization' || resource?.kind === 'organization-staff') &&
      subject.organizationId !== null &&
      subject.organizationId === resource.organizationId,
  },
  // The supervisor attaches to a unit, or names his deputy, a staff member of the litigation service whose role stands:
  // never himself nor another supervisor, never a role of another kind (study: «ويمنح الصلاحيات لموظفي مصلحة المنازعات»).
  TARGET_IS_UNIT_STAFF: {
    onFail: 'NOT_FOUND',
    test: (_subject, resource) => resource?.kind === 'organization-staff' && resource.role === 'PUBLIC_ADMIN_LITIGATION' && !resource.revoked,
  },
  ALLOCATES_ORGANISATION_FILES: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject) => subject.kind === 'user' && allocatesOrganisationFiles(subject),
  },
  // Whoever reaches every file of the organisation (lot 8, F3-45): its supervisor, his deputy for service, the agent.
  REACHES_EVERY_ORGANISATION_FILE: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject) => subject.kind === 'user' && organisationReach(subject).kind === 'ALL',
  },
  // Phase 4, lot 4ي: «حساب المكتب». An assistant nobody delegated prepares nothing.
  ASSISTS_A_LAWYER: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject) => subject.kind === 'user' && delegatingLawyers(subject).length > 0,
  },
  // An assistant of the lawyer's own firm, whose capacity stands: any other does not exist for him.
  ASSISTANT_OF_OWN_FIRM: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      resource?.kind === 'office-assistant' &&
      subject.organizationId !== null &&
      subject.organizationId === resource.organizationId &&
      isLawyerAssistantRole(resource.role) &&
      resource.usable,
  },
  // The lawyer who granted it, or the manager of the firm it was granted in.
  DELEGATION_OF_SUBJECT_OR_HIS_FIRM: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) =>
      subject.kind === 'user' &&
      resource?.kind === 'office-delegation' &&
      (resource.lawyerUserId === subject.userId || (subject.firmManager === true && subject.organizationId !== null && subject.organizationId === resource.organizationId)),
  },
  ASSISTANT_DELEGATION_RUNNING: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource) => resource?.kind === 'office-delegation' && !resource.ended,
  },
  // Phase 5, lot 5أ: a hearing is its panel's; to another panel, or another court, it does not exist.
  FOLLOWS_HEARING: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) => subject.kind === 'user' && resource?.kind === 'hearing' && followsHearing(subject, resource.snapshot),
  },
  PRESIDES_HEARING: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) => subject.kind === 'user' && resource?.kind === 'hearing' && presidesHearing(subject, resource.snapshot),
  },
  COMPOSITION_OPEN: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource, context) => resource?.kind === 'hearing' && compositionOpen(resource.snapshot, platformTime(context)),
  },
  // Lot 5ب: «عقد الجلسة» and «رفع الجلسة», by who fixed the composition that sits.
  SESSION_OPENABLE: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject, resource, context) => subject.kind === 'user' && resource?.kind === 'hearing' && sessionOpenable(subject, resource.snapshot, platformTime(context)),
  },
  SESSION_CLOSABLE: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject, resource) => subject.kind === 'user' && resource?.kind === 'hearing' && sessionClosable(subject, resource.snapshot),
  },
  HEARING_MODE_OPEN: {
    onFail: 'CONDITION_NOT_MET',
    test: (_subject, resource, context) => resource?.kind === 'hearing' && modeOpen(resource.snapshot, platformTime(context)),
  },
  // Lot 5ج: «سجل الجلسة» is signed by the clerk and the president of the composition that sat, each in his turn.
  SIGNS_REGISTER: {
    onFail: 'NOT_FOUND',
    test: (subject, resource) => subject.kind === 'user' && resource?.kind === 'hearing' && signsRegister(subject, resource.snapshot),
  },
  REGISTER_TURN: {
    onFail: 'CONDITION_NOT_MET',
    test: (subject, resource) => subject.kind === 'user' && resource?.kind === 'hearing' && registerTurn(subject, resource.snapshot),
  },
};
