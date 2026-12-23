// The declarative action table (contract §4.2). Every button of the interface is
// an entry of this table, and the list of available actions is computed from
// it, never from a second list. A legal specialist can read it without reading
// the rest of the code: who may act, under which condition, at which level, on
// which legal basis, and what the confirmation window says.
import type { ConditionCode } from './conditions';
import type { Holder } from './procedure/conditions';
import { PROCEDURE_ACTIONS, type ProcedureAction } from './procedure/transitions';
import { DEPUTY_ROLES, HEARING_PRESIDENTS, PANEL_ROLES } from './procedure/conditions';
import { ruleInForce } from './rules/in-force';
import { lawArticles, PLATFORM_ADMINISTRATION, type LegalBasis } from './legal-basis';
import { ROLES, type RoleCode } from './roles';
import type { Resource, ResourceKind } from './subject';

/** The three levels of the conception (decisions 95 and 111): human decision, script, AI assistance confirmed by a human. */
export type ActionLevel = 'HUMAN_DECISION' | 'SCRIPT' | 'AI_ASSIST';

export const ACTION_CODES = [
  'dashboard.view',
  'notifications.view-own',
  'notifications.mark-read-own',
  'account.view-own',
  'account.switch-role',
  'admin.accounts.list',
  'admin.accounts.create',
  'admin.accounts.reissue-activation',
  // Phase 3, شطر 5ب: the account's lifecycle (decision 130).
  'admin.accounts.disable',
  'admin.accounts.enable',
  'admin.roles.revoke',
  'admin.lawyers.standing',
  'case.view',
  'case.actions.list',
  'case.document.read',
  'events.chain-status.view',
  'environment.view',
  'demo.accounts.list',
  'demo.account.switch',
  'demo.outbox.view',
  // Phase 2: the filing path, the simulated payment, the registry office, the
  // cashier, the prosecution's referrals, the register lookup, the list of files.
  'filing.drafts.list',
  'filing.draft.read',
  'filing.draft.edit',
  'filing.draft.pay',
  'filing.draft.submit',
  'payment.view',
  'payment.simulate',
  'registers.commercial.lookup',
  'registry.incoming.list',
  'cashier.ledger.view',
  'prosecution.referrals.list',
  'cases.list',
  // Phase 3: the president's delegation to a judge of his court (decision 87).
  'court.delegation.grant',
  'court.delegation.end',
  'court.assignment.list',
  'court.distribution.view',
  'court.files.list',
  'case.file.open',
  // Phase 3, lot 4هـ: «جدول الجلسة» (art. 90).
  'court.hearing-roll.view',
  // Phase 3, شطر 5أ: «مكتب التبليغ», «طيات جاهزة» and «لوحة التتبع» (arts. 83 to 85).
  'court.service-office.view',
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: the outage register (art. 639; decisions 110, 111 and 137).
  'admin.outages.list',
  'admin.outages.record',
  'admin.outages.end',
  'admin.outages.bulletin',
  'court.outage-files.list',
  // Phase 3, lot 6أ: «صندوق الطيات المسندة» and one envelope of the bailiff (art. 634; decision 140).
  'bailiff.envelopes.view',
  'envelope.view',
  // Phase 3, lot 7: «فضاء الإدارات والمؤسسات والجماعات الترابية» (art. 626).
  'organization.space.view',
  'organization.contacts.manage',
  'organization.units.manage',
  'organization.staff.manage',
  'organization.case.allocate',
  // Phase 3, lot 8 (F3-45): «سجل الاطلاع», decided by the table like any other read.
  'organization.opening-log.view',
  // Phase 3, lot 8: «سجل الوصولات» (conception, line 191; arts. 628 and 629).
  'receipts.list',
  // Phase 4, lot 4ب: «الإدلاء بالنيابة», from the lawyer's own space (decision 100; art. 102).
  'counsel.appearance.file',
  // «إيداع مذكرة» (lot 4ب): a brief drafted, then filed by its act (case.brief.file or case.brief.file-paper).
  'brief.draft.create',
  'brief.draft.edit',
  // Phase 4, lot 4هـ: «فضاء الخبير» (arts. 119, 120 and 625): his missions, the notice of one, a document of it, and the
  // report he drafts; never the case page.
  'expert.missions.list',
  'case.mission.view',
  'case.mission.document.read',
  'case.mission.report-draft.create',
  'case.mission.report-draft.edit',
  // Phase 4, lot 4ي: «حساب المكتب» (art. 625): the lawyer's assistants and his firm.
  'office.view',
  'office.assistant.delegate',
  'office.delegation.end',
  'filing.draft.prepare',
  'admin.lawyers.firm',
  // Phase 4, lot 4ك: the tools of the spaces: the judge's private notes (س67), his calculator, the whole file downloaded by a
  // party (art. 102), and the lawyer's calendar of time limits (conception, line 177).
  'case.judge-notes.write',
  'case.calculator.use',
  'case.file.download',
  'deadlines.calendar.view',
  // Phase 5, lot 5أ: the roll of one hearing with its indicators, the composition fixed for it, how it is held, and «ورقة الجلسة».
  'hearing.roll.view',
  'hearing.composition.fix',
  'hearing.mode.decide',
  // lot 5ب
  'hearing.session.open',
  'hearing.session.raise',
  // lot 5ج
  'hearing.register.sign',
  'case.hearing-sheet.view',
  // Phase 8, lot 8أ: «إعدادات الذكاء الاصطناعي» (art. 624; decision 302): the providers' keys, the models of each function, its
  // trial and its activation in each court.
  'admin.ai.view',
  'admin.ai.key.add',
  'admin.ai.key.replace',
  'admin.ai.key.settings',
  'admin.ai.key.delete',
  'admin.ai.key.test',
  'admin.ai.assignment.set',
  'admin.ai.trial.run',
  'admin.ai.function.activate',
  'admin.ai.function.deactivate',
  'admin.ai.user-cap.set',
] as const;

