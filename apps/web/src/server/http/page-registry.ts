import 'server-only';
import type { ActionCode } from '@mahkama/core';

// Every page of the platform with its guard (contract §7). An architecture
// test checks that each page file calls the declared guard first and is listed
// here; the page refusal matrix of the end-to-end tests walks this list.

export interface PageMeta {
  readonly id: string;
  readonly path: string;
  readonly guard: 'none' | 'gate' | 'pending' | 'page' | 'demo';
  readonly action?: ActionCode;
  /** the file, relative to src/app */
  readonly file: string;
  readonly demoBuildOnly?: boolean;
  /** shown only in the demo environment */
  readonly demoModeOnly?: boolean;
}

export const PAGES: readonly PageMeta[] = [
  { id: 'access', path: '/access', guard: 'none', file: '(pre-gate)/access/page.tsx' },
  { id: 'home', path: '/', guard: 'gate', file: '(gate)/page.tsx' },
  { id: 'track', path: '/track', guard: 'gate', file: '(gate)/track/page.tsx' },
  { id: 'hearings', path: '/hearings', guard: 'gate', file: '(gate)/hearings/page.tsx' },
  { id: 'environment', path: '/environment', guard: 'gate', file: '(gate)/environment/page.tsx', demoModeOnly: true },
  { id: 'login', path: '/login', guard: 'gate', file: '(gate)/login/page.tsx' },
  { id: 'login.confirm', path: '/login/confirm', guard: 'pending', file: '(gate)/login/confirm/page.tsx' },
  { id: 'login.role', path: '/login/role', guard: 'pending', action: 'account.switch-role', file: '(gate)/login/role/page.tsx' },
  { id: 'activate', path: '/activate', guard: 'gate', file: '(gate)/activate/page.tsx' },
  { id: 'dashboard', path: '/dashboard', guard: 'page', action: 'dashboard.view', file: '(app)/dashboard/page.tsx' },
  { id: 'notifications', path: '/notifications', guard: 'page', action: 'notifications.view-own', file: '(app)/notifications/page.tsx' },
  { id: 'account', path: '/account', guard: 'page', action: 'account.view-own', file: '(app)/account/page.tsx' },
  { id: 'reauth', path: '/reauth', guard: 'page', action: 'account.view-own', file: '(app)/reauth/page.tsx' },
  { id: 'case', path: '/cases/:caseId', guard: 'page', action: 'case.view', file: '(app)/cases/[caseId]/page.tsx' },
  // Phase 4, lot 4ك: «الآلة الحاسبة» of a file, for its judges, and «تقويم الآجال» of the lawyer and his assistant.
  { id: 'case.calculator', path: '/cases/:caseId/calculator', guard: 'page', action: 'case.calculator.use', file: '(app)/cases/[caseId]/calculator/page.tsx' },
  { id: 'case.synthesis', path: '/cases/:caseId/synthesis', guard: 'page', action: 'case.ai.summary', file: '(app)/cases/[caseId]/synthesis/page.tsx' },
  { id: 'deadlines', path: '/deadlines', guard: 'page', action: 'deadlines.calendar.view', file: '(app)/deadlines/page.tsx' },
  // Phase 4, lot 4ب: «البحث عن ملف» with «الإدلاء بالنيابة» for the lawyer, and the editor of a brief («إيداع مذكرة», «إيداع ورقي»).
  { id: 'cases.find', path: '/cases/find', guard: 'page', action: 'counsel.appearance.file', file: '(app)/cases/find/page.tsx' },
  { id: 'case.brief.new', path: '/cases/:caseId/briefs/new', guard: 'page', action: 'brief.draft.create', file: '(app)/cases/[caseId]/briefs/new/page.tsx' },
  // Phase 2: the filing path, the simulated gateway, the registry office, the cashier, the list of files.
  { id: 'cases', path: '/cases', guard: 'page', action: 'cases.list', file: '(app)/cases/page.tsx' },
  // Phase 3, lot 8: «سجل الوصولات», the receipts of the lawyer's and the litigant's files (conception, line 191).
  { id: 'receipts', path: '/receipts', guard: 'page', action: 'receipts.list', file: '(app)/receipts/page.tsx' },
  { id: 'filings', path: '/filings', guard: 'page', action: 'filing.drafts.list', file: '(app)/filings/page.tsx' },
  { id: 'filing', path: '/filings/:draftId', guard: 'page', action: 'filing.draft.read', file: '(app)/filings/[draftId]/page.tsx' },
  { id: 'filing.receipt', path: '/filings/:draftId/receipt', guard: 'page', action: 'filing.draft.read', file: '(app)/filings/[draftId]/receipt/page.tsx' },
  { id: 'payment', path: '/payments/:intentId', guard: 'page', action: 'payment.view', file: '(app)/payments/[intentId]/page.tsx' },
  { id: 'registry', path: '/registry', guard: 'page', action: 'registry.incoming.list', file: '(app)/registry/page.tsx' },
  { id: 'cashier', path: '/cashier', guard: 'page', action: 'cashier.ledger.view', file: '(app)/cashier/page.tsx' },
  // Phase 3, lot 3: the assignment of the rapporteur (decision 113).
  { id: 'assignment', path: '/court/assignment', guard: 'page', action: 'court.assignment.list', file: '(app)/court/assignment/page.tsx' },
  // Phase 3, lot 3d: the rule and its departures, the delegation; the court's running files.
  { id: 'distribution', path: '/court/distribution', guard: 'page', action: 'court.distribution.view', file: '(app)/court/distribution/page.tsx' },
  { id: 'court.files', path: '/court/files', guard: 'page', action: 'court.files.list', file: '(app)/court/files/page.tsx' },
  // Phase 3, lot 4هـ: «جدول الجلسة», for the court's side of the court and its prosecution (art. 90).
  { id: 'hearing-roll', path: '/court/hearing-roll', guard: 'page', action: 'court.hearing-roll.view', file: '(app)/court/hearing-roll/page.tsx' },
  // Phase 5, lot 5أ: the roll of one hearing with its indicators, and «ورقة الجلسة» of a file.
  { id: 'hearing-day', path: '/court/hearings/:hearingId', guard: 'page', action: 'hearing.roll.view', file: '(app)/court/hearings/[hearingId]/page.tsx' },
  { id: 'hearing-sheet', path: '/cases/:caseId/hearing-sheet', guard: 'page', action: 'case.hearing-sheet.view', file: '(app)/cases/[caseId]/hearing-sheet/page.tsx' },
  // Phase 3, شطر 5أ: «مكتب التبليغ», «طيات جاهزة» and «لوحة التتبع», for the notification office of its court.
  { id: 'service-office', path: '/service-office', guard: 'page', action: 'court.service-office.view', file: '(app)/service-office/page.tsx' },
  // Phase 3, شطر 6أ: «صندوق الطيات المسندة», for the bailiff (his own envelopes, never a file).
  { id: 'bailiff', path: '/bailiff', guard: 'page', action: 'bailiff.envelopes.view', file: '(app)/bailiff/page.tsx' },
  // Phase 4, lot 4هـ: «فضاء الخبير», the expert's missions, one of them, and the model of its minutes; never the file.
  { id: 'expert', path: '/expert', guard: 'page', action: 'expert.missions.list', file: '(app)/expert/page.tsx' },
  { id: 'expert.mission', path: '/expert/:caseId', guard: 'page', action: 'expert.missions.list', file: '(app)/expert/[caseId]/page.tsx' },
  { id: 'expert.minutes-form', path: '/expert/:caseId/minutes-form', guard: 'page', action: 'expert.missions.list', file: '(app)/expert/[caseId]/minutes-form/page.tsx' },
  { id: 'admin.accounts', path: '/admin/accounts', guard: 'page', action: 'admin.accounts.list', file: '(app)/admin/accounts/page.tsx' },
  {
    id: 'admin.accounts.new',
    path: '/admin/accounts/new',
    guard: 'page',
    // The form is shown to whoever may list accounts (the administrator); the
    // submission itself is authorized as admin.accounts.create.
    action: 'admin.accounts.list',
    file: '(app)/admin/accounts/new/page.tsx',
  },
  // Phase 3, شطر 5ب: «الحساب», the account's lifecycle (decision 130); each act authorized on its own.
  { id: 'admin.account', path: '/admin/accounts/:userId', guard: 'page', action: 'admin.accounts.list', file: '(app)/admin/accounts/[userId]/page.tsx' },
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: the register for the system administrator, the judge's list of his files.
  { id: 'admin.ai-settings', path: '/admin/ai-settings', guard: 'page', action: 'admin.ai.view', file: '(app)/admin/ai-settings/page.tsx' },
  { id: 'admin.ai-measurement', path: '/admin/ai-measurements/:measurementId', guard: 'page', action: 'admin.ai.view', file: '(app)/admin/ai-measurements/[measurementId]/page.tsx' },
  { id: 'admin.outages', path: '/admin/outages', guard: 'page', action: 'admin.outages.list', file: '(app)/admin/outages/page.tsx' },
  { id: 'outage-files', path: '/outage-files', guard: 'page', action: 'court.outage-files.list', file: '(app)/outage-files/page.tsx' },
  // Phase 4, lot 4ي: «حساب المكتب», the office or professional company of a lawyer and of his assistant (art. 625).
  { id: 'office', path: '/office', guard: 'page', action: 'office.view', file: '(app)/office/page.tsx' },
  // Phase 3, lot 7: «فضاء الإدارات والمؤسسات والجماعات الترابية», for the staff of an organisation (art. 626).
  { id: 'institution', path: '/institution', guard: 'page', action: 'organization.space.view', file: '(app)/institution/page.tsx' },
  {
    id: 'demo.outbox',
    path: '/demo/outbox',
    guard: 'demo',
    action: 'demo.outbox.view',
    file: '(gate)/demo/outbox/page.demo.tsx',
    demoBuildOnly: true,
  },
];
