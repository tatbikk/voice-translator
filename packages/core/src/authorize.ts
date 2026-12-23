// The single authorization function (contract §4.2). Deny by default: an
// unknown action, a missing subject, a role not listed or a failed condition is
// a refusal. The server calls it on every request; the interface only displays
// what availableActions() returns, which is derived from the same table.
//
// Actions on a case file or an envelope are decided on the snapshot the server
// built for this request: a subject without any relation with the file is
// answered NOT_FOUND, as for a file that does not exist; a subject who knows
// the file but may not act is answered ROLE_NOT_PERMITTED or CONDITION_NOT_MET.
import { ACTIONS, CASE_VIEW_HOLDERS, COURT_SIDE_HOLDERS, PRESIDENT_DEPUTY_HOLDER, isActionCode, type ActionRule } from './actions';
import { CONDITIONS } from './conditions';
import { INSTITUTION_ROLES, seesOrganizationParty } from './institution';
import { asDelegatingLawyer, assistsCounselOf, assistsOpponents, delegatingLawyers } from './law-firm';
import { conditionHolds, envelopeConditionHolds, holdsRelation, type Holder } from './procedure/conditions';
import { minutesClerk, minutesPresident } from './procedure/hearing-minutes';
import { missionUnderWay } from './procedure/investigation';
import { PRESENTATION_STATUSES, type PleaKnown, type PresentationScope } from './procedure/prosecution';
import type { CaseSnapshot } from './procedure/snapshot';
import type { RoleCode } from './roles';
import type { AuthorizationContext, DocumentVisibility, Resource, Subject, UserSubject } from './subject';

export type DenyReason =
  | 'UNAUTHENTICATED'
  | 'ROLE_NOT_PERMITTED'
  | 'CONDITION_NOT_MET'
  | 'UNKNOWN_ACTION'
  | 'MODE_NOT_PERMITTED'
  | 'NOT_FOUND';

export type Decision =
  | { readonly allowed: true; readonly rule: ActionRule }
  | { readonly allowed: false; readonly reason: DenyReason };

/** Roles that may never read the content of a case file (rule 8 of the prompt). */
const NEVER_CASE_CONTENT: readonly RoleCode[] = ['SYSTEM_ADMIN', 'RULES_LEGAL_VALIDATOR'];
const CASE_SCOPED = /^(case|envelope)\./;

const deny = (reason: DenyReason): Decision => ({ allowed: false, reason });

function holds(subject: UserSubject, snapshot: CaseSnapshot, holder: Holder): boolean {
  return holder.roles.includes(subject.role) && holder.relations.every((r) => holdsRelation(subject, snapshot, r));
}

/**
 * Whether the subject knows the file at all: it may open the case page, or it
 * acts on the file from its own space (the expert on the mission, the bank on
 * the garnishment, a lawyer holding the summons code, the president of a hearing on its minutes, the file another panel's since). Knowing it opens none of its content: the case page, its documents
 * and its briefs ask case.view, and the expert's mission its own actions (lot 4هـ).
 */
export function knowsCase(subject: UserSubject, snapshot: CaseSnapshot): boolean {
  if (NEVER_CASE_CONTENT.includes(subject.role)) return false;
  if (CASE_VIEW_HOLDERS.some((h) => holds(subject, snapshot, h))) return true;
  return (['EXPERT', 'APPOINTED_EXPERT', 'FILING_EXPERT', 'GARNISHEE', 'SUMMONS_HOLDER', 'MINUTES_SIGNER'] as const).some((r) => holdsRelation(subject, snapshot, r));
}

/**
 * Whether the subject reads the file from the court's side: its judges and staff in their relation
 * with it, and the judge the president delegated to assign. The prosecution, the royal commissioner,
 * counsel and the parties do not (decision 71). What the court alone reads of an assignment — that the
 * rule's proposal was departed from, the order, the reason — is read on this side only (decision 113).
 */
export function onCourtSide(subject: UserSubject, snapshot: CaseSnapshot): boolean {
  return COURT_SIDE_HOLDERS.some((h) => holds(subject, snapshot, h)) || holds(subject, snapshot, PRESIDENT_DEPUTY_HOLDER);
}

