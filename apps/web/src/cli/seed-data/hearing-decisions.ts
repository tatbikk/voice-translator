// The files of the hearing that sits on the day of the demo (Phase 5, lot 5ب; seed-hearing-decisions.ts). Their parties and
// counsel are those of DEMO_CASE_CONTENT; every name is fictitious.
export const DEMO_HEARING_DECISION_FILES = {
  /** two defendants, the second without counsel: absent, he is summoned by the adjournment itself */
  adjourn: 1254,
  /** one defendant with counsel: reserved for deliberation */
  reserve: 1255,
  /** one defendant with counsel: returned to the rapporteur */
  return: 1256,
  room: 'القاعة 2',
  rapporteur: 'judge.rapporteur',
  president: 'panel.president',
  /** the most senior first (art. 110), the cast of seed-hearing-day.ts */
  members: ['panel.member', 'judge.rapporteur'],
  clerk: 'clerk.hearing',
} as const;
