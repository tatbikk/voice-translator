// «فحص المقال» (the conception's name, decision 99; formerly «مراقبة البيانات
// قبل التوقيع» of the study, «مراقبة البيانات الإلزامية»): a deterministic script reviews the card against the list of
// art. 77, and recalls art. 35 while it is still time to act. Art. 605 is the
// court's, in the rapporteur's preliminary review (decision 116).
// These are warnings, not refusals: the law gives the sanction of a missing
// statement to the judge after notice (art. 77, seventh paragraph), not to the
// platform nor to the registry. What blocks the filing is only what it cannot
// do without: an application, the declared nature of each document (art. 631;
// study: «لا يكتمل الإيداع دونها»), the depositor's attestation of each section
// (study: «مطابق للمقال»), and, on paper, the record of each original. The fee
// is checked by the authorization itself (decision 55; prompt: «لا يتم الإيداع
// بلا أداء»). And the category of a public-law person (decision 66): the
// ground of the communication of art. 20, and the warning of art. 605 in the
// rapporteur's preliminary review, are read from it, and the parties of a registered file are not amended. And, on the
// electronic channel, the filing lawyer as counsel of one plaintiff at least
// (decision 67): he signs their application (art. 76), and the register holds
// the parties' lawyers. A litigant who files without a lawyer (decision 120,
// lot 3) files for himself only, the single natural-person plaintiff, bound to
// his account by its national identity number; and only where a lawyer is not
// mandatory (Law 66.23, art. 38; Law 58.25, arts. 30 and 96): LAWYER_REQUIRED.
import { CARD_SECTIONS, type CardParty, type CardSection, type FilingCard } from './card';
import { principalValueCents, type CaseTypeRule, type JurisdictionRuleSet, type ReferralRuleSet, type Specialty } from './rules';
import type { CourtDegree } from '../roles';
import { selfFilingGround } from './self-filing';

export const CHECK_CODES = [
  // blocking
  'APPLICATION_MISSING',
  'FIXED_COPY_NOT_READY',
  'EXHIBIT_NATURE_MISSING',
  'SECTION_NOT_ATTESTED',
  'PAPER_ORIGINAL_UNRECORDED',
  'PAPER_DEPOSITOR_MISSING',
  'CASE_TYPE_MISSING',
  'CASE_TYPE_WITHDRAWN',
  'COURT_MISSING',
  'NO_PLAINTIFF',
  'FILER_REPRESENTS_NO_PLAINTIFF',
  'PUBLIC_ENTITY_KIND_MISSING',
  'CASE_TYPE_OF_ANOTHER_SPECIALTY',
  // blocking, a litigant filing without a lawyer (decision 120, lot 3)
  'LITIGANT_NOT_PLAINTIFF',
  'LITIGANT_OTHER_PLAINTIFF',
  'LITIGANT_NOT_NATURAL_PERSON',
  'LITIGANT_IDENTITY_MISSING',
  'LITIGANT_THROUGH_AGENT',
  'LAWYER_REQUIRED',
  // warnings (art. 77)
  'NO_DEFENDANT',
  'PARTY_QUALITY_MISSING',
  'PARTY_ADDRESS_MISSING',
  'PLAINTIFF_ID_MISSING',
  'AGENT_ADDRESS_MISSING',
  'LEGAL_REPRESENTATIVE_MISSING',
  'LEGAL_FORM_MISSING',
  'REGISTER_ADDRESS_MISSING',
  'PARTY_EMAIL_MISSING',
  'SUMMARY_MISSING',
  'NO_CLAIM',
  'CLAIM_AMOUNT_MISSING',
  'FILER_DATA_MISSING',
  // warnings of the preliminary review of a registered file (Phase 3, lot 4c)
  'APPLICATION_NOT_SIGNED',
  'APPLICATION_SIGNATURE_ON_PAPER',
  'COURT_FEE_NOT_PAID',
  // warnings (art. 605, 35)
  'STATE_JUDICIAL_AGENT_MISSING',
  'LOCAL_AUTHORITIES_AGENT_MISSING',
  'COMMERCIAL_THRESHOLD_NOT_EXCEEDED',
] as const;
export type CheckCode = (typeof CHECK_CODES)[number];

export interface FilingCheck {
  readonly code: CheckCode;
  readonly level: 'WARNING' | 'BLOCKING';
  readonly article: number | null;
  readonly section: CardSection | null;
  readonly partyKey: string | null;
  readonly documentId: string | null;
  /** the rule behind the check is uncertain (open question) */
  readonly uncertain: boolean;
}