/** The statuses of an envelope that never left the court: ready, or superseded while ready (lot 4و). */
export const COURT_ONLY_ENVELOPE_STATUSES: readonly string[] = ['READY', 'SUPERSEDED'];

/**
 * Whether the subject sees an envelope of the file in its services (memo row 40): one still «جاهز»
 * is the court's alone until «تنفيذ» dispatches it (lot 5), and so is one superseded by
 * «إعادة الاستدعاء» while ready, which never left the court (lot 4و); once dispatched, whoever sees
 * the services of the file reads it. The bailiff reads only his own envelopes, never the file.
 */
export function envelopeVisible(subject: UserSubject, snapshot: CaseSnapshot, status: string): boolean {
  return COURT_ONLY_ENVELOPE_STATUSES.includes(status) ? onCourtSide(subject, snapshot) : true;
}

/**
 * «الفحص الأولي» (Phase 3, lot 4c): its checklist, art. 605 included, is the file's rapporteur's, who
 * warns to cure. The defects of the application are the court's, not the registry office's (decision 115).
 */
export function seesPreliminaryReview(subject: UserSubject, snapshot: CaseSnapshot): boolean {
  return holdsRelation(subject, snapshot, 'RAPPORTEUR');
}

/** The parties whose briefs, not served yet, a document of the prosecution tells of (procedure/prosecution.ts); none: open to the file. */
export function withheldFrom(snapshot: CaseSnapshot, documentId: string): readonly string[] {
  return (snapshot.withheldConclusions ?? []).filter((w) => w.documentIds.includes(documentId)).map((w) => w.partyId);
}

/** Whether the subject presides over the file's court. */
const presidesFileCourt = (subject: UserSubject, snapshot: CaseSnapshot) => subject.role === 'COURT_PRESIDENT' && subject.courtId === snapshot.courtId;

/**
 * The files related to this one by a party of the same identifier (arts. 179 and 180; decision 64):
 * the rapporteur's, and the president's and his deputy's, who assign the file. Never counsel's.
 */
export function seesRelatedFiles(subject: UserSubject, snapshot: CaseSnapshot): boolean {
  return seesPreliminaryReview(subject, snapshot) || presidesFileCourt(subject, snapshot) || holdsRelation(subject, snapshot, 'PRESIDENT_DEPUTY');
}

/**
 * What the presentation in force opens to the subject (Phase 4, lot 4ز; art. 20): to the prosecution of the file's court, the
 * file referred to her, until the case is reserved for deliberation; null for anyone else.
 */
function presentedTo(subject: UserSubject, snapshot: CaseSnapshot): PresentationScope | null {
  if (subject.role !== 'PUBLIC_PROSECUTOR' || !holdsRelation(subject, snapshot, 'PROSECUTION') || !PRESENTATION_STATUSES.includes(snapshot.status)) return null;
  return snapshot.presentation ?? null;
}

/**
 * Whether a document of the given visibility, deposited by the given user (null
 * for what the platform printed), may be shown to the subject. The application as
 * uploaded in Word is its depositor's and the court's (decision 71): the person
 * who deposited it, not his party's other counsel, and the judges and staff of
 * the file's court, not the prosecution nor the royal commissioner.
 */