type BaseActionCode = (typeof ACTION_CODES)[number];

/** Every action: the platform actions above and the procedure's (procedure/transitions.ts). */
export type ActionCode = BaseActionCode | `case.${string}` | `envelope.${string}` | `filing.${string}` | `litigant.${string}`;

/** Who may hold the action, before conditions are evaluated. */
export type ActionHolders =
  | readonly RoleCode[]
  /** any user with an active session, whatever the role */
  | 'ANY_ACTIVE_USER'
  /** anyone past the visitor gate, with or without a session (demo tools only) */
  | 'ANY_VISITOR';

export interface ActionRule {
  readonly code: ActionCode;
  readonly level: ActionLevel;
  /** i18n keys: the button label and the three lines of the confirmation window */
  readonly labelKey: string;
  readonly effectKey: string;
  readonly notifiedKey: string;
  readonly legalBasis: LegalBasis | ((resource: Resource | undefined, onDay?: string) => LegalBasis);
  /** true for every state-changing action shown as a button: it opens the confirmation window */
  readonly confirm: boolean;
  readonly holders: ActionHolders;
  readonly requires: readonly ConditionCode[];
  /** the kind of resource the action applies to, or null for actions without resource */
  readonly resourceKind: ResourceKind | null;
  /** false for an access that is not a button of the action bar (opening the case page) */
  readonly button: boolean;
  /** the procedural transition, for the actions of the procedure */
  readonly procedure?: ProcedureAction;
  /** for access actions to a case: who may hold them, and in which relation with the file */
  readonly caseHolders?: readonly Holder[];
}

/**
 * Basis of creating an account, by the role it carries:
 * internal users of the information system (art. 624), professional accounts
 * (art. 625), public-law persons (art. 626), private-law persons (art. 627).
 */
export const ACCOUNT_CREATION_BASIS = [
  {
    version: '2026-08-23.1',
    /** entry into force of Law 58.25: six months after its publication on 23 February 2026 (art. 643) */
    validFrom: '2026-08-23',
    validTo: null,
    articles: { INTERNAL: [624], PROFESSIONAL: [625], PUBLIC_PERSON: [626], PRIVATE_PERSON: [627] },
  },
] as const satisfies readonly {
  version: string;
  validFrom: string;
  validTo: string | null;
  articles: Readonly<Record<string, readonly number[]>>;
}[];

export function accountCreationBasis(resource: Resource | undefined, onDay?: string): LegalBasis {
  const role = resource?.kind === 'account-draft' || resource?.kind === 'account' || resource?.kind === 'role-assignment' ? resource.role : null;
  if (!role) return PLATFORM_ADMINISTRATION;
  // The table in force on the day of the act; before the law's entry into
  // force, the first table (accounts are created to prepare it).
  const table = (onDay ? ruleInForce(ACCOUNT_CREATION_BASIS, onDay) : null) ?? ACCOUNT_CREATION_BASIS[0];
  return lawArticles(...table.articles[ROLES[role].accountBasis]);
}

const JUDGES = ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'] as const;
const CLERKS = [
  'CLERK_REGISTRATION',
  'CLERK_CASHIER',
  'CLERK_NOTIFICATION',
  'CLERK_HEARING',
  'CLERK_COPIES_ENFORCEMENT',
  'CHIEF_CLERK',
] as const;

/**
 * The judges and the staff of the file's court, each in its relation with the
 * file: the court's side of those who may open it. The prosecution and the royal
 * commissioner, though of the court, are not of them (decision 71).
 */
export const COURT_SIDE_HOLDERS: readonly Holder[] = [
  { roles: JUDGES, relations: ['RAPPORTEUR'] },
  { roles: [...JUDGES, 'PANEL_PRESIDENT', 'PANEL_MEMBER'], relations: ['PANEL'] },
  { roles: ['COURT_PRESIDENT', 'ENFORCEMENT_JUDGE', ...CLERKS], relations: ['COURT_STAFF'] },
];

/** The judge the president delegated to assign, while the delegation is in force (decision 87). */
export const PRESIDENT_DEPUTY_HOLDER: Holder = { roles: DEPUTY_ROLES, relations: ['PRESIDENT_DEPUTY'] };

