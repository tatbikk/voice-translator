// The declarative table of the procedure (prompt, «النواة: آلة الحالات ومحركات
// الحساب»). One entry per button of the study, by station. Each entry states
// the five elements of a transition: who holds it (role and relation with the
// file), its conditions, its effects (next state, facts set and ended, time
// limits opened, met and closed), its level and its legal basis; then whether
// it requires a signature before its effect, and whether it awaits its holder
// («ينتظر إجراء مني»). The labels and the
// three lines of each confirmation window are i18n keys actions.<code>.*.
// docs/state-machine.md is generated from this file (npm run docs:state-machine)
// and a test checks that the committed file matches.
import type { ActionLevel } from '../actions';
import type { RoleCode } from '../roles';
import type { Resource, Subject } from '../subject';
import { DEPUTY_ROLES, HEARING_PRESIDENTS, caseConditionHolds, conditionHolds, type Condition, type EnvelopeCondition, type Holder, type Relation } from './conditions';
import type { CaseFact, CaseSnapshot, DeadlineCode, EnvelopeFact, EnvelopeSnapshot, PartyFact } from './snapshot';
import { PRESENTATION_STATUSES } from './prosecution';
import { WRITTEN_ORDER_OFFICES } from './written-orders';
import { statusesBetween, type CaseKind, type CaseStatus } from './states';

export type ProcedureResource = 'case' | 'envelope' | 'new-filing' | 'own-contact';

/**
 * Who is informed of an act (the second line of its confirmation window, made executable; review P1-A-05):
 * - RAPPORTEUR: the judge or counsellor rapporteur, once assigned;
 * - RAPPORTEUR_OR_PRESIDENT: the rapporteur, or before his assignment the president of the court;
 * - COUNSEL: the lawyers of the parties;
 * - PROSECUTION_OF_COURT: the prosecution of the file's court, told of each hearing roll (art. 90, IR-51);
 * - REGISTRY: the registry of the file's court, which follows and executes what the rapporteur orders (conception, line 339);
 * - FORMER_RAPPORTEUR: the rapporteur a change replaced (conception, line 213);
 * - DESIGNATOR: whoever designated the envelope's bailiff, the plaintiff, his agent or his lawyer (art. 87, decision 101);
 * - DESIGNATED_BAILIFF: the bailiff the act designates (decision 101);
 * - NOTIFICATION_OFFICE: the notification office of the file's court, which follows the envelopes (lot 6أ; 6A-R-3);
 * - SERVED_ACCOUNTS: the accounts an envelope was deposited in (art. 629; lot 5د), told by a legal notification;
 * - APPOINTED_EXPERT: the expert the latest measure names, told in his own space, never at the file (lot 4هـ; ت-108).
 * - PARTIES: the lawyers of the parties, and the account of a party that has one, with or without counsel (lot 4و);
 * - FILING_EXPERT: the expert who deposited the report an act concerns, whatever measure followed (lot 4و), told in his space;
 * - CASHIER: the cashier's office of the file's court, which pays on the judge's leave (art. 120; lot 4و);
 * - COURT_PRESIDENT: the president of the file's court, before whom the fees are objected to (art. 197; lot 4و);
 * - PANEL_PRESIDENT: the president of the file's panel, who presides over its hearing (conception, line 367; lot 4ز);
 * - EXECUTING_OFFICE: the office of the file's court an order in the judge's own words names, which carries it out (lot 4ك).
 * The server resolves a target to users only once it is built; an act informing another is refused when the server loads.
 */
export const NOTIFY_TARGETS = [
  'RAPPORTEUR',
  'RAPPORTEUR_OR_PRESIDENT',
  'COUNSEL',
  'PROSECUTION_OF_COURT',
  'REGISTRY',
  'FORMER_RAPPORTEUR',
  'DESIGNATOR',
  'DESIGNATED_BAILIFF',
  'NOTIFICATION_OFFICE',
  'SERVED_ACCOUNTS',
  'APPOINTED_EXPERT',
  'PARTIES',
  'FILING_EXPERT',
  'CASHIER',
  'COURT_PRESIDENT',
  'PANEL_PRESIDENT',
  'EXECUTING_OFFICE',
] as const;
export type NotifyTarget = (typeof NOTIFY_TARGETS)[number];

/** The kinds of document an act adds to the file. */
export type FiledDocumentType =
  | 'PROSECUTION_CONCLUSIONS'
  | 'COMMISSIONER_OPINION'
  /** «شهادة التسليم», signed by whoever served (art. 85, IR-47) */
  | 'DELIVERY_CERTIFICATE'
  /** the minutes of art. 86, para. 3 (IR-48) */
  | 'SERVICE_MINUTES'
  /** the minutes of a measure of investigation carried out (lot 4د) */
  | 'INVESTIGATION_MINUTES'
  /** «محضر الخبرة», signed by the parties with the expert (art. 127; lot 4هـ) */
  | 'EXPERT_MINUTES'
  /** a document produced by order (art. 122; lot 4ح) */
  | 'PRODUCED_DOCUMENT';

/**
 * What an automatic transition records outside the file (lot 4هـ, plan decision 4):
 * - HEARING_ROLL: a new version of the roll of each hearing the act changed, the ordered list of the
 *   files listed in it and its sha256 (art. 90). The roll is the hearing's, not a document of one file.
 */
export type AutomaticRecord = 'HEARING_ROLL';

export interface ProcedureAction {
  readonly code: string;
  /** station of the model case (1 to 11), 0 for actions of the litigant's own space */
  readonly station: number;
  readonly resource: ProcedureResource;
  readonly kinds: readonly CaseKind[];
  readonly statuses: readonly CaseStatus[];
  readonly holders: readonly Holder[];
  readonly when: readonly Condition[];
  readonly envelopeWhen: readonly EnvelopeCondition[];
  readonly level: ActionLevel;
  readonly articles: readonly number[];
  /**
   * the article of another procedure, when the act rests on another (IR-53): oral procedure
   * (art. 97), appeal (art. 352); otherwise `articles`
   */
  readonly articlesFor: Readonly<Partial<Record<'ORAL' | 'APPEAL', readonly number[]>>>;
  readonly signature: boolean;
  /** the act states its reason, kept with it: it departs from a rule or changes an assignment (IR-53) */
  readonly reasonRequired: boolean;
  readonly awaited: boolean;
  /**
   * the further conditions under which an awaited act awaits its holder; outside them it stays
   * available without awaiting him (review R3: «تعيين الجلسة» after the first hearing is set)
   */
  readonly awaitedWhen: readonly Condition[];
  /** false for an access (opening a space) rather than a procedural act */
  readonly changesState: boolean;
  readonly nextStatus: CaseStatus | null;
  readonly opens: readonly DeadlineCode[];
  /**
   * the time limits the service of the envelope the act leaves opens, not the act itself (Phase 3,
   * lot 4a): a limit that runs from the service (art. 77: «داخل أجل يحدده», from the warning's
   * service) cannot be opened before it happens. The act keeps the length the judge fixed; the
   * service of its envelope opens the limit (lots 5 and 6).
   */
  readonly opensOnService: readonly DeadlineCode[];
  /** effects (review P1-A-05): the facts the act establishes */
  readonly sets: readonly CaseFact[];
  /** the facts the act establishes for the party its executor names (IR-10, decision 73) */
  readonly setsParty: readonly PartyFact[];
  /** the facts the act ends for each party whose service its summons begins anew, to another hearing than the one it was served for (lot 5ب) */
  readonly clearsParty: readonly PartyFact[];
  /**
   * the facts the act ends (review of the IR-10 fix, decision 73): a stored fact
   * stops being true only so; a derived one by the data the act's executor changes
   */
  readonly clears: readonly CaseFact[];
  /** the time limits the act meets: the act they awaited, done within them (MET) */
  readonly meets: readonly DeadlineCode[];
  /** the time limits the act ends without meeting them (CLOSED) */
  readonly closes: readonly DeadlineCode[];
  /** who is informed of it */
  readonly notifies: readonly NotifyTarget[];
  /** the document it adds to the file */
  readonly files: FiledDocumentType | null;
  /** an act on an envelope (review R4): the envelope's status after it; null when unchanged */
  readonly envelopeNext: EnvelopeSnapshot['status'] | null;
  /** the envelope's facts it establishes */
  readonly setsEnvelope: readonly EnvelopeFact[];
  /** the envelope goes back without its bailiff, to whoever designated him (decision 101) */
  readonly releasesAgent: boolean;
}

// The level is stated by every entry, never assumed (decision 95): «تُصنَّف كل وظيفة… قبل الشروع في تصميمها».
type Definition = Partial<Omit<ProcedureAction, 'code' | 'station' | 'statuses' | 'holders' | 'articles' | 'level'>> &
  Pick<ProcedureAction, 'statuses' | 'holders' | 'articles' | 'level'>;

const JUDGES: readonly RoleCode[] = ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'];
const h = (roles: readonly RoleCode[], ...relations: Relation[]): Holder => ({ roles, relations });
const counsel = h(['LAWYER'], 'COUNSEL');
const rapporteur = h(JUDGES, 'RAPPORTEUR');
const president = h(['COURT_PRESIDENT'], 'COURT_STAFF');
const panelPresident = h(['PANEL_PRESIDENT'], 'PANEL');
/** who presides over the composition that sits on the file, and its clerk (lot 5ب; arts. 91 and 108) */
const presiding = h(HEARING_PRESIDENTS, 'PRESIDES');
const hearingClerk = h(['CLERK_HEARING'], 'HEARING_CLERK');
const staff = (role: RoleCode) => h([role], 'COURT_STAFF');
const expert = h(['EXPERT'], 'EXPERT');
const appointedExpert = h(['EXPERT'], 'APPOINTED_EXPERT');
const filingExpert = h(['EXPERT'], 'FILING_EXPERT');
const enforcementJudge = h(['ENFORCEMENT_JUDGE'], 'COURT_STAFF');
const bank = h(['GARNISHEE_BANK'], 'GARNISHEE');
const bailiff = h(['BAILIFF'], 'AGENT');
const litigant = h(['LITIGANT'], 'LITIGANT');
const deputy = h(DEPUTY_ROLES, 'PRESIDENT_DEPUTY');
/** the article of each procedure for the rapporteur's assignment (IR-53) */
const assignmentArticles = { ORAL: [97, 628], APPEAL: [352, 628] } as const;

const between = statusesBetween;
const ALL_COURT: readonly CaseKind[] = ['FIRST_INSTANCE', 'APPEAL'];
const ENFORCEMENT: readonly CaseKind[] = ['ENFORCEMENT'];

const table: [code: string, station: number, definition: Definition][] = [];
const at = (station: number, code: string, definition: Definition) => table.push([code, station, definition]);

// ---------------------------------------------------------------------------
// Station 2: registration, and the prosecution