export function documentVisible(
  subject: UserSubject,
  snapshot: CaseSnapshot,
  visibility: DocumentVisibility,
  documentId: string,
  depositorUserId: string | null,
  addresseePartyId: string | null = null,
  depositorPartyId: string | null = null,
): boolean {
  // Minutes not signed by both, whatever their visibility (lot 5ج): their two signers' alone.
  const unsigned = snapshot.unsignedMinutes?.find((m) => m.documentId === documentId);
  if (unsigned) return minutesKnown(subject, snapshot, { ...unsigned, signed: false });
  // Open to the whole file, save the prosecution's conclusions on a plea its reader may not know of yet (lot 4ز, R4G-2; س74).
  if (visibility === 'CASE') {
    // and those that mention a brief not served, to whoever may not read each brief they mention (lot 5أ, F4-22).
    const withheld = withheldFrom(snapshot, documentId);
    if (withheld.length === 0 || presentationVisible(subject, snapshot)) return true;
    return withheld.every((partyId) => standsFor(subject, snapshot, partyId));
  }
  // Presented to the prosecution (lot 4ز): what a party filed and is not served yet, and the orders given towards her.
  const presented = presentedTo(subject, snapshot);
  if (presented && visibility === 'PARTY_AND_COURT' && presented.documentIds.includes(documentId)) return true;
  if (presented && visibility === 'DEPOSITOR_AND_COURT' && presented.orderDocumentIds.includes(documentId)) return true;
  // The judge the president delegated to assign reads what the president reads to assign (review R5, decision 87).
  const court = () => COURT_SIDE_HOLDERS.some((h) => holds(subject, snapshot, h)) || holds(subject, snapshot, PRESIDENT_DEPUTY_HOLDER);
  if (visibility === 'DEPOSITOR_AND_COURT') return (depositorUserId !== null && depositorUserId === subject.userId) || court();
  // A document addressed to one party (its summons, which carries its code; the service copy of its warning: lot 5د):
  // the court, and whoever stands for that party, never the other parties.
  if (visibility === 'ADDRESSEE') return court() || (addresseePartyId !== null && standsFor(subject, snapshot, addresseePartyId));
  // A brief and its exhibits not yet served (lot 4ب, س74): the court, and whoever stands for the party that filed them.
  // Its receipts that print a client's electronic address are not the assistant's, as the address itself (decision 154; F4-27).
  if (subject.role === 'LAWYER_ASSISTANT' && snapshot.contactReceiptDocumentIds?.includes(documentId)) return false;
  if (visibility === 'PARTY_AND_COURT') return court() || (depositorPartyId !== null && standsFor(subject, snapshot, depositorPartyId));
  const judge = holdsRelation(subject, snapshot, 'RAPPORTEUR');
  if (visibility === 'JUDGE') return judge;
  if (judge || holdsRelation(subject, snapshot, 'PANEL')) return true;
  // The signer whose turn it is sees the document he signs, not the rest of the panel's documents.
  return holdsRelation(subject, snapshot, 'NEXT_SIGNER') && (snapshot.nextSignerDocumentIds ?? []).includes(documentId);
}

/**
 * Whether the subject reads a brief of the file (Phase 4, lot 4ب; س74): once served (lot 4ج), whoever knows the file;
 * before, the judges and staff of the file's court and whoever stands for the party that filed it, never the other
 * parties, their counsel or the royal commissioner; and the prosecution, once it was presented to her (lot 4ز; art. 20,
 * س112). Whoever may never read a file never reads it.
 */
export function briefVisible(subject: UserSubject, snapshot: CaseSnapshot, brief: { readonly id?: string; readonly partyId: string; readonly servedAt: Date | null }): boolean {
  // The expert reads the briefs of his mission by it alone (missionBriefVisible; art. 625), never as one who knows the file.
  if (!knowsCase(subject, snapshot) || subject.role === 'EXPERT') return false;
  if (brief.servedAt !== null) return true;
  if (brief.id !== undefined && presentedTo(subject, snapshot)?.briefIds.includes(brief.id)) return true;
  return onCourtSide(subject, snapshot) || standsFor(subject, snapshot, brief.partyId);
}

/**
 * Whether the subject knows of the minutes of the file in a hearing, or of an annex to them (lot 5ج; arts. 91 and 112; س143): whoever
 * opens the file once both signed; before, its clerk and its president alone, in the roles they still hold. The president knows of them
 * as long as he presides the panel of the hearing, were the file another panel's since (review R5C-1): of them, and of nothing else of it.
 */
export function minutesKnown(subject: UserSubject, snapshot: CaseSnapshot, minutes: { readonly clerkUserId: string; readonly presidentUserId: string; readonly courtId: string; readonly panelId: string; readonly signed: boolean }): boolean {
  if (minutesPresident(subject, minutes)) return true;
  if (!CASE_VIEW_HOLDERS.some((h) => holds(subject, snapshot, h))) return false;
  return minutes.signed || minutesClerk(subject, minutes);
}

