// The demo files of the model case for the close of Phase 4 (lot 4ل; tests/acceptance/model-case-preparation.md): the
// study's model case (شركة ألف للتوريدات against شركة باء للصناعة and its guarantor السيد جيم; every name and number is
// fictitious). File 1252 is «في التجهيز», the defendants without counsel yet: the path is walked from the appearance of their
// counsel. File 1253 is the same case after its expertise: the meeting held, the report deposited, the fees fixed and every
// time to object run out (seed-expert.ts), so that its end (conclusions, payment of the expert, «اعتبار القضية جاهزة») can be
// walked without waiting. Each actor has an account of its own.

export const DEMO_MODEL_CASE = {
  appearance: 1252,
  afterExpertise: 1253,
  plaintiffCounsel: 'lawyer.model.plaintiff',
  defendantsCounsel: 'lawyer.model.defendants',
  rapporteur: 'judge.rapporteur.model',
  registryClerk: 'clerk.registration.model',
  prosecutor: 'prosecution.model',
  expert: 'expert.accounting.model',
  cashier: 'clerk.cashier.model',
  /** the identity numbers of the case card, by which counsel appears */
  companyNumber: 'RC-DEMO-2002',
  guarantorNumber: 'DM100301',
  plaintiff: 'شركة ألف للتوريدات',
  company: 'شركة باء للصناعة',
  guarantor: 'السيد جيم',
  points: ['تحديد المبالغ المؤداة فعلا عن الفواتير الست (نقطة مفترضة لبيئة العرض).', 'تحديد رصيد الحساب الباقي عنها (نقطة مفترضة لبيئة العرض).'],
  report: 'أدت المدعى عليها 54.500 درهم (نص تقرير مفترض لبيئة العرض).\nالرصيد الباقي 431.500 درهم (فقرة مفترضة لبيئة العرض).',
  place: 'مكتب الخبير، الدار البيضاء (عنوان مفترض لبيئة العرض)',
} as const;