export interface CheckDocument {
  readonly id: string;
  readonly kind: 'APPLICATION' | 'EXHIBIT';
  readonly declaredNature: string | null;
  readonly pageCount: number | null;
  readonly paperOriginalLocation: string | null;
}

export interface LawyerFiler {
  readonly kind?: 'LAWYER';
  readonly professionalNumber: string | null;
  readonly professionalBody: string | null;
  readonly email: string | null;
}

export interface LitigantFiler {
  readonly kind: 'LITIGANT';
  readonly fullName: string;
  /** the national identity number recorded on the account, the one binding of the plaintiff to it */
  readonly identityNumber: string | null;
}

export interface CheckInput {
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly card: FilingCard;
  /** the sections whose attestation still matches their content */
  readonly attested: readonly CardSection[];
  readonly application: { readonly present: boolean; readonly fixedCopyReady: boolean };
  readonly documents: readonly CheckDocument[];
  /**
   * Who files electronically, from the account (null on paper): the lawyer with his statements of
   * art. 77 (the kind may be left out), or the litigant who files for himself with his name and his
   * national identity number (decision 120, lot 3).
   */
  readonly filer: LawyerFiler | LitigantFiler | null;
  readonly caseType: CaseTypeRule | null;
  /**
   * The code the draft holds, even when no type of that code is in force (review of decision 120, F2):
   * a type withdrawn by a newer table is named as such, not asked for as if none were chosen.
   */
  readonly caseTypeCode?: string | null | undefined;
  readonly courtSpecialty: Specialty | null;
  /** the degree of the court; unknown, a litigant has no ground to file alone (review of decision 120, C115-04) */
  readonly courtDegree?: CourtDegree | null | undefined;
  readonly referrals: ReferralRuleSet;
  readonly jurisdiction: JurisdictionRuleSet;
  /** the person who deposits the paper application at the counter */
  readonly paperDepositor?: { readonly name: string } | null;
}

const check = (
  code: CheckCode,
  level: FilingCheck['level'],
  article: number | null,
  extra: Partial<Pick<FilingCheck, 'section' | 'partyKey' | 'documentId' | 'uncertain'>> = {},
): FilingCheck => ({ code, level, article, section: null, partyKey: null, documentId: null, uncertain: false, ...extra });

const blank = (value: string | undefined | null) => value === undefined || value === null || value.trim() === '';

/**
 * What the statements of art. 77 read of a party: a party of the card, or of a registered file
 * (the preliminary review, lot 4c). The side is the file's; an appellant counts as a plaintiff.
 */
export interface ReviewParty {
  readonly key: string;
  readonly side: string;
  readonly personKind: CardParty['personKind'];
  readonly quality?: string | undefined;
  readonly idNumber?: string | undefined;
  readonly legalForm?: string | undefined;
  readonly legalRepresentative?: string | undefined;
  readonly publicEntityKind?: CardParty['publicEntityKind'];
  readonly domicile?: { readonly source?: string } | undefined;
  readonly residence?: { readonly source?: string } | undefined;
  readonly registeredOffice?: { readonly source?: string } | undefined;
  readonly branch?: { readonly source?: string } | undefined;
  readonly email?: string | undefined;
  readonly agent?: { readonly address?: string | undefined } | undefined;
}

const PLAINTIFF_SIDES: readonly string[] = ['PLAINTIFF', 'APPELLANT'];

