// The demo data of Phase 4, lot 4ز (arts. 20 and 27; every name and number is fictitious). The files are in DEMO_CASES and
// DEMO_CASE_CONTENT (1237 to 1240); this file holds what is done to them (seed-prosecution.ts). Their rapporteur is
// «القاضية ذال كاف» (`judge.rapporteur.sixth`) and the prosecutor «السيدة صاد نون» (`prosecution.second`), accounts of their
// own; the plaintiff's counsel «الأستاذة ظاء لام» (`lawyer.opposing`), the defendant's «الأستاذة قاف شين» (`lawyer.service`).

const pleading = (file: number) => ({
  file,
  lawyer: 'lawyer.service',
  kind: 'REPLY' as const,
  paragraphs: [
    'يدفع المدعى عليه، قبل أي دفاع في الجوهر، بعدم الاختصاص النوعي للمحكمة التجارية (نص مفترض لبيئة العرض).',
    'ويلتمس احتياطيا رفض الطلب (نص مفترض لبيئة العرض).',
  ],
  exhibit: { name: 'work-contract.pdf', title: 'عقد الأشغال', nature: 'PHOTOCOPY' as const },
});

export const DEMO_PROSECUTION_FILES = {
  rapporteur: 'judge.rapporteur.sixth',
  prosecutor: 'prosecution.second',
  plaintiffCounsel: 'lawyer.opposing',
  /** 1237: referred to the prosecution, not presented yet */
  referred: 1237,
  /** 1238: presented and received, her time asked for and not fixed */
  asked: 1238,
  requestedDays: 15,
  /** the ground of the referral of 1237 and 1238 (art. 20, item 1: a person of public law is a party) */
  referral: { ground: 'COMMUNICATION', item: 1, reason: 'أحد أطراف الدعوى من أشخاص القانون العام (تعليل مفترض لبيئة العرض).' },
  /** 1239: the defendant's brief pleads incompetence, filed electronically, neither served nor confirmed */
  pleaded: pleading(1239),
  /** 1240: the plea confirmed on its brief, the file presented, the judgment awaited */
  confirmed: pleading(1240),
} as const;