/**
 * Whether the subject knows of the plea of incompetence of the file, its limit and its track (lot 4ز; art. 27): one the court
 * raised, or ruled on, whoever opens the file; one made in a brief, whoever reads that brief (س74): never an opponent before
 * it is served on him.
 */
export function incompetenceVisible(subject: UserSubject, snapshot: CaseSnapshot, plea: PleaKnown): boolean {
  if (!CASE_VIEW_HOLDERS.some((h) => holds(subject, snapshot, h))) return false;
  return plea.judged || plea.brief === null || briefVisible(subject, snapshot, plea.brief);
}

/**
 * From which side the subject's role reads the limits of the files he may open, for a list that asks the database before the
 * core decides each file (lot 4ز): the court's, the prosecution's, or a party's (anyone else is read as a party: the least).
 */
export function limitSideOf(subject: UserSubject): 'COURT' | 'PROSECUTION' | 'PARTY' {
  if (COURT_SIDE_HOLDERS.some((h) => h.roles.includes(subject.role))) return 'COURT';
  return subject.role === 'PUBLIC_PROSECUTOR' ? 'PROSECUTION' : 'PARTY';
}

/**
 * Whether the subject knows of a request for a document (art. 122; lot 4ح), pending or refused: the court's side, and whoever
 * stands for the party that made it; never the holder, who could dispose of the document before it is ordered.
 */
export function productionRequestVisible(subject: UserSubject, snapshot: CaseSnapshot, requesterPartyId: string): boolean {
  return onCourtSide(subject, snapshot) || standsFor(subject, snapshot, requesterPartyId);
}

/**
 * Whether the subject follows an order of the preparation and its answer (lot 4ح): the court's side, whoever stands for the party
 * it is addressed to (none when it is another than the parties), and for the party that asked for it.
 */
export function preparationOrderVisible(subject: UserSubject, snapshot: CaseSnapshot, order: { readonly partyId: string | null; readonly requesterPartyId: string | null }): boolean {
  return onCourtSide(subject, snapshot) || [order.partyId, order.requesterPartyId].some((id) => id !== null && standsFor(subject, snapshot, id));
}

/** Whether the subject follows the presentation of the file and the prosecution's time (lot 4ز): the court's side, and she. */
export function presentationVisible(subject: UserSubject, snapshot: CaseSnapshot): boolean {
  return onCourtSide(subject, snapshot) || (subject.role === 'PUBLIC_PROSECUTOR' && holdsRelation(subject, snapshot, 'PROSECUTION'));
}

/**
 * Whether a document of the file is of the expert's mission (Phase 4, lot 4هـ; art. 625; the prompt, rule 8): on an open mission
 * (relation EXPERT), the orders given to him and what he filed; the documents the rapporteur chose, while he works on it.
 */
export function missionDocumentVisible(subject: UserSubject, snapshot: CaseSnapshot, documentId: string): boolean {
  // What an expert who reported filed himself stays his, whatever measure follows, and opens to no other (F4-17).
  if (subject.role === 'EXPERT' && (snapshot.filingExperts ?? []).some((e) => e.userId === subject.userId && e.documentIds.includes(documentId))) return true;
  if (subject.role !== 'EXPERT' || !holdsRelation(subject, snapshot, 'EXPERT') || !snapshot.mission) return false;
  const { documentIds, orderDocumentIds, ownDocumentIds } = snapshot.mission;
  if (orderDocumentIds.includes(documentId) || ownDocumentIds.includes(documentId)) return true;
  return missionUnderWay(snapshot.facts) && documentIds.includes(documentId);
}

/** Whether the text of a brief is of the expert's mission: chosen by the rapporteur, while he works on it (lot 4هـ). */
export function missionBriefVisible(subject: UserSubject, snapshot: CaseSnapshot, briefId: string): boolean {
  if (subject.role !== 'EXPERT' || !holdsRelation(subject, snapshot, 'EXPERT') || !snapshot.mission) return false;
  return missionUnderWay(snapshot.facts) && snapshot.mission.briefIds.includes(briefId);
}

