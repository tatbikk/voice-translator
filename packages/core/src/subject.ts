import type { HearingSnapshot } from './procedure/hearing-day';
import type { CaseSnapshot, EnvelopeSnapshot } from './procedure/snapshot';
import type { BarStanding } from './lifecycle';
import type { RoleCode } from './roles';

export type VerificationStatus = 'VERIFIED_SIMULATED' | 'VERIFIED' | 'UNVERIFIED';

/** Who is asking. Built by the server from the session; never from client input. */
export type Subject =
  | { readonly kind: 'anonymous' }
  | {
      readonly kind: 'user';
      readonly userId: string;
      readonly role: RoleCode;
      readonly roleAssignmentId: string;
      readonly courtId: string | null;
      /** the panel of a judge's role assignment */
      readonly panelId: string | null;
      readonly organizationId: string | null;
      /** the sub-account (unit) of the organisation a staff member is attached to (Phase 3, lot 7) */
      readonly organizationUnitId?: string | null;
      /** the staff member the supervisor named to receive service for the organisation (Phase 3, lot 7) */
      readonly serviceDeputy?: boolean;
      /** the lawyers who delegated this assistant of their firm, whose capacity stands (art. 625; Phase 4, lot 4ي): the server reads them for each request */
      readonly delegatingLawyerUserIds?: readonly string[];
      /** the lawyer who manages his firm («مسير الشركة المدنية المهنية»; lot 4ي) */
      readonly firmManager?: boolean;
      readonly isDemoAccount: boolean;
      readonly roleCount: number;
      readonly verificationStatus: VerificationStatus;
    };

export type UserSubject = Extract<Subject, { kind: 'user' }>;

/**
 * Who may see a document of a file (schema enum DocumentVisibility): everyone
 * the file is open to; its depositor and the judges and staff of the file's
 * court (the application as uploaded in Word, decision 71); the party it is addressed to and the court (its
 * summons, the service copy of its warning: Phase 3, lot 5د); the panel; the judge; the party that filed it and the
 * court (a brief and its exhibits not yet served: Phase 4, lot 4ب, س74).
 */
export type DocumentVisibility = 'CASE' | 'DEPOSITOR_AND_COURT' | 'ADDRESSEE' | 'PANEL' | 'JUDGE' | 'PARTY_AND_COURT';

