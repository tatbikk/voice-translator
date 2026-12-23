// The day of a hearing (Phase 5, lot 5أ; arts. 88 to 91, 108 to 110 and 630; س62, س141): the composition of the panel that sits,
// how the hearing is held, and the service of each party for it. Pure: the server gives the hearing as the database holds it.
import { moroccoDay } from '../rules/calendar';
import type { UserSubject } from '../subject';
import { PANEL_ROLES } from './conditions';

/** How a hearing is held (art. 630; conception, line 253): in person unless its president decides otherwise. */
export const HEARING_MODES = ['IN_PERSON', 'ELECTRONIC'] as const;
export type HearingMode = (typeof HEARING_MODES)[number];
export const DEFAULT_HEARING_MODE: HearingMode = 'IN_PERSON';

export type HearingPanelKind = 'COLLEGIAL' | 'SINGLE';

/** Who sits in a hearing, as its president fixed it: a version of it is never changed (decision 159). */
export interface HearingComposition {
  readonly version: number;
  readonly presidentUserId: string;
  /** the two other judges, the most senior first, as the president states it (art. 110; س141); none for a single judge */
  readonly memberUserIds: readonly string[];
  readonly clerkUserId: string;
}

/** A hearing, as the authorization function knows it. */
export interface HearingSnapshot {
  readonly hearingId: string;
  readonly courtId: string;
  readonly panelId: string;
  readonly panelKind: HearingPanelKind;
  readonly kind: 'ORDINARY' | 'PRONOUNCEMENT';
  readonly startsAt: Date;
  /** «عقد الجلسة»: its president opened it (lot 5ب) */
  readonly openedAt: Date | null;
  /** «رفع الجلسة» */
  readonly heldAt: Date | null;
  /** a decision was taken in it on one of its files (a file moved to another hearing before it is none) */
  readonly decided: boolean;
  /** a judgment is to be pronounced in it: a file reserved is listed in it */
  readonly pronounces: boolean;
  /** the last version of its composition */
  readonly composition: HearingComposition | null;
  /** how many of the two who sign its register have: its clerk, then its president (lot 5ج); absent for none */
  readonly registerSignatures?: number;
}

/** The judges beside the president: three sit at the second degree (art. 367); at the first, «رئيس الهيئة وعضواها» (study, line 291; س141). */
export const MEMBERS_OF_PANEL: Readonly<Record<HearingPanelKind, number>> = { COLLEGIAL: 2, SINGLE: 0 };

type OfPanel = Pick<HearingSnapshot, 'courtId' | 'panelId'>;
const ofPanel = (subject: UserSubject, hearing: OfPanel) => subject.courtId !== null && subject.courtId === hearing.courtId && subject.panelId === hearing.panelId;

/** Whether the subject presides over the hearing: the president of its panel, or the judge in charge of a single-judge panel. */
export function presidesHearing(subject: UserSubject, hearing: HearingSnapshot): boolean {
  return subject.role === (hearing.panelKind === 'SINGLE' ? 'JUDGE_IN_CHARGE' : 'PANEL_PRESIDENT') && ofPanel(subject, hearing);
}

/** Whether the subject is one of the judges of the hearing's panel: they alone read why its composition changed, and the sheets of its files. */
export function judgesHearing(subject: UserSubject, hearing: OfPanel): boolean {
  return PANEL_ROLES.includes(subject.role) && ofPanel(subject, hearing);
}

/** Whether the subject follows the roll of the hearing: a judge of its panel, or a hearing clerk of its court. */
export function followsHearing(subject: UserSubject, hearing: HearingSnapshot): boolean {
  if (subject.role === 'CLERK_HEARING') return subject.courtId !== null && subject.courtId === hearing.courtId;
  return judgesHearing(subject, hearing);
}

/** Whether its composition may still be fixed: not held, no decision taken in it, its day not past. */
export function compositionOpen(hearing: HearingSnapshot, now: Date): boolean {
  return hearing.heldAt === null && !hearing.decided && moroccoDay(hearing.startsAt) >= moroccoDay(now);
}

/** Whether how it is held may still be decided: until it begins; a judgment is always pronounced in person (art. 109; س62). */
export function modeOpen(hearing: HearingSnapshot, now: Date): boolean {
  return compositionOpen(hearing, now) && hearing.kind === 'ORDINARY' && !hearing.pronounces && hearing.startsAt.getTime() > now.getTime();
}

/**
 * Whether the subject may open the hearing (lot 5ب): he fixed the composition that sits, its day and hour have come, and neither its
 * day is past nor was it opened. A hearing nobody opened on its day never sat (س142).
 */
export function sessionOpenable(subject: UserSubject, hearing: HearingSnapshot, now: Date): boolean {
  return hearing.composition?.presidentUserId === subject.userId && hearing.openedAt === null && hearing.heldAt === null && hearing.startsAt.getTime() <= now.getTime() && moroccoDay(hearing.startsAt) === moroccoDay(now);
}

/** Whether the subject may close it: opened under him, and not closed; past midnight too. */
export function sessionClosable(subject: UserSubject, hearing: HearingSnapshot): boolean {
  return hearing.composition?.presidentUserId === subject.userId && hearing.openedAt !== null && hearing.heldAt === null;
}

