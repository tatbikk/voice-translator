// The snapshot of a case file: what the core needs to know about it to decide
// which actions are available (study, «المسطرة آلة حالات»). The server builds
// it from the database for every request (src/server/cases/snapshot.ts); the
// core never reads the database, the clock or the request.
import type { RoleCode } from '../roles';
import type { MissionScope } from './investigation';
import type { PresentationScope, WithheldConclusions } from './prosecution';
import type { CaseKind, CaseStatus } from './states';

/** Facts about the whole file, read from its data. */
export const CASE_FACTS = [
  'REGISTRATION_STAMPED',
  'REFERRED_TO_PROSECUTION',
  'REFERRED_TO_COMMISSIONER',
  'HEARING_SET',
  'HEARING_UPCOMING',
  'HEARING_IN_SESSION',
  'HEARING_HELD',
  // Lot 5ب (derived, never written): its day passed and nobody opened it; the presences of the file's listing in it are marked.
  'HEARING_MISSED',
  'ATTENDANCE_RECORDED',
  'ENVELOPES_READY',
  // an envelope signed by the clerk waits for the bailiff the plaintiff designates (art. 87, decision 101)
  'BAILIFF_TO_DESIGNATE',
  'PAPER_CERTIFICATE_PENDING',
  // a certificate of delivery filed (its scan), whose effect the rapporteur has not drawn yet (decision 142)
  'CERTIFICATE_TO_ASSESS',
  // a limit of the file was extended by a recorded outage, provisionally (art. 639; decision 111)
  'OUTAGE_EXTENSION_PROVISIONAL',
  'ELECTRONIC_DOCUMENT',
  // Phase 4, lot 4ج (derived, never written): a brief filed and not served, nor filed after the case was declared ready
  // (decision 103; س74); the reply limits granted have all run out (art. 106, «انقضت آجال تقديم الردود»); a party of the
  // defendant's side filed a brief; the month counter of the file was opened (art. 104, para. 3; س105).
  'BRIEF_UNSERVED',
  'REPLIES_LAPSED',
  // a party still has time to reply: its limit runs, or the order granting it is on its way (art. 106; PH4-R-1)
  'REPLY_TIME_OPEN',
  'DEFENDANT_CONCLUDED',
  'PREPARATION_MONTH_OPENED',
  'INVESTIGATION_ONGOING',
  'INVESTIGATION_HELD',
  // lot 4د (derived, never written): the measure ongoing is not an expertise and its sum is deposited or owed by nobody
  // (legal aid): its holding may be recorded
  'MEASURE_TO_RECORD',
  'DEPOSIT_MADE',
  'DEPOSIT_OTHER_AUTHORIZED',
  'MISSION_ACCEPTED',
  'MISSION_DECLINED',
  // Lot 4هـ (derived, never written). MISSION_READY: the expertise under way may be served on its expert, its sum deposited,
  // or, under legal aid, every challenge limit run out and no order still on its way (س47); MISSION_NOTIFIED: served on
  // him, with its documents; SHORT_NOTICE_AUTHORIZED: a summons shorter than the five days of art. 127, for urgency;
  // EXPERT_SESSION_OPEN: a meeting summoned, not superseded, without its minutes; FEE_RAISE_REQUESTED (art. 119, para. 4).
  'MISSION_READY',
  'MISSION_NOTIFIED',
  'SHORT_NOTICE_AUTHORIZED',
  'EXPERT_SESSION_OPEN',
  'FEE_RAISE_REQUESTED',
  'EXPERT_PARTIES_SUMMONED',
  'ATTENDANCE_MINUTES_FILED',
  'REPORT_DEPOSITED',
  'REPORT_RETURNED',
  'FEE_STATEMENT_FILED',
  'FEES_ORDERED',
  'FEES_PAID',
  // Lot 4و (derived, never written). Of the latest measure, an expertise: its expert still appointed (EXPERT_STANDING),
  // named by the parties' agreement and never challenged (EXPERT_BY_AGREEMENT; art. 126), a challenge of him waiting for
  // its ruling, or upheld; he withdrew after accepting; his report's limit ran out with no report (EXPERT_LATE; art. 125);
  // a longer limit he asked for, once, and not decided (EXTENSION_ASKED, EXTENSION_PENDING); someone may still challenge
  // him, or an order naming him waits for its service (CHALLENGE_WINDOW_OPEN: F4-15). REPORT_DEPOSITED and
  // INVESTIGATION_HELD never count the report of an expert removed, nor INVESTIGATION_HELD one returned and not completed.
  'EXPERT_STANDING',
  'EXPERT_BY_AGREEMENT',
  'CHALLENGE_PENDING',
  'CHALLENGE_UPHELD',
  'CHALLENGE_WINDOW_OPEN',
  'EXPERT_RECUSED',
  'EXPERT_LATE',
  'EXTENSION_ASKED',
  'EXTENSION_PENDING',
  // The fees, of any measure of the file (arts. 119, 120 and 195 to 197): more asked for and not decided; a report whose
  // fees are not fixed; an objection waiting for the president; fees fixed that nothing holds back any more, waiting for
  // the judge's leave; fees authorized and not paid.
  'FEE_RAISE_PENDING',
  'FEES_TO_FIX',
  // such a report whose expert has not stated his fees yet
  'FEE_STATEMENT_DUE',
  'FEE_OBJECTION_PENDING',
  'FEES_SETTLED',
  'FEES_PAYABLE',
  // Lot 4ز (derived, never written). A brief was filed in the file; of the presentation in force to the prosecution (art. 20):
  // made, received by her, time to read asked for, asked and not fixed yet, her conclusions filed; of the plea of
  // incompetence (art. 27): raised, waiting for its judgment, and the court held it has no jurisdiction.
  'BRIEF_FILED',
  'PRESENTED_TO_PROSECUTION',
  'PROSECUTION_RECEIVED',
  'PROSECUTION_TIME_ASKED',
  'PROSECUTION_TIME_PENDING',
  'PROSECUTION_CONCLUDED',
  'INCOMPETENCE_RAISED',
  'INCOMPETENCE_PENDING',
  'COURT_INCOMPETENT',
  // Lot 4ح (derived, never written; procedure/preparation-orders.ts). A request for a document waits for the rapporteur (art.
  // 122); an order to produce one waits for it, or, given to another than the parties, for its service to be recorded; an
  // original asked for is not received (art. 631); a fee to complete is not paid (art. 619).
  'PRODUCTION_REQUESTED',
  'PRODUCTION_AWAITED',
  'THIRD_PARTY_TO_SERVE',
  'ORIGINAL_AWAITED',
  'FEE_AWAITED',
  // the service of such an order failed, and none is done nor on its way
  'PREPARATION_SERVICE_FAILED',
  // Lot 4ك (derived, never written; procedure/written-orders.ts): an order in the judge's own words waits for its office.
  'WRITTEN_ORDER_AWAITED',
  'JUDGMENT_DRAFTED',
  'SIGNATURE_CIRCLE_OPEN',
  'SIGNATURES_COMPLETE',
  'SIGNER_IMPEDED',
  'SINGLE_JUDGE',
  'PRONOUNCEMENT_DAY',
  'JUDGMENT_PRONOUNCED',
  'ACCOUNT_SERVICE_ANSWERED',
  'COPY_REQUEST_PENDING',
  'THIRD_PARTY_COPY_PENDING',
  'THIRD_PARTY_COPY_REFUSED',
  'DECISION_FINAL',
  'PROVISIONAL_ENFORCEMENT',
  'ENFORCEMENT_SUSPENDED',
  'COUNSELLOR_REPORT_FILED',
  'EXECUTORY_COPY_REQUESTED',
  'SECOND_EXECUTORY_COPY_REQUESTED',
  'ENFORCEMENT_REQUESTED',
  'DEMAND_ORDERED',
  'DEBTOR_REQUESTED_DELAY',
  'SETTLEMENT_OFFERED',
  'SETTLEMENT_ACCEPTED',
  'SETTLEMENT_REJECTED',
  'SETTLEMENT_APPROVED',
  'GARNISHMENT_MADE',
  'GARNISHMENT_NOTIFIED',
  'GARNISHEE_DECLARED',
  'GARNISHMENT_DISPUTED',
  'DISPUTE_RULED',
  'FUNDS_DELIVERED',
  'FUNDS_IN_TREASURY',
  'FUNDS_TRANSFERRED',
  'DIFFICULTY_RAISED',
  'DIFFICULTY_RULED',
  'PROVISIONAL_DIFFICULTY_FILED',
  'DEBT_SATISFIED',
  'RELEASE_ORDERED',
  'RELEASE_CONFIRMED',
] as const;
export type CaseFact = (typeof CASE_FACTS)[number];