/** The resource an action applies to, as far as authorization needs to know it. */
export type Resource =
  | { readonly kind: 'notification'; readonly ownerUserId: string }
  | {
      readonly kind: 'account';
      readonly userId: string;
      readonly isDemo: boolean;
      readonly activated: boolean;
      readonly disabled: boolean;
      readonly role: RoleCode | null;
      /** a demo account open to the lifecycle acts in the demo environment (review of شطر 5ب, F3-R-07) */
      readonly lifecycleDemo: boolean;
    }
  /** a role assignment of an account, for «سحب الصفة» and «تغيير وضعية المحامي» (Phase 3, شطر 5ب; decision 130) */
  | {
      readonly kind: 'role-assignment';
      readonly roleAssignmentId: string;
      readonly userId: string;
      readonly role: RoleCode;
      readonly revoked: boolean;
      readonly barStanding: BarStanding;
      readonly isDemo: boolean;
      readonly lifecycleDemo: boolean;
    }
  /** the role is null when the request names no known role (the body is validated after authorization) */
  | { readonly kind: 'account-draft'; readonly role: RoleCode | null }
  | { readonly kind: 'demo-account'; readonly userId: string; readonly isDemo: boolean }
  /** a case file, as the server built it from the database for this request */
  | { readonly kind: 'case'; readonly snapshot: CaseSnapshot }
  /** one document of a case file, with the visibility the file gives it and the user who deposited it */
  | {
      readonly kind: 'case-document';
      readonly snapshot: CaseSnapshot;
      readonly visibility: DocumentVisibility;
      readonly documentId: string;
      /** null for what the platform printed */
      readonly depositorUserId: string | null;
      /** the party a document of visibility ADDRESSEE is addressed to (lot 5د) */
      readonly addresseePartyId?: string | null;
      /** the party that filed it: a document of visibility PARTY_AND_COURT is read by whoever stands for it (lot 4ب) */
      readonly depositorPartyId?: string | null;
    }
  /** one document of a file, asked for by the expert of its mission (Phase 4, lot 4هـ; art. 625) */
  | { readonly kind: 'mission-document'; readonly snapshot: CaseSnapshot; readonly documentId: string }
  /** the report an expert drafts, his alone, before he deposits it (Phase 4, lot 4هـ) */
  | { readonly kind: 'report-draft'; readonly snapshot: CaseSnapshot; readonly ownerUserId: string; readonly filed: boolean }
  /** a bailiff's envelope */
  | { readonly kind: 'envelope'; readonly snapshot: EnvelopeSnapshot }
  /** a filing not yet made (Phase 2) */
  | { readonly kind: 'new-filing' }
  /**
   * A filing draft (Phase 2): its author alone may see it, under the role he opened
   * it with. Electronic drafts belong to a lawyer or to a litigant filing for
   * himself (decision 120), paper drafts to a registry clerk of the draft's court.
   * `paid` is true when a successful payment covers the draft's current claims;
   * `signed`, when the lawyer's signature of an electronic draft stands, bound to
   * the draft as it is now (decision 120).
   */
  | {
      readonly kind: 'filing-draft';
      readonly ownerUserId: string;
      /** the role assignment that opened the draft: its owner under another role meets no draft (decision 120) */
      readonly ownerRoleAssignmentId: string;
      readonly channel: 'ELECTRONIC' | 'PAPER';
      readonly courtId: string | null;
      readonly status: 'DRAFT' | 'FILED';
      readonly paid: boolean;
      readonly signed: boolean;
      /** the assistant who prepares it for its owner, the lawyer who delegated him (lot 4ي); null for the owner's own */
      readonly preparedByUserId?: string | null;
    }
  /**
   * A brief being drafted (Phase 4, lot 4ب), its author's alone: counsel's for his party (ELECTRONIC), the registration
   * clerk's for a paper brief (PAPER). Its author may write it while he may still file it in the file.
   */
  | {
      readonly kind: 'brief-draft';
      readonly snapshot: CaseSnapshot;
      readonly ownerUserId: string;
      readonly channel: 'ELECTRONIC' | 'PAPER';
      readonly filed: boolean;
      /** the assistant who prepares it for its owner (lot 4ي) */
      readonly preparedByUserId?: string | null;
    }
  /** a payment opened on the simulated gateway (Phase 2), by its owner, under the role assignment that owns its draft */
  | {
      readonly kind: 'payment-intent';
      readonly ownerUserId: string;
      readonly ownerRoleAssignmentId: string;
      readonly status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
    }
  /** the litigant's own contact details (Phase 3) */
  | { readonly kind: 'own-contact'; readonly userId: string }
  /**
   * A court, for what its president and his deputy do in it outside any file (Phase 3, decisions 87
   * and 113), with the judges delegated in force at the platform's time.
   */
  | { readonly kind: 'court'; readonly courtId: string; readonly presidentDeputyUserIds: readonly string[] }
  /** a hearing of a panel, with the composition fixed for it (Phase 5, lot 5أ) */
  | { readonly kind: 'hearing'; readonly snapshot: HearingSnapshot }
  /** a delegation of the court's president to a judge (decision 87) */
  | { readonly kind: 'court-delegation'; readonly courtId: string; readonly ended: boolean }
  /** an organisation, for what its supervisor and its deputy do in its space (art. 626; Phase 3, lot 7) */
  | { readonly kind: 'organization'; readonly organizationId: string }
  /** a role assignment of an organisation's staff, which its supervisor attaches to a unit (Phase 3, lot 7) */
  | { readonly kind: 'organization-staff'; readonly organizationId: string | null; readonly role: RoleCode; readonly revoked: boolean }
  /** a role assignment a lawyer would delegate (lot 4ي): usable when its account is enabled and its capacity stands */
  | { readonly kind: 'office-assistant'; readonly organizationId: string | null; readonly role: RoleCode; readonly usable: boolean }
  /** the delegation of an assistant by a lawyer of the firm (lot 4ي) */
  | { readonly kind: 'office-delegation'; readonly organizationId: string; readonly lawyerUserId: string; readonly ended: boolean };

export type ResourceKind = Resource['kind'];

export interface AuthorizationContext {
  readonly mode: 'demo' | 'production';
  readonly demoToolsEnabled: boolean;
  /** platform time; required to decide any action on a case file or an envelope */
  readonly now?: Date;
}