/** Whether the expert may draft his report on the file now: before it is deposited, or once it is returned to him (art. 128). */
const draftsReport = (snapshot: CaseSnapshot): boolean => snapshot.status === 'IN_EXPERTISE' && missionUnderWay(snapshot.facts);

/**
 * Whether the subject stands for the party in the file: its counsel, the litigant himself whose account receives
 * service, or the staff of its organisation (the institutional account).
 */
export function standsFor(subject: UserSubject, snapshot: CaseSnapshot, partyId: string): boolean {
  const party = snapshot.parties.find((p) => p.partyId === partyId);
  if (!party) return false;
  if (subject.role === 'LAWYER') return party.counselUserIds.includes(subject.userId);
  // The assistant reads what the lawyer who delegated him reads as counsel (lot 4ي; س28).
  if (subject.role === 'LAWYER_ASSISTANT') return assistsCounselOf(subject, party) && !assistsOpponents(subject, snapshot.parties);
  if (subject.role === 'LITIGANT') return party.litigantUserId === subject.userId;
  // The staff of its organisation within their scope (Phase 3, lot 7): this party, not another of the organisation.
  return INSTITUTION_ROLES.includes(subject.role) && seesOrganizationParty(subject, party);
}

/**
 * Whether the subject reads the notes of the registry office to the judge
 * (procedure/notes.ts): the registry office and the court president read them all; a judge
 * reads those addressed to him, and the rapporteur those of his file. A party
 * and its counsel never do, nor learn that one exists.
 */
export function readsRegistryNotes(subject: UserSubject, snapshot: CaseSnapshot, addressedToUserId: string | null): boolean {
  if (NOTE_READERS.includes(subject.role)) return true;
  if (addressedToUserId !== null && addressedToUserId === subject.userId) return true;
  return holdsRelation(subject, snapshot, 'RAPPORTEUR');
}
const NOTE_READERS: readonly RoleCode[] = ['CLERK_REGISTRATION', 'CHIEF_CLERK', 'COURT_PRESIDENT'];

function decideCaseScoped(rule: ActionRule, subject: UserSubject, resource: Resource | undefined, context: AuthorizationContext): Decision {
  if (NEVER_CASE_CONTENT.includes(subject.role)) return deny('NOT_FOUND');
  if (rule.resourceKind !== null && resource?.kind !== rule.resourceKind) return deny('NOT_FOUND');
  const procedure = rule.procedure;

  if (resource?.kind === 'envelope') {
    const envelope = resource.snapshot;
    // His envelope, under his role of the file's court: a role of another court does not reach it (art. 87; 6A-R-1).
    if (subject.role !== 'BAILIFF' || envelope.agentUserId !== subject.userId || subject.courtId !== envelope.courtId) return deny('NOT_FOUND');
    // An access (envelope.view): the envelope's bailiff alone, in every status (lot 6أ).
    if (!procedure) return { allowed: true, rule };
    if (!context.now) throw new Error('authorize: platform time is required for an envelope');
    const now = context.now;
    if (!procedure.envelopeWhen.every((c) => envelopeConditionHolds(c, envelope, now))) return deny('CONDITION_NOT_MET');
    return { allowed: true, rule };
  }

  if (resource?.kind !== 'case' && resource?.kind !== 'case-document' && resource?.kind !== 'mission-document' && resource?.kind !== 'report-draft') return deny('NOT_FOUND');
  const snapshot = resource.snapshot;
  if (!knowsCase(subject, snapshot)) return deny('NOT_FOUND');

  if (!procedure) {
    // An access action (the case page, a document): its own holders, and for a
    // document its visibility. A document one may not see does not exist for him.
    const holders = rule.caseHolders ?? [];
    if (!holders.some((h) => holds(subject, snapshot, h))) return deny('NOT_FOUND');
    if (resource.kind === 'case-document' && !documentVisible(subject, snapshot, resource.visibility, resource.documentId, resource.depositorUserId, resource.addresseePartyId ?? null, resource.depositorPartyId ?? null)) return deny('NOT_FOUND');
    if (resource.kind === 'mission-document' && !missionDocumentVisible(subject, snapshot, resource.documentId)) return deny('NOT_FOUND');
    // The report's draft is its author's alone, while he may deposit it (lot 4هـ).
    if (resource.kind === 'report-draft' && (resource.ownerUserId !== subject.userId || resource.filed || !draftsReport(snapshot))) return deny('NOT_FOUND');
    // There is no sheet of a file listed in no hearing (lot 5أ).
    if (rule.code === 'case.hearing-sheet.view' && !snapshot.facts.includes('HEARING_SET')) return deny('NOT_FOUND');
    if (rule.code === 'case.mission.report-draft.create' && !draftsReport(snapshot)) return deny('NOT_FOUND');
    return { allowed: true, rule };
  }
  if (!context.now) throw new Error('authorize: platform time is required for a case file');
  const now = context.now;
  if (!procedure.holders.some((h) => h.roles.includes(subject.role))) return deny('ROLE_NOT_PERMITTED');
  if (!procedure.kinds.includes(snapshot.kind) || !procedure.statuses.includes(snapshot.status)) return deny('CONDITION_NOT_MET');
  if (!procedure.holders.some((h) => holds(subject, snapshot, h))) return deny('CONDITION_NOT_MET');
  if (!procedure.when.every((c) => conditionHolds(c, subject, snapshot, now))) return deny('CONDITION_NOT_MET');
  return { allowed: true, rule };
}

