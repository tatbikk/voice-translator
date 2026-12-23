// Demo data of Phase 0. Every person and body here is fictitious, named in the
// study's lettered manner (rule 11 of the prompt). E-mail addresses use the
// reserved .example domain; telephone numbers are visibly fictitious. The courts
// are real (decision 134, which lifts rule 11 for court names only): three courts
// of the judicial map (rules/judicial-map.json), loaded by the release under these
// codes, which the demo staffs with its fictitious persons.
import type { RoleCode } from '@mahkama/core';

export const DEMO_EMAIL_DOMAIN = 'demo.mahkama.example';

// The codes are those the model courts had (decision 134): the rows, the districts table and the
// distribution rule keep naming them. The names, degrees and specialties are the map's, which the seed checks.
export const DEMO_COURTS = {
  firstInstance: { code: 'demo-fi-commercial', name: 'المحكمة الابتدائية التجارية بالدار البيضاء', degree: 'FIRST_INSTANCE', specialty: 'COMMERCIAL' },
  appeal: { code: 'demo-ap-commercial', name: 'محكمة الاستئناف التجارية بالدار البيضاء', degree: 'APPEAL', specialty: 'COMMERCIAL' },
  // Decision 120, lot 3: a general first-instance court, before which the cases of the oral procedure
  // and the claims of art. 30 are filed; the litigant without a lawyer files there. No staff is seeded
  // for it, nor for any other court of the map: their files wait at a registry office the demo does not
  // show (docs/decisions.md, decisions 120 and 134).
  general: { code: 'demo-fi-general', name: 'المحكمة الابتدائية المدنية بالدار البيضاء', degree: 'FIRST_INSTANCE', specialty: 'GENERAL' },
} as const;

export type DemoCourtKey = keyof typeof DEMO_COURTS;

export const DEMO_PANELS = {
  fiFirst: { court: 'firstInstance', name: 'الهيئة التجارية الأولى', kind: 'COLLEGIAL' },
  fiSecond: { court: 'firstInstance', name: 'الهيئة التجارية الثانية', kind: 'COLLEGIAL' },
  apFirst: { court: 'appeal', name: 'هيئة الاستئناف التجارية الأولى', kind: 'COLLEGIAL' },
} as const;

export type DemoPanelKey = keyof typeof DEMO_PANELS;

export const DEMO_ORGANIZATIONS = {
  lawFirm: { kind: 'LAW_FIRM', name: 'مكتب الأستاذة دال للمحاماة', firmKind: 'OFFICE' },
  // Phase 4, lot 4ي: a professional civil company, fictitious (art. 625).
  professionalCompany: { kind: 'LAW_FIRM', name: 'الشركة المدنية المهنية للمحاماة «المثال» (مفترضة)', firmKind: 'PROFESSIONAL_COMPANY' },
  bank: { kind: 'BANK', name: 'البنك النموذجي' },
  administration: { kind: 'PUBLIC_ADMINISTRATION', name: 'الإدارة العمومية النموذجية' },
  stateAgency: { kind: 'STATE_JUDICIAL_AGENCY', name: 'مصلحة الوكيل القضائي النموذجية' },
} as const;

export type DemoOrganizationKey = keyof typeof DEMO_ORGANIZATIONS;

export interface DemoRole {
  readonly role: RoleCode;
  readonly court?: DemoCourtKey;
  readonly panel?: DemoPanelKey;
  readonly organization?: DemoOrganizationKey;
  /** a lawyer who manages his firm (lot 4ي) */
  readonly firmManager?: true;
}

export interface DemoUser {
  readonly key: string;
  readonly fullName: string;
  readonly roles: readonly DemoRole[];
  /** a fictitious national identity number, for the litigant who files for himself (decision 120) */
  readonly nationalIdNumber?: string;
  /** open to the lifecycle acts in the demo environment (review of شطر 5ب, F3-R-07) */
  readonly lifecycle?: true;
}

