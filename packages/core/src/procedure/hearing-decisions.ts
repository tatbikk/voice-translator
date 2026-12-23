// What happens in a hearing (Phase 5, lot 5ب; arts. 6, 88, 90, 100, 104, 106 and 108; decision 163; س128, س131, س141, س142): the
// presences its clerk marks, what stands against reserving a case, who is called to the hearing a case is adjourned to, and what
// a summons may still do once its hearing has come. Pure: the server gives the parties as the database holds them.

/** How a party attended: itself, by its counsel, by its agent («وكيله»), or not at all. */
export const ATTENDANCE_STATES = ['IN_PERSON', 'BY_COUNSEL', 'BY_AGENT', 'ABSENT'] as const;
export type AttendanceState = (typeof ATTENDANCE_STATES)[number];

/** The prosecution, whose presence is not required (art. 21) and who may conclude orally (art. 108). */
export const PROSECUTION_ATTENDANCES = ['ABSENT', 'PRESENT', 'PRESENT_CONCLUDED'] as const;
export type ProsecutionAttendance = (typeof PROSECUTION_ATTENDANCES)[number];

/** Why a case is adjourned; each with the article it rests on, none for another reason, which is written. */
export const ADJOURNMENT_REASONS = ['DEFENCE_TIME', 'ABSENT_DEFENDANT', 'CONCLUSIONS_AWAITED', 'SERVICE_AWAITED', 'SHORT_NOTICE', 'OTHER'] as const;
export type AdjournmentReason = (typeof ADJOURNMENT_REASONS)[number];
export const ADJOURNMENT_ARTICLES: Readonly<Record<AdjournmentReason, number | null>> = { DEFENCE_TIME: 104, ABSENT_DEFENDANT: 100, CONCLUSIONS_AWAITED: 104, SERVICE_AWAITED: 6, SHORT_NOTICE: 88, OTHER: null };

/** The two grounds of art. 106, para. 4: a new fact since the case was declared ready, or one that could not be raised before. */
export const REOPENING_GROUNDS = ['NEW_FACT', 'FACT_NOT_RAISED'] as const;
export type ReopeningGround = (typeof REOPENING_GROUNDS)[number];

/** What a hearing decided of a file: the outcome of its listing. A file MOVED or REMOVED from a hearing was not decided on in it. */
export const HEARING_OUTCOMES = ['ADJOURNED', 'RETURNED', 'RESERVED', 'REOPENED'] as const;
export type HearingOutcome = (typeof HEARING_OUTCOMES)[number];
export const LISTING_ENDS_UNDECIDED = ['MOVED', 'REMOVED'] as const;

/** The warnings a party is given for the hearing its case is adjourned to, when several are sued (art. 100; art. 104, para. 4). */
export const ADJOURNMENT_WARNINGS = ['ART_100', 'ART_104'] as const;
export type AdjournmentWarning = (typeof ADJOURNMENT_WARNINGS)[number];

export interface AttendanceEntry {
  readonly partyId: string;
  readonly state: AttendanceState;
  /** who stood for it, when its counsel did */
  readonly counselUserId: string | null;
  /** it attended and invoked the time to appear, not respected (art. 88, para. 2) */
  readonly shortNotice: boolean;
}

/**
 * What is wrong with the presences: a party of the file missing, repeated or of another file (PARTIES); a counsel not named, named for
 * another way of attending, or who does not represent the party now (COUNSEL); an absent party said to invoke something
 * (SHORT_NOTICE); the prosecution marked on a file not referred to her, or not on one that is (PROSECUTION). Null when nothing is.
 */
export function attendanceProblem(
  marked: { readonly entries: readonly AttendanceEntry[]; readonly prosecution: ProsecutionAttendance | null; readonly referred: boolean },
  parties: readonly { readonly partyId: string; readonly counselUserIds: readonly string[] }[],
): 'PARTIES' | 'COUNSEL' | 'SHORT_NOTICE' | 'PROSECUTION' | null {
  const { entries } = marked;
  if (entries.length !== parties.length || !parties.every((p) => entries.some((e) => e.partyId === p.partyId))) return 'PARTIES';
  for (const e of entries) {
    const counsel = parties.find((p) => p.partyId === e.partyId)?.counselUserIds ?? [];
    if (e.state === 'BY_COUNSEL' ? e.counselUserId === null || !counsel.includes(e.counselUserId) : e.counselUserId !== null) return 'COUNSEL';
    if (e.shortNotice && e.state === 'ABSENT') return 'SHORT_NOTICE';
  }
  return (marked.prosecution !== null) === marked.referred ? null : 'PROSECUTION';
}

