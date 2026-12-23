// The vocabulary of the declarative action table (transitions.ts): who holds
// an action in relation to the file, and under which conditions. Each term is
// a pure predicate on the snapshot, the subject and the platform time.
import { organisationReach, seesOrganizationParty } from '../institution';
import type { RoleCode } from '../roles';
import { assistsCounselOf, delegatingLawyers } from '../law-firm';
import type { UserSubject } from '../subject';
import type { CaseFact, CaseSnapshot, DeadlineCode, EnvelopeFact, EnvelopeSnapshot, PartyFact, PartySide, PartySnapshot, RunningDeadline } from './snapshot';
import type { CaseStatus } from './states';

/** The relation a subject must have with the file. */
export type Relation =
  /** a lawyer representing a party of the file */
  | 'COUNSEL'
  /** an assistant of a lawyer representing a party of the file, who delegated him: he reads and prepares, he never acts (lot 4ي) */
  | 'COUNSEL_ASSISTANT'
  /** a lawyer not yet representing anyone, who presented the summons code */
  | 'SUMMONS_HOLDER'
  /** the judge or counsellor in charge of preparing the file */
  | 'RAPPORTEUR'
  /** a member of the file's panel (president, member) */
  | 'PANEL'
  /** who presides over the composition that sits on the file, still president of its panel or its judge in charge (lot 5ب) */
  | 'PRESIDES'
  /** the clerk of that composition, still a hearing clerk of the court (lot 5ب) */
  | 'HEARING_CLERK'
  /** an official of the court before which the file is pending */
  | 'COURT_STAFF'
  /** the prosecution, once the file was referred to it */
  | 'PROSECUTION'
  /** the royal commissioner, once a copy of the application was handed to him (art. 101) */
  | 'COMMISSIONER'
  /** the expert whose mission is open: its sum settled, served on him and accepted (lot 4هـ) */
  | 'EXPERT'
  /** the expert the measure under way names, who accepts or declines and reads nothing of the file yet (lot 4هـ) */
  | 'APPOINTED_EXPERT'
  /** an expert who deposited a report on the file, under whichever of its measures: he keeps it, and his fees (lot 4و) */
  | 'FILING_EXPERT'
  /** a party with its own account that accepted electronic service */
  | 'LITIGANT'
  /** the institutional account of a public-law party */
  | 'ADMIN_PARTY'
  /** the garnishee bank of the file */
  | 'GARNISHEE'
  /** whose turn it is in the judgment's signature circle */
  | 'NEXT_SIGNER'
  /** the president whose signature the minutes of the file in a hearing wait for, or an annex to them (lot 5ج) */
  | 'MINUTES_SIGNER'
  /** the clerk who writes such minutes now, who signs them, and who may correct signed ones by an annex (lot 5ج) */
  | 'MINUTES_WRITER'
  | 'MINUTES_CLERK_SIGNER'
  | 'MINUTES_CORRECTOR'
  /** a lawyer admitted before the Court of Cassation */
  | 'CASSATION_ACCREDITED'
  /** the bailiff the envelope is assigned to */
  | 'AGENT'
  /**
   * a judge of the file's court whom the court president delegated, by a dated delegation in
   * force at the platform's time, to assign and change the rapporteur (decision 87, IR-52)
   */
  | 'PRESIDENT_DEPUTY';

export interface Holder {
  readonly roles: readonly RoleCode[];
  /** all of them must hold */
  readonly relations: readonly Relation[];
}

export type DeadlineState =
  /** running, and not yet elapsed */
  | 'OPEN'
  /** elapsed without being met */
  | 'ELAPSED'
  /** open, or not started yet */
  | 'NOT_ELAPSED';

export interface PartyCondition {
  readonly sides?: readonly PartySide[];
  readonly facts?: readonly PartyFact[];
  readonly notFacts?: readonly PartyFact[];
  readonly deadline?: { readonly code: DeadlineCode; readonly state: DeadlineState };
  readonly anyOf?: readonly PartyCondition[];
}

export type Condition =
  | { readonly fact: CaseFact }
  | { readonly notFact: CaseFact }
  | { readonly anyOf: readonly Condition[] }
  | { readonly deadline: DeadlineCode; readonly state: DeadlineState }
  /** at least one party represented by the subject (or the subject's own party) */
  | { readonly clientParty: PartyCondition }
  /** at least one party of the file */
  | { readonly anyParty: PartyCondition }
  /**
   * every party of the sides it names, of which there is at least one, meets the rest of it
   * (the automatic exit from notification, IR-48)
   */
  | { readonly everyParty: PartyCondition }
  | { readonly rapporteur: 'ASSIGNED' | 'NONE' }
  /** the file is in one of these states: a condition of an act that stands otherwise in the others (lot 5ب) */
  | { readonly inStatus: readonly CaseStatus[] }
  /** an order in the judge's own words waits for the subject's own office (lot 4ك) */
  | { readonly orderForOffice: true }
  /** the subject is the clerk of a hearing the file was decided on in, whose minutes nobody began (lot 5ج) */
  | { readonly minutesToBegin: true }
  | { readonly administrativeCourt: true };

