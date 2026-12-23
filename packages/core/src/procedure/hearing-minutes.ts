// The minutes of a file in a hearing and the register of the hearing (Phase 5, lot 5ج; arts. 8, 91, 112 and 189 to 191; decision 164;
// س143): whose turn it is to write, sign, give back or correct them, who knows of them before both signed, what a party withdraws or
// settles in the hearing, and who signs the register. Pure: the server gives the minutes as the database holds them.
import type { RoleCode } from '../roles';
import type { UserSubject } from '../subject';
import { HEARING_PRESIDENTS } from './conditions';
import type { AttendanceEntry } from './hearing-decisions';
import { presidesHearing, type HearingSnapshot } from './hearing-day';
import type { PartySide } from './snapshot';
import { answeringSide } from './summons';

/** The longest text of a section of the minutes. */
export const MINUTES_TEXT_MAX = 20_000;
/** An annex, what the president remarks when he gives the minutes back, and what a party agreed or stated. */
export const MINUTES_NOTE_MAX = 4_000;
export const DECLARATIONS_MAX = 20;

/** Where the minutes stand: not begun, written by the clerk, signed by him and waiting for the president, signed by both. */
export const MINUTES_STAGES = ['NONE', 'DRAFT', 'SUBMITTED', 'SIGNED'] as const;
export type MinutesStage = (typeof MINUTES_STAGES)[number];

/** The minutes of one listing of a file, as a hearing left them: the listing whose presences were marked, and never one it only passed through. */
export interface MinutesRow {
  readonly clerkUserId: string;
  readonly presidentUserId: string;
  /** the court and the panel of the hearing, whatever panel the file went to since */
  readonly courtId: string;
  readonly panelId: string;
  /** the file was decided on in the hearing */
  readonly decided: boolean;
  readonly stage: MinutesStage;
  /** an annex signed by the clerk waits for the president */
  readonly correctionPending: boolean;
}

/** A president, in the panel he presided the hearing of. */
export interface MinutesPresident {
  readonly userId: string;
  readonly courtId: string;
  readonly panelId: string;
}

export interface MinutesDuties {
  /** the clerks whom minutes await that nobody began, the file decided on */
  readonly beginners: string[];
  /** who may write them now */
  readonly writers: string[];
  /** the clerks who may sign them now */
  readonly clerkSigners: string[];
  /** the presidents whose signature they wait for, or an annex to them does */
  readonly signers: MinutesPresident[];
  /** who may correct them by an annex */
  readonly correctors: string[];
}

/** Whose turn it is, over all the hearings of the file: the clerk until he signed, once it was decided on; then the president (art. 91). */
export function minutesDuties(rows: readonly MinutesRow[]): MinutesDuties {
  const of = (pick: (r: MinutesRow) => string | null) => [...new Set(rows.map(pick).filter((u): u is string => u !== null))];
  const signers = new Map<string, MinutesPresident>();
  for (const r of rows) {
    if (r.stage === 'SUBMITTED' || (r.stage === 'SIGNED' && r.correctionPending)) signers.set(`${r.presidentUserId} ${r.panelId}`, { userId: r.presidentUserId, courtId: r.courtId, panelId: r.panelId });
  }
  return {
    beginners: of((r) => (r.stage === 'NONE' && r.decided ? r.clerkUserId : null)),
    writers: of((r) => (r.stage === 'NONE' || r.stage === 'DRAFT' ? r.clerkUserId : null)),
    clerkSigners: of((r) => (r.stage === 'DRAFT' && r.decided ? r.clerkUserId : null)),
    signers: [...signers.values()],
    correctors: of((r) => (r.stage === 'SIGNED' && !r.correctionPending ? r.clerkUserId : null)),
  };
}

/** Whether the subject acts on these minutes as their clerk: in that role, whatever else the same person holds. */
export const minutesClerk = (subject: UserSubject, minutes: { readonly clerkUserId: string | null }): boolean => subject.role === 'CLERK_HEARING' && subject.userId === minutes.clerkUserId;
/** Whether the subject acts on them as the president of the hearing: in a role that presides, in the panel of that hearing (review R5C-1). */
export const minutesPresident = (subject: UserSubject, minutes: { readonly presidentUserId: string | null; readonly courtId: string; readonly panelId: string }): boolean =>
  (HEARING_PRESIDENTS as readonly RoleCode[]).includes(subject.role) && subject.userId === minutes.presidentUserId && subject.courtId === minutes.courtId && subject.panelId === minutes.panelId;
/** What the roll says of minutes its reader may know of: a draft is its clerk's alone, and nobody else is told that one is begun or not. */
export const minutesStageShown = (subject: UserSubject, stage: MinutesStage): MinutesStage | null =>
  subject.role === 'CLERK_HEARING' || stage === 'SUBMITTED' || stage === 'SIGNED' ? stage : null;