function partyChecks(party: ReviewParty): FilingCheck[] {
  const out: FilingCheck[] = [];
  const at = { partyKey: party.key };
  if (blank(party.quality)) out.push(check('PARTY_QUALITY_MISSING', 'WARNING', 77, at));
  // The address the card shows for the kind of person (shownForKind): a company's domicile is not one.
  const address = party.personKind === 'NATURAL' ? party.domicile ?? party.residence : party.registeredOffice ?? party.branch;
  if (!address) out.push(check('PARTY_ADDRESS_MISSING', 'WARNING', 77, at));
  if (PLAINTIFF_SIDES.includes(party.side) && party.personKind !== 'PUBLIC' && blank(party.idNumber)) out.push(check('PLAINTIFF_ID_MISSING', 'WARNING', 77, at));
  if (party.agent && blank(party.agent.address)) out.push(check('AGENT_ADDRESS_MISSING', 'WARNING', 77, at));
  if (party.personKind !== 'NATURAL') {
    // «إذا تعلق الأمر بشخص اعتباري، اسمه وممثله القانوني ونوعه ومقره الاجتماعي
    // أو مقر الفرع التابع له، وعنوانه المضمن في السجل التجاري وعنوان بريده الإلكتروني»
    if (blank(party.legalRepresentative)) out.push(check('LEGAL_REPRESENTATIVE_MISSING', 'WARNING', 77, at));
    if (party.personKind === 'LEGAL') {
      if (blank(party.legalForm)) out.push(check('LEGAL_FORM_MISSING', 'WARNING', 77, at));
      if (party.registeredOffice?.source !== 'COMMERCIAL_REGISTER') out.push(check('REGISTER_ADDRESS_MISSING', 'WARNING', 77, at));
    }
    if (blank(party.email)) out.push(check('PARTY_EMAIL_MISSING', 'WARNING', 77, at));
  }
  return out;
}

/** What the warning of art. 605 reads: the parties, the natures of the claims, the case type, the referral table. */
export interface JudicialAgentInput {
  readonly parties: readonly ReviewParty[];
  readonly claims: readonly { readonly nature: string }[];
  readonly caseType: CaseTypeRule | null;
  readonly referrals: ReferralRuleSet;
}

/** Art. 605: the judicial agent to bring in when the claims seek to declare a public debtor's debt. */
export function judicialAgentChecks(input: JudicialAgentInput): FilingCheck[] {
  const { parties, claims, caseType, referrals } = input;
  const out: FilingCheck[] = [];
  const debtors = parties.filter((p) => !PLAINTIFF_SIDES.includes(p.side) && p.personKind === 'PUBLIC');
  // Only a public-law person is a judicial agent: a kind kept from another person counts for nothing.
  const present = new Set(parties.filter((p) => p.personKind === 'PUBLIC').map((p) => p.publicEntityKind).filter((k) => k !== undefined));
  for (const rule of referrals.judicialAgents) {
    if (caseType && rule.exemptFlags.some((flag) => caseType.flags.includes(flag))) continue;
    if (!debtors.some((p) => p.publicEntityKind !== undefined && rule.debtorKinds.includes(p.publicEntityKind))) continue;
    if (!claims.some((c) => (rule.claimNatures as readonly string[]).includes(c.nature))) continue;
    if (present.has(rule.agentKind)) continue;
    const code = rule.agentKind === 'STATE_JUDICIAL_AGENT' ? 'STATE_JUDICIAL_AGENT_MISSING' : 'LOCAL_AUTHORITIES_AGENT_MISSING';
    out.push(check(code, 'WARNING', rule.article, { uncertain: rule.uncertain }));
  }
  return out;
}

/** The statements of art. 77 (warnings): a defendant, each party's, the summary of the facts, the claims and their amounts. */
function statementChecks(
  parties: readonly ReviewParty[],
  summary: string,
  claims: readonly { readonly nature: string; readonly amountCents: number | null }[],
): FilingCheck[] {
  const out: FilingCheck[] = [];
  if (!parties.some((p) => !PLAINTIFF_SIDES.includes(p.side))) out.push(check('NO_DEFENDANT', 'WARNING', 77));
  for (const party of parties) out.push(...partyChecks(party));
  if (blank(summary)) out.push(check('SUMMARY_MISSING', 'WARNING', 77, { section: 'SUMMARY' }));
  if (claims.length === 0) out.push(check('NO_CLAIM', 'WARNING', 77, { section: 'CLAIMS' }));
  for (const claim of claims) {
    // An amount of zero is no amount, here as in the fee (decision 68).
    if ((claim.nature === 'DEBT' || claim.nature === 'DAMAGES') && (claim.amountCents === null || claim.amountCents === 0)) {
      out.push(check('CLAIM_AMOUNT_MISSING', 'WARNING', 77, { section: 'CLAIMS' }));
    }
  }
  return out;
}

/**
 * A litigant files for himself only (decision 120, lot 3; art. 76: «موقعا من قبل المدعي»): the card
 * names one plaintiff, himself, ticked as the filer, a natural person. A company, a public-law person,
 * an agent filing for another and several plaintiffs together are not built (open question س79).
 */
