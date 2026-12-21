// The demo data of the measures of investigation (Phase 4, lot 4د; every name and number is fictitious). The files 1227 and
// 1228 are in DEMO_CASES and DEMO_CASE_CONTENT; this file holds what is done to them and the simulated roll of experts.

/** The simulated roll of experts (ت-222): one entry has an account (the demo expert), the others are shown and never named. */
export const DEMO_EXPERT_ROLL: readonly { readonly fullName: string; readonly specialty: string; readonly account: string | null }[] = [
  { fullName: 'السيد تاء', specialty: 'ACCOUNTING', account: 'expert.accounting' },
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