export type EnvelopeCondition =
  | { readonly purpose: EnvelopeSnapshot['purpose'] }
  | { readonly envelopeStatus: EnvelopeSnapshot['status'] }
  | { readonly envelopeFact: EnvelopeFact }
  | { readonly notEnvelopeFact: EnvelopeFact }
  | { readonly envelopeDeadline: DeadlineCode; readonly state: DeadlineState };

const RAPPORTEUR_ROLES: readonly RoleCode[] = ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'];

/**
 * The roles that sit on a panel: its president and members, and the judges who
 * prepare its files. Only they hold the PANEL relation, whatever panel another
 * role assignment may carry (review P1-S-12).
 */
export const PANEL_ROLES: readonly RoleCode[] = ['PANEL_PRESIDENT', 'PANEL_MEMBER', ...RAPPORTEUR_ROLES];

/** Who may preside over a hearing: the president of its panel, or the judge in charge alone on his (hearing-day.ts, presidesHearing). */
export const HEARING_PRESIDENTS = ['PANEL_PRESIDENT', 'JUDGE_IN_CHARGE'] as const satisfies readonly RoleCode[];
const presidesPanels = (role: RoleCode) => (HEARING_PRESIDENTS as readonly RoleCode[]).includes(role);

/** The judges of a court the president may delegate to assign the rapporteur (decision 87). */
export const DEPUTY_ROLES: readonly RoleCode[] = [...RAPPORTEUR_ROLES, 'PANEL_PRESIDENT', 'PANEL_MEMBER'];

export function deadlineState(
  deadlines: readonly RunningDeadline[],
  code: DeadlineCode,
  partyId: string | null,
  now: Date,
): 'OPEN' | 'ELAPSED' | 'CLOSED' | 'ABSENT' {
  const matching = deadlines.filter((d) => d.code === code && d.partyId === partyId);
  if (matching.length === 0) return 'ABSENT';
  const states = matching.map((d) => {
    const status = d.status ?? 'RUNNING';
    if (status === 'ELAPSED') return 'ELAPSED';
    if (status === 'MET' || status === 'CLOSED') return 'CLOSED';
    return d.endsAt.getTime() > now.getTime() ? 'OPEN' : 'ELAPSED';
  });
  if (states.includes('OPEN')) return 'OPEN';
  if (states.includes('ELAPSED')) return 'ELAPSED';
  return 'CLOSED';
}

function deadlineMatches(actual: 'OPEN' | 'ELAPSED' | 'CLOSED' | 'ABSENT', wanted: DeadlineState): boolean {
  if (wanted === 'OPEN') return actual === 'OPEN';
  if (wanted === 'ELAPSED') return actual === 'ELAPSED';
  // NOT_ELAPSED: open, or not started yet; a limit met or closed grants nothing more.
  return actual === 'OPEN' || actual === 'ABSENT';
}

/** The parties the subject acts for: those it represents, or its own. */
export function clientParties(subject: UserSubject, snapshot: CaseSnapshot): readonly PartySnapshot[] {
  return snapshot.parties.filter((p) => p.counselUserIds.includes(subject.userId) || p.litigantUserId === subject.userId);
}

/**
 * What a relation asks of the subject alone, whatever the file: his role, and
 * the court, panel or organization his role assignment carries. holdsRelation
 * asks it first; the query of a list reads it too (independent review IR-11),
 * so that neither keeps its own copy.
 */
export function subjectMayHold(subject: UserSubject, relation: Relation): boolean {
  switch (relation) {
    case 'COUNSEL':
    case 'SUMMONS_HOLDER':
      return subject.role === 'LAWYER';
    case 'COUNSEL_ASSISTANT':
      return delegatingLawyers(subject).length > 0;
    case 'RAPPORTEUR':
      return RAPPORTEUR_ROLES.includes(subject.role) && subject.courtId !== null;
    case 'PANEL':
      return PANEL_ROLES.includes(subject.role) && subject.panelId !== null && subject.courtId !== null;
    case 'PRESIDES':
    case 'MINUTES_SIGNER':
      return presidesPanels(subject.role) && subject.panelId !== null && subject.courtId !== null;
    case 'HEARING_CLERK':
      return subject.role === 'CLERK_HEARING' && subject.courtId !== null;
    case 'COURT_STAFF':
    case 'PROSECUTION':
      return subject.courtId !== null;
    case 'COMMISSIONER':
      return subject.role === 'ROYAL_COMMISSIONER' && subject.courtId !== null;
    case 'ADMIN_PARTY':
      // Within its scope in the organisation (Phase 3, lot 7): a unit's staff not attached to a unit reaches no file.
      return organisationReach(subject).kind !== 'NONE';
    case 'GARNISHEE':
      return subject.organizationId !== null;
    case 'AGENT':
      return false;
    case 'EXPERT':
    case 'APPOINTED_EXPERT':
    case 'FILING_EXPERT':
    case 'LITIGANT':
    case 'NEXT_SIGNER':
    case 'MINUTES_WRITER':
    case 'MINUTES_CLERK_SIGNER':
    case 'MINUTES_CORRECTOR':
    case 'CASSATION_ACCREDITED':
      return true;
    case 'PRESIDENT_DEPUTY':
      return DEPUTY_ROLES.includes(subject.role) && subject.courtId !== null;
  }
}