/** Facts about one party. */
export const PARTY_FACTS = [
  'SERVED',
  'SERVICE_FAILED',
  'E_SERVICE_ACCEPTED',
  // Of the measure under way, derived and never written (lot 4د; art. 119): the party is charged with its sum and its
  // order was served on it (its limit runs), or its order is not known to be served yet (it may deposit already).
  'DEPOSIT_DUE',
  'DEPOSIT_AWAITED',
  'DEPOSIT_AUTHORIZED',
  // Of the latest measure, derived and never written (lot 4و): the party challenged its expert already (art. 126); a
  // service of the measure to it failed and none is served nor on its way (art. 86; F4-16); the rapporteur established
  // that service exhausted.
  'EXPERT_CHALLENGED',
  'MEASURE_SERVICE_FAILED',
  'MEASURE_EXHAUSTED',
  // Of the orders of the preparation not met yet, derived and never written (lot 4ح): the party must produce a document, and
  // stated no impediment to one of them; it has not answered an order to bring an original; it is warned to complete a fee.
  'PRODUCTION_ORDERED',
  'PRODUCTION_TO_ANSWER',
  'ORIGINAL_TO_ANSWER',
  'FEE_WARNED',
  'REMOTE_REQUESTED',
  'ATTENDED_PRONOUNCEMENT',
  'JUDGMENT_SERVED',
  'JUDGMENT_CREDITOR',
  'APPEALED',
  'HOLDS_EXECUTORY_COPY',
  'PAYMENT_DUE',
  // Phase 3, station 4 (IR-48): the address was looked up (art. 86, para. 1); the summons to it is
  // deemed received (para. 2), or the tenth day after a refusal came (art. 85); the minutes of
  // para. 3 were drawn up; service stayed impossible and the rapporteur established it (para. 4).
  'ADDRESS_LOOKED_UP',
  'DEEMED_SERVED',
  'SERVICE_MINUTED',
  'SERVICE_EXHAUSTED',
  // Derived from the envelopes, never written (review of lot 6ج, R6C-3): a summons of the party is pending, dispatched
  // and its result not drawn, or refused and its tenth day not come.
  'SERVICE_PENDING',
] as const;
export type PartyFact = (typeof PARTY_FACTS)[number];

