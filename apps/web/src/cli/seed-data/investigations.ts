// The demo data of the measures of investigation (Phase 4, lot 4د; every name and number is fictitious). The files 1227 and
// 1228 are in DEMO_CASES and DEMO_CASE_CONTENT; this file holds what is done to them and the simulated roll of experts.

/** The simulated roll of experts (ت-222): two entries have an account (the demo experts), the others are shown and never named. */
export const DEMO_EXPERT_ROLL: readonly { readonly fullName: string; readonly specialty: string; readonly account: string | null }[] = [
  { fullName: 'السيد تاء', specialty: 'ACCOUNTING', account: 'expert.accounting' },
  { fullName: 'السيد عين كاف', specialty: 'ACCOUNTING', account: 'expert.accounting.second' },
  // Lot 4ل: the accounting expert of the model case (seed-data/model-case.ts).
  { fullName: 'السيد قاف ألف', specialty: 'ACCOUNTING', account: 'expert.accounting.model' },
  { fullName: 'السيد جيم خاء', specialty: 'BUILDING', account: null },
  { fullName: 'السيدة دال شين', specialty: 'HANDWRITING', account: null },
  { fullName: 'السيد صاد عين', specialty: 'TOPOGRAPHY', account: null },
  { fullName: 'السيد فاء قاف', specialty: 'AUTOMOTIVE', account: null },
];

/**
 * File 1227: its defendant «السيد ظاء راء» has a legal-aid decision registered in this case (a fictitious reference), so that
 * an order of the rapporteur charging him names that reference and no sum is due.
 */
export const DEMO_LEGAL_AID = { file: 1227, partyKey: 'd', reference: 'م.ق/15/2026', grantedDaysAgo: 20 } as const;

/**
 * File 1228: an expertise ordered by «القاضي ياء ضاد» at the request of the plaintiff, who must deposit the sum; the order was
 * served four days ago, so that its deposit limit runs. The plaintiff's counsel «الأستاذة ظاء لام» deposits it.
 */
export const DEMO_INVESTIGATION = {
  file: 1228,
  specialty: 'ACCOUNTING',
  depositCents: 800_000,
  points: [
    'تحديد الأشغال المنجزة فعليا ومقارنتها بما ورد في الفواتير المدلى بها.',
    'بيان قيمة الأشغال المنجزة بحسب الأسعار المتفق عليها في العقد.',
  ],
  servedDaysAgo: 4,
} as const;

/**
 * The files of «فضاء الخبير» (lot 4هـ), all under «القاضي ياء ضاد» and the demo expert `expert.accounting`, their sum charged
 * on the plaintiff and deposited by his counsel `lawyer.opposing`: `accepted` waits for its mission; `open` has its mission
 * served with two documents of the file and its report limit running; `met` had its meeting yesterday, every party served in
 * time, and awaits its minutes. The plaintiff's name tells the file seeded from another of the same number.
 */
export const DEMO_EXPERT_FILES = {
  accepted: { file: 1229, plaintiff: 'السيد قاف ميم' },
  open: { file: 1230, plaintiff: 'السيد باء واو' },
  met: { file: 1231, plaintiff: 'السيد ثاء ياء', daysAgo: { order: 20, deposit: 19, accept: 18, mission: 17, summons: 10, meeting: 1 }, meetingTime: '10:00' },
  rapporteur: 'judge.rapporteur.fifth',
  depositor: 'lawyer.opposing',
  expert: 'expert.accounting',
  depositCents: 600_000,
  reportDays: 60,
  place: 'ورش الأشغال، الدار البيضاء، حي النموذج (عنوان مفترض لبيئة العرض)',
  points: [
    'معاينة الأشغال المنجزة وتحديد ما لم ينجز منها مقارنة بما اتفق عليه في العقد (نقطة مفترضة لبيئة العرض).',
    'تقدير قيمة الأشغال المنجزة وما بقي مستحقا عنها (نقطة مفترضة لبيئة العرض).',
  ],
} as const;

/**
 * The files of the incidents of an expertise (lot 4و), under the same rapporteur, expert and depositor as DEMO_EXPERT_FILES,
 * each ready for one thing to try: `served`, its limit of challenge open to the counsel; `challenged`, a challenge of the
 * defendant's counsel to rule on; `reported`, a report deposited, its challenge limits run out, to return or to fix the fees
 * of; `ordered`, its fees fixed and every time to object run out, to authorize then pay; `unpaid`, its sum owed, for the
 * cashier's record. The past days fall after the files' registration (forty days before the seed). The plaintiff's name tells
 * the file seeded from another of the same number.
 */
export const DEMO_INCIDENT_FILES = {
  served: { file: 1232, plaintiff: 'السيد جيم دال' },
  challenged: { file: 1233, plaintiff: 'السيد زاي حاء' },
  reported: { file: 1234, plaintiff: 'السيد لام ميم' },
  ordered: { file: 1235, plaintiff: 'السيد عين فاء' },
  unpaid: { file: 1236, plaintiff: 'السيد راء شين' },
  challenger: 'lawyer.service',
  cashier: 'clerk.cashier',
  secondExpert: 'expert.accounting.second',
  challenge: { grounds: ['FORMER_ADVISER'], statement: 'سبق للخبير أن قدم استشارة لأحد الأطراف في موضوع الأشغال (واقعة مفترضة لبيئة العرض).' },
  daysAgo: { order: 35, deposit: 34, accept: 33, mission: 32, summons: 30, meeting: 20, report: 19, fees: 16 },
  report: 'عاينت الأشغال وقدرت المنجز منها وما بقي (نص تقرير مفترض لبيئة العرض).\nقيمة الأشغال المنجزة مطابقة لما ورد في العقد (فقرة مفترضة لبيئة العرض).',
  feesCents: 500_000,
  feesReason: 'تقدير يراعي عناصر المهمة المنجزة وما استغرقته من وقت (تعليل مفترض لبيئة العرض).',
} as const;