export function holdsRelation(subject: UserSubject, snapshot: CaseSnapshot, relation: Relation): boolean {
  if (!subjectMayHold(subject, relation)) return false;
  const user = subject.userId;
  switch (relation) {
    case 'COUNSEL':
      return subject.role === 'LAWYER' && snapshot.parties.some((p) => p.counselUserIds.includes(user));
    case 'COUNSEL_ASSISTANT':
      return snapshot.parties.some((p) => assistsCounselOf(subject, p));
    case 'SUMMONS_HOLDER':
      return (
        subject.role === 'LAWYER' &&
        snapshot.summonsCodeHolderUserIds.includes(user) &&
        !snapshot.parties.some((p) => p.counselUserIds.includes(user))
      );
    case 'RAPPORTEUR':
      return RAPPORTEUR_ROLES.includes(subject.role) && snapshot.rapporteurUserId === user && subject.courtId === snapshot.courtId;
    case 'PANEL':
      return (
        PANEL_ROLES.includes(subject.role) &&
        snapshot.panelId !== null &&
        subject.panelId === snapshot.panelId &&
        subject.courtId === snapshot.courtId
      );
    case 'PRESIDES':
      return subject.courtId === snapshot.courtId && snapshot.panelId !== null && subject.panelId === snapshot.panelId && snapshot.bench?.presidentUserId === user;
    case 'HEARING_CLERK':
      return subject.courtId === snapshot.courtId && snapshot.bench?.clerkUserId === user;
    case 'COURT_STAFF':
      return subject.courtId !== null && subject.courtId === snapshot.courtId;
    case 'PROSECUTION':
      return subject.courtId === snapshot.courtId && snapshot.facts.includes('REFERRED_TO_PROSECUTION');
    case 'COMMISSIONER':
      return (
        subject.role === 'ROYAL_COMMISSIONER' &&
        subject.courtId !== null &&
        subject.courtId === snapshot.courtId &&
        snapshot.administrativeCourt &&
        snapshot.facts.includes('REFERRED_TO_COMMISSIONER')
      );
    case 'EXPERT':
      return snapshot.expertUserId === user;
    case 'APPOINTED_EXPERT':
      return (snapshot.appointedExpertUserId ?? null) === user;
    case 'FILING_EXPERT':
      return (snapshot.filingExperts ?? []).some((e) => e.userId === user);
    case 'PRESIDENT_DEPUTY':
      // The judge the president delegated, while the delegation is in force, and only on a file that
      // waits for its rapporteur: once assigned, the file is no longer his (owner's decision, decision 114).
      return (
        DEPUTY_ROLES.includes(subject.role) &&
        subject.courtId === snapshot.courtId &&
        snapshot.presidentDeputyUserIds.includes(user) &&
        snapshot.status === 'REGISTERED' &&
        snapshot.rapporteurUserId === null
      );
    case 'LITIGANT':
      return snapshot.parties.some((p) => p.litigantUserId === user && p.facts.includes('E_SERVICE_ACCEPTED'));
    case 'ADMIN_PARTY':
      // The staff of the organisation within its scope: its unit's files, or all of them (Phase 3, lot 7; question 103).
      return subject.organizationId !== null && snapshot.parties.some((p) => seesOrganizationParty(subject, p));
    case 'GARNISHEE':
      return subject.organizationId !== null && snapshot.garnisheeOrganizationIds.includes(subject.organizationId);
    case 'NEXT_SIGNER':
      return snapshot.nextSignerUserIds.includes(user);
    case 'MINUTES_SIGNER':
      // In the panel of the hearing he presided, whatever panel the file went to since (review R5C-1).
      return snapshot.minutesNextSigners.some((s) => s.userId === user && s.courtId === subject.courtId && s.panelId === subject.panelId);
    case 'MINUTES_WRITER':
      return (snapshot.minutesWriterUserIds ?? []).includes(user);
    case 'MINUTES_CLERK_SIGNER':
      return (snapshot.minutesClerkSignerUserIds ?? []).includes(user);
    case 'MINUTES_CORRECTOR':
      return (snapshot.minutesCorrectorUserIds ?? []).includes(user);
    case 'CASSATION_ACCREDITED':
      return snapshot.cassationAccreditedUserIds.includes(user);
    case 'AGENT':
      return false;
  }
}