/**
 * Whether the subject's role may hold the action at all, before any resource: a list or a box
 * shown to the holders of an act asks the core, never compares roles itself (review A-04; the
 * rapporteur's «ملفات جديدة», Phase 3, lot 4b). Each entry of it is then decided by authorize.
 */
export function holdsActionRole(subject: Subject, action: string): boolean {
  if (subject.kind !== 'user' || !isActionCode(action)) return false;
  const rule = ACTIONS[action];
  if (!rule) return false;
  if (rule.holders === 'ANY_VISITOR' || rule.holders === 'ANY_ACTIVE_USER') return true;
  return rule.holders.includes(subject.role);
}

/**
 * Whether the subject is one of the act's holders on this file, in its relation with it, whatever the file's state
 * now (Phase 3, lot 6ج; review of the lot): what a list shows of a procedure under way to those who take it, while
 * no step of it is theirs at that moment. Never a grant: the act itself is decided by authorize.
 */
export function holdsCaseAct(subject: UserSubject, snapshot: CaseSnapshot, action: string): boolean {
  if (!isActionCode(action) || NEVER_CASE_CONTENT.includes(subject.role) || !knowsCase(subject, snapshot)) return false;
  const procedure = ACTIONS[action]?.procedure;
  return procedure !== undefined && procedure.holders.some((h) => holds(subject, snapshot, h));
}

