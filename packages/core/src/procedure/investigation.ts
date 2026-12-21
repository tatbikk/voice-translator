// The measures of investigation (Phase 4, lot 4د; arts. 105, 116 to 119, 123 and 126).
//
// The expert named by the order reaches the file only once his mission is open: the sum deposited at the court's cashier
// (art. 119: «لا تفتح مهمة الخبير قبل إيداع المبلغ», acceptance condition 5 of the phase). Before it he is no expert of
// the file (relation EXPERT), and reads nothing of it; his notice of appointment is lot 4هـ's.

export const INVESTIGATION_KINDS = ['EXPERTISE', 'SITE_VISIT', 'INQUIRY', 'HANDWRITING'] as const;
export type InvestigationKind = (typeof INVESTIGATION_KINDS)[number];

/** Where the measure comes from: the rapporteur's order, or the panel's preliminary judgment he enters (art. 117). */
export const INVESTIGATION_SOURCES = ['ORDER', 'PRELIMINARY_JUDGMENT'] as const;
export type InvestigationSource = (typeof INVESTIGATION_SOURCES)[number];

/** The points of a mission: numbered elements (art. 105, para. 2), technical questions for an expertise (art. 123). */
export const MISSION_POINTS = { min: 1, max: 20, characters: 1000 } as const;

interface Mission {
  readonly expertUserId: string | null;
  readonly depositedAt: Date | null;
  readonly abandonedAt?: Date | null;
  readonly withdrawnAt?: Date | null;
}

/** The expert of the file's latest measure whose mission is open, or null: closed again once the measure is given up (art. 118). */
export function missionExpertOf(investigation: Mission | null | undefined): string | null {
  if (!investigation?.expertUserId || investigation.abandonedAt || investigation.withdrawnAt) return null;
  return investigation.depositedAt !== null ? investigation.expertUserId : null;
}