function partyMatches(party: PartySnapshot, condition: PartyCondition, snapshot: CaseSnapshot, now: Date): boolean {
  if (condition.sides && !condition.sides.includes(party.side)) return false;
  if (condition.facts?.some((f) => !party.facts.includes(f))) return false;
  if (condition.notFacts?.some((f) => party.facts.includes(f))) return false;
  if (condition.deadline) {
    const actual = deadlineState(snapshot.deadlines, condition.deadline.code, party.partyId, now);
    if (!deadlineMatches(actual, condition.deadline.state)) return false;
  }
  if (condition.anyOf && !condition.anyOf.some((c) => partyMatches(party, c, snapshot, now))) return false;
  return true;
}

export function conditionHolds(condition: Condition, subject: UserSubject, snapshot: CaseSnapshot, now: Date): boolean {
  if ('fact' in condition) return snapshot.facts.includes(condition.fact);
  if ('notFact' in condition) return !snapshot.facts.includes(condition.notFact);
  if ('anyOf' in condition) return condition.anyOf.some((c) => conditionHolds(c, subject, snapshot, now));
  if ('deadline' in condition) return deadlineMatches(deadlineState(snapshot.deadlines, condition.deadline, null, now), condition.state);
  if ('clientParty' in condition) return clientParties(subject, snapshot).some((p) => partyMatches(p, condition.clientParty, snapshot, now));
  if ('anyParty' in condition) return snapshot.parties.some((p) => partyMatches(p, condition.anyParty, snapshot, now));
  if ('everyParty' in condition) return everyPartyMatches(condition.everyParty, snapshot, now);
  if ('inStatus' in condition) return condition.inStatus.includes(snapshot.status);
  if ('rapporteur' in condition) return (snapshot.rapporteurUserId !== null) === (condition.rapporteur === 'ASSIGNED');
  if ('minutesToBegin' in condition) return (snapshot.minutesToBeginUserIds ?? []).includes(subject.userId);
  if ('orderForOffice' in condition) return (snapshot.writtenOrderOffices ?? []).includes(subject.role);
  return snapshot.administrativeCourt;
}

function everyPartyMatches(condition: PartyCondition, snapshot: CaseSnapshot, now: Date): boolean {
  const { sides, ...rest } = condition;
  const concerned = snapshot.parties.filter((p) => !sides || sides.includes(p.side));
  return concerned.length > 0 && concerned.every((p) => partyMatches(p, rest, snapshot, now));
}

/**
 * A condition on the file alone, with no subject: the condition of an automatic transition
 * (IR-48, IR-51). A condition on the subject's own party, or on his office, holds for nobody.
 */
export function caseConditionHolds(condition: Condition, snapshot: CaseSnapshot, now: Date): boolean {
  if ('clientParty' in condition || 'orderForOffice' in condition || 'minutesToBegin' in condition) return false;
  if ('anyOf' in condition) return condition.anyOf.some((c) => caseConditionHolds(c, snapshot, now));
  if ('fact' in condition) return snapshot.facts.includes(condition.fact);
  if ('notFact' in condition) return !snapshot.facts.includes(condition.notFact);
  if ('deadline' in condition) return deadlineMatches(deadlineState(snapshot.deadlines, condition.deadline, null, now), condition.state);
  if ('anyParty' in condition) return snapshot.parties.some((p) => partyMatches(p, condition.anyParty, snapshot, now));
  if ('everyParty' in condition) return everyPartyMatches(condition.everyParty, snapshot, now);
  if ('inStatus' in condition) return condition.inStatus.includes(snapshot.status);
  if ('rapporteur' in condition) return (snapshot.rapporteurUserId !== null) === (condition.rapporteur === 'ASSIGNED');
  return snapshot.administrativeCourt;
}

export function envelopeConditionHolds(condition: EnvelopeCondition, envelope: EnvelopeSnapshot, now: Date): boolean {
  if ('purpose' in condition) return envelope.purpose === condition.purpose;
  if ('envelopeStatus' in condition) return envelope.status === condition.envelopeStatus;
  if ('envelopeFact' in condition) return envelope.facts.includes(condition.envelopeFact);
  if ('notEnvelopeFact' in condition) return !envelope.facts.includes(condition.notEnvelopeFact);
  return deadlineMatches(deadlineState(envelope.deadlines, condition.envelopeDeadline, null, now), condition.state);
}
