// The demo data of Phase 4, lot 4ب (every name and number is fictitious). The files themselves are in DEMO_CASES and
// DEMO_CASE_CONTENT (1224 and 1225); this file holds what is done to them.

/**
 * File 1224: its defendant «السيد قاف تاء» has the identity number `DM100224` on the case card and no counsel. The demo lawyer
 * «الأستاذ ضاد قاف» (`lawyer.appearing`) appears for him by that number, from «البحث عن ملف». The rapporteur is
 * «القاضي ياء ضاد» (`judge.rapporteur.fifth`), the plaintiff's counsel «الأستاذة ظاء لام» (`lawyer.opposing`).
 */
export const DEMO_APPEARANCE = {
  file: 1224,
  lawyer: 'lawyer.appearing',
  idNumber: 'DM100224',
  powerText: 'وكلني السيد قاف تاء للنيابة عنه في هذا الملف، وفق وكالة خاصة مؤرخة في بداية السنة (نص مفترض لبيئة العرض).',
} as const;

/**
 * File 1225: the defendant's counsel «الأستاذ هاء» (`lawyer.defendants`) has filed a reply brief, with one exhibit, which the
 * rapporteur has not served: «القاضي ياء ضاد» reads it «لم تبلغ بعد»; «الأستاذة دال» (`lawyer.plaintiff`), counsel of the
 * plaintiff, does not read it.
 */
export const DEMO_BRIEF = {
  file: 1225,
  lawyer: 'lawyer.defendants',
  kind: 'REPLY',
  paragraphs: [
    'تدفع المدعى عليها أولا بعدم صحة الفواتير المرفقة بالمقال لانعدام توقيع ممثلها عليها.',
    'وتدفع ثانيا بأن جزءا من الأجهزة أعيد إلى المدعية بسبب عيب في التشغيل.',
    'وتلتمس لذلك رفض الطلب، واحتياطيا إجراء خبرة.',
  ],
  exhibit: { name: 'return-note.pdf', title: 'سند إرجاع الأجهزة', nature: 'CERTIFIED_COPY' },
} as const;