/** «التنازل عن الدعوى», «التنازل عن الطلب» (art. 189) and «الصلح» (art. 8), stated in the hearing and held by its minutes. */
export const DECLARATION_KINDS = ['ACTION_WITHDRAWN', 'CLAIM_WITHDRAWN', 'CONCILIATION'] as const;
export type DeclarationKind = (typeof DECLARATION_KINDS)[number];
/** The action was brought «بصفة أصلية أو عارضة» (art. 189): the minutes say which. */
export const ACTION_ORIGINS = ['ORIGINAL', 'INCIDENTAL'] as const;
export type ActionOrigin = (typeof ACTION_ORIGINS)[number];

export interface MinutesDeclaration {
  readonly kind: DeclarationKind;
  readonly partyIds: readonly string[];
  /** of an action withdrawn */
  readonly origin: ActionOrigin | null;
  /** of a claim withdrawn */
  readonly claimId: string | null;
  /** the parties whose counsel or agent showed a special power for it */
  readonly specialPowerPartyIds: readonly string[];
  /** what was agreed; for a withdrawal, what its party added */
  readonly text: string | null;
}

export interface DeclaringParty {
  readonly partyId: string;
  readonly side: PartySide;
  /** the claims it makes, known to every party: of the application, or of a brief served */
  readonly claims: readonly { readonly claimId: string; readonly incidental: boolean }[];
}

/**
 * What is wrong with a declaration: no party of the file, one named twice, or several who withdraw at once (PARTY); one who did not
 * attend (ABSENT); an action or a claim that is not its own, or not named as the law asks (CLAIM); a settlement within one side
 * (SIDES), or without what was agreed (TEXT); a special power of a party that attended itself (POWER). Null when nothing is.
 */
export function declarationProblem(
  declaration: MinutesDeclaration,
  file: { readonly attendance: readonly AttendanceEntry[]; readonly parties: readonly DeclaringParty[] },
): 'PARTY' | 'ABSENT' | 'CLAIM' | 'SIDES' | 'TEXT' | 'POWER' | null {
  const { kind, partyIds, origin, claimId } = declaration;
  const named = partyIds.flatMap((id) => file.parties.filter((p) => p.partyId === id));
  if (named.length === 0 || named.length !== partyIds.length || new Set(partyIds).size !== partyIds.length || (kind !== 'CONCILIATION' && named.length !== 1)) return 'PARTY';
  const how = new Map(file.attendance.map((e) => [e.partyId, e.state]));
  if (named.some((p) => (how.get(p.partyId) ?? 'ABSENT') === 'ABSENT')) return 'ABSENT';
  const [party] = named;
  if ((origin !== null) !== (kind === 'ACTION_WITHDRAWN') || (claimId !== null) !== (kind === 'CLAIM_WITHDRAWN')) return 'CLAIM';
  if (kind === 'ACTION_WITHDRAWN' && !(origin === 'ORIGINAL' ? party && bringsAction(party.side) : party?.claims.some((c) => c.incidental))) return 'CLAIM';
  if (kind === 'CLAIM_WITHDRAWN' && !party?.claims.some((c) => c.claimId === claimId)) return 'CLAIM';
  if (kind === 'CONCILIATION') {
    if (!named.some((p) => answeringSide(p.side)) || !named.some((p) => !answeringSide(p.side))) return 'SIDES';
    if (declaration.text === null || declaration.text.trim() === '') return 'TEXT';
  }
  return declaration.specialPowerPartyIds.every((id) => partyIds.includes(id) && (how.get(id) === 'BY_COUNSEL' || how.get(id) === 'BY_AGENT')) ? null : 'POWER';
}

/** Whether a party of this side brought the action the file was opened by. */
const bringsAction = (side: PartySide): boolean => side === 'PLAINTIFF' || side === 'APPELLANT';

/** Who signs the register of the hearing next (arts. 91 and 112): its clerk, then its president, once it is closed; null otherwise. */
export function registerSignerOf(hearing: HearingSnapshot): string | null {
  const signed = hearing.registerSignatures ?? 0;
  if (hearing.heldAt === null || hearing.composition === null) return null;
  return signed === 0 ? hearing.composition.clerkUserId : signed === 1 ? hearing.composition.presidentUserId : null;
}

/** Whether the subject is one of the two who sign the register: the clerk of the composition or its president, still in their roles. */
export function signsRegister(subject: UserSubject, hearing: HearingSnapshot): boolean {
  if (hearing.composition === null) return false;
  if (subject.role === 'CLERK_HEARING') return subject.courtId !== null && subject.courtId === hearing.courtId && subject.userId === hearing.composition.clerkUserId;
  return subject.userId === hearing.composition.presidentUserId && presidesHearing(subject, hearing);
}

/** Whether it is the subject's turn: the clerk's signature is given as clerk, the president's as who presides, were they one person. */
export function registerTurn(subject: UserSubject, hearing: HearingSnapshot): boolean {
  return signsRegister(subject, hearing) && registerSignerOf(hearing) === subject.userId && ((hearing.registerSignatures ?? 0) === 0) === (subject.role === 'CLERK_HEARING');
}