export const DEMO_USERS: readonly DemoUser[] = [
  { key: 'lawyer.plaintiff', fullName: 'الأستاذة دال', roles: [{ role: 'LAWYER', organization: 'lawFirm' }] },
  { key: 'lawyer.defendants', fullName: 'الأستاذ هاء', roles: [{ role: 'LAWYER' }] },
  { key: 'lawyer.assistant', fullName: 'السيدة واو', roles: [{ role: 'LAWYER_ASSISTANT', organization: 'lawFirm' }] },
  // Phase 3, شطر 6أ: the plaintiff's lawyer of the bailiff files 1219 and 1220, who designates the bailiff; an account of
  // its own, so that the five codes per quarter hour of «الأستاذة دال» stay for the other end-to-end specs.
  { key: 'lawyer.designating', fullName: 'الأستاذ ثاء ميم', roles: [{ role: 'LAWYER' }] },
  { key: 'clerk.registration', fullName: 'السيد زاي', roles: [{ role: 'CLERK_REGISTRATION', court: 'firstInstance' }] },
  { key: 'clerk.cashier', fullName: 'السيدة حاء', roles: [{ role: 'CLERK_CASHIER', court: 'firstInstance' }] },
  { key: 'clerk.notification', fullName: 'السيد طاء', roles: [{ role: 'CLERK_NOTIFICATION', court: 'firstInstance' }] },
  // Phase 3, شطر 5أ: a second clerk of the notification office of the court, so that each browser project of the
  // acceptance path signs in with its own account (the cap on the codes of one account, SECURITY_POLICY.secondFactor).
  { key: 'clerk.notification.second', fullName: 'السيدة طاء نون', roles: [{ role: 'CLERK_NOTIFICATION', court: 'firstInstance' }] },
  { key: 'clerk.hearing', fullName: 'السيدة ياء', roles: [{ role: 'CLERK_HEARING', court: 'firstInstance' }] },
  { key: 'clerk.copies', fullName: 'السيد كاف', roles: [{ role: 'CLERK_COPIES_ENFORCEMENT', court: 'firstInstance' }] },
  { key: 'clerk.chief', fullName: 'السيدة لام', roles: [{ role: 'CHIEF_CLERK', court: 'firstInstance' }] },
  { key: 'president.first-instance', fullName: 'القاضي ميم', roles: [{ role: 'COURT_PRESIDENT', court: 'firstInstance' }] },
  {
    key: 'judge.rapporteur',
    fullName: 'القاضية نون',
    roles: [
      { role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' },
      { role: 'PANEL_PRESIDENT', court: 'firstInstance', panel: 'fiSecond' },
    ],
  },
  { key: 'judge.in-charge', fullName: 'القاضي سين', roles: [{ role: 'JUDGE_IN_CHARGE', court: 'firstInstance' }] },
  // Phase 3, lot 3e: two more rapporteurs, so that the distribution rule proposes among four judges, one of
  // them of the panel the rule specializes (rules/distribution.json).
  { key: 'judge.rapporteur.second', fullName: 'القاضي باء دال', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiSecond' }] },
  { key: 'judge.rapporteur.third', fullName: 'القاضية راء سين', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'panel.president', fullName: 'القاضي عين', roles: [{ role: 'PANEL_PRESIDENT', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'panel.member', fullName: 'القاضية فاء', roles: [{ role: 'PANEL_MEMBER', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'prosecution', fullName: 'السيد صاد', roles: [{ role: 'PUBLIC_PROSECUTOR', court: 'firstInstance' }] },
  // The royal commissioner sits before administrative courts (articles 101, 107 of
  // Law 58.25); the demo staffs no administrative court, so the account is
  // attached to no court (open question in docs/open-questions.md).
  { key: 'royal-commissioner', fullName: 'السيدة قاف', roles: [{ role: 'ROYAL_COMMISSIONER' }] },
  { key: 'bailiff.first', fullName: 'السيد راء', roles: [{ role: 'BAILIFF', court: 'firstInstance' }] },
  { key: 'bailiff.second', fullName: 'السيدة شين', roles: [{ role: 'BAILIFF', court: 'firstInstance' }] },
  { key: 'expert.accounting', fullName: 'السيد تاء', roles: [{ role: 'EXPERT' }] },
  // Phase 4, lot 4و: a second accounting expert of the roll, so that «استبدال الخبير» has someone to name.
  { key: 'expert.accounting.second', fullName: 'السيد عين كاف', roles: [{ role: 'EXPERT' }] },
  { key: 'enforcement-judge', fullName: 'القاضي ثاء', roles: [{ role: 'ENFORCEMENT_JUDGE', court: 'firstInstance' }] },
  { key: 'litigant', fullName: 'السيد جيم', roles: [{ role: 'LITIGANT' }] },
  // Decision 120, lot 3: a litigant without a lawyer who files for himself, from «دعوى جديدة», before the
  // civil court of first instance of Casablanca (decision 134); a fictitious identity number, and a signing secret as the demo lawyers have.
  { key: 'litigant.self', fullName: 'السيدة هاء لام', roles: [{ role: 'LITIGANT' }], nationalIdNumber: 'DEMO-CIN-0001' },
  { key: 'administration.supervisor', fullName: 'السيدة خاء', roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organization: 'administration' }] },
  { key: 'administration.litigation', fullName: 'السيد ذال', roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organization: 'administration' }] },
  { key: 'state-judicial-agent', fullName: 'السيد ضاد', roles: [{ role: 'STATE_JUDICIAL_AGENT', organization: 'stateAgency' }] },
  { key: 'bank', fullName: 'السيدة ظاء', roles: [{ role: 'GARNISHEE_BANK', organization: 'bank' }] },
  { key: 'system-admin', fullName: 'السيد غين', roles: [{ role: 'SYSTEM_ADMIN' }] },
  { key: 'rules-validator', fullName: 'السيدة كاف لام', roles: [{ role: 'RULES_LEGAL_VALIDATOR' }] },
  { key: 'president.appeal', fullName: 'القاضي ميم سين', roles: [{ role: 'COURT_PRESIDENT', court: 'appeal' }] },
  {
    key: 'counsellor.rapporteur',
    fullName: 'المستشار عين نون',
    roles: [{ role: 'COUNSELLOR_RAPPORTEUR', court: 'appeal', panel: 'apFirst' }],
  },
  {
    key: 'panel.president.appeal',
    fullName: 'المستشارة فاء راء',
    roles: [{ role: 'PANEL_PRESIDENT', court: 'appeal', panel: 'apFirst' }],
  },
  // Phase 3, شطر 5ب: two lawyers who represent nobody, whose account, capacity and standing the administrator may
  // change from «الحساب» without touching another path; and a second administrator, so that each browser project of
  // the acceptance path signs in with its own account (the cap on the codes of one account).
  { key: 'lawyer.lifecycle', fullName: 'الأستاذ صاد عين', roles: [{ role: 'LAWYER' }], lifecycle: true },
  { key: 'lawyer.lifecycle.second', fullName: 'الأستاذة غين راء', roles: [{ role: 'LAWYER' }], lifecycle: true },
  { key: 'system-admin.second', fullName: 'السيدة غين نون', roles: [{ role: 'SYSTEM_ADMIN' }] },
  // Phase 3, lot 7: a litigant who has verified nothing and accepted nothing, linked to a natural party without counsel
  // (seed-data/institution.ts), so that «التحقق من البريد الإلكتروني والهاتف» and «قبول التبليغ الإلكتروني» can be tried.
  { key: 'litigant.verifying', fullName: 'السيد خاء زاي', roles: [{ role: 'LITIGANT' }] },
  // The same, for the phone project of the acceptance path (an acceptance is written once).
  { key: 'litigant.verifying.second', fullName: 'السيدة ثاء راء', roles: [{ role: 'LITIGANT' }] },
  // Phase 3, lot 8: the acceptance path of the model case (tests/e2e/model-case-service.spec.ts) acts with accounts of its
  // own, so that no other spec's five codes per quarter hour are spent: the plaintiff's lawyer who files it, the registry
  // clerk who stamps it, the president who assigns it, the rapporteur, the notification clerk and the bailiff of the court.
  { key: 'lawyer.service', fullName: 'الأستاذة قاف شين', roles: [{ role: 'LAWYER' }] },
  { key: 'clerk.registration.second', fullName: 'السيد زاي ميم', roles: [{ role: 'CLERK_REGISTRATION', court: 'firstInstance' }] },
  { key: 'president.second', fullName: 'القاضي ميم عين', roles: [{ role: 'COURT_PRESIDENT', court: 'firstInstance' }] },
  { key: 'judge.rapporteur.fourth', fullName: 'القاضي دال تاء', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'clerk.notification.third', fullName: 'السيد طاء ياء', roles: [{ role: 'CLERK_NOTIFICATION', court: 'firstInstance' }] },
  { key: 'bailiff.third', fullName: 'السيد راء ثاء', roles: [{ role: 'BAILIFF', court: 'firstInstance' }] },
  // Phase 4, lot 4ب: the appearance of counsel and the briefs not yet served (seed-data/briefs.ts). A lawyer who represents
  // nobody at first and appears by the identity number of a defendant; the plaintiff's lawyer of that file, who must not read
  // the brief of the opponent; and a rapporteur of their own, so that the acceptance path spends no code of another account.
  { key: 'lawyer.appearing', fullName: 'الأستاذ ضاد قاف', roles: [{ role: 'LAWYER' }] },
  { key: 'lawyer.opposing', fullName: 'الأستاذة ظاء لام', roles: [{ role: 'LAWYER' }] },
  { key: 'judge.rapporteur.fifth', fullName: 'القاضي ياء ضاد', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  // Phase 4, lot 4ز: a rapporteur and a second prosecutor of the court for the files presented to the prosecution and the
  // plea of incompetence (seed-data/prosecution.ts), so that the paths of the other specs spend none of their codes.
  { key: 'judge.rapporteur.sixth', fullName: 'القاضية ذال كاف', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'prosecution.second', fullName: 'السيدة صاد نون', roles: [{ role: 'PUBLIC_PROSECUTOR', court: 'firstInstance' }] },
  // Phase 4, lot 4ح: a rapporteur and the two counsel of the files of the orders of the preparation (seed-data/preparation.ts),
  // the one who asks for documents and the one ordered to produce them.
  { key: 'judge.rapporteur.seventh', fullName: 'القاضي شين راء', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'lawyer.producing', fullName: 'الأستاذ لام واو', roles: [{ role: 'LAWYER' }] },
  { key: 'lawyer.ordered', fullName: 'الأستاذة ميم ياء', roles: [{ role: 'LAWYER' }] },
  // Phase 4, lot 4ط: a rapporteur and the two counsel of the files of the counter and additional claims (seed-data/claims.ts).
  { key: 'judge.rapporteur.eighth', fullName: 'القاضي فاء كاف', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'lawyer.claiming', fullName: 'الأستاذ نون جيم', roles: [{ role: 'LAWYER' }] },
  { key: 'lawyer.countering', fullName: 'الأستاذة طاء سين', roles: [{ role: 'LAWYER' }] },
  // Phase 4, lot 4ي: a professional civil company (its member, its manager, its assistant) and the rapporteur of its files.
  { key: 'lawyer.partner', fullName: 'الأستاذ خاء راء', roles: [{ role: 'LAWYER', organization: 'professionalCompany' }] },
  { key: 'lawyer.manager', fullName: 'الأستاذة جيم سين', roles: [{ role: 'LAWYER', organization: 'professionalCompany', firmManager: true }] },
  { key: 'lawyer.assistant.second', fullName: 'السيد ميم راء', roles: [{ role: 'LAWYER_ASSISTANT', organization: 'professionalCompany' }] },
  // Phase 4, lot 4ك: the litigant with legal aid of file 1251, an account of its own (the five codes per quarter hour of «litigant» are spent by other paths).
  { key: 'litigant.aided', fullName: 'السيدة ياء ألف', roles: [{ role: 'LITIGANT' }] },
  { key: 'judge.rapporteur.ninth', fullName: 'القاضي جيم دال', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  // Phase 4, lot 4ل: the actors of the model case's acceptance path (seed-data/model-case.ts), accounts of their own; the
  // three parties of those files have an account that accepted electronic service, so that their notices run at once.
  { key: 'lawyer.model.plaintiff', fullName: 'الأستاذة نون ألف', roles: [{ role: 'LAWYER' }] },
  { key: 'lawyer.model.defendants', fullName: 'الأستاذ باء جيم', roles: [{ role: 'LAWYER' }] },
  { key: 'judge.rapporteur.model', fullName: 'القاضي ألف راء', roles: [{ role: 'JUDGE_RAPPORTEUR', court: 'firstInstance', panel: 'fiFirst' }] },
  { key: 'clerk.registration.model', fullName: 'السيدة زاي نون', roles: [{ role: 'CLERK_REGISTRATION', court: 'firstInstance' }] },
  { key: 'prosecution.model', fullName: 'السيد صاد ألف', roles: [{ role: 'PUBLIC_PROSECUTOR', court: 'firstInstance' }] },
  { key: 'expert.accounting.model', fullName: 'السيد قاف ألف', roles: [{ role: 'EXPERT' }] },
  { key: 'clerk.cashier.model', fullName: 'السيدة حاء ألف', roles: [{ role: 'CLERK_CASHIER', court: 'firstInstance' }] },
  { key: 'litigant.model.alif', fullName: 'السيد ممثل شركة ألف', roles: [{ role: 'LITIGANT' }] },
  { key: 'litigant.model.baa', fullName: 'السيد ممثل شركة باء', roles: [{ role: 'LITIGANT' }] },
  { key: 'litigant.model.jim', fullName: 'السيد جيم الكفيل', roles: [{ role: 'LITIGANT' }] },
];

export function demoEmail(key: string): string {
  return `${key}@${DEMO_EMAIL_DOMAIN}`;
}

export function demoPhone(index: number): string {
  return `+000 0000 ${String(index + 1).padStart(4, '0')}`;
}

/** The seeded demo accounts, for the end-to-end tests. Password: SEED_DEMO_PASSWORD. */
export const DEMO_ACCOUNTS: readonly { email: string; role: string; roleAssignmentCount: number }[] = DEMO_USERS.flatMap((user) =>
  user.roles.map((r) => ({ email: demoEmail(user.key), role: r.role, roleAssignmentCount: user.roles.length })),
);

export interface DemoCase {
  readonly court: DemoCourtKey;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly status:
    | 'REGISTERED'
    | 'RAPPORTEUR_ASSIGNED'
    | 'IN_NOTIFICATION'
    | 'IN_PREPARATION'
    | 'IN_EXPERTISE'
    | 'IN_DELIBERATION'
    | 'JUDGMENT_ISSUED';
  /** days from today (platform time) of the next hearing, if any */
  readonly hearingInDays: number | null;
  readonly hearingTime: string;
  readonly panel: DemoPanelKey;
  readonly room: string;
}

// Case files at different stages (the model case itself is not created:
// Phase 2 files it from the first screen). The code inside each number is the
// code of the file's case type in rules/case-types.json (decision 53; review of
// IR-40): 8201 for a commercial payment, 8202 for the damages claim of 1067, and
// the appeal 312 the type of its file (decision 81). The codes are assumed (س21).
export const DEMO_CASES: readonly DemoCase[] = [
  { court: 'firstInstance', number: 1201, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1188, code: 8201, year: 2026, status: 'IN_NOTIFICATION', hearingInDays: 5, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1150, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 5, hearingTime: '10:30', panel: 'fiSecond', room: 'القاعة 3' },
  { court: 'firstInstance', number: 1103, code: 8201, year: 2026, status: 'IN_EXPERTISE', hearingInDays: 19, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1067, code: 8202, year: 2026, status: 'IN_DELIBERATION', hearingInDays: 7, hearingTime: '11:00', panel: 'fiSecond', room: 'القاعة 3' },
  { court: 'firstInstance', number: 980, code: 8201, year: 2026, status: 'JUDGMENT_ISSUED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'appeal', number: 312, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 12, hearingTime: '10:00', panel: 'apFirst', room: 'القاعة 1' },
  // Phase 3, lot 4ز: two files registered, then assigned to the demo rapporteur by an act of station 3 and not
  // opened yet («ملفات جديدة»; seed-lot4.ts, DEMO_NEW_FILES in seed-data/cases.ts). Each acceptance project
  // of the browser acts on one of them.
  { court: 'firstInstance', number: 1214, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1215, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, شطر 5أ: a file registered, then stamped, assigned, its hearing set and its parties summoned by the acts
  // themselves (seed-lot5.ts, DEMO_SUMMONED_FILES), so that «طيات جاهزة» of the notification office is not empty.
  { court: 'firstInstance', number: 1216, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: a file whose defendant is served by the clerk, dispatched by the
  // notification clerk, so that «شهادات ورقية منتظرة» is not empty (seed-lot5.ts, DEMO_CLERK_SERVED_FILES).
  { court: 'firstInstance', number: 1217, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, شطر 5د: like 1216 but its defendant is represented by counsel, so that its electronic deposit at «تنفيذ»
  // reaches a lawyer's account (seed-lot5.ts, DEMO_SUMMONED_FILES).
  { court: 'firstInstance', number: 1218, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, شطر 6أ: two files summoned and dispatched by «تنفيذ», the defendant of each served by a bailiff: the envelope
  // of 1219 waits for a bailiff, that of 1220 is in the box of the bailiff designated at filing (seed-lot6.ts, DEMO_BAILIFF_FILES).
  { court: 'firstInstance', number: 1219, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1220, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, شطر 6ب: like 1220, its defendant a territorial collectivity (art. 84), the envelope in the same box.
  { court: 'firstInstance', number: 1221, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 3, شطر 6ج: two files whose defendant's service failed (seed-lot6.ts, DEMO_FAILED_SERVICE_FILES).
  { court: 'firstInstance', number: 1222, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1223, code: 8201, year: 2026, status: 'REGISTERED', hearingInDays: null, hearingTime: '09:30', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ب: two files in preparation held by the rapporteur «القاضي ياء ضاد» (seed-data/briefs.ts): 1224, whose
  // defendant has an identity number on its case card and no counsel yet, so that a lawyer appears for him; 1225, with one brief of
  // the defendant's counsel not served.
  { court: 'firstInstance', number: 1224, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 8, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1225, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 9, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ج: like 1225, but its brief was served to the plaintiff and the reply limit granted to her has run out, so that
  // «اعتبار القضية جاهزة» shows to its rapporteur (seed-briefs.ts, DEMO_EXCHANGE).
  { court: 'firstInstance', number: 1226, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 10, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4د: 1227, in preparation and ready for «الأمر بإجراء تحقيق» (its defendant has a legal-aid decision registered);
  // 1228, in expertise, its sum charged on the plaintiff and its deposit limit running (seed-data/investigations.ts).
  { court: 'firstInstance', number: 1227, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 11, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1228, code: 8201, year: 2026, status: 'IN_EXPERTISE', hearingInDays: 17, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4هـ: «فضاء الخبير»; written in preparation, then brought to their states by the acts of the expertise
  // (seed-expert.ts): 1229 accepted, its mission not served; 1230 mission open; 1231 a meeting held yesterday.
  { court: 'firstInstance', number: 1229, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 18, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1230, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 19, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1231, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 20, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4و: the incidents of an expertise, written in preparation and brought to their states by the acts (seed-expert.ts).
  { court: 'firstInstance', number: 1232, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 21, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1233, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 22, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1234, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 23, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1235, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 24, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1236, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 25, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ز: the file presented to the prosecution and the plea of incompetence, written in preparation and brought
  // to their states by the acts (seed-prosecution.ts).
  { court: 'firstInstance', number: 1237, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 26, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1238, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 27, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1239, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 28, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1240, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 29, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ح: the orders of the preparation, written in preparation and brought to their states by the acts
  // (seed-preparation.ts).
  { court: 'firstInstance', number: 1241, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 30, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1242, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 31, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1243, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 32, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1244, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 33, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ط: the claims filed in the course of a case, written in preparation and brought to their states by the
  // acts (seed-claims.ts).
  { court: 'firstInstance', number: 1245, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 34, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1246, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 35, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1247, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 36, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ي: two files of the same company client (seed-data/lawyer-office.ts).
  { court: 'firstInstance', number: 1248, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 37, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1249, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 38, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ك: the tools of the spaces (seed-data/space-tools.ts).
  { court: 'firstInstance', number: 1250, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 39, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1251, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 40, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 4, lot 4ل: the model case, before the appearance of the defendants' counsel and after its expertise
  // (seed-data/model-case.ts).
  { court: 'firstInstance', number: 1252, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 41, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1253, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: 42, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  // Phase 5, lot 5ب: the files of the hearing sitting on the day of the demo (seed-hearing-decisions.ts).
  { court: 'firstInstance', number: 1254, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: -14, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1255, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: -14, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
  { court: 'firstInstance', number: 1256, code: 8201, year: 2026, status: 'IN_PREPARATION', hearingInDays: -14, hearingTime: '11:00', panel: 'fiFirst', room: 'القاعة 2' },
];
