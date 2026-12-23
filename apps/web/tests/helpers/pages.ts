// The pages of Phases 0 to 2 and their guards, stated independently from the page
// registry (contract §7 table). The architecture tests compare PAGES with this
// list; the end-to-end page matrix walks it.
import { PAGE_TITLES } from './labels';

export type GuardKind = 'none' | 'gate' | 'pending' | 'page' | 'demo';

export interface ExpectedPage {
  readonly path: string;
  /** guards the contract allows for this page */
  readonly guards: readonly GuardKind[];
  /** actions the contract allows for requirePage / requireDemo (empty: no action) */
  readonly actions: readonly string[];
  readonly title: string;
  /** needs a session (redirects to /login without one) */
  readonly session: 'none' | 'pending-second-factor' | 'pending-role' | 'active';
  readonly adminOnly?: boolean;
  readonly demoOnly?: boolean;
}

export const EXPECTED_PAGES: readonly ExpectedPage[] = [
  { path: '/access', guards: ['none'], actions: [], title: PAGE_TITLES.access, session: 'none' },
  { path: '/', guards: ['gate'], actions: [], title: PAGE_TITLES.home, session: 'none' },
  { path: '/track', guards: ['gate'], actions: [], title: PAGE_TITLES.track, session: 'none' },
  { path: '/hearings', guards: ['gate'], actions: [], title: PAGE_TITLES.hearings, session: 'none' },
  { path: '/environment', guards: ['gate'], actions: [], title: PAGE_TITLES.environment, session: 'none', demoOnly: true },
  { path: '/login', guards: ['gate'], actions: [], title: PAGE_TITLES.login, session: 'none' },
  { path: '/login/confirm', guards: ['pending'], actions: [], title: PAGE_TITLES.loginConfirm, session: 'pending-second-factor' },
  {
    path: '/login/role',
    guards: ['pending', 'page'],
    actions: ['account.switch-role'],
    title: PAGE_TITLES.loginRole,
    session: 'pending-role',
  },
  { path: '/activate', guards: ['gate'], actions: [], title: PAGE_TITLES.activate, session: 'none' },
  { path: '/dashboard', guards: ['page'], actions: ['dashboard.view'], title: PAGE_TITLES.dashboard, session: 'active' },
  { path: '/notifications', guards: ['page'], actions: ['notifications.view-own'], title: PAGE_TITLES.notifications, session: 'active' },
  { path: '/account', guards: ['page'], actions: ['account.view-own'], title: PAGE_TITLES.account, session: 'active' },
  // Phase 1: the case page, for whoever the core relates to the file (study «العناصر المشتركة»).
  { path: '/cases/:caseId', guards: ['page'], actions: ['case.view'], title: PAGE_TITLES.caseFile, session: 'active' },
  // Phase 4, lot 4ب: «البحث عن ملف» with the appearance of counsel, and the brief editor (counsel, the registration clerk).
  { path: '/cases/find', guards: ['page'], actions: ['counsel.appearance.file'], title: PAGE_TITLES.findCase, session: 'active' },
  { path: '/cases/:caseId/briefs/new', guards: ['page'], actions: ['brief.draft.create'], title: PAGE_TITLES.briefNew, session: 'active' },
  // Phase 2: the filing path, the simulated payment page, the registry office, the cashier, the list of files.
  { path: '/cases', guards: ['page'], actions: ['cases.list'], title: PAGE_TITLES.cases, session: 'active' },
  // Phase 3, lot 8: «سجل الوصولات», for the lawyer and the litigant (conception, line 191).
  { path: '/receipts', guards: ['page'], actions: ['receipts.list'], title: PAGE_TITLES.receipts, session: 'active' },
  { path: '/filings', guards: ['page'], actions: ['filing.drafts.list'], title: PAGE_TITLES.filings, session: 'active' },
  { path: '/filings/:draftId', guards: ['page'], actions: ['filing.draft.read'], title: PAGE_TITLES.filing, session: 'active' },
  { path: '/filings/:draftId/receipt', guards: ['page'], actions: ['filing.draft.read'], title: PAGE_TITLES.receipt, session: 'active' },
  { path: '/payments/:intentId', guards: ['page'], actions: ['payment.view'], title: PAGE_TITLES.payment, session: 'active' },
  { path: '/registry', guards: ['page'], actions: ['registry.incoming.list'], title: PAGE_TITLES.registry, session: 'active' },
  { path: '/cashier', guards: ['page'], actions: ['cashier.ledger.view'], title: PAGE_TITLES.cashier, session: 'active' },
  // Phase 3, lot 3: the assignment of the rapporteur, for the court's president and his deputy (decision 113).
  { path: '/court/assignment', guards: ['page'], actions: ['court.assignment.list'], title: PAGE_TITLES.assignment, session: 'active' },
  // Phase 3, lot 3d: the rule, its departures and the delegation; the court's running files.
  { path: '/court/distribution', guards: ['page'], actions: ['court.distribution.view'], title: PAGE_TITLES.distribution, session: 'active' },
  { path: '/court/files', guards: ['page'], actions: ['court.files.list'], title: PAGE_TITLES.courtFiles, session: 'active' },
  // Phase 3, lot 4هـ: the roll of each hearing of the court, for its court side and its prosecution (art. 90).
  { path: '/court/hearing-roll', guards: ['page'], actions: ['court.hearing-roll.view'], title: PAGE_TITLES.hearingRoll, session: 'active' },
  // Phase 5, lot 5أ: the roll of one hearing with its indicators, for the judges of its panel and the hearing clerks of its
  // court, and «ورقة الجلسة» of a file, for its judges (conception, line 73).
  { path: '/court/hearings/:hearingId', guards: ['page'], actions: ['hearing.roll.view'], title: PAGE_TITLES.hearingDay, session: 'active' },
  { path: '/cases/:caseId/hearing-sheet', guards: ['page'], actions: ['case.hearing-sheet.view'], title: PAGE_TITLES.hearingSheet, session: 'active' },
  // Phase 3, شطر 5أ: «مكتب التبليغ», «طيات جاهزة» and «لوحة التتبع», for the notification office of the court.
  { path: '/service-office', guards: ['page'], actions: ['court.service-office.view'], title: PAGE_TITLES.serviceOffice, session: 'active' },
  // Phase 3, شطر 6أ: «صندوق الطيات المسندة», for the bailiff (conception, «واجهة المفوض القضائي»).
  { path: '/bailiff', guards: ['page'], actions: ['bailiff.envelopes.view'], title: PAGE_TITLES.bailiffBox, session: 'active' },
  { path: '/reauth', guards: ['page'], actions: ['account.view-own'], title: PAGE_TITLES.reauth, session: 'active' },
  // Phase 4, lot 4هـ: «فضاء الخبير», one mission, and the model of its minutes; the expert's own alone.
  { path: '/expert', guards: ['page'], actions: ['expert.missions.list'], title: PAGE_TITLES.expert, session: 'active' },
  { path: '/expert/:caseId', guards: ['page'], actions: ['expert.missions.list'], title: PAGE_TITLES.expertMission, session: 'active' },
  { path: '/expert/:caseId/minutes-form', guards: ['page'], actions: ['expert.missions.list'], title: PAGE_TITLES.expertMinutesForm, session: 'active' },
  {
    path: '/admin/accounts',
    guards: ['page'],
    actions: ['admin.accounts.list'],
    title: PAGE_TITLES.adminAccounts,
    session: 'active',
    adminOnly: true,
  },
  {
    path: '/admin/accounts/new',
    guards: ['page'],
    actions: ['admin.accounts.list', 'admin.accounts.create'],
    title: PAGE_TITLES.adminAccountsNew,
    session: 'active',
    adminOnly: true,
  },
  // Phase 3, شطر 5ب: «الحساب», the account's lifecycle (decision 130).
  {
    path: '/admin/accounts/:userId',
    guards: ['page'],
    actions: ['admin.accounts.list'],
    title: PAGE_TITLES.adminAccount,
    session: 'active',
    adminOnly: true,
  },
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: the outage register (administrator) and the judge's files an outage met.
  {
    path: '/admin/outages',
    guards: ['page'],
    actions: ['admin.outages.list'],
    title: PAGE_TITLES.adminOutages,
    session: 'active',
    adminOnly: true,
  },
  // Phase 8, lot 8أ: «إعدادات الذكاء الاصطناعي» (system administrator; art. 624).
  {
    path: '/admin/ai-settings',
    guards: ['page'],
    actions: ['admin.ai.view'],
    title: PAGE_TITLES.adminAiSettings,
    session: 'active',
    adminOnly: true,
  },
  { path: '/outage-files', guards: ['page'], actions: ['court.outage-files.list'], title: PAGE_TITLES.outageFiles, session: 'active' },
  // Phase 3, lot 7: «فضاء الإدارات والمؤسسات والجماعات الترابية», for the staff of an organisation (art. 626).
  { path: '/institution', guards: ['page'], actions: ['organization.space.view'], title: PAGE_TITLES.institution, session: 'active' },
  // Phase 4, lot 4ي: «حساب المكتب», for the lawyer and his assistant (art. 625).
  { path: '/office', guards: ['page'], actions: ['office.view'], title: PAGE_TITLES.office, session: 'active' },
  // Phase 4, lot 4ك: «الآلة الحاسبة» of a file, for its judges, and «تقويم الآجال» of the lawyer and his assistant.
  { path: '/cases/:caseId/calculator', guards: ['page'], actions: ['case.calculator.use'], title: PAGE_TITLES.calculator, session: 'active' },
  // Phase 8, lot 8ب: «المذكرة التركيبية» of a file, for its rapporteur; the report of a measurement, for the administrator.
  { path: '/cases/:caseId/synthesis', guards: ['page'], actions: ['case.ai.summary'], title: PAGE_TITLES.synthesis, session: 'active' },
  { path: '/admin/ai-measurements/:measurementId', guards: ['page'], actions: ['admin.ai.view'], title: PAGE_TITLES.adminAiMeasurement, session: 'active', adminOnly: true },
  { path: '/deadlines', guards: ['page'], actions: ['deadlines.calendar.view'], title: PAGE_TITLES.deadlines, session: 'active' },
  {
    path: '/demo/outbox',
    guards: ['demo'],
    actions: ['demo.outbox.view'],
    title: PAGE_TITLES.demoOutbox,
    session: 'none',
    demoOnly: true,
  },
];
