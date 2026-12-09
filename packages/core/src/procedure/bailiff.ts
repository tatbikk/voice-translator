// The bailiff's envelope (Phase 3, lot 6أ; decisions 101 and 140): the reasons a bailiff gives for declining an
// envelope designated to him, a closed list recorded as a code, never as free text (open question 65: the law that
// governs the profession is not in the repository, so the list is provisional).
export const BAILIFF_DECLINE_REASONS = ['UNAVAILABLE', 'CONFLICT', 'OUTSIDE_DISTRICT', 'OTHER'] as const;
export type BailiffDeclineReason = (typeof BAILIFF_DECLINE_REASONS)[number];

/** The purposes of an envelope of service (station 4); any other is an enforcement envelope (Phase 7). */
export const SERVICE_ENVELOPE_PURPOSES = ['SUMMONS', 'CURE_DEFECTS'] as const;
