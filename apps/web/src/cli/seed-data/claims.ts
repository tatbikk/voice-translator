// The demo data of Phase 4, lot 4ط (arts. 26, 69, 173, 176 and 619; every name and number is fictitious). The files are in
// DEMO_CASES and DEMO_CASE_CONTENT (1245 to 1247); this file holds what is done to them (seed-claims.ts). Their rapporteur is
// «القاضي فاء كاف» (`judge.rapporteur.eighth`), the plaintiff's counsel «الأستاذ نون جيم» (`lawyer.claiming`), the defendant's
// «الأستاذة طاء سين» (`lawyer.countering`).

export const DEMO_CLAIM_FILES = {
  rapporteur: 'judge.rapporteur.eighth',
  plaintiffCounsel: 'lawyer.claiming',
  defendantCounsel: 'lawyer.countering',
  /** 1245: nothing filed yet: a counter claim to file by the defendant's counsel */
  toFile: 1245,
  /** 1246: a counter claim filed and paid, not served: for the rapporteur to serve */
  filed: 1246,
  /** 1247: a counter claim served; an additional application of the plaintiff to file */
  served: 1247,
  paragraphs: [
    'يلتمس المدعى عليه، على وجه المقابلة، الحكم بالتعويض عن الضرر الناتج عن تأخر المدعي في التنفيذ (فقرة مفترضة لبيئة العرض).',
    'ويرجئ تفصيل عناصر الضرر إلى ما ستسفر عنه إجراءات التحقيق (فقرة مفترضة لبيئة العرض).',
  ],
  claim: { nature: 'DAMAGES' as const, amountCents: 1_500_000, description: 'تعويض عن التأخر في التنفيذ (أساس مفترض لبيئة العرض).' },
} as const;
