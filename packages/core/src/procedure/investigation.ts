// The measures of investigation (Phase 4, lot 4د; arts. 105, 116 to 119, 123 and 126).
//
// The expert named by the order reaches the file only once his mission is open: the sum deposited at the court's cashier
// (art. 119: «لا تفتح مهمة الخبير قبل إيداع المبلغ», acceptance condition 5 of the phase), the mission served on him and
// accepted (lot 4هـ). Before it he is appointed (relation APPOINTED_EXPERT), and reads nothing of the file.

export const INVESTIGATION_KINDS = ['EXPERTISE', 'SITE_VISIT', 'INQUIRY', 'HANDWRITING'] as const;
export type InvestigationKind = (typeof INVESTIGATION_KINDS)[number];

/** Where the measure comes from: the rapporteur's order, or the panel's preliminary judgment he enters (art. 117). */
export const INVESTIGATION_SOURCES = ['ORDER', 'PRELIMINARY_JUDGMENT'] as const;
export type InvestigationSource = (typeof INVESTIGATION_SOURCES)[number];

/** The points of a mission: numbered elements (art. 105, para. 2), technical questions for an expertise (art. 123). */
export const MISSION_POINTS = { min: 1, max: 20, characters: 1000 } as const;

/** The days the rapporteur may fix for the report (art. 124, which leaves the limit to him). */
export const REPORT_DAYS = { min: 1, max: 365 } as const;

/** The outcome of the attempt at conciliation the expert must make (art. 127, para. 3), as the minutes state it. */
export const CONCILIATION_OUTCOMES = ['RECONCILED', 'NOT_RECONCILED'] as const;
export type ConciliationOutcome = (typeof CONCILIATION_OUTCOMES)[number];

/** The grounds on which an expert is challenged, or withdraws by himself (art. 126), in the order of the article. */
export const CHALLENGE_GROUNDS = [
  'INTEREST',
  'KINSHIP',
  'LAWSUIT',
  'FRIENDSHIP_OR_ENMITY',
  'OUTSIDE_SPECIALTY',
  'PRIOR_OPINION',
  'DEBT',
  'FORMER_ADVISER',
  'ASSOCIATION',
  'OTHER_SERIOUS',
] as const;
export type ChallengeGround = (typeof CHALLENGE_GROUNDS)[number];

/** Why an expert is replaced (arts. 125 and 126): he declined or withdrew, was challenged, is late, or cannot do it. */
export const REPLACEMENT_GROUNDS = ['DECLINED', 'CHALLENGED', 'LATE', 'IMPEDED'] as const;
export type ReplacementGround = (typeof REPLACEMENT_GROUNDS)[number];

/**
 * The time limits that belong to one measure and to its expert (lot 4و): a snapshot reads those of the latest measure alone,
 * so that a former expert's limit neither lets the new one be challenged nor makes him late.
 */
export const MEASURE_DEADLINES = ['EXPERT_CHALLENGE', 'CHALLENGE_RULING', 'EXPERT_REPORT'] as const;

interface Mission {
  readonly expertUserId: string | null;
  readonly depositedAt: Date | null;
  readonly legalAidGrantId?: string | null;
  /** «تبليغ المأمورية إلى الخبير» (lot 4هـ) */
  readonly missionNotifiedAt?: Date | null;
  readonly acceptedAt?: Date | null;
  readonly declinedAt?: Date | null;
  readonly abandonedAt?: Date | null;
  readonly withdrawnAt?: Date | null;
  // Lot 4و (arts. 125 and 126): the challenge upheld, the expert who withdrew after accepting, the expert replaced; a
  // challenge pending suspends him.
  readonly challengeUpheldAt?: Date | null;
  readonly recusedAt?: Date | null;
  readonly replacedAt?: Date | null;
  readonly challengePending?: boolean;
}

/**
 * The expert the file's latest measure names (relation APPOINTED_EXPERT; lot 4هـ, س75), or null: from the order until he
 * declines or the measure is given up (arts. 118 and 119). He sees the notice of his appointment, accepts or declines;
 * it opens nothing of the file. Nobody once his challenge is upheld, once he withdrew or is replaced (lot 4و).
 */
export function appointedExpertOf(investigation: Mission | null | undefined): string | null {
  if (!investigation?.expertUserId || investigation.declinedAt || investigation.abandonedAt || investigation.withdrawnAt) return null;
  if (investigation.challengeUpheldAt || investigation.recusedAt || investigation.replacedAt) return null;
  return investigation.expertUserId;
}

/**
 * The expert whose mission is open (relation EXPERT), or null: its sum deposited, or owed by nobody under legal aid (art.
 * 119; س47), the mission served on him by the rapporteur with its documents (art. 625), and accepted with the declaration of
 * art. 126. Closed again once he declines or the measure is given up, and while a challenge is pending (art. 126: «يطلب منه
 * التوقف مؤقتا عن إنجاز الخبرة»; lot 4و).
 */
export function missionExpertOf(investigation: Mission | null | undefined): string | null {
  const appointed = appointedExpertOf(investigation);
  if (!investigation || appointed === null || investigation.challengePending === true) return null;
  const settled = investigation.depositedAt !== null || Boolean(investigation.legalAidGrantId);
  return settled && investigation.missionNotifiedAt && investigation.acceptedAt ? appointed : null;
}

/**
 * What the expert reads of the file (art. 625; the prompt, rule 8), as the latest measure records it: the documents and the
 * briefs the rapporteur chose, the printed copies of the orders given to him, and what he filed himself.
 */
export interface MissionScope {
  readonly documentIds: readonly string[];
  readonly briefIds: readonly string[];
  readonly orderDocumentIds: readonly string[];
  readonly ownDocumentIds: readonly string[];
}

/** Whether the expert still works on the mission: until his report, and again once it is returned to him (art. 128). */
export function missionUnderWay(facts: readonly string[]): boolean {
  return !facts.includes('REPORT_DEPOSITED') || facts.includes('REPORT_RETURNED');
}