export const PARTY_SIDES = [
  'PLAINTIFF',
  'DEFENDANT',
  'GUARANTOR',
  'APPELLANT',
  'RESPONDENT',
  'ENFORCEMENT_CREDITOR',
  'ENFORCEMENT_DEBTOR',
  'GARNISHEE',
] as const;
export type PartySide = (typeof PARTY_SIDES)[number];

/** Codes of the time limits of the rule table (rules/time-limits.json). */
export const DEADLINE_CODES = [
  'APPEAL',
  'CASSATION',
  'CURE_DEFECTS',
  'REPLY',
  'INVESTIGATION_DEPOSIT',
  'EXPERT_CHALLENGE',
  'CHALLENGE_RULING',
  'EXPERT_REPORT',
  'EXPERT_SUMMONS_NOTICE',
  'FEE_OBJECTION',
  'RETURN_TO_HEARING',
  'COUNSELLOR_PREPARATION',
  'DEEMED_SERVICE_AFTER_REFUSAL',
  'APPEARANCE_IN_DISTRICT',
  'APPEARANCE_IN_KINGDOM',
  'APPEARANCE_ABROAD',
  'APPEAL_TRANSMISSION',
  'JUDGMENT_SUBSTITUTE_SIGNATURE',
  'ENFORCEABILITY',
  'ENFORCEMENT_DEMAND',
  'COLLECTION_DEPOSIT',
  'EXECUTORY_SEIZURE',
  'GARNISHMENT_NOTICE',
  'GARNISHEE_DECLARATION',
  'GARNISHMENT_DISPUTE',
  'FUNDS_PAYMENT',
  // lot 4ز: the prosecution's time to read the file (art. 20), and the court's to rule on its jurisdiction (art. 27)
  'PROSECUTION_REVIEW',
  'INCOMPETENCE_RULING',
  // lot 4ح: the days the judge fixes to produce a document (art. 122), to bring an original (art. 631), to complete a fee (art. 619)
  'DOCUMENT_PRODUCTION',
  'ORIGINAL_PRODUCTION',
  'FEE_COMPLETION',
] as const;
export type DeadlineCode = (typeof DEADLINE_CODES)[number];

