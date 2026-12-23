// The demo data of Phase 4, lot 4ي (arts. 77, 78 and 625; every name and number is fictitious). The files are in DEMO_CASES
// and DEMO_CASE_CONTENT (1248 and 1249): one company client of «الأستاذ خاء راء» (`lawyer.partner`) in both, so that one
// notice of its new address reaches the two. Their rapporteur is «القاضي جيم دال» (`judge.rapporteur.ninth`). The partner
// belongs to a professional civil company with its manager (`lawyer.manager`) and its assistant (`lawyer.assistant.second`),
// whom nobody has delegated, so that it can be tried. In the other demo firm, «الأستاذة دال» (`lawyer.plaintiff`) has
// delegated `lawyer.assistant` (seed-lawyer-office.ts).

export const DEMO_OFFICE_FILES = {
  rapporteur: 'judge.rapporteur.ninth',
  partner: 'lawyer.partner',
  manager: 'lawyer.manager',
  assistant: 'lawyer.assistant.second',
  files: [1248, 1249],
  clientName: 'شركة قاف نون للتوزيع',
  delegation: { lawyer: 'lawyer.plaintiff', assistant: 'lawyer.assistant' },
} as const;
