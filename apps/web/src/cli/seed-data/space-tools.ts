// The demo data of Phase 4, lot 4ك (arts. 102, 119 and 602; every name and number is fictitious). The files are in DEMO_CASES and
// DEMO_CASE_CONTENT (1250 and 1251), their rapporteur «القاضي جيم دال» (`judge.rapporteur.ninth`). In 1250 he finds claims to
// compute with and can give an order in his own words; in 1251 «السيدة ياء ألف» (`litigant.aided`), without counsel, holds a legal-aid
// decision and a running time to reply. «الأستاذة جيم سين» (`lawyer.manager`) pleads for the plaintiff of both, so that her
// calendar of time limits shows one and the litigant's opponent can be seen to read neither his legal aid nor the judge's notes.

export const DEMO_SPACE_TOOLS = {
  rapporteur: 'judge.rapporteur.ninth',
  lawyer: 'lawyer.manager',
  litigant: 'litigant.aided',
  clerk: 'clerk.notification.third',
  /** the file whose plaintiff (of the lawyer) has a running limit */
  judged: 1250,
  /** the file of the litigant, the defendant */
  litigantFile: 1251,
  /** the days left to the time to reply, from the day seeded */
  replyInDays: 9,
  legalAid: { reference: 'م.ق/21/2026', grantedDaysAgo: 12 },
} as const;