/** Who may open a case file (interface book): each role in its relation with the file. */
export const CASE_VIEW_HOLDERS: readonly Holder[] = [
  { roles: ['LAWYER'], relations: ['COUNSEL'] },
  // The assistant he delegated reads what he reads (art. 625; س28; lot 4ي).
  { roles: ['LAWYER_ASSISTANT'], relations: ['COUNSEL_ASSISTANT'] },
  ...COURT_SIDE_HOLDERS,
  { roles: ['PUBLIC_PROSECUTOR'], relations: ['PROSECUTION'] },
  { roles: ['ROYAL_COMMISSIONER'], relations: ['COMMISSIONER'] },
  { roles: ['LITIGANT'], relations: ['LITIGANT'] },
  { roles: ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'], relations: ['ADMIN_PARTY'] },
  PRESIDENT_DEPUTY_HOLDER,
];

/**
 * The judges of the file, for what is theirs alone (lot 4ك): its rapporteur and the judges of its panel, never the president of the
 * court, its registry nor the prosecution.
 */
const JUDGES_OF_FILE: readonly Holder[] = [
  { roles: JUDGES, relations: ['RAPPORTEUR'] },
  { roles: [...JUDGES, 'PANEL_PRESIDENT', 'PANEL_MEMBER'], relations: ['PANEL'] },
];

/** «للأطراف أو من ينوب عنهم» (art. 102): counsel and the parties themselves; not the assistant of a lawyer (س28). */
const PARTIES_OF_FILE: readonly Holder[] = [
  { roles: ['LAWYER'], relations: ['COUNSEL'] },
  { roles: ['LITIGANT'], relations: ['LITIGANT'] },
  { roles: ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'], relations: ['ADMIN_PARTY'] },
];

/**
 * Who files: the lawyer electronically, and the litigant without a lawyer for himself (decision 120);
 * the registry office on paper.
 */
const FILERS: readonly RoleCode[] = ['LAWYER', 'LITIGANT', 'CLERK_REGISTRATION'];
/** Who prepares a filing: whoever files, and the assistant for the lawyer who delegated him, who neither signs nor pays (lot 4ي). */
const PREPARERS: readonly RoleCode[] = [...FILERS, 'LAWYER_ASSISTANT'];
/** The commercial register is looked up by the lawyer and the registry office only: no harvesting with a litigant's account (memo rows 22 and 40). */
const REGISTER_READERS: readonly RoleCode[] = ['LAWYER', 'CLERK_REGISTRATION'];

const keys = (code: ActionCode) => ({
  labelKey: `actions.${code}.label`,
  effectKey: `actions.${code}.effect`,
  notifiedKey: `actions.${code}.notified`,
});

const rule = (
  code: ActionCode,
  definition: Omit<ActionRule, 'code' | 'labelKey' | 'effectKey' | 'notifiedKey' | 'button'> & { button?: boolean },
): ActionRule => ({ code, ...keys(code), button: true, ...definition });

const BASE_ACTIONS: Readonly<Record<BaseActionCode, ActionRule>> = {
  'dashboard.view': rule('dashboard.view', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_ACTIVE_USER',
    requires: [],
    resourceKind: null,
  }),
  'notifications.view-own': rule('notifications.view-own', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_ACTIVE_USER',
    requires: [],
    resourceKind: null,
  }),
  'notifications.mark-read-own': rule('notifications.mark-read-own', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_ACTIVE_USER',
    requires: ['RESOURCE_OWNED_BY_SUBJECT'],
    resourceKind: 'notification',
  }),
  'account.view-own': rule('account.view-own', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_ACTIVE_USER',
    requires: [],
    resourceKind: null,
  }),
  'account.switch-role': rule('account.switch-role', {
    level: 'HUMAN_DECISION',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_ACTIVE_USER',
    requires: ['HAS_MULTIPLE_ROLES'],
    resourceKind: null,
  }),
  'admin.accounts.list': rule('admin.accounts.list', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.accounts.create': rule('admin.accounts.create', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: 'account-draft',
  }),
  'admin.accounts.reissue-activation': rule('admin.accounts.reissue-activation', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_ACTIVATED', 'TARGET_NOT_DISABLED'],
    resourceKind: 'account',
  }),
  // «تعطيل الحساب», «إعادة تفعيل الحساب», «سحب الصفة» and «تغيير وضعية المحامي» (Phase 3, شطر 5ب; decision 130): the
  // administrator's decision, on a documented request, after re-authentication, never on his own account. The legal
  // basis is the account's (arts. 624 to 627), as at its creation.
  'admin.accounts.disable': rule('admin.accounts.disable', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_SELF', 'DEMO_TARGET_OPEN_TO_LIFECYCLE', 'TARGET_NOT_DISABLED'],
    resourceKind: 'account',
  }),
  'admin.accounts.enable': rule('admin.accounts.enable', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_SELF', 'DEMO_TARGET_OPEN_TO_LIFECYCLE', 'TARGET_DISABLED'],
    resourceKind: 'account',
  }),
  'admin.roles.revoke': rule('admin.roles.revoke', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_SELF', 'DEMO_TARGET_OPEN_TO_LIFECYCLE', 'ROLE_NOT_REVOKED'],
    resourceKind: 'role-assignment',
  }),
  'admin.lawyers.standing': rule('admin.lawyers.standing', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_SELF', 'DEMO_TARGET_OPEN_TO_LIFECYCLE', 'ROLE_NOT_REVOKED', 'ROLE_HOLDS_BAR_STANDING'],
    resourceKind: 'role-assignment',
  }),
  'case.view': rule('case.view', {
    // The case page: whoever has a relation with the file (interface book,
    // «العناصر المشتركة»), never the system administration (rule 8 of the prompt).
    level: 'SCRIPT',
    legalBasis: lawArticles(624, 630),
    confirm: false,
    button: false,
    holders: CASE_VIEW_HOLDERS.flatMap((h) => h.roles),
    caseHolders: CASE_VIEW_HOLDERS,
    requires: [],
    resourceKind: 'case',
  }),
  'case.actions.list': rule('case.actions.list', {
    // «الإجراءات المتاحة» over the interface (review P1-A-03): whoever may open
    // the file, and those the file knows through a mission of their own, the
    // expert and the garnishee bank, who act in it without seeing the whole file.
    level: 'SCRIPT',
    legalBasis: lawArticles(624, 630),
    confirm: false,
    button: false,
    holders: [...CASE_VIEW_HOLDERS.flatMap((h) => h.roles), 'EXPERT', 'GARNISHEE_BANK'],
    // The expert from his appointment, whose acts begin with accepting or declining it (lot 4هـ).
    caseHolders: [...CASE_VIEW_HOLDERS, { roles: ['EXPERT'], relations: ['APPOINTED_EXPERT'] }, { roles: ['GARNISHEE_BANK'], relations: ['GARNISHEE'] }],
    requires: [],
    resourceKind: 'case',
  }),
  'case.document.read': rule('case.document.read', {
    // A document of the file: who may open the file, within the document's
    // visibility (a judgment before pronouncement: the panel, and the clerk when
    // the signature circle reaches him; interface book, «واجهة كتابة الضبط»).
    level: 'SCRIPT',
    legalBasis: lawArticles(631, 637),
    confirm: false,
    button: false,
    holders: CASE_VIEW_HOLDERS.flatMap((h) => h.roles),
    caseHolders: CASE_VIEW_HOLDERS,
    requires: [],
    resourceKind: 'case-document',
  }),
  'events.chain-status.view': rule('events.chain-status.view', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    button: false,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'environment.view': rule('environment.view', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    button: false,
    holders: 'ANY_VISITOR',
    requires: ['DEMO_MODE'],
    resourceKind: null,
  }),
  'demo.accounts.list': rule('demo.accounts.list', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_VISITOR',
    requires: ['DEMO_TOOLS_ENABLED'],
    resourceKind: null,
  }),
  'demo.account.switch': rule('demo.account.switch', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_VISITOR',
    requires: ['DEMO_TOOLS_ENABLED', 'TARGET_IS_DEMO_ACCOUNT'],
    resourceKind: 'demo-account',
  }),
  'demo.outbox.view': rule('demo.outbox.view', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    holders: 'ANY_VISITOR',
    requires: ['DEMO_TOOLS_ENABLED'],
    resourceKind: null,
  }),

  // -------------------------------------------------------------------------
  // Phase 2. A draft is its author's alone (memo row 2); no file is registered
  // without its fee paid (row 3); a filed draft changes no more (row 26). On the
  // electronic channel the lawyer signs before «أداء الرسوم القضائية», and the
  // payment that succeeds registers the file (decision 120, rows 30 and 31).
  'filing.drafts.list': rule('filing.drafts.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(76, 628),
    confirm: false,
    button: false,
    holders: PREPARERS,
    requires: [],
    resourceKind: null,
  }),
  'filing.draft.read': rule('filing.draft.read', {
    level: 'SCRIPT',
    legalBasis: lawArticles(76, 77, 628),
    confirm: false,
    button: false,
    holders: PREPARERS,
    requires: ['DRAFT_OWNED_BY_SUBJECT'],
    resourceKind: 'filing-draft',
  }),
  'filing.draft.edit': rule('filing.draft.edit', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(76, 77, 631),
    confirm: false,
    button: false,
    holders: PREPARERS,
    requires: ['DRAFT_OWNED_BY_SUBJECT', 'DRAFT_OPEN'],
    resourceKind: 'filing-draft',
  }),
  'filing.draft.pay': rule('filing.draft.pay', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(619, 628),
    confirm: false,
    button: false,
    holders: FILERS,
    requires: ['DRAFT_OWNED_BY_SUBJECT', 'DRAFT_OPEN', 'DRAFT_NOT_PAID', 'ELECTRONIC_DRAFT_SIGNED', 'FILER_IDENTITY_VERIFIED'],
    resourceKind: 'filing-draft',
  }),
  'filing.draft.submit': rule('filing.draft.submit', {
    // The electronic filing is signed with the filer's secret (art. 76), the lawyer's
    // or the litigant's who files for himself, before its fee (decision 120); the paper filing bears the handwritten signature of
    // its paper original, and is authenticated after the counter payment.
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(76, 77, 628),
    confirm: true,
    button: false,
    holders: FILERS,
    requires: ['DRAFT_OWNED_BY_SUBJECT', 'DRAFT_OPEN', 'PAPER_DRAFT_PAID', 'FILER_IDENTITY_VERIFIED'],
    resourceKind: 'filing-draft',
  }),
  'payment.view': rule('payment.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(628),
    confirm: false,
    button: false,
    holders: FILERS,
    requires: ['INTENT_OWNED_BY_SUBJECT'],
    resourceKind: 'payment-intent',
  }),
  'payment.simulate': rule('payment.simulate', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(628),
    confirm: false,
    button: false,
    holders: FILERS,
    requires: ['INTENT_OWNED_BY_SUBJECT', 'INTENT_PENDING', 'FILER_IDENTITY_VERIFIED'],
    resourceKind: 'payment-intent',
  }),
  'registers.commercial.lookup': rule('registers.commercial.lookup', {
    level: 'SCRIPT',
    legalBasis: lawArticles(77, 613),
    confirm: false,
    button: false,
    holders: REGISTER_READERS,
    requires: [],
    resourceKind: null,
  }),
  'registry.incoming.list': rule('registry.incoming.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(76, 628),
    confirm: false,
    button: false,
    holders: ['CLERK_REGISTRATION'],
    requires: [],
    resourceKind: null,
  }),
  'cashier.ledger.view': rule('cashier.ledger.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(119, 619, 628),
    confirm: false,
    button: false,
    holders: ['CLERK_CASHIER'],
    requires: [],
    resourceKind: null,
  }),
  'prosecution.referrals.list': rule('prosecution.referrals.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(18, 20, 90),
    confirm: false,
    button: false,
    holders: ['PUBLIC_PROSECUTOR'],
    requires: [],
    resourceKind: null,
  }),
  'cases.list': rule('cases.list', {
    // The list of files: whoever may open a file; each file is then shown only
    // if the core relates the user to it (case.view).
    level: 'SCRIPT',
    legalBasis: lawArticles(624, 630),
    confirm: false,
    button: false,
    holders: [...new Set(CASE_VIEW_HOLDERS.flatMap((h) => h.roles))],
    requires: [],
    resourceKind: null,
  }),
  // «رئيس المحكمة أو من ينوب عنه» (arts. 101 and 628): the president names a judge of his
  // court who assigns in his stead for a dated period, signed with his secret (decision 87).
  // The deputy's relation with a file is read from the delegations in force (PRESIDENT_DEPUTY).
  'court.delegation.grant': rule('court.delegation.grant', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(101, 628),
    confirm: true,
    holders: ['COURT_PRESIDENT'],
    requires: ['COURT_OF_SUBJECT'],
    resourceKind: 'court',
  }),
  // «تعيين القاضي المقرر» (the conception, president's interface; study, «شاشة التعيين»): the court's new
  // files waiting for their rapporteur, each with the rule's proposal. Its buttons are the acts of station 3.
  'court.assignment.list': rule('court.assignment.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(101, 628),
    confirm: false,
    button: false,
    holders: ['COURT_PRESIDENT', ...DEPUTY_ROLES],
    requires: ['COURT_OF_SUBJECT', 'PRESIDENT_OR_DEPUTY'],
    resourceKind: 'court',
  }),
  // «قواعد التوزيع» (study, «شاشة قواعد التوزيع»): the rule in force in plain language and the log of
  // its departures with their reasons, for the president and the deputy who reads it (decision 113); the
  // delegations are the president's (the page shows them to him alone, court.delegation.grant).
  'court.distribution.view': rule('court.distribution.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(101, 628),
    confirm: false,
    button: false,
    holders: ['COURT_PRESIDENT', ...DEPUTY_ROLES],
    requires: ['COURT_OF_SUBJECT', 'PRESIDENT_OR_DEPUTY'],
    resourceKind: 'court',
  }),
  // «الولوج إلى جميع الملفات الرائجة بالمحكمة» (the conception, line 199): the court's running files by panel
  // and rapporteur, for its president; each opens on the case page, which the core grants him (COURT_STAFF).
  'court.files.list': rule('court.files.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(624, 630),
    confirm: false,
    button: false,
    holders: ['COURT_PRESIDENT'],
    requires: ['COURT_OF_SUBJECT'],
    resourceKind: 'court',
  }),
  // «ملفات جديدة» (the conception, line 345): the rapporteur opens a file assigned to him from the box,
  // which takes it out of the box; his relation to the file, as for his acts (Phase 3, lot 4a).
  'case.file.open': rule('case.file.open', {
    level: 'SCRIPT',
    legalBasis: lawArticles(101, 628),
    confirm: false,
    button: false,
    holders: [...JUDGES],
    caseHolders: [{ roles: JUDGES, relations: ['RAPPORTEUR'] }],
    requires: [],
    resourceKind: 'case',
  }),
  // «جدول الجلسة» (art. 90; study, «جدول الجلسة»; lot 4هـ, memo row 43): the roll of each hearing of the
  // court, its files by number, panel, room and time, for the court's side of the court and its
  // prosecution, to which it is told. Never counsel nor a party: the public page «جدول الجلسات» stays
  // theirs (art. 90, numbers and panels, no party name).
  'court.hearing-roll.view': rule('court.hearing-roll.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(90),
    confirm: false,
    button: false,
    holders: [...JUDGES, 'PANEL_PRESIDENT', 'PANEL_MEMBER', 'COURT_PRESIDENT', ...CLERKS, 'PUBLIC_PROSECUTOR'],
    requires: ['COURT_OF_SUBJECT'],
    resourceKind: 'court',
  }),
  // «مكتب التبليغ» (study, «واجهة كتابة الضبط»: «ويتلقى مكتب التبليغ في خانة «طيات جاهزة» ما أمر القاضي
  // بتبليغه، وينفذه بزر «تنفيذ»… وتبين لوحة التتبع موقع كل طي»): the notification office of the court, in its own
  // court (Phase 3, شطر 5أ).
  // «سجل الأعطال» (Phase 3, lot «سجل الأعطال والشهادة الورقية»; decision 111): the system administrator records an
  // outage, ends it and records its official bulletin, after re-authentication, in the demo and in production
  // alike; never a demo tool. The extension it passes to the time-limit engine is provisional (art. 639).
  'admin.outages.list': rule('admin.outages.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(639),
    confirm: false,
    button: false,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.outages.record': rule('admin.outages.record', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(639),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.outages.end': rule('admin.outages.end', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(639),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.outages.bulletin': rule('admin.outages.bulletin', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(639),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  // The judge's list of his files whose last day an outage met, «ليتحقق منها القاضي وفق المادة 639» (conception,
  // line 291): his own files only, read by relation in the server.
  'court.outage-files.list': rule('court.outage-files.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(639),
    confirm: false,
    button: false,
    holders: ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'],
    requires: [],
    resourceKind: null,
  }),
  // The bailiff's box: his own envelopes, never a file (conception, «صندوق الطيات المسندة»; lot 6أ).
  'bailiff.envelopes.view': rule('bailiff.envelopes.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(87, 634),
    confirm: false,
    button: false,
    holders: ['BAILIFF'],
    requires: [],
    resourceKind: null,
  }),
  // «فضاء الخبير» (conception, lines 319 to 331; study, «واجهة الخبير»; Phase 4, lot 4هـ): the missions given to the expert,
  // each opened by the core on its file; the notice of an appointment, a document of the open mission, and the report he
  // drafts (authorize.ts: missionDocumentVisible; art. 625: the conception: «فلا يطلع على باقي الملف»).
  'expert.missions.list': rule('expert.missions.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(120, 625),
    confirm: false,
    button: false,
    holders: ['EXPERT'],
    requires: [],
    resourceKind: null,
  }),
  'case.mission.view': rule('case.mission.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(119, 625),
    confirm: false,
    button: false,
    holders: ['EXPERT'],
    caseHolders: [
      { roles: ['EXPERT'], relations: ['APPOINTED_EXPERT'] },
      { roles: ['EXPERT'], relations: ['FILING_EXPERT'] },
    ],
    requires: [],
    resourceKind: 'case',
  }),
  'case.mission.document.read': rule('case.mission.document.read', {
    level: 'SCRIPT',
    legalBasis: lawArticles(625),
    confirm: false,
    button: false,
    holders: ['EXPERT'],
    caseHolders: [
      { roles: ['EXPERT'], relations: ['EXPERT'] },
      { roles: ['EXPERT'], relations: ['FILING_EXPERT'] },
    ],
    requires: [],
    resourceKind: 'mission-document',
  }),
  'case.mission.report-draft.create': rule('case.mission.report-draft.create', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(124, 631),
    confirm: false,
    button: false,
    holders: ['EXPERT'],
    caseHolders: [{ roles: ['EXPERT'], relations: ['EXPERT'] }],
    requires: [],
    resourceKind: 'case',
  }),
  'case.mission.report-draft.edit': rule('case.mission.report-draft.edit', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(124, 631),
    confirm: false,
    button: false,
    holders: ['EXPERT'],
    caseHolders: [{ roles: ['EXPERT'], relations: ['EXPERT'] }],
    requires: [],
    resourceKind: 'report-draft',
  }),
  // One envelope and the printed copy of its document, to its bailiff alone (conception: «فلا يطلع على باقي الملف»).
  'envelope.view': rule('envelope.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(87, 634),
    confirm: false,
    button: false,
    holders: ['BAILIFF'],
    requires: [],
    resourceKind: 'envelope',
  }),
  'court.service-office.view': rule('court.service-office.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(83, 84, 85),
    confirm: false,
    button: false,
    holders: ['CLERK_NOTIFICATION'],
    requires: ['COURT_OF_SUBJECT'],
    resourceKind: 'court',
  }),
  // «فضاء الإدارات والمؤسسات والجماعات الترابية» (art. 626; conception, line 405; study, «واجهة الإدارة العمومية»: «ويشرف
  // عليه مسؤول تعينه الإدارة، ويمنح الصلاحيات لموظفي مصلحة المنازعات»; Phase 3, lot 7). Its staff read it, each within
  // his scope (institution.ts); its supervisor alone records its contacts after a re-authentication, creates its units
  // and attaches its staff to them; he or his deputy for service allocates its files. Never another organisation's.
  'organization.space.view': rule('organization.space.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(626),
    confirm: false,
    button: false,
    holders: ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'],
    requires: ['ORGANIZATION_OF_SUBJECT'],
    resourceKind: 'organization',
  }),
  'organization.contacts.manage': rule('organization.contacts.manage', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(626),
    confirm: true,
    holders: ['PUBLIC_ADMIN_SUPERVISOR'],
    requires: ['ORGANIZATION_OF_SUBJECT'],
    resourceKind: 'organization',
  }),
  'organization.units.manage': rule('organization.units.manage', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(626),
    confirm: true,
    holders: ['PUBLIC_ADMIN_SUPERVISOR'],
    requires: ['ORGANIZATION_OF_SUBJECT'],
    resourceKind: 'organization',
  }),
  'organization.staff.manage': rule('organization.staff.manage', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(626),
    confirm: true,
    holders: ['PUBLIC_ADMIN_SUPERVISOR'],
    requires: ['ORGANIZATION_OF_SUBJECT', 'TARGET_IS_UNIT_STAFF'],
    resourceKind: 'organization-staff',
  }),
  'organization.case.allocate': rule('organization.case.allocate', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(626),
    confirm: true,
    holders: ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION'],
    requires: ['ORGANIZATION_OF_SUBJECT', 'ALLOCATES_ORGANISATION_FILES'],
    resourceKind: 'organization',
  }),
  // «سجل الاطلاع»: the first opening of each document served in the organisation's account, read by whoever reaches
  // every file of the organisation (its supervisor, his deputy for service, the state judicial agent; question 103).
  'organization.opening-log.view': rule('organization.opening-log.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(626),
    confirm: false,
    button: false,
    holders: ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'],
    requires: ['ORGANIZATION_OF_SUBJECT', 'REACHES_EVERY_ORGANISATION_FILE'],
    resourceKind: 'organization',
  }),
  // «سجل الوصولات» (conception, line 191; arts. 628 and 629; Phase 3, lot 8): the receipts of deposit and of payment and
  // the receipt notices of the files the user may read, in one place; each receipt shown only if the core lets the
  // user read that document (case.document.read), as on the file's page.
  'receipts.list': rule('receipts.list', {
    level: 'SCRIPT',
    legalBasis: lawArticles(628, 629),
    confirm: false,
    button: false,
    holders: ['LAWYER', 'LITIGANT'],
    requires: [],
    resourceKind: null,
  }),
  // «الإدلاء بالنيابة» (decision 100; arts. 102 and 628; lot 4ب): a lawyer names a file he does not know by its court and
  // number, and its party by the summons code or the identity number of the case card; the server answers one way for
  // whatever does not match (server/appearances). The file opens to him by the representation it records.
  'counsel.appearance.file': rule('counsel.appearance.file', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(102, 628),
    confirm: true,
    button: false,
    holders: ['LAWYER'],
    requires: [],
    resourceKind: null,
  }),
  // A brief is drafted by whoever may file it in the file (lot 4ب): counsel for his party, the registration clerk on
  // paper. The core decides the filing act on the file too (authorize, briefActOf), so that the draft is written only
  // while it may be filed; a draft is its author's alone.
  'brief.draft.create': rule('brief.draft.create', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(103, 631),
    confirm: false,
    button: false,
    holders: ['LAWYER', 'LAWYER_ASSISTANT', 'CLERK_REGISTRATION'],
    requires: [],
    resourceKind: 'case',
  }),
  'brief.draft.edit': rule('brief.draft.edit', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(103, 631),
    confirm: false,
    button: false,
    holders: ['LAWYER', 'LAWYER_ASSISTANT', 'CLERK_REGISTRATION'],
    requires: ['BRIEF_DRAFT_OWNED'],
    resourceKind: 'brief-draft',
  }),
  // «حساب المكتب» (art. 625; conception, line 173; study: «ويدبر المحامي من حساب مكتبه مساعديه»; lot 4ي): the firm, its members
  // and its assistants, read by its lawyers and by the assistant himself; never a file.
  'office.view': rule('office.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(625),
    confirm: false,
    button: false,
    holders: ['LAWYER', 'LAWYER_ASSISTANT'],
    requires: [],
    resourceKind: null,
  }),
  // «تفويض مساعد»: opens to an assistant of the lawyer's firm the files he represents in, to read and to prepare (س28).
  'office.assistant.delegate': rule('office.assistant.delegate', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(625),
    confirm: true,
    button: false,
    holders: ['LAWYER'],
    requires: ['ASSISTANT_OF_OWN_FIRM'],
    resourceKind: 'office-assistant',
  }),
  'office.delegation.end': rule('office.delegation.end', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(625),
    confirm: true,
    button: false,
    holders: ['LAWYER'],
    requires: ['DELEGATION_OF_SUBJECT_OR_HIS_FIRM', 'ASSISTANT_DELEGATION_RUNNING'],
    resourceKind: 'office-delegation',
  }),
  // The assistant opens a draft for a lawyer who delegated him: the lawyer's draft, which the lawyer alone signs and pays.
  'filing.draft.prepare': rule('filing.draft.prepare', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(76, 625),
    confirm: false,
    button: false,
    holders: ['LAWYER_ASSISTANT'],
    requires: ['ASSISTS_A_LAWYER'],
    resourceKind: null,
  }),
  // «إلحاق المحامي بمكتب أو شركة» (س120): the administrator's, on a documented request, as the rest of the account's lifecycle.
  'admin.lawyers.firm': rule('admin.lawyers.firm', {
    level: 'HUMAN_DECISION',
    legalBasis: accountCreationBasis,
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: ['TARGET_NOT_SELF', 'DEMO_TARGET_OPEN_TO_LIFECYCLE', 'ROLE_NOT_REVOKED', 'ROLE_HOLDS_BAR_STANDING'],
    resourceKind: 'role-assignment',
  }),
  // «ملاحظاتي الخاصة» (conception, line 353; س67; lot 4ك): each judge's own, read and written by him alone while the file is his;
  // no text of the law provides for them, so none is cited.
  'case.judge-notes.write': rule('case.judge-notes.write', {
    level: 'SCRIPT',
    legalBasis: PLATFORM_ADMINISTRATION,
    confirm: false,
    button: false,
    holders: [...new Set(JUDGES_OF_FILE.flatMap((h) => h.roles))],
    caseHolders: JUDGES_OF_FILE,
    requires: [],
    resourceKind: 'case',
  }),
  // «الآلة الحاسبة» (conception, line 355; arts. 602 and 603; lot 4ك): it writes nothing.
  'case.calculator.use': rule('case.calculator.use', {
    level: 'SCRIPT',
    legalBasis: lawArticles(602, 603),
    confirm: false,
    button: false,
    holders: [...new Set(JUDGES_OF_FILE.flatMap((h) => h.roles))],
    caseHolders: JUDGES_OF_FILE,
    requires: [],
    resourceKind: 'case',
  }),
  // «تنزيل الملف» (arts. 102 and 621; conception, line 173; س125; lot 4ك): what the requester reads of it, document by document.
  'case.file.download': rule('case.file.download', {
    level: 'SCRIPT',
    legalBasis: lawArticles(102, 621),
    confirm: false,
    button: false,
    holders: PARTIES_OF_FILE.flatMap((h) => h.roles),
    caseHolders: PARTIES_OF_FILE,
    requires: [],
    resourceKind: 'case',
  }),
  // «تقويم الآجال» (conception, line 177; arts. 602 and 639; lot 4ك): the running limits the lawyer may read, explained.
  'deadlines.calendar.view': rule('deadlines.calendar.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(602, 639),
    confirm: false,
    button: false,
    holders: ['LAWYER', 'LAWYER_ASSISTANT'],
    requires: [],
    resourceKind: null,
  }),
  // «جدول الجلسة» of one hearing with its indicators (study, line 489; art. 90; lot 5أ): for the judges of its panel and the
  // hearing clerks of its court. Each file of it is shown only as the core opens that file to the reader (case.view).
  'hearing.roll.view': rule('hearing.roll.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(90, 91),
    confirm: false,
    button: false,
    holders: [...PANEL_ROLES, 'CLERK_HEARING'],
    requires: ['FOLLOWS_HEARING'],
    resourceKind: 'hearing',
  }),
  // «تثبيت تشكيلة الهيئة» (arts. 108 to 110; decision 159, س141): by the president of the hearing's panel, or the judge in charge
  // of a single-judge panel, until a decision is taken in the hearing or its day is past. It decides who deliberates.
  'hearing.composition.fix': rule('hearing.composition.fix', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(108, 109, 110),
    confirm: true,
    button: false,
    holders: HEARING_PRESIDENTS,
    requires: ['PRESIDES_HEARING', 'COMPOSITION_OPEN'],
    resourceKind: 'hearing',
  }),
  // «نمط انعقاد الجلسة» (arts. 90 and 630; conception, line 253; س62): before it begins. It stands for nobody's consent (art. 90).
  'hearing.mode.decide': rule('hearing.mode.decide', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(90, 630),
    confirm: true,
    button: false,
    holders: HEARING_PRESIDENTS,
    requires: ['PRESIDES_HEARING', 'HEARING_MODE_OPEN'],
    resourceKind: 'hearing',
  }),
  // «عقد الجلسة» and «رفع الجلسة» (arts. 90 and 91; lot 5ب; decision 163): nothing is decided in a hearing before the one nor after
  // the other. The server refuses to close one over a file left without a decision.
  'hearing.session.open': rule('hearing.session.open', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(90, 91),
    confirm: true,
    button: false,
    holders: HEARING_PRESIDENTS,
    requires: ['PRESIDES_HEARING', 'SESSION_OPENABLE'],
    resourceKind: 'hearing',
  }),
  'hearing.session.raise': rule('hearing.session.raise', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(91),
    confirm: true,
    button: false,
    holders: HEARING_PRESIDENTS,
    requires: ['PRESIDES_HEARING', 'SESSION_CLOSABLE'],
    resourceKind: 'hearing',
  }),
  // «توقيع سجل الجلسة» (arts. 91 and 112; lot 5ج; decision 164): by its clerk, then its president, once it is closed; the server refuses it
  // while the minutes of one of its files are not signed by both.
  'hearing.register.sign': rule('hearing.register.sign', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(91, 112),
    confirm: true,
    button: false,
    holders: ['CLERK_HEARING', ...HEARING_PRESIDENTS],
    requires: ['SIGNS_REGISTER', 'REGISTER_TURN'],
    resourceKind: 'hearing',
  }),
  // «ورقة الجلسة» (conception, lines 73 and 369; art. 21; lot 5أ): the judges' of the file alone, once a hearing is set.
  'case.hearing-sheet.view': rule('case.hearing-sheet.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(21, 90),
    confirm: false,
    button: false,
    holders: [...new Set(JUDGES_OF_FILE.flatMap((h) => h.roles))],
    caseHolders: JUDGES_OF_FILE,
    requires: [],
    resourceKind: 'case',
  }),
  'court.delegation.end': rule('court.delegation.end', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(101, 628),
    confirm: true,
    holders: ['COURT_PRESIDENT'],
    requires: ['COURT_OF_SUBJECT', 'DELEGATION_NOT_ENDED'],
    resourceKind: 'court-delegation',
  }),
  // -------------------------------------------------------------------------
  // Phase 8, lot 8أ: the settings of the AI layer (art. 624; conception, line 425; decision 302). The system administrator alone,
  // after re-authentication (the endpoints); he opens no file by them.
  'admin.ai.view': rule('admin.ai.view', {
    level: 'SCRIPT',
    legalBasis: lawArticles(624),
    confirm: false,
    button: false,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.key.add': rule('admin.ai.key.add', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.key.replace': rule('admin.ai.key.replace', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.key.settings': rule('admin.ai.key.settings', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.key.delete': rule('admin.ai.key.delete', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.key.test': rule('admin.ai.key.test', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.assignment.set': rule('admin.ai.assignment.set', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.trial.run': rule('admin.ai.trial.run', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.function.activate': rule('admin.ai.function.activate', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.function.deactivate': rule('admin.ai.function.deactivate', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
  'admin.ai.user-cap.set': rule('admin.ai.user-cap.set', {
    level: 'HUMAN_DECISION',
    legalBasis: lawArticles(624),
    confirm: true,
    holders: ['SYSTEM_ADMIN'],
    requires: [],
    resourceKind: null,
  }),
};

/**
 * The articles an act rests on: those of its procedure when the table names another for it, the
 * oral procedure (art. 97) or the appeal (art. 352), else its own (IR-53).
 */
function procedureBasis(action: ProcedureAction): ActionRule['legalBasis'] {
  const own = lawArticles(...action.articles);
  if (!action.articlesFor.ORAL && !action.articlesFor.APPEAL) return own;
  return (resource) => {
    if (resource?.kind !== 'case') return own;
    const { kind, procedure } = resource.snapshot;
    const other = kind === 'APPEAL' ? action.articlesFor.APPEAL : procedure === 'ORAL' ? action.articlesFor.ORAL : undefined;
    return other ? lawArticles(...other) : own;
  };
}

function procedureRule(action: ProcedureAction): ActionRule {
  const code = action.code as ActionCode;
  return {
    code,
    ...keys(code),
    level: action.level,
    legalBasis: procedureBasis(action),
    confirm: action.changesState,
    button: true,
    holders: [...new Set(action.holders.flatMap((h) => h.roles))],
    requires: [],
    resourceKind: action.resource,
    procedure: action,
  };
}

/** The whole action table: platform actions, then the procedure's. */
export const ACTIONS: Readonly<Record<BaseActionCode, ActionRule>> & Readonly<Partial<Record<string, ActionRule>>> = Object.freeze({
  ...BASE_ACTIONS,
  ...Object.fromEntries(PROCEDURE_ACTIONS.map((a) => [a.code, procedureRule(a)])),
});

export function isActionCode(value: unknown): value is ActionCode {
  return typeof value === 'string' && Object.hasOwn(ACTIONS, value);
}

export function resolveLegalBasis(rule: ActionRule, resource?: Resource, onDay?: string): LegalBasis {
  return typeof rule.legalBasis === 'function' ? rule.legalBasis(resource, onDay) : rule.legalBasis;
}