function litigantChecks(plaintiffs: readonly CardParty[]): FilingCheck[] {
  const out: FilingCheck[] = [];
  const self = plaintiffs.filter((p) => p.representedByFiler === true);
  if (self.length === 0) out.push(check('LITIGANT_NOT_PLAINTIFF', 'BLOCKING', 76, { section: 'PLAINTIFFS' }));
  const others = self.length === 0 ? plaintiffs.slice(1) : plaintiffs.filter((p) => p.key !== self[0]?.key);
  for (const other of others) out.push(check('LITIGANT_OTHER_PLAINTIFF', 'BLOCKING', 76, { section: 'PLAINTIFFS', partyKey: other.key }));
  for (const party of self.slice(0, 1)) {
    if (party.personKind !== 'NATURAL') out.push(check('LITIGANT_NOT_NATURAL_PERSON', 'BLOCKING', null, { partyKey: party.key }));
    // He files for himself (memo row 37): not through an agent (art. 77), nor as one who lacks capacity
    // or is absent, for whom another acts; an agent filing for another is not built (s79; review SEC-115-03).
    if (party.agent !== undefined || (party.capacityStatus !== undefined && party.capacityStatus !== 'FULL')) {
      out.push(check('LITIGANT_THROUGH_AGENT', 'BLOCKING', 77, { section: 'PLAINTIFFS', partyKey: party.key }));
    }
  }
  return out;
}

export function preSignatureChecks(input: CheckInput): FilingCheck[] {
  const { card, channel } = input;
  const out: FilingCheck[] = [];

  // What the filing cannot do without.
  if (!input.caseType) out.push(check(blank(input.caseTypeCode) ? 'CASE_TYPE_MISSING' : 'CASE_TYPE_WITHDRAWN', 'BLOCKING', null));
  if (!input.courtSpecialty) out.push(check('COURT_MISSING', 'BLOCKING', null));
  // A case is registered under a type of the register of its court (IR-24, decision 91): the
  // depositor chooses a type of the court, or a court of the type. The ruling on jurisdiction
  // stays the court's.
  if (input.caseType && input.courtSpecialty && input.caseType.specialty !== input.courtSpecialty) out.push(check('CASE_TYPE_OF_ANOTHER_SPECIALTY', 'BLOCKING', null));
  if (!input.application.present) out.push(check('APPLICATION_MISSING', 'BLOCKING', 76));
  else if (!input.application.fixedCopyReady) out.push(check('FIXED_COPY_NOT_READY', 'BLOCKING', 76));
  for (const doc of input.documents) {
    if (doc.kind === 'EXHIBIT' && blank(doc.declaredNature)) out.push(check('EXHIBIT_NATURE_MISSING', 'BLOCKING', 631, { documentId: doc.id }));
    if (channel === 'PAPER' && (doc.pageCount === null || blank(doc.paperOriginalLocation))) {
      out.push(check('PAPER_ORIGINAL_UNRECORDED', 'BLOCKING', 631, { documentId: doc.id }));
    }
  }
  if (channel === 'PAPER' && blank(input.paperDepositor?.name)) out.push(check('PAPER_DEPOSITOR_MISSING', 'BLOCKING', 76));
  // A plaintiff; and, on the electronic channel, the filing lawyer as counsel of one plaintiff at
  // least (art. 76; decision 67): he files and signs their application, and without it the file
  // would be registered without the plaintiffs' lawyer and closed to the very lawyer who filed it.
  // Asked once, of the section. On paper the lawyer the clerk picks acts for the plaintiffs,
  // marked or not (decision 59): nothing is asked of the card.
  const plaintiffs = card.parties.filter((p) => p.side === 'PLAINTIFF');
  const litigant = channel === 'ELECTRONIC' && input.filer?.kind === 'LITIGANT' ? input.filer : null;
  if (plaintiffs.length === 0) out.push(check('NO_PLAINTIFF', 'BLOCKING', 77));
  else if (litigant) out.push(...litigantChecks(plaintiffs));
  else if (channel === 'ELECTRONIC' && !plaintiffs.some((p) => p.representedByFiler === true)) {
    out.push(check('FILER_REPRESENTS_NO_PLAINTIFF', 'BLOCKING', 76, { section: 'PLAINTIFFS' }));
  }
  if (litigant) {
    // The plaintiff is bound to the account by the national identity number it records: without one,
    // the server has nothing to write into the card and nothing to bind him by.
    if (blank(litigant.identityNumber)) out.push(check('LITIGANT_IDENTITY_MISSING', 'BLOCKING', null));
    // A lawyer is mandatory but in the cases of the oral procedure (Law 66.23, art. 38; Law 58.25,
    // art. 96), read from the dated tables. Asked once the case type and the court are chosen: the
    // checks above already block without them.
    if (input.caseType && input.courtSpecialty && selfFilingGround({ caseType: input.caseType, courtSpecialty: input.courtSpecialty, courtDegree: input.courtDegree ?? null, claims: card.claims, jurisdiction: input.jurisdiction }) === null) {
      out.push(check('LAWYER_REQUIRED', 'BLOCKING', null));
    }
  }
  // The one statement of a party that blocks (decision 66): which public-law person it is. Art. 20
  // communicates the case whatever the answer; the rapporteur's warning of art. 605 cannot be given without it.
  // The block is the platform's, not the law's: art. 20 neither asks for the category nor bars the
  // payment, so the check cites no article (its message names art. 605).
  for (const party of card.parties) {
    if (party.personKind === 'PUBLIC' && party.publicEntityKind === undefined) {
      out.push(check('PUBLIC_ENTITY_KIND_MISSING', 'BLOCKING', null, { partyKey: party.key }));
    }
  }
  for (const section of CARD_SECTIONS) {
    if (!input.attested.includes(section)) out.push(check('SECTION_NOT_ATTESTED', 'BLOCKING', null, { section }));
  }

  // The statements of art. 77: warnings.
  out.push(...statementChecks(card.parties, card.summary, card.claims));
  // The lawyer's statements, «في حالة تقديم الدعوى بواسطة محام» (art. 77): never a litigant's.
  const lawyer = input.filer && input.filer.kind !== 'LITIGANT' ? input.filer : null;
  if (channel === 'ELECTRONIC' && lawyer && (blank(lawyer.professionalNumber) || blank(lawyer.professionalBody) || blank(lawyer.email))) {
    out.push(check('FILER_DATA_MISSING', 'WARNING', 77));
  }

  // Art. 35, recalled while it is still time. Art. 605 is not recalled on the card: a defect of the
  // application is the court's, in the rapporteur's preliminary review (decisions 115 and 116).
  if (input.courtSpecialty === 'COMMERCIAL') {
    const principal = principalValueCents(card.claims, input.jurisdiction) ?? 0;
    if (principal <= input.jurisdiction.commercial.thresholdCents) out.push(check('COMMERCIAL_THRESHOLD_NOT_EXCEEDED', 'WARNING', 35));
  }
  return out;
}

