// The demo data of Phase 4, lot 4ح (arts. 105, 122, 619 and 631; every name and number is fictitious). The files are in
// DEMO_CASES and DEMO_CASE_CONTENT (1241 to 1244); this file holds what is done to them (seed-preparation.ts). Their
// rapporteur is «القاضي شين راء» (`judge.rapporteur.seventh`), the plaintiff's counsel «الأستاذ لام واو» (`lawyer.producing`),
// the defendant's «الأستاذة ميم ياء» (`lawyer.ordered`).

export const DEMO_PREPARATION_FILES = {
  rapporteur: 'judge.rapporteur.seventh',
  plaintiffCounsel: 'lawyer.producing',
  defendantCounsel: 'lawyer.ordered',
  /** 1241: the plaintiff's request for a document of the defendant, pending */
  requested: 1241,
  /** 1242: the same request granted, the order served on the defendant, its limit running */
  ordered: 1242,
  /** 1243: the original of the plaintiff's exhibit asked for, neither answered nor received */
  original: 1243,
  /** 1244: the plaintiff warned to complete the court fee */
  warned: 1244,
  documentKind: 'سجل المحاسبة (مستند مفترض لبيئة العرض)',
  requestReason: 'يثبت السجل تسلم المدعى عليه للبضاعة (تعليل مفترض لبيئة العرض).',
  originalReason: 'ينازع الخصم في صحة النسخة (تعليل مفترض لبيئة العرض).',
  fee: { amountCents: 25_000, reason: 'لم يؤد الرسم القضائي عن جزء من الطلبات (سبب مفترض لبيئة العرض).' },
  days: 15,
} as const;