/**
 * What is wrong with a composition: the number of its members, one named twice or the president among them (MEMBERS); a judge
 * who is not one of the panel's, his role and account standing (JUDGE); a clerk who is not a hearing clerk of the court, or
 * who sits as a judge (CLERK). Null when nothing is.
 */
export function compositionProblem(input: {
  readonly panelKind: HearingPanelKind;
  readonly presidentUserId: string;
  readonly memberUserIds: readonly string[];
  readonly clerkUserId: string;
  readonly eligibleJudges: readonly string[];
  readonly eligibleClerks: readonly string[];
}): 'MEMBERS' | 'JUDGE' | 'CLERK' | null {
  const { presidentUserId, memberUserIds, clerkUserId } = input;
  if (memberUserIds.length !== MEMBERS_OF_PANEL[input.panelKind] || new Set([presidentUserId, ...memberUserIds]).size !== memberUserIds.length + 1) return 'MEMBERS';
  if (!memberUserIds.every((m) => input.eligibleJudges.includes(m))) return 'JUDGE';
  if (!input.eligibleClerks.includes(clerkUserId) || clerkUserId === presidentUserId || memberUserIds.includes(clerkUserId)) return 'CLERK';
  return null;
}

/** Whether two compositions are the same: the same judges in the same order, and the same clerk. */
export function sameComposition(a: Omit<HearingComposition, 'version'>, b: Omit<HearingComposition, 'version'>): boolean {
  return a.presidentUserId === b.presidentUserId && a.clerkUserId === b.clerkUserId && a.memberUserIds.length === b.memberUserIds.length && a.memberUserIds.every((m, i) => m === b.memberUserIds[i]);
}

/** Whether the rapporteur of a file is one of the judges who sit (art. 110 has him sign the judgment). */
export function benchHoldsRapporteur(composition: HearingComposition | null, rapporteurUserId: string | null): boolean {
  if (composition === null || rapporteurUserId === null) return false;
  return composition.presidentUserId === rapporteurUserId || composition.memberUserIds.includes(rapporteurUserId);
}

/** The state of a party's service for one hearing, as its roll shows it. */
export const HEARING_SERVICE_STATES = ['SERVED', 'DEEMED_SERVED', 'INFORMED', 'SERVED_EARLIER', 'EXHAUSTED', 'CERTIFICATE_FILED', 'REFUSED', 'ON_ITS_WAY', 'FAILED', 'NOT_CALLED'] as const;
export type HearingServiceState = (typeof HEARING_SERVICE_STATES)[number];

/** The states in which nobody can say the party was lawfully called (art. 6). */
export const SERVICE_NOT_DONE: readonly HearingServiceState[] = ['CERTIFICATE_FILED', 'REFUSED', 'ON_ITS_WAY', 'FAILED', 'NOT_CALLED'];

export interface HearingCall {
  readonly status: string;
  readonly createdAt: Date;
  readonly servedAt: Date | null;
  readonly deemedServedAt: Date | null;
  readonly supersededAt: Date | null;
}

const IN_COURT_OR_ON_ITS_WAY: readonly string[] = ['READY', 'DISPATCHED', 'IN_PROGRESS'];

/**
 * The service of a party for a hearing, from the envelopes that call it to that very hearing. A service done counts, whatever
 * was attempted after it; else the last envelope speaks, and a service established exhausted (art. 86, para. 4) stands only
 * when no call is under way. An envelope superseded calls nobody. Told orally at the hearing before, a party needs no summons (art.
 * 90, para. 3); served in time for the one that adjourned the case to this, it is lawfully called (art. 88, para. 3), unless a new call is under way.
 */
export function hearingService(calls: readonly HearingCall[], exhausted: boolean, before: { readonly informedAt: Date | null; readonly servedAt: Date | null } = { informedAt: null, servedAt: null }): { readonly state: HearingServiceState; readonly at: Date | null } {
  const standing = calls.filter((c) => c.supersededAt === null && c.status !== 'SUPERSEDED').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const served = standing.find((c) => c.status === 'SERVED' && c.servedAt !== null);
  if (served) return { state: 'SERVED', at: served.servedAt };
  const deemed = standing.find((c) => c.deemedServedAt !== null);
  if (deemed) return { state: 'DEEMED_SERVED', at: deemed.deemedServedAt };
  if (before.informedAt) return { state: 'INFORMED', at: before.informedAt };
  const last = standing.at(-1);
  if (last && IN_COURT_OR_ON_ITS_WAY.includes(last.status)) return { state: 'ON_ITS_WAY', at: null };
  if (last?.status === 'CERTIFICATE_FILED') return { state: 'CERTIFICATE_FILED', at: null };
  if (before.servedAt) return { state: 'SERVED_EARLIER', at: before.servedAt };
  if (exhausted) return { state: 'EXHAUSTED', at: null };
  if (last?.status === 'REFUSED') return { state: 'REFUSED', at: null };
  return { state: last ? 'FAILED' : 'NOT_CALLED', at: null };
}