/** True when nothing blocks the filing. */
export function filingReady(checks: readonly FilingCheck[]): boolean {
  return !checks.some((c) => c.level === 'BLOCKING');
}

/** What «الفحص الأولي» reads of a registered file (Phase 3, lot 4c). */
export interface ReviewInput {
  readonly parties: readonly ReviewParty[];
  readonly summary: string;
  readonly claims: readonly { readonly nature: string; readonly amountCents: number | null }[];
  readonly caseType: CaseTypeRule | null;
  readonly referrals: ReferralRuleSet;
  /** the application signed in the circle of its electronic filing (art. 76), unsigned, or filed on paper */
  readonly applicationSignature: 'SIGNED' | 'NOT_SIGNED' | 'ON_PAPER';
  /** the court fee paid (art. 619), not paid, or none due */
  readonly courtFee: 'PAID' | 'NOT_PAID' | 'NONE_DUE';
}

/**
 * «الفحص الأولي» (study, station 4; the conception, line 69; Phase 3, lot 4c): the checklist of a
 * registered file for its rapporteur, a script (decision 95). The statements of art. 77, the signature
 * of the application (art. 77: «داخل أجل تحدده المحكمة»; read on the original of a paper filing), the
 * court fee (art. 619) and the judicial agent of art. 605. Warnings only (decision 55): the warning to
 * cure, and its time limit, are the judge's.
 */
export function preliminaryReview(input: ReviewInput): FilingCheck[] {
  const out = statementChecks(input.parties, input.summary, input.claims);
  if (input.applicationSignature === 'NOT_SIGNED') out.push(check('APPLICATION_NOT_SIGNED', 'WARNING', 77));
  if (input.applicationSignature === 'ON_PAPER') out.push(check('APPLICATION_SIGNATURE_ON_PAPER', 'WARNING', 77));
  if (input.courtFee === 'NOT_PAID') out.push(check('COURT_FEE_NOT_PAID', 'WARNING', 619));
  out.push(...judicialAgentChecks(input));
  return out;
}