export interface PartySnapshot {
  readonly partyId: string;
  readonly side: PartySide;
  /** lawyers who currently represent the party */
  readonly counselUserIds: readonly string[];
  /** the litigant's own account, when the party has one */
  readonly litigantUserId: string | null;
  /** the institutional account of a public-law party */
  readonly organizationId: string | null;
  /** the unit of that organisation the file is allocated to (Phase 3, lot 7) */
  readonly organizationUnitId?: string | null;
  readonly facts: readonly PartyFact[];
}

export interface RunningDeadline {
  readonly code: DeadlineCode;
  /** the party the time limit runs against, or null for the file */
  readonly partyId: string | null;
  readonly endsAt: Date;
  /**
   * The status stored with the limit (default RUNNING, read against endsAt).
   * A limit recorded ELAPSED stays elapsed; one MET or CLOSED is neither open
   * nor elapsed, and grants nothing (review P1-S-02).
   */
  readonly status?: 'RUNNING' | 'MET' | 'ELAPSED' | 'CLOSED';
  /** the order of the preparation it belongs to (lot 4ح): meeting one order leaves the limit of another running */
  readonly preparationOrderId?: string | null;
}

export interface CaseSnapshot {
  readonly caseFileId: string;
  readonly kind: CaseKind;
  readonly status: CaseStatus;
  readonly courtId: string;
  readonly panelId: string | null;
  readonly administrativeCourt: boolean;
  readonly rapporteurUserId: string | null;
  /**
   * who sits on the file (lot 5ب; art. 108): the composition that reserved it once it is in deliberation, that of its next hearing
   * before; absent or null when none is fixed
   */
  readonly bench?: { readonly presidentUserId: string; readonly memberUserIds: readonly string[]; readonly clerkUserId: string } | null;
  /** the expert whose mission is open (investigation.ts, missionExpertOf) */
  readonly expertUserId: string | null;
  /** the expert the measure under way names, his mission open or not (appointedExpertOf; lot 4هـ) */
  readonly appointedExpertUserId?: string | null;
  /** what the mission of that expert opens to him (lot 4هـ); absent without an expert */
  readonly mission?: MissionScope | null;
  /** each expert who deposited a report on the file, under any of its measures, and the documents he filed (F4-17) */
  readonly filingExperts?: readonly { readonly userId: string; readonly documentIds: readonly string[] }[];
  /** what the presentation in force opens to the prosecution (lot 4ز); absent or null without one */
  readonly presentation?: PresentationScope | null;
  /** her conclusions that tell of a brief not served yet: on a plea made in it (lot 4ز, R4G-2), or mentioning it (lot 5أ, F4-22) */
  readonly withheldConclusions?: readonly WithheldConclusions[];
  /** the receipts that print the electronic address of a client (lot 4ي), which his lawyer's assistant never reads (F4-27) */
  readonly contactReceiptDocumentIds?: readonly string[];
  readonly facts: readonly CaseFact[];
  readonly parties: readonly PartySnapshot[];
  /** the time limits of the file that are not closed */
  readonly deadlines: readonly RunningDeadline[];
  /** who must sign the judgment now (the open circle's next signer) */
  readonly nextSignerUserIds: readonly string[];
  /** the documents whose open circle waits for one of nextSignerUserIds (review P1-S-03) */
  readonly nextSignerDocumentIds?: readonly string[];
  /**
   * the presidents whose signature the minutes of the file in a hearing wait for, or an annex to them, each in the panel of that hearing
   * (hearing-minutes.ts, minutesDuties; lot 5ج)
   */
  readonly minutesNextSigners: readonly { readonly userId: string; readonly courtId: string; readonly panelId: string }[];
  /** the clerks who may write such minutes now, those who may sign them, and those who may correct signed ones by an annex; absent for none */
  readonly minutesClerkSignerUserIds?: readonly string[];
  readonly minutesWriterUserIds?: readonly string[];
  readonly minutesCorrectorUserIds?: readonly string[];
  /** the clerks of the hearings the file was decided on in, whose minutes nobody began: they await each his own (art. 91) */
  readonly minutesToBeginUserIds?: readonly string[];
  /**
   * the documents of minutes, and of annexes to them, not signed by both, or given back: known to their clerk and their president alone
   * (lot 5ج; س143); absent for none
   */
  readonly unsignedMinutes?: readonly { readonly documentId: string; readonly clerkUserId: string; readonly presidentUserId: string; readonly courtId: string; readonly panelId: string }[];
  /** banks holding a garnishment of this enforcement file */
  readonly garnisheeOrganizationIds: readonly string[];
  /** lawyers who presented the summons code of this file in this request */
  readonly summonsCodeHolderUserIds: readonly string[];
  /** lawyers admitted before the Court of Cassation (art. 376) */
  readonly cassationAccreditedUserIds: readonly string[];
  /** written or oral (art. 97): the article the rapporteur's assignment rests on (IR-53) */
  readonly procedure: 'WRITTEN' | 'ORAL';
  /** the offices of the registry an order in the judge's own words waits for (lot 4ك); absent without one */
  readonly writtenOrderOffices?: readonly RoleCode[];
  /** the judges of the file's court whose delegation to assign is in force at the snapshot's time (decision 87) */
  readonly presidentDeputyUserIds: readonly string[];
}

// ACCEPTED: the bailiff accepted the envelope (conception, «صندوق الطيات المسندة»; decision 101).
export const ENVELOPE_FACTS = ['DEMAND_RECORDED', 'DEBTOR_REFUSED', 'AMOUNT_COLLECTED', 'ACCEPTED'] as const;
export type EnvelopeFact = (typeof ENVELOPE_FACTS)[number];

/** The envelope (الطي) a bailiff receives: the only part of a file the bailiff sees. */
export interface EnvelopeSnapshot {
  readonly envelopeId: string;
  readonly caseFileId: string;
  /** the court of the file: the bailiff holds the envelope under his role of that court alone (art. 87; 6A-R-1) */
  readonly courtId: string;
  readonly purpose: 'SERVICE' | 'ENFORCEMENT';
  readonly agentUserId: string | null;
  readonly status: 'READY' | 'DISPATCHED' | 'IN_PROGRESS' | 'DONE';
  readonly facts: readonly EnvelopeFact[];
  readonly deadlines: readonly RunningDeadline[];
}