export function authorize(
  subject: Subject,
  action: string,
  resource: Resource | undefined,
  context: AuthorizationContext,
): Decision {
  if (!isActionCode(action)) return deny('UNKNOWN_ACTION');
  const rule = ACTIONS[action];
  if (!rule) return deny('UNKNOWN_ACTION');

  // Mode conditions are evaluated first: in production mode a demo action does
  // not exist, whoever asks.
  for (const code of rule.requires) {
    const condition = CONDITIONS[code];
    if (condition.onFail === 'MODE_NOT_PERMITTED' && !condition.test(subject, resource, context)) {
      return deny('MODE_NOT_PERMITTED');
    }
  }

  if (rule.holders !== 'ANY_VISITOR') {
    if (subject.kind !== 'user') return deny('UNAUTHENTICATED');
    if (CASE_SCOPED.test(action)) return decideCaseScoped(rule, subject, resource, context);
    if (rule.procedure) {
      // Actions outside a file (filing, the litigant's contact details): their resource, then their roles.
      if (resource?.kind !== rule.resourceKind) return deny('NOT_FOUND');
      if (!rule.procedure.holders.some((h) => h.roles.includes(subject.role))) return deny('ROLE_NOT_PERMITTED');
      if (resource.kind === 'own-contact' && resource.userId !== subject.userId) return deny('NOT_FOUND');
      return { allowed: true, rule };
    }
    if (rule.holders !== 'ANY_ACTIVE_USER' && !rule.holders.includes(subject.role)) {
      return deny('ROLE_NOT_PERMITTED');
    }
  }

  if (rule.resourceKind !== null && resource?.kind !== rule.resourceKind) {
    // An action applied to the wrong kind of resource, or without its resource.
    return deny('NOT_FOUND');
  }

  for (const code of rule.requires) {
    const condition = CONDITIONS[code];
    if (condition.onFail === 'MODE_NOT_PERMITTED') continue;
    if (!condition.test(subject, resource, context)) {
      return deny(condition.onFail === 'NOT_FOUND' ? 'NOT_FOUND' : 'CONDITION_NOT_MET');
    }
  }

  // A brief is drafted only by whoever may file it in the file now (lot 4ب): the filing act decides, on the file.
  if (subject.kind === 'user' && (resource?.kind === 'brief-draft' || action === 'brief.draft.create') && (resource?.kind === 'brief-draft' || resource?.kind === 'case')) {
    const decided = briefPreparation(subject, resource, context);
    if (!decided.allowed) return decided;
  }

  return { allowed: true, rule };
}

/**
 * Whether a brief may be drafted on the file by the subject: he may file it now; or he assists a lawyer who may (lot 4ي), the
 * draft's owner once there is one. The filing itself is asked of the subject alone, and an assistant holds no such act.
 */
function briefPreparation(subject: UserSubject, resource: Extract<Resource, { kind: 'case' | 'brief-draft' }>, context: AuthorizationContext): Decision {
  const file = { kind: 'case', snapshot: resource.snapshot } as const;
  if (subject.role === 'LAWYER_ASSISTANT') {
    if (assistsOpponents(subject, resource.snapshot.parties)) return deny(knowsCase(subject, resource.snapshot) ? 'CONDITION_NOT_MET' : 'NOT_FOUND');
    const lawyers = resource.kind === 'brief-draft' ? [resource.ownerUserId] : delegatingLawyers(subject);
    let last = deny('NOT_FOUND');
    for (const id of lawyers) {
      const lawyer = asDelegatingLawyer(subject, id);
      if (!lawyer) continue;
      const decided = decideCaseScoped(ACTIONS['case.brief.file'] as ActionRule, lawyer, file, context);
      if (decided.allowed) return decided;
      // A file one of them knows and may not file in now is told apart from a file none of them knows.
      if (decided.reason !== 'NOT_FOUND') last = decided;
    }
    return last;
  }
  const act = briefActOf(subject.role);
  const filing = act ? ACTIONS[act] : undefined;
  if (!filing) return deny('ROLE_NOT_PERMITTED');
  return decideCaseScoped(filing, subject, file, context);
}

/** The act by which the subject files a brief (lot 4ب): counsel electronically, the registration clerk on paper. */
export function briefActOf(role: RoleCode): 'case.brief.file' | 'case.brief.file-paper' | null {
  if (role === 'LAWYER') return 'case.brief.file';
  if (role === 'CLERK_REGISTRATION') return 'case.brief.file-paper';
  return null;
}

/**
 * The buttons the subject may use, on the given resource (or on none). This is
 * what the action bar displays; it can never contain an action that authorize()
 * would refuse, because it is computed by calling authorize().
 */
export function availableActions(
  subject: Subject,
  resource: Resource | undefined,
  context: AuthorizationContext,
): ActionRule[] {
  const kind = resource?.kind ?? null;
  return Object.values(ACTIONS).filter(
    (rule): rule is ActionRule => rule !== undefined && rule.button && rule.resourceKind === kind && authorize(subject, rule.code, resource, context).allowed,
  );
}