/** A party of the file as the hearing finds it. */
export interface AttendedParty {
  readonly partyId: string;
  /** on the side that answers the claim (summons.ts, answeringSide) */
  readonly answering: boolean;
  readonly present: boolean;
  readonly shortNotice: boolean;
  /** lawfully called to this hearing: served or deemed so in time, told orally at the one that adjourned the case to it, or served in time for that one (arts. 88 and 90) */
  readonly called: boolean;
  /** its service was established exhausted (art. 86, para. 4) */
  readonly exhausted: boolean;
  /** it filed its conclusions */
  readonly concluded: boolean;
  /** warned for this hearing (arts. 100 and 104) */
  readonly warned: boolean;
}

export const RESERVATION_OBSTACLES = ['PARTY_NOT_CALLED', 'SHORT_NOTICE_RAISED', 'RAPPORTEUR_NOT_SITTING', 'PROSECUTION_TIME_RUNNING'] as const;
export interface ReservationObstacle {
  readonly code: (typeof RESERVATION_OBSTACLES)[number];
  readonly partyIds: readonly string[];
}

/**
 * What stands against reserving the case, besides the conditions of the table (its plea of incompetence, art. 27): a party neither
 * called nor heard (art. 6; the claimant is heard by its claim), one that invokes a time to appear it was not left, which adjourns the case
 * (art. 88, para. 2; R5B-8), a rapporteur who would not deliberate (arts. 108 and 110; س141), the prosecution's time to read still running (art. 20).
 */
export function reservationObstacles(input: { readonly parties: readonly AttendedParty[]; readonly rapporteurSits: boolean; readonly prosecutionTimeRunning: boolean }): ReservationObstacle[] {
  const { parties } = input;
  const out: ReservationObstacle[] = [];
  const uncalled = parties.filter((p) => p.answering && !p.present && !p.called && !p.exhausted && !p.concluded).map((p) => p.partyId);
  if (uncalled.length > 0) out.push({ code: 'PARTY_NOT_CALLED', partyIds: uncalled });
  const hurried = parties.filter((p) => p.shortNotice && !p.called).map((p) => p.partyId);
  if (hurried.length > 0) out.push({ code: 'SHORT_NOTICE_RAISED', partyIds: hurried });
  if (!input.rapporteurSits) out.push({ code: 'RAPPORTEUR_NOT_SITTING', partyIds: [] });
  if (input.prosecutionTimeRunning) out.push({ code: 'PROSECUTION_TIME_RUNNING', partyIds: [] });
  return out;
}

const severalSued = (parties: readonly AttendedParty[]) => parties.filter((p) => p.answering).length > 1;

/** Of several sued, those who filed no conclusions and were given no warning (arts. 100 and 104): the president is told, not refused (س142). */
export function unwarnedDefendants(parties: readonly AttendedParty[]): string[] {
  return severalSued(parties) ? parties.filter((p) => p.answering && !p.concluded && !p.warned && !p.exhausted).map((p) => p.partyId) : [];
}

export interface AdjournmentCall {
  readonly partyId: string;
  /** told orally, as it attended (art. 90, para. 3); by a new summons; or by nothing, its service being exhausted */
  readonly how: 'ORAL' | 'SUMMONS' | 'EXHAUSTED';
  readonly warnings: readonly AdjournmentWarning[];
}

/** How each party is called to the hearing the case is adjourned to, and what it is warned of when several are sued. */
export function adjournmentCalls(parties: readonly AttendedParty[]): AdjournmentCall[] {
  const several = severalSued(parties);
  return parties.map((p) => {
    if (!p.present && p.exhausted) return { partyId: p.partyId, how: 'EXHAUSTED', warnings: [] };
    const warnings: AdjournmentWarning[] = [];
    if (several && p.answering) {
      if (!p.present && p.called) warnings.push('ART_100');
      if (!p.concluded) warnings.push('ART_104');
    }
    return { partyId: p.partyId, how: p.present ? 'ORAL' : 'SUMMONS', warnings };
  });
}

/**
 * What a service may do now by the hearing its summons calls to (F3-47, F4-02, F4-03, F5-01; art. 88; س128): the hearing still to come
 * (TO_COME: it opens the time to appear), or come already (PAST: it counts if it was done before the hearing, and opens nothing); or
 * nothing, the summons superseded or its hearing left before its time (BARRED). An envelope that calls to no hearing is not concerned.
 */
export function summonsReach(
  envelope: { readonly purpose: string; readonly supersededAt: Date | null; readonly hearingId: string | null; readonly hearingStartsAt: Date | null; readonly hearingLeft: boolean },
  now: Date,
): 'TO_COME' | 'PAST' | 'BARRED' {
  if (envelope.supersededAt !== null) return 'BARRED';
  if (envelope.purpose !== 'SUMMONS' || envelope.hearingId === null || envelope.hearingStartsAt === null) return 'TO_COME';
  if (envelope.hearingLeft) return 'BARRED';
  return envelope.hearingStartsAt.getTime() <= now.getTime() ? 'PAST' : 'TO_COME';
}
