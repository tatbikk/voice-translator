// The file presented to the prosecution, and the plea that the court has no jurisdiction over the subject matter (Phase 4,
// lot 4ز; arts. 18 to 21 and 27; س39, س107, س112, س113): what the core knows of them beyond the table of the acts.
import { statusesBetween, type CaseStatus } from './states';

/**
 * What the presentation in force opens to the prosecution (art. 20, para. 2: «من تاريخ التوصل بالملف مشتملا على مستندات الخصوم
 * ومذكراتهم»): the briefs and the exhibits filed until then, served or not (س112), and the orders given towards her.
 */
export interface PresentationScope {
  readonly briefIds: readonly string[];
  readonly documentIds: readonly string[];
  readonly orderDocumentIds: readonly string[];
}

/**
 * The conclusions of the prosecution that tell of a brief not served yet to whoever may not read it (س69, س74): those filed
 * since a plea was confirmed on it, while the plea is not ruled on (review R4G-2), and those she declared to mention it, until
 * it is served (lot 5أ, F4-22). `partyId`: the party that filed the brief. A document may be withheld for several briefs.
 */
export interface WithheldConclusions {
  readonly documentIds: readonly string[];
  readonly partyId: string;
}

/** The statuses in which a presentation is open: until the case is reserved for deliberation («قبل إقفال باب المناقشة»). */
export const PRESENTATION_STATUSES: readonly CaseStatus[] = statusesBetween('RAPPORTEUR_ASSIGNED', 'READY');

/** The days the rapporteur may give the prosecution to read the file (art. 20 fixes none). */
export const PROSECUTION_DAYS = { min: 1, max: 90 } as const;

/** The reason code of the referral a plea of incompetence records (art. 20, item 2). */
export const INCOMPETENCE_REFERRAL_REASON = 'INCOMPETENCE';

/** A plea, as whoever asks to see it is judged on it: the brief it was made in, or none when the court raised it. */
export interface PleaKnown {
  readonly brief: { readonly id: string; readonly partyId: string; readonly servedAt: Date | null } | null;
  readonly judged: boolean;
}

/** How many briefs not served one filing of conclusions may declare to mention (lot 5أ, F4-22). */
export const CONCLUSION_MENTIONS_MAX = 20;