at(2, 'case.registration.stamp', {
  statuses: ['REGISTERED'], holders: [staff('CLERK_REGISTRATION')], when: [{ notFact: 'REGISTRATION_STAMPED' }],
  articles: [76, 628], awaited: true, sets: ['REGISTRATION_STAMPED'], level: 'HUMAN_DECISION',
});
// No act changes a file's case type or code once it is numbered (decision 120): «تصحيح التصنيف»
// is gone, and the registry raises a wrong code with a note whose reason is the classification.
// The note rests on the registry's control of the registered file, as «تأشير»; on art. 619 too
// when its reason is a fee shortfall (notes.ts; open question 43).
at(2, 'case.registration.note-to-judge', {
  statuses: between('REGISTERED', 'READY'), holders: [staff('CLERK_REGISTRATION')], articles: [628],
  notifies: ['RAPPORTEUR_OR_PRESIDENT'], level: 'HUMAN_DECISION',
});
at(2, 'case.prosecution.view', {
  statuses: between('REGISTERED', 'READY'), holders: [h(['PUBLIC_PROSECUTOR'], 'PROSECUTION')], articles: [18, 20],
  changesState: false, level: 'SCRIPT',
});
at(2, 'case.prosecution.conclusions', {
  statuses: between('REGISTERED', 'READY'), holders: [h(['PUBLIC_PROSECUTOR'], 'PROSECUTION')], articles: [21],
  // Told to the president of the hearing too, and met her time to read the file; past it, marked, never refused (art. 20; lot 4ز).
  files: 'PROSECUTION_CONCLUSIONS', notifies: ['RAPPORTEUR', 'PANEL_PRESIDENT', 'COUNSEL'], meets: ['PROSECUTION_REVIEW'], level: 'HUMAN_DECISION',
});
at(2, 'case.commissioner.opinion', {
  statuses: between('REGISTERED', 'READY'), holders: [h(['ROYAL_COMMISSIONER'], 'COMMISSIONER')], when: [{ administrativeCourt: true }],
  articles: [101, 107], files: 'COMMISSIONER_OPINION', notifies: ['RAPPORTEUR', 'COUNSEL'], level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 3: the judge rapporteur (the counsellor rapporteur on appeal)

// The president, or the judge he delegated by a dated delegation in force (decision 87). Departing
// from the rule's proposal and changing the rapporteur state their reason (IR-53).
// «تعيين» and «تغيير» (conception, lines 113, 202, 339): the judge assigned and the registry are told;
// a later change tells the former rapporteur too, and the parties only see who their rapporteur is.
at(3, 'case.rapporteur.confirm', {
  statuses: ['REGISTERED'], holders: [president, deputy], when: [{ rapporteur: 'NONE' }], articles: [101, 628],
  articlesFor: assignmentArticles, signature: true, awaited: true, nextStatus: 'RAPPORTEUR_ASSIGNED',
  notifies: ['RAPPORTEUR', 'REGISTRY'], level: 'HUMAN_DECISION',
});
at(3, 'case.rapporteur.assign-other', {
  statuses: ['REGISTERED'], holders: [president, deputy], when: [{ rapporteur: 'NONE' }], articles: [101, 628],
  articlesFor: assignmentArticles, signature: true, reasonRequired: true, awaited: true, nextStatus: 'RAPPORTEUR_ASSIGNED',
  notifies: ['RAPPORTEUR', 'REGISTRY'], level: 'HUMAN_DECISION',
});
at(3, 'case.rapporteur.change', {
  // The president's alone: the deputy is related only to a file waiting for its rapporteur (decision 114).
  statuses: between('RAPPORTEUR_ASSIGNED', 'READY'), holders: [president], when: [{ rapporteur: 'ASSIGNED' }],
  articles: [101, 628], articlesFor: assignmentArticles, signature: true, reasonRequired: true,
  notifies: ['FORMER_RAPPORTEUR', 'RAPPORTEUR', 'REGISTRY'], level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 4: hearing, summons and service

// «إنذار بتصحيح المسطرة» (decision 124). The limit the judge fixes runs from the service of the warning
// (art. 77; rules/time-limits.json, startsFrom: service): the act keeps its length, the service of its
// envelope opens it (lot 4a). It leaves an envelope ready for each addressee, which «تنفيذ» dispatches
// (lot 4d). The table declares the warning's own articles, 11 and 77 (art. 216 in appeal); each event
// rests on the articles of the grounds the judge chose (cureWarningBasis), art. 313 or 45 among them.
at(4, 'case.order.cure-defects', {
  statuses: ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'], holders: [rapporteur], articles: [11, 77], articlesFor: { APPEAL: [11, 216] },
  signature: true, opensOnService: ['CURE_DEFECTS'], sets: ['ENVELOPES_READY'], level: 'HUMAN_DECISION',
});
// A hearing set once in notification or preparation moves the file to the new hearing (IR-46);
// the roll is updated and told to the prosecution by the automatic transition below (IR-51).
// It awaits the rapporteur only while no hearing is set (review R3).
at(4, 'case.hearing.set', {
  statuses: ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], holders: [rapporteur], articles: [81, 88, 89],
  // A ready file has the hearing it was declared ready for: it is listed again only when that one never sat (lot 5ب; س142). Nor is
  // any file taken out of a hearing that sits: its president decides on it.
  when: [{ notFact: 'HEARING_IN_SESSION' }, { anyOf: [{ inStatus: ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'] }, { fact: 'HEARING_MISSED' }] }],
  awaited: true, awaitedWhen: [{ anyOf: [{ notFact: 'HEARING_SET' }, { fact: 'HEARING_MISSED' }] }], sets: ['HEARING_SET'], level: 'HUMAN_DECISION',
});
// The time to appear (arts. 88 and 89) runs from the service of each summons, by the place of its party: the
// service of its envelope opens the one of the three that applies (lot 5د; open question 88).
const APPEARANCE: readonly DeadlineCode[] = ['APPEARANCE_IN_DISTRICT', 'APPEARANCE_IN_KINGDOM', 'APPEARANCE_ABROAD'];
// A party served for a hearing, then summoned to another: what became of its first service says nothing of the second, which may fail in
// its turn and go through article 86 (review of lot 5ب, R5B-4).
const SERVICE_ANEW: readonly PartyFact[] = ['SERVED', 'DEEMED_SERVED', 'SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED'];
// Every party is summoned by the same order, the plaintiff in his lawyer's account (decision 85).
at(4, 'case.summons.order', {
  kinds: ['FIRST_INSTANCE'], statuses: ['RAPPORTEUR_ASSIGNED'], holders: [rapporteur], when: [{ fact: 'HEARING_SET' }],
  articles: [81, 101, 629], signature: true, awaited: true, nextStatus: 'IN_NOTIFICATION', sets: ['ENVELOPES_READY'], clearsParty: SERVICE_ANEW, opensOnService: APPEARANCE,
  level: 'HUMAN_DECISION',
});
// New summons to the hearing set, for the parties the rapporteur chooses (IR-46); in first instance, as
// the summons itself: the appeal's summons has its own articles and labels (review of lot 4و, finding 1).
// It ends the time to appear still running of the parties it names, opened by a summons it supersedes: one time
// to appear runs for a party at most, the one its new summons opens (lot 4أ, F3-47).
at(4, 'case.summons.reissue', {
  kinds: ['FIRST_INSTANCE'], statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], holders: [rapporteur], when: [{ fact: 'HEARING_SET' }],
  articles: [81, 88, 101], signature: true, sets: ['ENVELOPES_READY'], clearsParty: SERVICE_ANEW, closes: APPEARANCE, opensOnService: APPEARANCE, level: 'HUMAN_DECISION',
});
// The bailiff is the rule (art. 83); the rapporteur alone orders another channel, signed and reasoned (decision 86).
at(4, 'case.service.order-channel', {
  kinds: ['FIRST_INSTANCE'], statuses: ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], holders: [rapporteur], when: [{ fact: 'HEARING_SET' }],
  articles: [83], signature: true, reasonRequired: true, level: 'HUMAN_DECISION',
});
// «إحالة على النيابة العامة» (IR-13; plan of lot 4, decision 12; lot 4ز): the rapporteur refers the file
// of his own motion (art. 19, item 4) on a ground of the referral table in force, the prosecution as a
// principal party (art. 18) or the file communicated to it (art. 20). Signed and reasoned; it records the
// referral as registration does and makes the file referred to the prosecution of the court, which is
// told (decision 61: information). The server refuses a ground the table does not know or already recorded.
at(4, 'case.prosecution.refer', {
  statuses: ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'], holders: [rapporteur], articles: [18, 19, 20],
  signature: true, reasonRequired: true, sets: ['REFERRED_TO_PROSECUTION'], notifies: ['PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
// A party the bailiff could not serve, unknown at the address or moved from it (art. 86): the ground
// is the party's, set by the failed certificate (review R1).
// A service of a measure of investigation that failed is looked up too (art. 127 refers to «المادة 83 أعلاه وما بعدها»; F4-16, lot 4و).
// A ready file too (review of lot 5ب, R5B-4): a case adjourned summons again who did not attend.
at(4, 'case.address.lookup', {
  statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE', 'READY'], holders: [rapporteur],
  when: [{
    anyParty: {
      notFacts: ['ADDRESS_LOOKED_UP', 'SERVICE_EXHAUSTED'],
      anyOf: [{ facts: ['SERVICE_FAILED'], notFacts: ['SERVED', 'DEEMED_SERVED'] }, { facts: ['MEASURE_SERVICE_FAILED'], notFacts: ['MEASURE_EXHAUSTED'] }],
    },
  }],
  articles: [86, 610], awaited: true, setsParty: ['ADDRESS_LOOKED_UP'], notifies: ['REGISTRY'], level: 'HUMAN_DECISION',
});
// The clerk signs the summons before they are distributed (art. 84, decision 86); the script distributes them.
// The warning's envelopes are dispatched once ready, the file still «معين مقرره» (شطر 5أ, decision 127). An envelope by
// the bailiff goes to the bailiff designated in the file, who is told (art. 87; lot 6أ, decision 140).
// An electronic envelope is deposited at once in the accounts of its party, which are told, and its receipt notice
// issued (art. 629; lot 5د): a summons so served establishes its party served (the parties the executor names), and
// each envelope opens what its order declares on service (opensOnService).
at(4, 'case.envelopes.dispatch', {
  statuses: between('RAPPORTEUR_ASSIGNED', 'UNDER_APPEAL'), holders: [staff('CLERK_NOTIFICATION')], when: [{ fact: 'ENVELOPES_READY' }],
  articles: [83, 84, 629], signature: true, awaited: true, setsParty: ['SERVED'], notifies: ['SERVED_ACCOUNTS', 'DESIGNATED_BAILIFF'], level: 'HUMAN_DECISION',
});
// Art. 86: the minutes of the procedures done, signed by the clerk; then, service still impossible
// «after the procedures above were exhausted», the minutes among them, the rapporteur establishes
// it, and the court rules (IR-48; conception, «محضر تعذر التبليغ»). Neither while a summons of the party is pending,
// dispatched and not come back or refused and awaiting its tenth day (review of lot 6ج, R6C-3): its result is a
// procedure the minutes record.
at(4, 'case.service.failure-minutes', {
  statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], holders: [staff('CLERK_NOTIFICATION')],
  when: [{ anyParty: { facts: ['ADDRESS_LOOKED_UP'], notFacts: ['SERVICE_MINUTED', 'SERVICE_PENDING'] } }],
  articles: [86], signature: true, awaited: true, setsParty: ['SERVICE_MINUTED'], files: 'SERVICE_MINUTES', notifies: ['RAPPORTEUR'],
  level: 'HUMAN_DECISION',
});
at(4, 'case.service.exhausted', {
  statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'READY'], holders: [rapporteur],
  when: [{ anyParty: { facts: ['ADDRESS_LOOKED_UP', 'SERVICE_FAILED', 'SERVICE_MINUTED'], notFacts: ['SERVICE_EXHAUSTED', 'SERVED', 'DEEMED_SERVED', 'SERVICE_PENDING'] } }],
  articles: [86], signature: true, awaited: true, setsParty: ['SERVICE_EXHAUSTED'], notifies: ['REGISTRY', 'COUNSEL'], level: 'HUMAN_DECISION',
});

// «تأكيد التمديد» (decision 111; art. 639): a limit of the file extended by a recorded outage stays provisional,
// «قيمة مؤقتة غير مؤكدة», until the judge rapporteur confirms it in the file, signed, or the official bulletin of
// the outage is recorded. He confirms, he does not refuse (open question 95). In every status a limit runs in.
at(4, 'case.time-limit.confirm-extension', {
  statuses: between('REGISTERED', 'IN_ENFORCEMENT'), holders: [rapporteur], when: [{ fact: 'OUTAGE_EXTENSION_PROVISIONAL' }],
  articles: [639], signature: true, awaited: true, level: 'HUMAN_DECISION',
});

// The plaintiff, his agent or his lawyer designates the bailiff (art. 87), never the notification
// office: an envelope that needs one waits for him (conception, «تعيين المفوض القضائي»; decision 101).
// BAILIFF_TO_DESIGNATE is derived from the envelopes (decision 140): the designation clears it by giving
// every envelope waiting its bailiff, the decline sets it by releasing one; the applier verifies both.
at(4, 'case.bailiff.designate', {
  statuses: between('RAPPORTEUR_ASSIGNED', 'UNDER_APPEAL'), holders: [counsel, litigant],
  when: [{ fact: 'BAILIFF_TO_DESIGNATE' }, { clientParty: { sides: ['PLAINTIFF'] } }], articles: [87],
  level: 'HUMAN_DECISION', awaited: true, clears: ['BAILIFF_TO_DESIGNATE'], notifies: ['DESIGNATED_BAILIFF', 'NOTIFICATION_OFFICE'],
});

// The bailiff's envelope (station 4: service; station 11: enforcement). He accepts it, then starts
// (conception, line 297; decision 101). A service envelope he declines stays signed and dispatched,
// without him (the clerk signed the summons once, art. 84, decision 104), and goes back to whoever
// designated him, who designates another (art. 87); to whom a declined enforcement envelope goes back
// is Phase 7's. Each declares what it does to the envelope (review R4, decision 112).
at(4, 'envelope.accept', {
  resource: 'envelope', statuses: [], holders: [bailiff],
  envelopeWhen: [{ envelopeStatus: 'DISPATCHED' }, { notEnvelopeFact: 'ACCEPTED' }], articles: [87, 634],
  level: 'HUMAN_DECISION', awaited: true, setsEnvelope: ['ACCEPTED'], notifies: ['DESIGNATOR', 'NOTIFICATION_OFFICE'],
});
at(4, 'envelope.decline', {
  resource: 'envelope', statuses: [], holders: [bailiff],
  envelopeWhen: [{ purpose: 'SERVICE' }, { envelopeStatus: 'DISPATCHED' }, { notEnvelopeFact: 'ACCEPTED' }], articles: [87, 634],
  level: 'HUMAN_DECISION', awaited: true, releasesAgent: true, sets: ['BAILIFF_TO_DESIGNATE'], notifies: ['DESIGNATOR', 'NOTIFICATION_OFFICE', 'RAPPORTEUR'],
});
at(4, 'envelope.start', {
  resource: 'envelope', statuses: [], holders: [bailiff], envelopeWhen: [{ envelopeStatus: 'DISPATCHED' }, { envelopeFact: 'ACCEPTED' }],
  articles: [83, 634], level: 'HUMAN_DECISION', awaited: true, envelopeNext: 'IN_PROGRESS',
});
// The certificate of delivery (art. 85; decision 142, the owner's). The bailiff files the scan of the certificate he and
// whoever received the summons signed, with the date of his act and the note he wrote on it, and confirms with his
// secret; the notification office files the scan of a paper certificate that came back, alone, transcribing nothing.
// Filing has no effect but the scan joined to the file: the rapporteur reads it and draws its effect, signed, at the
// date he reads, in one of three outcomes (impossible service is one, whatever its ground: art. 86; decision 105).
at(4, 'envelope.certificate.file', {
  resource: 'envelope', statuses: [], holders: [bailiff],
  envelopeWhen: [{ purpose: 'SERVICE' }, { envelopeStatus: 'IN_PROGRESS' }], articles: [85, 625],
  level: 'HUMAN_DECISION', awaited: true, signature: true, files: 'DELIVERY_CERTIFICATE', envelopeNext: 'DONE',
  // A copy to whoever designated the bailiff (conception, «تلقي شواهد التسليم»; decision 101).
  notifies: ['DESIGNATOR', 'REGISTRY', 'RAPPORTEUR'],
});
// The paper certificate of an envelope dispatched by the clerk, the administrative way or registered mail (art. 85:
// «يجب أن يرجع المكلف بالتبليغ شهادة التسليم إلى كتابة الضبط بعد توقيعه عليها وتضم إلى الملف»; RV-01), signed with the
// clerk's secret (F3-20). A warning is dispatched while the file is still «معين مقرره» (decision 127).
at(4, 'case.certificate.record-paper', {
  statuses: between('RAPPORTEUR_ASSIGNED', 'UNDER_APPEAL'), holders: [staff('CLERK_NOTIFICATION')],
  when: [{ fact: 'PAPER_CERTIFICATE_PENDING' }], articles: [85], awaited: true, files: 'DELIVERY_CERTIFICATE',
  signature: true, level: 'HUMAN_DECISION', notifies: ['RAPPORTEUR'],
});
const OUTCOME_EFFECTS = {
  served: { articles: [84, 85], setsParty: ['SERVED'] },
  refused: { articles: [84, 85], opens: ['DEEMED_SERVICE_AFTER_REFUSAL'] },
  failed: { articles: [85, 86], setsParty: ['SERVICE_FAILED'] },
} as const;
for (const outcome of ['served', 'refused', 'failed'] as const) {
  const { articles, ...effects } = OUTCOME_EFFECTS[outcome];
  at(4, `case.certificate.assess.${outcome}`, {
    statuses: between('RAPPORTEUR_ASSIGNED', 'UNDER_APPEAL'), holders: [rapporteur],
    when: [{ fact: 'CERTIFICATE_TO_ASSESS' }], articles: [...articles], awaited: true, signature: true,
    level: 'HUMAN_DECISION', ...effects,
  });
}

// ---------------------------------------------------------------------------
// Station 5: preparation and exchange of briefs

const preparation = between('IN_NOTIFICATION', 'READY');
// «الإدلاء بالنيابة» (decision 100; art. 102) is not an act of this table: the lawyer does not know the file before it,
// so it is filed from his own space (counsel.appearance.file, server/appearances). «إنهاء النيابة» is the rapporteur's,
// signed, with its reason kept (decision 100): the lawyer is told, and the file closes to him.
/** The statuses of a file in which a lawyer may appear (decision 100), and the rapporteur end a representation. */
export const APPEARANCE_STATUSES: readonly CaseStatus[] = between('RAPPORTEUR_ASSIGNED', 'IN_DELIBERATION');
at(5, 'case.counsel.end', {
  statuses: APPEARANCE_STATUSES, holders: [rapporteur], articles: [102],
  signature: true, reasonRequired: true, level: 'HUMAN_DECISION',
});
// «إيداع مذكرة» (arts. 103, 628 and 631; lot 4ب): counsel for his party, from a draft of his own, signed. Until the
// rapporteur serves it (lot 4ج) the brief is the court's and its filer's (س74): the rapporteur is told, never the
// opponent. «إيداع ورقي»: the registration clerk files the scan of a paper brief, the place of its original stated (س63).
// A brief meets the reply limit of the party that filed it (art. 6; lot 4ج): its executor names the party. One filed
// once the case is declared ready is kept, marked, and never served (art. 106, paras. 2 and 3).
at(5, 'case.brief.file', {
  statuses: preparation, holders: [counsel], articles: [103, 106, 628, 630, 631], signature: true, level: 'HUMAN_DECISION', notifies: ['RAPPORTEUR'],
  meets: ['REPLY'],
});
at(5, 'case.brief.file-paper', {
  statuses: preparation, holders: [staff('CLERK_REGISTRATION')], articles: [103, 631], signature: true, level: 'HUMAN_DECISION', notifies: ['RAPPORTEUR'],
  meets: ['REPLY'],
});
// «تبليغ المذكرة» (decision 103; arts. 103 and 630; lot 4ج): the rapporteur serves a brief not served to the parties he
// ticks, signed. The brief opens to the file; a party served in an account is served at once (art. 629), any other by an
// envelope «تنفيذ» dispatches (art. 83). Never once the case is declared ready (art. 106, para. 2).
/** The statuses in which the rapporteur prepares the file: serves a brief, grants a time to reply. */
const preparing: readonly CaseStatus[] = ['IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'];
at(5, 'case.brief.serve', {
  statuses: preparing, holders: [rapporteur], when: [{ fact: 'BRIEF_UNSERVED' }], articles: [103, 630],
  signature: true, awaited: true, level: 'HUMAN_DECISION',
});
at(5, 'case.exhibit.file', { statuses: preparation, holders: [counsel], articles: [631], signature: true, level: 'HUMAN_DECISION', });
at(5, 'case.extension.request', { statuses: preparation, holders: [counsel], articles: [6, 104], level: 'HUMAN_DECISION', });
at(5, 'case.address.change-notice', {
  kinds: ['FIRST_INSTANCE', 'APPEAL', 'ENFORCEMENT'], statuses: between('REGISTERED', 'IN_ENFORCEMENT'), holders: [counsel], articles: [77], level: 'HUMAN_DECISION',
  // Told by the act itself in every file it reaches (lot 4ي), the party and the bailiff who holds its envelope included.
});
// «تعيين محل المخابرة» (arts. 78 and 353; ت-113; lot 4ي): in the file alone, within the district of its court.
at(5, 'case.address.elect', {
  kinds: ['FIRST_INSTANCE', 'APPEAL', 'ENFORCEMENT'], statuses: between('REGISTERED', 'IN_ENFORCEMENT'), holders: [counsel], articles: [78], articlesFor: { APPEAL: [353] }, level: 'HUMAN_DECISION',
});
// «منح أجل للتعقيب» (art. 6; lot 4ج): the rapporteur fixes the days, signed; the limit runs from the order against each
// party he names, and a brief of that party meets it.
// F4-09 (lot 4د): the order is served as art. 105, para. 3 wants it, by art. 83, and the limit of each party runs from its
// service (an account at once, any other once «تنفيذ» served it).
at(5, 'case.order.reply-deadline', {
  statuses: preparing, holders: [rapporteur], articles: [6, 105], signature: true, opensOnService: ['REPLY'], level: 'HUMAN_DECISION',
});
// The orders of the preparation (lot 4ح; ت-110, ت-127, ت-313). Each is the rapporteur's, signed, with the days he fixes, served
// by art. 83 as art. 105 wants it; its limit runs from its service. What answers it is accepted until the case is reserved for
// deliberation, marked when late: what follows a default (the periodic fine of art. 122, the inadmissibility of art. 619) is the
// court's to rule (Phase 5).
const ordering: readonly CaseStatus[] = ['IN_PREPARATION', 'IN_EXPERTISE'];
const answering: readonly CaseStatus[] = ['IN_PREPARATION', 'IN_EXPERTISE', 'READY'];
// «طلب الإدلاء بمستند» (art. 122: «بناء على طلب مكتوب من الطرف الآخر», its kind alone stated, no other form: unsigned). Told to the
// rapporteur alone: the holder learns of it by the order.
at(5, 'case.production.request', {
  statuses: ordering, holders: [counsel, litigant], articles: [122], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// On a written request, of a party or of another than the parties (art. 122); or on his own motion, of a party alone (art. 105:
// «ويأمر بتقديم المستندات التي يراها ضرورية»), which its executor tells apart.
at(5, 'case.order.produce-document', {
  statuses: ordering, holders: [rapporteur], articles: [105, 122],
  signature: true, awaited: true, awaitedWhen: [{ fact: 'PRODUCTION_REQUESTED' }], opensOnService: ['DOCUMENT_PRODUCTION'], sets: ['PRODUCTION_AWAITED'],
  notifies: ['REGISTRY'], level: 'HUMAN_DECISION',
});
// Refused still once the case is declared ready: no request is left without an answer (review R4H-5).
at(5, 'case.production.refuse', {
  statuses: answering, holders: [rapporteur], when: [{ fact: 'PRODUCTION_REQUESTED' }], articles: [122],
  signature: true, reasonRequired: true, level: 'HUMAN_DECISION',
});
// Another than the parties has neither envelope nor account (س114): the rapporteur records the day the order was served on him.
at(5, 'case.production.record-third-service', {
  statuses: answering, holders: [rapporteur], when: [{ fact: 'THIRD_PARTY_TO_SERVE' }], articles: [105, 122],
  signature: true, awaited: true, opens: ['DOCUMENT_PRODUCTION'], level: 'HUMAN_DECISION',
});
at(5, 'case.production.file', {
  statuses: answering, holders: [counsel, litigant], when: [{ clientParty: { facts: ['PRODUCTION_ORDERED'] } }], articles: [122, 631],
  signature: true, awaited: true, meets: ['DOCUMENT_PRODUCTION'], files: 'PRODUCED_DOCUMENT', notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
at(5, 'case.production.impediment', {
  statuses: answering, holders: [counsel, litigant], when: [{ clientParty: { facts: ['PRODUCTION_TO_ANSWER'] } }], articles: [122],
  notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(5, 'case.production.record-paper', {
  statuses: answering, holders: [staff('CLERK_REGISTRATION')], when: [{ fact: 'PRODUCTION_AWAITED' }], articles: [122, 631],
  signature: true, meets: ['DOCUMENT_PRODUCTION'], files: 'PRODUCED_DOCUMENT', notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
// «طلب الإدلاء بالأصل» (art. 631, last paragraph): of documents its party filed electronically; answered by the way they are brought
// to the registry, and met when the registry receives them.
at(5, 'case.order.produce-original', {
  statuses: ordering, holders: [rapporteur], when: [{ fact: 'ELECTRONIC_DOCUMENT' }], articles: [105, 631],
  signature: true, opensOnService: ['ORIGINAL_PRODUCTION'], sets: ['ORIGINAL_AWAITED'], notifies: ['REGISTRY'], level: 'HUMAN_DECISION',
});
at(5, 'case.original.answer', {
  statuses: answering, holders: [counsel, litigant], when: [{ clientParty: { facts: ['ORIGINAL_TO_ANSWER'] } }], articles: [631],
  awaited: true, notifies: ['RAPPORTEUR', 'REGISTRY'], level: 'HUMAN_DECISION',
});
at(5, 'case.original.receive', {
  statuses: answering, holders: [staff('CLERK_REGISTRATION')], when: [{ fact: 'ORIGINAL_AWAITED' }], articles: [631],
  signature: true, meets: ['ORIGINAL_PRODUCTION'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «الإنذار باستكمال الرسم» (art. 619, para. 2), from the assignment: the note of the registry on a fee shortfall comes first (art. 628).
// Paid on the platform, or at the counter and recorded by the cashier (س109), the sum of the warning. Another warning of the party
// takes the place of the one before, whose limit it ends: one sum is owed at a time (review R4H-1).
const feeAnswering: readonly CaseStatus[] = between('RAPPORTEUR_ASSIGNED', 'READY');
at(5, 'case.order.complete-fee', {
  statuses: between('RAPPORTEUR_ASSIGNED', 'IN_EXPERTISE'), holders: [rapporteur], articles: [619],
  signature: true, reasonRequired: true, closes: ['FEE_COMPLETION'], opensOnService: ['FEE_COMPLETION'], sets: ['FEE_AWAITED'], notifies: ['CASHIER'], level: 'HUMAN_DECISION',
});
// «إعادة تبليغ الأمر» (arts. 83 and 105; review R4H-1): an order of the preparation whose service failed, served again as it is, by the
// channel the rapporteur ordered since if any: the order is signed already, and its one limit runs from the service that succeeds.
at(5, 'case.preparation-order.serve-again', {
  statuses: feeAnswering, holders: [rapporteur], when: [{ fact: 'PREPARATION_SERVICE_FAILED' }], articles: [83, 105],
  awaited: true, opensOnService: ['DOCUMENT_PRODUCTION', 'ORIGINAL_PRODUCTION', 'FEE_COMPLETION'], level: 'HUMAN_DECISION',
});
at(5, 'case.fee.complete', {
  statuses: feeAnswering, holders: [counsel, litigant], when: [{ clientParty: { facts: ['FEE_WARNED'] } }], articles: [619, 628],
  awaited: true, meets: ['FEE_COMPLETION'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(5, 'case.fee.record-completion', {
  // What was paid in time and not recorded yet is recorded in deliberation too (review R4H-3).
  statuses: between('RAPPORTEUR_ASSIGNED', 'IN_DELIBERATION'), holders: [staff('CLERK_CASHIER')], when: [{ fact: 'FEE_AWAITED' }], articles: [619, 628],
  signature: true, meets: ['FEE_COMPLETION'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «أمر بصيغة القاضي» (art. 105: «يتخذ القاضي المقرر الإجراءات لجعل القضية جاهزة للحكم»; conception, lines 269 and 349; ت-187, ت-254;
// س124; lot 4ك): in his own words, signed, for the office he names. It opens no limit, serves nobody and moves no file: what has
// such an effect has its own act. The office records what became of it, for the rapporteur.
at(5, 'case.order.written', {
  statuses: between('RAPPORTEUR_ASSIGNED', 'READY'), holders: [rapporteur], articles: [105],
  signature: true, sets: ['WRITTEN_ORDER_AWAITED'], notifies: ['EXECUTING_OFFICE'], level: 'HUMAN_DECISION',
});
at(5, 'case.order.record-execution', {
  // One still awaited when the judgment is given is recorded after it (review R4K-9).
  statuses: between('RAPPORTEUR_ASSIGNED', 'JUDGMENT_ISSUED'), holders: [h(WRITTEN_ORDER_OFFICES, 'COURT_STAFF')], when: [{ orderForOffice: true }], articles: [105],
  signature: true, awaited: true, notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «عرض الملف على النيابة العامة» (art. 20; lot 4ز; ت-266): the rapporteur's, signed, on a file referred to her: every document
// and brief filed until then, listed in the order. Another presentation takes the place of the one before, and ends its
// time. Then she records her receipt of the file, from which her time runs, asks for it («بناء على طلبها»), and the
// rapporteur fixes it («لمدة تحددها المحكمة»): no limit before the three (س39).
const prosecution = h(['PUBLIC_PROSECUTOR'], 'PROSECUTION');
at(5, 'case.prosecution.present', {
  statuses: PRESENTATION_STATUSES, holders: [rapporteur], when: [{ fact: 'REFERRED_TO_PROSECUTION' }], articles: [20],
  signature: true, closes: ['PROSECUTION_REVIEW'], sets: ['PRESENTED_TO_PROSECUTION'], notifies: ['PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
at(5, 'case.prosecution.receive', {
  statuses: PRESENTATION_STATUSES, holders: [prosecution], when: [{ fact: 'PRESENTED_TO_PROSECUTION' }, { notFact: 'PROSECUTION_RECEIVED' }, { notFact: 'PROSECUTION_CONCLUDED' }],
  articles: [20], awaited: true, sets: ['PROSECUTION_RECEIVED'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(5, 'case.prosecution.request-time', {
  statuses: PRESENTATION_STATUSES, holders: [prosecution], when: [{ fact: 'PROSECUTION_RECEIVED' }, { notFact: 'PROSECUTION_TIME_ASKED' }, { notFact: 'PROSECUTION_CONCLUDED' }],
  articles: [20], sets: ['PROSECUTION_TIME_ASKED', 'PROSECUTION_TIME_PENDING'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(5, 'case.prosecution.grant-time', {
  statuses: PRESENTATION_STATUSES, holders: [rapporteur], when: [{ fact: 'PROSECUTION_TIME_PENDING' }], articles: [20],
  signature: true, awaited: true, opens: ['PROSECUTION_REVIEW'], clears: ['PROSECUTION_TIME_PENDING'], notifies: ['PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
// The plea that the court has no jurisdiction over the subject matter (art. 27; lot 4ز; ت-046, ت-047, ت-316): confirmed by the
// rapporteur on the brief it was made in, its day the brief's own (س107, decision 147), or raised by him of the court's own
// motion on the day he fixes. Either opens the eight days, records the referral of art. 20, item 2, and presents the file to the
// prosecution. Once a file. A plea made in a brief is told to her alone: an opponent may not read the brief yet (س74).
const PLEA_FACTS: readonly CaseFact[] = ['REFERRED_TO_PROSECUTION', 'PRESENTED_TO_PROSECUTION', 'INCOMPETENCE_RAISED', 'INCOMPETENCE_PENDING'];
at(5, 'case.incompetence.confirm', {
  kinds: ['FIRST_INSTANCE'], statuses: preparation, holders: [rapporteur], when: [{ fact: 'BRIEF_FILED' }, { notFact: 'INCOMPETENCE_RAISED' }], articles: [20, 27],
  signature: true, opens: ['INCOMPETENCE_RULING'], closes: ['PROSECUTION_REVIEW'], sets: PLEA_FACTS, notifies: ['PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
at(5, 'case.incompetence.raise', {
  kinds: ['FIRST_INSTANCE'], statuses: PRESENTATION_STATUSES, holders: [rapporteur], when: [{ notFact: 'INCOMPETENCE_RAISED' }], articles: [20, 27],
  signature: true, reasonRequired: true, opens: ['INCOMPETENCE_RULING'], closes: ['PROSECUTION_REVIEW'], sets: PLEA_FACTS, notifies: ['PARTIES', 'PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
// The court rules «بحكم مستقل»: until the panel's judgments are built (Phase 5), the rapporteur enters its date, its operative
// part and whether the court has jurisdiction, marked. The eight days past forfeit nothing. Its appeal is Phase 6's.
at(5, 'case.incompetence.record-judgment', {
  kinds: ['FIRST_INSTANCE'], statuses: PRESENTATION_STATUSES, holders: [rapporteur], when: [{ fact: 'INCOMPETENCE_PENDING' }], articles: [27],
  signature: true, awaited: true, meets: ['INCOMPETENCE_RULING'], clears: ['INCOMPETENCE_PENDING'], notifies: ['PARTIES', 'PROSECUTION_OF_COURT'], level: 'HUMAN_DECISION',
});
// «اعتبار القضية جاهزة» (art. 106; decision 103; lot 4ج): «إذا تم تحقيق الدعوى، أو إذا انقضت آجال تقديم الردود»: the
// button is not there before one of the two. The rapporteur chooses the hearing, states a reason when a brief was not
// served (س74), signed; its notice is served to every party as a brief is. It meets the month counter (art. 104).
at(5, 'case.declare-ready', {
  statuses: ['IN_PREPARATION'], holders: [rapporteur],
  // «تم تحقيق الدعوى»: an investigation held, or the expert's report deposited (art. 124), none ongoing.
  // Nor while the expert may still be challenged, or an order naming one waits for its service (arts. 123 and 126; F4-15).
  // Nor before the court ruled on its jurisdiction, nor once it held it has none (art. 27; س113, lot 4ز).
  // Nor while a party still has time to reply, whatever was investigated: what it files in time would be set aside (PH4-R-1).
  when: [{ notFact: 'INVESTIGATION_ONGOING' }, { notFact: 'REPLY_TIME_OPEN' }, { notFact: 'CHALLENGE_WINDOW_OPEN' }, { notFact: 'INCOMPETENCE_PENDING' }, { notFact: 'COURT_INCOMPETENT' }, { anyOf: [{ fact: 'REPLIES_LAPSED' }, { fact: 'INVESTIGATION_HELD' }, { fact: 'REPORT_DEPOSITED' }] }], articles: [106],
  signature: true, awaited: true, nextStatus: 'READY', meets: ['RETURN_TO_HEARING'], level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 6: investigation, the expertise

const expertise: readonly CaseStatus[] = ['IN_EXPERTISE'];
const depositLapsed: Condition = {
  anyParty: { facts: ['DEPOSIT_DUE'], deadline: { code: 'INVESTIGATION_DEPOSIT', state: 'ELAPSED' } },
};
/** No report, or one returned to its expert and not completed yet (art. 128; lot 4و). */
const reportAwaited: Condition = { anyOf: [{ notFact: 'REPORT_DEPOSITED' }, { fact: 'REPORT_RETURNED' }] };
// «الأمر بإجراء تحقيق» (lot 4د; arts. 105, 116, 117, 119 and 123): the rapporteur's, signed, in preparation, none ongoing.
// The order is served by art. 83 (arts. 105 and 123); the party charged with the sum is served itself and through its
// counsel (art. 78; س106, decision 147). Its service opens the deposit limit against the party charged (15 days from
// its service, art. 119) and, for an expertise, the challenge limit against each party (art. 126). Who is charged with
// the sum (DEPOSIT_DUE) and who was authorized (DEPOSIT_AUTHORIZED) is read from the measure under way, never stored, and
// due from its own service only: a measure that ended, or its limit run out, leaves nothing to the next one.
at(6, 'case.investigation.order', {
  // Never over an expert who may still be challenged: another measure would bury the request (art. 126; review R4F-1).
  // Nor by a court that held it has no jurisdiction (art. 27; lot 4ز).
  statuses: ['IN_PREPARATION'], holders: [rapporteur], when: [{ notFact: 'INVESTIGATION_ONGOING' }, { notFact: 'CHALLENGE_WINDOW_OPEN' }, { notFact: 'COURT_INCOMPETENT' }],
  articles: [105, 116, 117, 119, 123], signature: true, nextStatus: 'IN_EXPERTISE', sets: ['INVESTIGATION_ONGOING'],
  opensOnService: ['INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE'], notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «إيداع مبلغ التحقيق» (art. 119): the counsel of the party charged with it, or the party itself, while its limit runs, or
// the party the rapporteur authorized; at the court's cashier, the sum of the order, once. The rapporteur is told.
const depositor: Condition = {
  clientParty: {
    anyOf: [
      { facts: ['DEPOSIT_DUE'], deadline: { code: 'INVESTIGATION_DEPOSIT', state: 'OPEN' } },
      // Before its service is known to the court: a certificate assessed late never costs the party its right (R4D-3).
      { facts: ['DEPOSIT_AWAITED'] },
      { facts: ['DEPOSIT_AUTHORIZED'] },
    ],
  },
};
at(6, 'case.investigation.deposit', {
  statuses: expertise, holders: [counsel, litigant], when: [{ notFact: 'DEPOSIT_MADE' }, depositor],
  articles: [119, 628], awaited: true, meets: ['INVESTIGATION_DEPOSIT'], notifies: ['RAPPORTEUR', 'APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «تقييد أداء بصندوق المحكمة» (lot 4و; F4-14; س109; conception, line 317: «أو نقدا أمام كتابة الضبط»): the cashier records, signed,
// what a party paid at the counter: the sum of the order, by the reference of its receipt and the day it was paid, which
// is within the limit even when recorded after it (its executor's check).
at(6, 'case.investigation.record-deposit', {
  statuses: expertise, holders: [staff('CLERK_CASHIER')],
  when: [{ notFact: 'DEPOSIT_MADE' }, { anyParty: { anyOf: [{ facts: ['DEPOSIT_DUE'] }, { facts: ['DEPOSIT_AWAITED'] }, { facts: ['DEPOSIT_AUTHORIZED'] }] } }],
  articles: [119, 628], signature: true, meets: ['INVESTIGATION_DEPOSIT'], notifies: ['RAPPORTEUR', 'APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «الإذن للطرف الآخر بالإيداع» (art. 119, para. 2): once the limit ran out with nothing deposited, signed.
at(6, 'case.investigation.authorize-other-party', {
  statuses: expertise, holders: [rapporteur],
  when: [{ notFact: 'DEPOSIT_MADE' }, { notFact: 'DEPOSIT_OTHER_AUTHORIZED' }, depositLapsed],
  articles: [119], signature: true, awaited: true, sets: ['DEPOSIT_OTHER_AUTHORIZED'], level: 'HUMAN_DECISION',
});
// «صرف النظر عن الإجراء» (art. 119, para. 3): once the limit ran out with nothing deposited, signed; the case is decided as it is.
at(6, 'case.investigation.abandon', {
  statuses: expertise, holders: [rapporteur], when: [{ notFact: 'DEPOSIT_MADE' }, depositLapsed],
  articles: [119], signature: true, nextStatus: 'IN_PREPARATION', closes: ['EXPERT_CHALLENGE'], clears: ['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'], notifies: ['APPOINTED_EXPERT'],
  level: 'HUMAN_DECISION',
});
// «التراجع عن الإجراء» (art. 118): while the measure runs and no report is deposited, signed with a reason.
at(6, 'case.investigation.withdraw', {
  statuses: expertise, holders: [rapporteur], when: [{ fact: 'INVESTIGATION_ONGOING' }, reportAwaited],
  articles: [118], signature: true, reasonRequired: true, nextStatus: 'IN_PREPARATION', closes: ['INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE', 'CHALLENGE_RULING', 'EXPERT_REPORT'], clears: ['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'],
  notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «تسجيل إنجاز الإجراء»: a site visit, an inquiry or a handwriting check carried out, its sum deposited or owed by nobody
// (MEASURE_TO_RECORD, derived), recorded by the rapporteur with its minutes, signed: «تم تحقيق الدعوى» (art. 106). An
// expertise ends with its report (lot 4هـ).
at(6, 'case.investigation.held', {
  statuses: expertise, holders: [rapporteur], when: [{ fact: 'INVESTIGATION_ONGOING' }, { fact: 'MEASURE_TO_RECORD' }],
  articles: [106, 117], signature: true, files: 'INVESTIGATION_MINUTES', nextStatus: 'IN_PREPARATION', sets: ['INVESTIGATION_HELD'],
  clears: ['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'], level: 'HUMAN_DECISION',
});
// «طلب تجريح الخبير» (art. 126; lot 4و): a party's counsel or the party itself, signed, with a ground of the article, once for
// each party, while its ten days run, the file back in preparation too (a report deposited early takes no right away:
// R4E-2); never of an expert the parties agreed on. The expert is told and suspended: his mission is closed to him.
at(6, 'case.expert.challenge', {
  statuses: [...expertise, 'IN_PREPARATION'], holders: [counsel, litigant],
  when: [
    { fact: 'EXPERT_STANDING' },
    { notFact: 'EXPERT_BY_AGREEMENT' },
    { clientParty: { notFacts: ['EXPERT_CHALLENGED'], deadline: { code: 'EXPERT_CHALLENGE', state: 'OPEN' } } },
  ],
  articles: [126], signature: true, reasonRequired: true, opens: ['CHALLENGE_RULING'], sets: ['CHALLENGE_PENDING'],
  notifies: ['RAPPORTEUR', 'PARTIES', 'APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// The ruling of the court in chambers (art. 126, last paragraph: «تبت المحكمة في غرفة المشورة»), entered by the rapporteur
// with its date and operative part, marked, as a preliminary judgment is (lot 4د). Dismissed, the expert goes on; upheld,
// he is removed: a report he deposited stands no more, and the file is in expertise until he is replaced or the measure
// withdrawn. The five days are the court's: past, they forfeit nothing.
at(6, 'case.expert.challenge.dismiss', {
  statuses: [...expertise, 'IN_PREPARATION'], holders: [rapporteur], when: [{ fact: 'CHALLENGE_PENDING' }],
  articles: [126], signature: true, awaited: true, meets: ['CHALLENGE_RULING'], notifies: ['PARTIES', 'APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.challenge.uphold', {
  statuses: [...expertise, 'IN_PREPARATION'], holders: [rapporteur], when: [{ fact: 'CHALLENGE_PENDING' }],
  articles: [126], signature: true, awaited: true, nextStatus: 'IN_EXPERTISE', closes: ['CHALLENGE_RULING', 'EXPERT_CHALLENGE', 'EXPERT_REPORT'],
  sets: ['INVESTIGATION_ONGOING', 'CHALLENGE_UPHELD'], clears: ['CHALLENGE_PENDING', 'EXPERT_STANDING'], notifies: ['PARTIES', 'APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «قبول المهمة» and «الاعتذار عن المهمة» (lot 4هـ; art. 126; س65, س75): the expert named by the order, from the notice of his
// appointment, before the sum is deposited or after it. The acceptance declares that no ground of challenge exists; the
// refusal states its reason and gives the matter back to the rapporteur.
at(6, 'case.expert.accept', {
  statuses: expertise, holders: [appointedExpert],
  when: [{ notFact: 'MISSION_ACCEPTED' }, { notFact: 'MISSION_DECLINED' }, { notFact: 'REPORT_DEPOSITED' }], articles: [126],
  signature: true, awaited: true, sets: ['MISSION_ACCEPTED'], notifies: ['RAPPORTEUR', 'COUNSEL'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.decline', {
  statuses: expertise, holders: [appointedExpert],
  when: [{ notFact: 'MISSION_ACCEPTED' }, { notFact: 'MISSION_DECLINED' }, { notFact: 'REPORT_DEPOSITED' }], articles: [125, 126],
  signature: true, reasonRequired: true, sets: ['MISSION_DECLINED'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «التنحي عن المهمة» (art. 126: «يجب على الخبير أن يثير أسباب التجريح من تلقاء نفسه، وأن يتنحى تلقائيا»; lot 4و): once he
// accepted, for a ground of the article, suspended or not.
at(6, 'case.expert.recuse', {
  statuses: expertise, holders: [appointedExpert], when: [{ fact: 'MISSION_ACCEPTED' }, reportAwaited], articles: [125, 126],
  signature: true, reasonRequired: true, closes: ['EXPERT_CHALLENGE', 'CHALLENGE_RULING', 'EXPERT_REPORT'], sets: ['EXPERT_RECUSED'], clears: ['EXPERT_STANDING'],
  notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «تبليغ المأمورية إلى الخبير» (lot 4هـ; arts. 119, 124 and 625; ت-225 and ت-228): the rapporteur's, signed, once: the
// documents opened to the expert, no other of the file, and the days of his report, which run from it. It never waits for
// the acceptance: an expert who does not answer is late, and replaced (art. 125; lot 4و).
at(6, 'case.expert.transmit-mission', {
  statuses: expertise, holders: [rapporteur], when: [{ fact: 'MISSION_READY' }, { notFact: 'MISSION_NOTIFIED' }, { notFact: 'CHALLENGE_PENDING' }],
  articles: [119, 124, 625], signature: true, awaited: true, opens: ['EXPERT_REPORT'], sets: ['MISSION_NOTIFIED'], notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «الإذن بأجل أقصر للاستدعاء» (art. 127, para. 2: «ما لم تأمر المحكمة بخلاف ذلك، متى تبين لها أن هناك حالة استعجال»; س66).
at(6, 'case.expert.authorize-short-notice', {
  statuses: expertise, holders: [rapporteur],
  when: [{ fact: 'MISSION_NOTIFIED' }, { fact: 'EXPERT_STANDING' }, { notFact: 'SHORT_NOTICE_AUTHORIZED' }, { notFact: 'REPORT_DEPOSITED' }],
  articles: [127], signature: true, reasonRequired: true, sets: ['SHORT_NOTICE_AUTHORIZED'], notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «طلب رفع الأتعاب» (art. 119, para. 4): once, with its reasons; the rapporteur decides it with the fees (lot 4و).
at(6, 'case.expert.request-fee-raise', {
  statuses: expertise, holders: [expert], when: [{ notFact: 'FEE_RAISE_REQUESTED' }, { notFact: 'REPORT_DEPOSITED' }],
  articles: [119], signature: true, reasonRequired: true, sets: ['FEE_RAISE_REQUESTED'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «استدعاء الأطراف» (art. 127): under pain of nullity, the parties and their counsel, by art. 83, for a date that leaves five
// whole days after its service (checked by the table's rule EXPERT_SUMMONS_NOTICE, never a limit that runs). Again by a
// new date while the report is not deposited: the meeting not minuted yet is superseded.
at(6, 'case.expert.summon-parties', {
  statuses: expertise, holders: [expert], when: [{ notFact: 'REPORT_DEPOSITED' }], articles: [83, 127],
  signature: true, awaited: true, awaitedWhen: [{ notFact: 'EXPERT_PARTIES_SUMMONED' }], sets: ['EXPERT_PARTIES_SUMMONED'], level: 'HUMAN_DECISION',
});
// «محضر الخبرة» (art. 127, para. 3): of a meeting that took place, every party and its counsel attending it or served in time.
at(6, 'case.expert.attendance-minutes', {
  statuses: expertise, holders: [expert], when: [{ fact: 'EXPERT_SESSION_OPEN' }, { notFact: 'REPORT_DEPOSITED' }],
  articles: [127], signature: true, files: 'EXPERT_MINUTES', sets: ['ATTENDANCE_MINUTES_FILED'], level: 'HUMAN_DECISION',
});
// «طلب تمديد الأجل» (study, «واجهة الخبير»; lot 4و), once; the rapporteur extends the limit he fixed (art. 124), asked or
// not, to a later day, or refuses the request.
at(6, 'case.expert.request-extension', {
  statuses: expertise, holders: [expert], when: [{ notFact: 'EXTENSION_ASKED' }, reportAwaited], articles: [124],
  signature: true, reasonRequired: true, sets: ['EXTENSION_ASKED', 'EXTENSION_PENDING'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.extend-deadline', {
  statuses: expertise, holders: [rapporteur], when: [{ fact: 'MISSION_NOTIFIED' }, { fact: 'EXPERT_STANDING' }, reportAwaited], articles: [124],
  signature: true, reasonRequired: true, awaited: true, awaitedWhen: [{ fact: 'EXTENSION_PENDING' }], closes: ['EXPERT_REPORT'], opens: ['EXPERT_REPORT'],
  clears: ['EXTENSION_PENDING', 'EXPERT_LATE'], notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.refuse-extension', {
  statuses: expertise, holders: [rapporteur], when: [{ fact: 'EXTENSION_PENDING' }, { fact: 'EXPERT_STANDING' }], articles: [124],
  signature: true, reasonRequired: true, clears: ['EXTENSION_PENDING'], notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// «إيداع التقرير» (arts. 124, 127 and 631): with the minutes, once; the case is investigated (art. 106) and the file back
// in preparation. Its deposit is served on the parties, who take a copy of it.
at(6, 'case.expert.deposit-report', {
  statuses: expertise, holders: [expert], when: [{ fact: 'ATTENDANCE_MINUTES_FILED' }, { notFact: 'REPORT_DEPOSITED' }],
  articles: [124, 127, 628, 631], signature: true, awaited: true, nextStatus: 'IN_PREPARATION', sets: ['INVESTIGATION_HELD', 'REPORT_DEPOSITED'],
  clears: ['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'], meets: ['EXPERT_REPORT'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «إرجاع التقرير إلى الخبير» (art. 128; lot 4و): what it lacks, and the days to complete it, «دون مصاريف». The file is in
// expertise again, its case investigated no more until «تدارك النقص».
at(6, 'case.expert.return-report', {
  statuses: ['IN_PREPARATION'], holders: [rapporteur],
  when: [{ fact: 'REPORT_DEPOSITED' }, { notFact: 'REPORT_RETURNED' }, { fact: 'EXPERT_STANDING' }, { notFact: 'CHALLENGE_PENDING' }],
  articles: [128], signature: true, reasonRequired: true, nextStatus: 'IN_EXPERTISE', opens: ['EXPERT_REPORT'], sets: ['INVESTIGATION_ONGOING', 'REPORT_RETURNED'],
  notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.supplement', {
  statuses: expertise, holders: [expert], when: [{ fact: 'REPORT_RETURNED' }], articles: [124, 128, 631],
  signature: true, awaited: true, nextStatus: 'IN_PREPARATION', sets: ['INVESTIGATION_HELD'], clears: ['INVESTIGATION_ONGOING', 'REPORT_RETURNED', 'DEPOSIT_OTHER_AUTHORIZED'],
  meets: ['EXPERT_REPORT'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «استبدال الخبير» (art. 125; lot 4و): of an expertise under way, whose expert is gone (declined, withdrew, removed), is late, or
// cannot do it, by the rapporteur, «دون استدعاء الأطراف»: they are served with the new appointment (art. 123), which opens
// their time to challenge him; the sum deposited stays, or its limit runs on.
at(6, 'case.expert.replace', {
  statuses: expertise, holders: [rapporteur],
  when: [{ fact: 'INVESTIGATION_ONGOING' }, reportAwaited, { anyOf: [{ fact: 'EXPERT_STANDING' }, { fact: 'MISSION_DECLINED' }, { fact: 'EXPERT_RECUSED' }, { fact: 'CHALLENGE_UPHELD' }] }],
  articles: [123, 125], signature: true, reasonRequired: true, awaited: true,
  awaitedWhen: [{ anyOf: [{ fact: 'MISSION_DECLINED' }, { fact: 'EXPERT_RECUSED' }, { fact: 'CHALLENGE_UPHELD' }, { fact: 'EXPERT_LATE' }] }],
  closes: ['EXPERT_CHALLENGE', 'CHALLENGE_RULING', 'EXPERT_REPORT'], opensOnService: ['INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE'], sets: ['EXPERT_STANDING'],
  notifies: ['APPOINTED_EXPERT'], level: 'HUMAN_DECISION',
});
// A service of the measure that failed (art. 86, to which art. 127 leads by art. 83; F4-16, س110; lot 4و): the order served again,
// at the address the look-up found; then, nothing else left to try, the service established exhausted, signed. It holds
// the expertise back no more; the counsel of the party is still served.
const measureServiceFailed: Condition = { anyParty: { facts: ['MEASURE_SERVICE_FAILED', 'ADDRESS_LOOKED_UP'], notFacts: ['MEASURE_EXHAUSTED', 'SERVICE_EXHAUSTED'] } };
at(6, 'case.investigation.serve-again', {
  statuses: [...expertise, 'IN_PREPARATION'], holders: [rapporteur], when: [measureServiceFailed], articles: [83, 86, 123], level: 'HUMAN_DECISION',
  opensOnService: ['INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE'],
});
at(6, 'case.expert.service-exhausted', {
  statuses: [...expertise, 'IN_PREPARATION'], holders: [rapporteur], when: [measureServiceFailed], articles: [86, 127],
  signature: true, reasonRequired: true, awaited: true, notifies: ['COUNSEL'], level: 'HUMAN_DECISION',
});
// The fees (lot 4و; arts. 119, 120 and 195 to 197), of whichever measure of the file they are: a later measure, or the case
// declared ready, leaves them to be fixed, objected to and paid.
const feeStatuses: readonly CaseStatus[] = between('IN_PREPARATION', 'JUDGMENT_ISSUED');
// «البت في طلب رفع الأتعاب» (art. 119, last paragraph): granted up to what was asked, or refused.
at(6, 'case.expert.decide-fee-raise', {
  statuses: feeStatuses, holders: [rapporteur], when: [{ fact: 'FEE_RAISE_PENDING' }], articles: [119],
  signature: true, reasonRequired: true, awaited: true, notifies: ['FILING_EXPERT'], level: 'HUMAN_DECISION',
});
// «بيان الأتعاب» (study, «واجهة الخبير»): what he claims and for what, once; no payment is recorded by it (art. 120).
at(6, 'case.expert.fee-statement', {
  statuses: feeStatuses, holders: [filingExpert], when: [{ fact: 'FEE_STATEMENT_DUE' }],
  articles: [119, 120], signature: true, sets: ['FEE_STATEMENT_FILED'], notifies: ['RAPPORTEUR'], level: 'HUMAN_DECISION',
});
// «أمر تقدير الأتعاب» (arts. 195 and 196): once a report stands, returned to nobody. Served by art. 83 to each party, whose
// ten days to object run from it (art. 197), and to the expert in his professional account at once.
at(6, 'case.expert.fix-fees', {
  statuses: feeStatuses, holders: [rapporteur], when: [{ fact: 'FEES_TO_FIX' }], articles: [195, 196, 197],
  signature: true, reasonRequired: true, awaited: true, opensOnService: ['FEE_OBJECTION'], sets: ['FEES_ORDERED'], notifies: ['FILING_EXPERT'], level: 'HUMAN_DECISION',
});
// «الاعتراض على أمر تقدير الأتعاب» (art. 197): each party within its own ten days, the expert within his; decided by the
// president of the court, who fixes them anew or leaves them.
at(6, 'case.expert.object-fees', {
  statuses: feeStatuses, holders: [counsel, litigant], when: [{ fact: 'FEES_ORDERED' }, { clientParty: { deadline: { code: 'FEE_OBJECTION', state: 'OPEN' } } }], articles: [197],
  signature: true, reasonRequired: true, sets: ['FEE_OBJECTION_PENDING'], notifies: ['COURT_PRESIDENT', 'RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.object-own-fees', {
  statuses: feeStatuses, holders: [filingExpert], when: [{ fact: 'FEES_ORDERED' }, { deadline: 'FEE_OBJECTION', state: 'OPEN' }], articles: [197],
  signature: true, reasonRequired: true, sets: ['FEE_OBJECTION_PENDING'], notifies: ['COURT_PRESIDENT', 'RAPPORTEUR'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.rule-fee-objection', {
  statuses: feeStatuses, holders: [president], when: [{ fact: 'FEE_OBJECTION_PENDING' }], articles: [197],
  signature: true, reasonRequired: true, awaited: true, notifies: ['RAPPORTEUR', 'PARTIES', 'FILING_EXPERT'], level: 'HUMAN_DECISION',
});
// «الإذن بصرف الأتعاب» (art. 120: «تحت مراقبة القاضي المقرر»; ت-224): once no objection may come or waits; then «صرف أتعاب الخبير»
// by the cashier, signed, once, from what the court holds for the measure.
at(6, 'case.expert.authorize-payment', {
  statuses: feeStatuses, holders: [rapporteur], when: [{ fact: 'FEES_SETTLED' }], articles: [120],
  signature: true, awaited: true, sets: ['FEES_PAYABLE'], notifies: ['CASHIER', 'FILING_EXPERT'], level: 'HUMAN_DECISION',
});
at(6, 'case.expert.pay-fees', {
  statuses: feeStatuses, holders: [staff('CLERK_CASHIER')], when: [{ fact: 'FEES_PAYABLE' }], articles: [120],
  signature: true, awaited: true, sets: ['FEES_PAID'], notifies: ['RAPPORTEUR', 'FILING_EXPERT'], level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 7: the hearing

at(7, 'case.hearing.request-remote', {
  statuses: ['READY'], holders: [counsel], when: [{ fact: 'HEARING_UPCOMING' }, { clientParty: { notFacts: ['REMOTE_REQUESTED'] } }],
  articles: [90], signature: true, level: 'HUMAN_DECISION',
});
// What is decided in a hearing (lot 5ب; decision 163): the clerk of its composition marks who attended (arts. 90 and 91), version
// after version until the decision; then its president takes one decision on each file, signed with his code in the name of the
// court (س131), never before the hearing was opened nor after it was closed. What the parties must have had before a case is
// reserved (arts. 6, 20 and 88) and that its rapporteur sits (art. 110) is hearing-decisions.ts's, asked by the executor.
const sitting: readonly CaseStatus[] = between('RAPPORTEUR_ASSIGNED', 'READY');
const decidable: readonly Condition[] = [{ fact: 'HEARING_IN_SESSION' }, { fact: 'ATTENDANCE_RECORDED' }];
at(7, 'case.hearing.attendance', {
  statuses: sitting, holders: [hearingClerk], when: [{ fact: 'HEARING_IN_SESSION' }], articles: [90, 91],
  awaited: true, awaitedWhen: [{ notFact: 'ATTENDANCE_RECORDED' }], sets: ['ATTENDANCE_RECORDED'], level: 'HUMAN_DECISION',
});
// «تأخير» (arts. 88, 90, 100 and 104): a file whose hearing came before it was ready is adjourned as it is (س142). Who attended is told
// orally; who did not is summoned by the act itself, and the time to appear still running of who is summoned again ends.
at(7, 'case.hearing.adjourn', {
  statuses: sitting, holders: [presiding], when: decidable, articles: [90, 100, 104], signature: true, awaited: true,
  clearsParty: SERVICE_ANEW, closes: APPEARANCE, opensOnService: APPEARANCE, notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
// «إرجاع إلى القاضي المقرر» (art. 104, paras. 2 and 3; ت-182): the month runs anew from the return.
at(7, 'case.hearing.return-to-rapporteur', {
  statuses: ['IN_PREPARATION', 'READY'], holders: [presiding], when: decidable, articles: [104], signature: true, reasonRequired: true, awaited: true,
  nextStatus: 'IN_PREPARATION', closes: ['RETURN_TO_HEARING'], opens: ['RETURN_TO_HEARING'], notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
at(7, 'case.hearing.reserve', {
  // Never with a plea of incompetence undecided, nor once the court held it has no jurisdiction (art. 27; review R4G-6).
  statuses: ['READY'], holders: [presiding], when: [...decidable, { notFact: 'INCOMPETENCE_PENDING' }, { notFact: 'COURT_INCOMPETENT' }], articles: [108], signature: true, awaited: true,
  nextStatus: 'IN_DELIBERATION', notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
// «إعادة إلى المناقشة» (art. 106, para. 4): by a reasoned decision, on one of its two grounds; in the hearing, or once reserved, by the
// president of the composition that reserved it, until the judgment is pronounced.
at(7, 'case.hearing.reopen', {
  statuses: ['READY', 'IN_DELIBERATION'], holders: [presiding],
  when: [{ notFact: 'JUDGMENT_PRONOUNCED' }, ...decidable.map((c): Condition => ({ anyOf: [{ inStatus: ['IN_DELIBERATION'] }, c] }))],
  articles: [106], signature: true, reasonRequired: true, nextStatus: 'IN_PREPARATION', notifies: ['RAPPORTEUR', 'PARTIES'], level: 'HUMAN_DECISION',
});
// «محضر الجلسة» (arts. 91, 112 and 189; lot 5ج; decision 164): of the file in each of its hearings. The clerk of the composition writes
// it from the presences on and signs it once the file was decided on; then its president signs the same text, or gives it back with
// what he remarks. Signed by both, it changes no more: an annex by the same two corrects it. Which hearing it is, whose turn, and that
// they sat in it is hearing-minutes.ts's (minutesDuties), whatever became of the file since; the executor asks the one named again.
const minuted: readonly CaseStatus[] = between('RAPPORTEUR_ASSIGNED', 'CLOSED');
const minutesClerk = (duty: Relation) => h(['CLERK_HEARING'], 'COURT_STAFF', duty);
const minutesPresident = h(HEARING_PRESIDENTS, 'MINUTES_SIGNER');
at(7, 'case.minutes.record', {
  statuses: minuted, holders: [minutesClerk('MINUTES_WRITER')], articles: [8, 91, 189],
  awaited: true, awaitedWhen: [{ minutesToBegin: true }], level: 'HUMAN_DECISION',
});
at(7, 'case.minutes.sign', {
  statuses: minuted, holders: [minutesClerk('MINUTES_CLERK_SIGNER'), minutesPresident], articles: [91, 112], signature: true, awaited: true, level: 'HUMAN_DECISION',
});
// He writes what he remarks, which its executor asks: it is no signed order.
at(7, 'case.minutes.return', {
  statuses: minuted, holders: [minutesPresident], articles: [91], level: 'HUMAN_DECISION',
});
at(7, 'case.minutes.correct', {
  statuses: minuted, holders: [minutesClerk('MINUTES_CORRECTOR')], articles: [91], signature: true, level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 8: deliberation and judgment

at(8, 'case.deliberation.open', {
  statuses: ['IN_DELIBERATION'], holders: [h(['PANEL_PRESIDENT', 'PANEL_MEMBER'], 'PANEL'), rapporteur], articles: [108],
  changesState: false, level: 'HUMAN_DECISION',
});
at(8, 'case.judgment.draft', {
  statuses: ['IN_DELIBERATION'], holders: [rapporteur],
  when: [{ notFact: 'SIGNATURE_CIRCLE_OPEN' }, { notFact: 'SIGNATURES_COMPLETE' }], articles: [109], awaited: true, level: 'HUMAN_DECISION',
});
at(8, 'case.judgment.sign', {
  statuses: ['IN_DELIBERATION'],
  holders: [
    h(['PANEL_PRESIDENT'], 'PANEL', 'NEXT_SIGNER'),
    h(JUDGES, 'RAPPORTEUR', 'NEXT_SIGNER'),
    h(['CLERK_HEARING'], 'COURT_STAFF', 'NEXT_SIGNER'),
  ],
  when: [{ fact: 'SIGNATURE_CIRCLE_OPEN' }], articles: [110, 632], signature: true, awaited: true, level: 'HUMAN_DECISION',
});
at(8, 'case.judgment.sign-substitute', {
  statuses: ['IN_DELIBERATION'], holders: [president], when: [{ fact: 'SINGLE_JUDGE' }, { fact: 'SIGNER_IMPEDED' }],
  articles: [110], signature: true, awaited: true, level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 9: pronouncement, service and copies

const afterJudgment = between('JUDGMENT_ISSUED', 'CLOSED');
at(9, 'case.judgment.pronounce', {
  statuses: ['IN_DELIBERATION'], holders: [panelPresident], when: [{ fact: 'SIGNATURES_COMPLETE' }, { fact: 'PRONOUNCEMENT_DAY' }],
  articles: [108, 109, 112], awaited: true, nextStatus: 'JUDGMENT_ISSUED', level: 'HUMAN_DECISION',
});
at(9, 'case.judgment.serve-in-hearing', {
  statuses: ['JUDGMENT_ISSUED'], holders: [staff('CLERK_HEARING')],
  when: [{ anyParty: { facts: ['ATTENDED_PRONOUNCEMENT'], notFacts: ['JUDGMENT_SERVED'] } }], articles: [111], awaited: true,
  opens: ['APPEAL'], level: 'HUMAN_DECISION',
});
at(9, 'case.judgment.accept-account-service', {
  statuses: ['JUDGMENT_ISSUED'], holders: [counsel], when: [{ fact: 'JUDGMENT_PRONOUNCED' }, { notFact: 'ACCOUNT_SERVICE_ANSWERED' }],
  articles: [633], level: 'HUMAN_DECISION',
});
at(9, 'case.judgment.request-service', {
  statuses: ['JUDGMENT_ISSUED', 'UNDER_APPEAL'], holders: [counsel],
  when: [{ fact: 'JUDGMENT_PRONOUNCED' }, { anyParty: { notFacts: ['JUDGMENT_SERVED'] } }], articles: [115, 634], level: 'HUMAN_DECISION',
});
at(9, 'case.copy.request', {
  statuses: afterJudgment, holders: [counsel, litigant], when: [{ fact: 'JUDGMENT_PRONOUNCED' }], articles: [114, 637], level: 'HUMAN_DECISION',
});
at(9, 'case.copy.deliver', {
  statuses: afterJudgment, holders: [staff('CLERK_COPIES_ENFORCEMENT')], when: [{ fact: 'COPY_REQUEST_PENDING' }],
  articles: [114, 637], level: 'SCRIPT', awaited: true,
});
at(9, 'case.copy.third-party.deliver', {
  statuses: afterJudgment, holders: [staff('CHIEF_CLERK')], when: [{ fact: 'THIRD_PARTY_COPY_PENDING' }], articles: [114], awaited: true, level: 'HUMAN_DECISION',
});
at(9, 'case.copy.third-party.refuse', {
  statuses: afterJudgment, holders: [staff('CHIEF_CLERK')], when: [{ fact: 'THIRD_PARTY_COPY_PENDING' }], articles: [114], awaited: true, level: 'HUMAN_DECISION',
});
at(9, 'case.copy.third-party.rule', {
  statuses: afterJudgment, holders: [president], when: [{ fact: 'THIRD_PARTY_COPY_REFUSED' }], articles: [114], awaited: true, level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 10: appeal and cassation

at(10, 'case.appeal.file', {
  kinds: ['FIRST_INSTANCE'], statuses: ['JUDGMENT_ISSUED'], holders: [counsel],
  when: [{ fact: 'JUDGMENT_PRONOUNCED' }, { clientParty: { notFacts: ['APPEALED'], deadline: { code: 'APPEAL', state: 'NOT_ELAPSED' } } }],
  articles: [204, 214, 216], signature: true, nextStatus: 'UNDER_APPEAL', opens: ['APPEAL_TRANSMISSION'], level: 'HUMAN_DECISION',
});
at(10, 'case.appeal.order-service', {
  kinds: ['APPEAL'], statuses: ['RAPPORTEUR_ASSIGNED'], holders: [h(['COUNSELLOR_RAPPORTEUR'], 'RAPPORTEUR')],
  when: [{ fact: 'HEARING_SET' }], articles: [352, 353], signature: true, awaited: true, nextStatus: 'IN_NOTIFICATION', level: 'HUMAN_DECISION',
});
at(10, 'case.appeal.counsellor-report', {
  kinds: ['APPEAL'], statuses: ['READY'], holders: [h(['COUNSELLOR_RAPPORTEUR'], 'RAPPORTEUR')],
  when: [{ fact: 'INVESTIGATION_HELD' }, { notFact: 'COUNSELLOR_REPORT_FILED' }], articles: [364], signature: true, awaited: true, level: 'HUMAN_DECISION',
});
at(10, 'case.cassation.file', {
  kinds: ['APPEAL'], statuses: ['JUDGMENT_ISSUED'], holders: [h(['LAWYER'], 'COUNSEL', 'CASSATION_ACCREDITED')],
  when: [{ fact: 'JUDGMENT_PRONOUNCED' }, { clientParty: { notFacts: ['APPEALED'], deadline: { code: 'CASSATION', state: 'OPEN' } } }],
  articles: [376, 378, 380], signature: true, nextStatus: 'UNDER_APPEAL', level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Station 11: enforcement

const enforceable: Condition = { anyOf: [{ fact: 'DECISION_FINAL' }, { fact: 'PROVISIONAL_ENFORCEMENT' }] };
at(11, 'case.executory-copy.request', {
  statuses: ['JUDGMENT_ISSUED', 'UNDER_APPEAL'], holders: [counsel],
  when: [
    enforceable,
    { notFact: 'EXECUTORY_COPY_REQUESTED' },
    { deadline: 'ENFORCEABILITY', state: 'NOT_ELAPSED' },
    { clientParty: { facts: ['JUDGMENT_CREDITOR'], notFacts: ['HOLDS_EXECUTORY_COPY'] } },
  ],
  articles: [449], level: 'HUMAN_DECISION',
});
at(11, 'case.executory-copy.issue', {
  statuses: ['JUDGMENT_ISSUED', 'UNDER_APPEAL'], holders: [staff('CLERK_COPIES_ENFORCEMENT')], when: [{ fact: 'EXECUTORY_COPY_REQUESTED' }],
  articles: [449, 457], signature: true, awaited: true, level: 'HUMAN_DECISION',
});
at(11, 'case.executory-copy.second', {
  statuses: afterJudgment, holders: [president], when: [{ fact: 'SECOND_EXECUTORY_COPY_REQUESTED' }], articles: [463], awaited: true, level: 'HUMAN_DECISION',
});
at(11, 'case.enforcement.request', {
  statuses: ['JUDGMENT_ISSUED', 'UNDER_APPEAL'], holders: [counsel],
  when: [
    enforceable,
    { notFact: 'ENFORCEMENT_SUSPENDED' },
    { notFact: 'ENFORCEMENT_REQUESTED' },
    { clientParty: { facts: ['HOLDS_EXECUTORY_COPY'] } },
  ],
  articles: [480, 481], signature: true, level: 'HUMAN_DECISION',
});

const enforcing: readonly CaseStatus[] = ['IN_ENFORCEMENT'];
const creditorCounsel: Condition = { clientParty: { sides: ['ENFORCEMENT_CREDITOR'] } };
const enforcementAction = (code: string, definition: Omit<Definition, 'kinds' | 'statuses'> & { statuses?: readonly CaseStatus[] }) =>
  at(11, code, { kinds: ENFORCEMENT, statuses: enforcing, ...definition });

enforcementAction('case.enforcement.order-demand', {
  statuses: ['REGISTERED'], holders: [enforcementJudge], when: [{ notFact: 'DEMAND_ORDERED' }], articles: [476, 485, 486],
  signature: true, awaited: true, nextStatus: 'IN_ENFORCEMENT', opens: ['ENFORCEMENT_DEMAND'], level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.authorize-asset-search', {
  holders: [enforcementJudge], when: [{ notFact: 'DEBT_SATISFIED' }], articles: [467], signature: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.offer-settlement', {
  holders: [enforcementJudge], when: [{ fact: 'DEBTOR_REQUESTED_DELAY' }, { notFact: 'SETTLEMENT_OFFERED' }], articles: [486, 488],
  awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.accept-settlement', {
  holders: [counsel], when: [creditorCounsel, { fact: 'SETTLEMENT_OFFERED' }, { notFact: 'SETTLEMENT_ACCEPTED' }, { notFact: 'SETTLEMENT_REJECTED' }],
  articles: [488], awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.reject-settlement', {
  holders: [counsel], when: [creditorCounsel, { fact: 'SETTLEMENT_OFFERED' }, { notFact: 'SETTLEMENT_ACCEPTED' }, { notFact: 'SETTLEMENT_REJECTED' }],
  articles: [488], awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.approve-settlement', {
  holders: [enforcementJudge], when: [{ fact: 'SETTLEMENT_ACCEPTED' }, { notFact: 'SETTLEMENT_APPROVED' }], articles: [488],
  signature: true, awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.authorize-entry', {
  holders: [enforcementJudge], when: [{ notFact: 'DEBT_SATISFIED' }], articles: [485], signature: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.refer-to-judge', { holders: [counsel], when: [creditorCounsel], articles: [476], level: 'HUMAN_DECISION', });
enforcementAction('case.enforcement.garnishment-notice', {
  holders: [staff('CLERK_COPIES_ENFORCEMENT')], when: [{ fact: 'GARNISHMENT_MADE' }, { notFact: 'GARNISHMENT_NOTIFIED' }],
  articles: [578], level: 'SCRIPT', awaited: true, opens: ['GARNISHEE_DECLARATION'],
});
enforcementAction('case.enforcement.garnishee-declaration', {
  holders: [bank], when: [{ fact: 'GARNISHMENT_NOTIFIED' }, { notFact: 'GARNISHEE_DECLARED' }], articles: [576, 579], awaited: true,
  opens: ['GARNISHMENT_DISPUTE'], level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.dispute-garnishment', {
  holders: [counsel],
  when: [
    { clientParty: { sides: ['ENFORCEMENT_DEBTOR'] } },
    { fact: 'GARNISHEE_DECLARED' },
    { notFact: 'GARNISHMENT_DISPUTED' },
    { deadline: 'GARNISHMENT_DISPUTE', state: 'OPEN' },
  ],
  articles: [580], level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.rule-dispute', {
  holders: [enforcementJudge], when: [{ fact: 'GARNISHMENT_DISPUTED' }, { notFact: 'DISPUTE_RULED' }], articles: [580],
  signature: true, awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.deliver-funds', {
  holders: [bank],
  when: [
    { fact: 'GARNISHEE_DECLARED' },
    { notFact: 'FUNDS_DELIVERED' },
    {
      anyOf: [
        { fact: 'DISPUTE_RULED' },
        { anyOf: [{ deadline: 'GARNISHMENT_DISPUTE', state: 'ELAPSED' }] },
      ],
    },
    { anyOf: [{ notFact: 'GARNISHMENT_DISPUTED' }, { fact: 'DISPUTE_RULED' }] },
  ],
  articles: [580], awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.rule-difficulty', {
  holders: [enforcementJudge], when: [{ fact: 'DIFFICULTY_RAISED' }, { notFact: 'DIFFICULTY_RULED' }], articles: [492],
  signature: true, awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.provisional-difficulty', {
  holders: [president], when: [{ fact: 'PROVISIONAL_DIFFICULTY_FILED' }], articles: [491], signature: true, awaited: true, level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.transfer-funds', {
  holders: [staff('CLERK_CASHIER')], when: [{ fact: 'FUNDS_IN_TREASURY' }, { notFact: 'FUNDS_TRANSFERRED' }], articles: [593],
  level: 'SCRIPT', awaited: true, opens: [],
});
enforcementAction('case.enforcement.close', {
  holders: [enforcementJudge], when: [{ fact: 'DEBT_SATISFIED' }], articles: [476, 634], signature: true, awaited: true,
  nextStatus: 'CLOSED', level: 'HUMAN_DECISION',
});
enforcementAction('case.enforcement.confirm-release', {
  statuses: ['CLOSED'], holders: [bank], when: [{ fact: 'RELEASE_ORDERED' }, { notFact: 'RELEASE_CONFIRMED' }], articles: [580],
  awaited: true, level: 'HUMAN_DECISION',
});

// The bailiff's enforcement envelope (station 11).
// Each call states its level (decision 95): the helper passes it on, and gives none of its own.
const enforcementEnvelope = (code: string, level: ProcedureAction['level'], articles: number[], extra: readonly EnvelopeCondition[] = []) =>
  at(11, code, {
    resource: 'envelope', statuses: [], holders: [bailiff],
    envelopeWhen: [{ purpose: 'ENFORCEMENT' }, { envelopeStatus: 'IN_PROGRESS' }, ...extra], articles, awaited: true, level,
  });
for (const outcome of ['complied', 'asked-delay', 'refused', 'unable'] as const) {
  enforcementEnvelope(`envelope.demand.${outcome}`, 'HUMAN_DECISION', [486], [{ notEnvelopeFact: 'DEMAND_RECORDED' }]);
}
enforcementEnvelope('envelope.collect', 'HUMAN_DECISION', [487]);
enforcementEnvelope('envelope.executory-seizure', 'HUMAN_DECISION', [489], [
  { envelopeFact: 'DEBTOR_REFUSED' },
  { envelopeDeadline: 'EXECUTORY_SEIZURE', state: 'OPEN' },
]);
enforcementEnvelope('envelope.garnishment', 'HUMAN_DECISION', [575, 576], [{ envelopeFact: 'DEBTOR_REFUSED' }]);
enforcementEnvelope('envelope.raise-difficulty', 'HUMAN_DECISION', [492]);

// ---------------------------------------------------------------------------
// The litigant (interface book, «واجهة المتقاضي»)

at(0, 'case.litigant.documents', {
  kinds: ['FIRST_INSTANCE', 'APPEAL', 'ENFORCEMENT'], statuses: between('REGISTERED', 'CLOSED'), holders: [litigant],
  articles: [627], changesState: false, level: 'SCRIPT',
});
at(0, 'case.litigant.pay', {
  kinds: ['FIRST_INSTANCE', 'APPEAL', 'ENFORCEMENT'], statuses: between('REGISTERED', 'CLOSED'), holders: [litigant],
  when: [{ clientParty: { facts: ['PAYMENT_DUE'] } }], articles: [628], awaited: true, level: 'HUMAN_DECISION',
});

// ---------------------------------------------------------------------------
// Actions outside a file: built with their screens (filing, Phase 2; the
// litigant's account, Phase 3). Declared here so that the table is complete.

// The litigant files for himself without a lawyer (decision 120): «موقعا من قبل المدعي» (art. 76).
at(1, 'filing.new', { resource: 'new-filing', statuses: [], holders: [h(['LAWYER', 'LITIGANT'])], articles: [76, 77, 628], signature: true, level: 'HUMAN_DECISION', });
at(1, 'filing.paper', { resource: 'new-filing', statuses: [], holders: [h(['CLERK_REGISTRATION'])], articles: [76, 631], level: 'HUMAN_DECISION', });
// The confirmation code that verifies the account's e-mail and phone (conception, line 399; lot 7).
at(0, 'litigant.verify-contact', { resource: 'own-contact', statuses: [], holders: [h(['LITIGANT'])], articles: [627], level: 'SCRIPT', });
at(0, 'litigant.accept-e-service', { resource: 'own-contact', statuses: [], holders: [h(['LITIGANT'])], articles: [627], level: 'HUMAN_DECISION', });
at(0, 'litigant.change-contact', { resource: 'own-contact', statuses: [], holders: [h(['LITIGANT'])], articles: [627], level: 'HUMAN_DECISION', });

export const PROCEDURE_ACTIONS: readonly ProcedureAction[] = table.map(([code, station, d]) => ({
  code,
  station,
  resource: d.resource ?? 'case',
  kinds: d.kinds ?? (d.resource === 'envelope' ? [] : ALL_COURT),
  statuses: d.statuses,
  holders: d.holders,
  when: d.when ?? [],
  envelopeWhen: d.envelopeWhen ?? [],
  level: d.level,
  articles: d.articles,
  articlesFor: d.articlesFor ?? {},
  signature: d.signature ?? false,
  reasonRequired: d.reasonRequired ?? false,
  awaited: d.awaited ?? false,
  awaitedWhen: d.awaitedWhen ?? [],
  changesState: d.changesState ?? true,
  nextStatus: d.nextStatus ?? null,
  opens: d.opens ?? [],
  opensOnService: d.opensOnService ?? [],
  sets: d.sets ?? [],
  setsParty: d.setsParty ?? [],
  clearsParty: d.clearsParty ?? [],
  clears: d.clears ?? [],
  meets: d.meets ?? [],
  closes: d.closes ?? [],
  notifies: d.notifies ?? [],
  files: d.files ?? null,
  envelopeNext: d.envelopeNext ?? null,
  setsEnvelope: d.setsEnvelope ?? [],
  releasesAgent: d.releasesAgent ?? false,
}));

/**
 * Whether an act the subject may do awaits him («ينتظر إجراء مني») on the resource as it stands:
 * an awaited act, under its further conditions on the file, and on him (reviews R3 and R5C-4).
 */
export function awaitsHolder(action: ProcedureAction, resource: Resource, now: Date, subject: Subject): boolean {
  if (!action.awaited) return false;
  if (action.awaitedWhen.length === 0) return true;
  if (resource.kind !== 'case' || subject.kind !== 'user') return false;
  return action.awaitedWhen.every((c) => conditionHolds(c, subject, resource.snapshot, now));
}

// ---------------------------------------------------------------------------
// The automatic transitions (IR-48, IR-51): no button, no holder. Each follows
// the acts it names and is applied by the single applier, in the same
// transaction, when its condition holds on the file as the act left it.

export interface AutomaticTransition {
  readonly code: string;
  readonly station: number;
  readonly level: 'SCRIPT';
  readonly statuses: readonly CaseStatus[];
  /** the acts after which it is looked at */
  readonly after: readonly string[];
  readonly when: readonly Condition[];
  readonly articles: readonly number[];
  readonly nextStatus: CaseStatus | null;
  readonly sets: readonly CaseFact[];
  readonly setsParty: readonly PartyFact[];
  readonly clears: readonly CaseFact[];
  readonly opens: readonly DeadlineCode[];
  readonly meets: readonly DeadlineCode[];
  readonly closes: readonly DeadlineCode[];
  readonly notifies: readonly NotifyTarget[];
  readonly files: FiledDocumentType | null;
  /** what it records outside the file, verified by the applier after it */
  readonly records: readonly AutomaticRecord[];
}

const automatic = (
  code: string,
  station: number,
  definition: Pick<AutomaticTransition, 'statuses' | 'after' | 'articles'> & Partial<Omit<AutomaticTransition, 'code' | 'station' | 'level'>>,
): AutomaticTransition => ({
  code,
  station,
  level: 'SCRIPT',
  when: [],
  nextStatus: null,
  sets: [],
  setsParty: [],
  clears: [],
  opens: [],
  meets: [],
  closes: [],
  notifies: [],
  files: null,
  records: [],
  ...definition,
});

/** Who must be summoned for the file to leave notification: the defendants and guarantors. */
const SUMMONED_SIDES = ['DEFENDANT', 'GUARANTOR'] as const;

export const AUTOMATIC_TRANSITIONS: readonly AutomaticTransition[] = [
  // Service is established once every defendant and guarantor is served, deemed served (the tenth
  // day after a refusal, art. 85; the summons to the address looked up, art. 86, para. 2), or his
  // service was established exhausted (art. 86, para. 4).
  automatic('auto.service.complete', 4, {
    statuses: ['IN_NOTIFICATION'],
    after: ['case.certificate.assess.served', 'case.service.exhausted', 'case.envelopes.dispatch', 'auto.service.deemed'],
    when: [{ everyParty: { sides: SUMMONED_SIDES, anyOf: [{ facts: ['SERVED'] }, { facts: ['DEEMED_SERVED'] }, { facts: ['SERVICE_EXHAUSTED'] }] } }],
    articles: [85, 86, 101],
    nextStatus: 'IN_PREPARATION',
  }),
  // «يعتبر الاستدعاء مسلما تسليما صحيحا ومنتجا لآثاره القانونية، في اليوم العاشر الموالي لتاريخ الرفض» (art. 85; lot 6ج):
  // on the tenth day after a refusal the rapporteur drew, the worker deems the party of the summons served, meets the
  // limit of the tenth day, and opens what the service of the envelope opens, from that day. No act precedes it: the
  // worker applies it when the day comes (cases/deemed.ts), and the transitions after it follow.
  automatic('auto.service.deemed', 4, {
    statuses: between('RAPPORTEUR_ASSIGNED', 'UNDER_APPEAL'),
    after: [],
    articles: [85],
    setsParty: ['DEEMED_SERVED'],
    meets: ['DEEMED_SERVICE_AFTER_REFUSAL'],
  }),
  // «يهيأ جدول كل جلسة، ويبلغ إلى النيابة العامة» (art. 90): each time a hearing is set, a new version
  // of the roll of each hearing the act changed, told to the prosecution of the court (decision 61:
  // information, not legal service). The roll is the hearing's, not a document of the file (lot 4هـ).
  automatic('auto.hearing.roll', 4, {
    statuses: between('RAPPORTEUR_ASSIGNED', 'IN_DELIBERATION'),
    after: ['case.hearing.set', 'case.declare-ready', 'case.hearing.adjourn', 'case.hearing.reserve', 'case.hearing.reopen'],
    articles: [90],
    notifies: ['PROSECUTION_OF_COURT'],
    records: ['HEARING_ROLL'],
  }),
  // The month counter (art. 104, para. 3; س105; lot 4ج): «يتعين على القاضي المقرر أن يحيل القضية من جديد إلى الجلسة داخل
  // أجل لا يتعدى شهرا واحدا»: opened by the first brief of the defendant's side filed with the rapporteur, once (a return
  // from the panel opens it again, Phase 5). Its lapse is told, and closes nothing.
  automatic('auto.preparation.month', 5, {
    statuses: ['IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'],
    after: ['case.brief.file', 'case.brief.file-paper'],
    when: [{ fact: 'DEFENDANT_CONCLUDED' }, { notFact: 'PREPARATION_MONTH_OPENED' }],
    articles: [104],
    opens: ['RETURN_TO_HEARING'],
  }),
];

/** The automatic transitions that follow an act on the file as it left it. */
export function automaticTransitionsAfter(actionCode: string, snapshot: CaseSnapshot, now: Date): readonly AutomaticTransition[] {
  return AUTOMATIC_TRANSITIONS.filter(
    (t) => t.after.includes(actionCode) && t.statuses.includes(snapshot.status) && t.when.every((c) => caseConditionHolds(c, snapshot, now)),
  );
}
