// The bailiff's envelope (Phase 3, lot 6أ; decisions 101 and 140): the reasons a bailiff gives for declining an
// envelope designated to him, a closed list recorded as a code, never as free text (open question 65: the law that
// governs the profession is not in the repository, so the list is provisional).
export const BAILIFF_DECLINE_REASONS = ['UNAVAILABLE', 'CONFLICT', 'OUTSIDE_DISTRICT', 'OTHER'] as const;
export type BailiffDeclineReason = (typeof BAILIFF_DECLINE_REASONS)[number];

/** The purposes of an envelope of service (station 4); any other is an enforcement envelope (Phase 7). */
// Phase 4, lot 4ج: a brief the rapporteur serves (BRIEF) and the notice that the case was declared ready (READY_NOTICE),
// (lot 4هـ: the expert's summons to a party and to its counsel, and the notice that his report was deposited), which the file's bailiff receives as «جميع إجراءات الملف القضائية الأخرى» (art. 87).
// Lot 4و: the order that fixes the expert's fees (art. 196).
// Lot 4ح: the orders of the preparation, to produce a document (art. 122), to bring an original (art. 631), to complete a fee (art. 619).
export const SERVICE_ENVELOPE_PURPOSES = ['SUMMONS', 'CURE_DEFECTS', 'BRIEF', 'READY_NOTICE', 'REPLY_ORDER', 'INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT', 'FEE_ORDER', 'PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING'] as const;
export type ServiceEnvelopePurpose = (typeof SERVICE_ENVELOPE_PURPOSES)[number];
