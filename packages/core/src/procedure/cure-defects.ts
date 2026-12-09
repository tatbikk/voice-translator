// «إنذار بتصحيح المسطرة» (art. 11, para. 4; art. 77, paras. 6 and 7; art. 216, paras. 7 and 8, in
// appeal; Phase 3, lot 4d; renamed by the owner's decision of 8 December 2026, decision 120, in the
// law's words): what the core decides of the warning, a human decision of the rapporteur (decision 95)
// prepared by scripts:
//   - its grounds (CURE_GROUNDS), a closed list the judge ticks, each with its article: the
//     statements and the signature of art. 77 (art. 216 in appeal), which the checklist pre-fills;
//     the conditions of the action of art. 11, which the court raises «تلقائيا» and the rules never
//     pre-fill; the proof of a prior procedure where the law requires one (art. 313, the conciliation
//     of the Labour Code; art. 45, the administrative grievance; or another law's, with no article of
//     this law: open question 82); another ground the judge writes. The act rests on the articles of
//     the grounds chosen;
//   - the defects of the checklist it names (CURE_DEFECT_CODES): the statements art. 77 requires of
//     the application «تحت طائلة عدم القبول», and its signature («ينذر الطرف أو الوكيل أو المحامي
//     بتصحيح المسطرة»); the claims are read into its «موجزا لموضوع الدعوى» (decision 117). Not the
//     amount of a claim, which art. 77 does not list (it weighs on the fee and the jurisdiction), the
//     court fee (art. 619), the judicial agent (art. 605) nor a paper filing whose signature is read on
//     its original;
//   - whom it addresses by default: art. 77 lets the judge warn «كل طرف أو وكيله أو محاميه»; the
//     application is the claimant's act, and the penalty, inadmissibility, is his; so a defect of a
//     claimant's statements addresses that claimant, and a defect of the application as a whole, or
//     of the other side's statements in it, every claimant. The judge chooses otherwise at will;
//   - the days the judge fixes: art. 77 sets no bound («داخل أجل يحدده»). The bound here guards the
//     input only (a slip of the keyboard), «قيمة مؤقتة غير مؤكدة» (open question 78);
//   - the original channel of each addressee, from the law, never from anyone's choice (plan of lot
//     4, decision 5; memo row 45).
import type { FilingCheck, CheckCode } from '../filing/checks';
import { lawArticles, type LegalBasis } from '../legal-basis';
import type { CaseKind } from './states';

/** The defects of «الفحص الأولي» a warning to cure names (art. 77). */
export const CURE_DEFECT_CODES: readonly CheckCode[] = [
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
  'APPLICATION_NOT_SIGNED',
];

/** The checks of the checklist a warning names, in their order. */
export function cureDefectChecks(checks: readonly FilingCheck[]): FilingCheck[] {
  return checks.filter((c) => CURE_DEFECT_CODES.includes(c.code));
}

// ---------------------------------------------------------------------------
// The grounds of the warning (decision 120).

/**
 * The grounds a warning carries, one at least:
 * - STATEMENTS: «تدارك البيانات غير التامة أو التي تم إغفالها» (art. 77, para. 6; art. 216, para. 7, in appeal);
 * - UNSIGNED: «في حالة عدم توقيع المقال، ينذر ... بتصحيح المسطرة» (art. 77, para. 7, its last; art. 216, para. 8, in appeal);
 * - ACTION_CONDITIONS: capacity, standing, interest or authorization to sue (art. 11);
 * - PRIOR_PROCEDURE: the proof that a prior procedure the law requires was followed;
 * - OTHER: another ground, written by the judge.
 */
export const CURE_GROUNDS = ['STATEMENTS', 'UNSIGNED', 'ACTION_CONDITIONS', 'PRIOR_PROCEDURE', 'OTHER'] as const;
export type CureGround = (typeof CURE_GROUNDS)[number];

/** The conditions of art. 11, in its order: «انعدام الأهلية أو الصفة أو المصلحة أو الإذن بالتقاضي إذا كان ضروريا». */
export const CURE_ACTION_CONDITIONS = ['CAPACITY', 'STANDING', 'INTEREST', 'AUTHORIZATION'] as const;
export type CureActionCondition = (typeof CURE_ACTION_CONDITIONS)[number];

/**
 * The prior procedures the text of the law names as a step before the action: no article of the law
 * makes a prior procedure a general condition of the action (open question 82). Art. 313: the parties
 * to a labour contract who began the preliminary conciliation of the Labour Code «لا يجوز لهما اللجوء
 * إلى المحكمة إلا بعد انتهاء هذه المسطرة». Art. 45: an annulment appeal preceded by an administrative
 * grievance carries the decision rejecting it or the proof of its filing. OTHER_LAW: a procedure another
 * law requires, which the judge names in his text; it cites no article of this law.
 */
export const CURE_PRIOR_PROCEDURES = ['LABOUR_CONCILIATION', 'ADMINISTRATIVE_GRIEVANCE', 'OTHER_LAW'] as const;
export type CurePriorProcedure = (typeof CURE_PRIOR_PROCEDURES)[number];

const PRIOR_ARTICLES: Readonly<Record<CurePriorProcedure, readonly number[]>> = {
  LABOUR_CONCILIATION: [313],
  ADMINISTRATIVE_GRIEVANCE: [45],
  OTHER_LAW: [],
};

/** The articles of a ground, by the degree of the file; none for the judge's own ground or another law's procedure. */
export function cureGroundArticles(ground: CureGround, kind: CaseKind, priorProcedure: CurePriorProcedure | null = null): readonly number[] {
  switch (ground) {
    case 'STATEMENTS':
    case 'UNSIGNED':
      return kind === 'APPEAL' ? [216] : [77];
    case 'ACTION_CONDITIONS':
      return [11];
    case 'PRIOR_PROCEDURE':
      return priorProcedure ? PRIOR_ARTICLES[priorProcedure] : [];
    case 'OTHER':
      return [];
  }
}

/** A ground whose article the text does not give, though the law would need one: «قيمة مؤقتة غير مؤكدة» (open question 82). */
export function cureGroundProvisional(ground: CureGround, priorProcedure: CurePriorProcedure | null): boolean {
  return ground === 'PRIOR_PROCEDURE' && (priorProcedure === null || PRIOR_ARTICLES[priorProcedure].length === 0);
}

/** The defects of the checklist under each ground the checklist pre-fills. */
const UNSIGNED_CODES: readonly CheckCode[] = ['APPLICATION_NOT_SIGNED'];
const groundOfDefect = (code: CheckCode): CureGround => (UNSIGNED_CODES.includes(code) ? 'UNSIGNED' : 'STATEMENTS');

/** The grounds the checklist pre-fills: the statements and the signature it finds missing; never another (art. 11 is the judge's). */
export function cureDefaultGrounds(checks: readonly FilingCheck[]): CureGround[] {
  const found = new Set(cureDefectChecks(checks).map((c) => groundOfDefect(c.code)));
  return CURE_GROUNDS.filter((g) => found.has(g));
}

export interface CureChoice {
  readonly grounds: readonly CureGround[];
  readonly conditions: readonly CureActionCondition[];
  readonly priorProcedure: CurePriorProcedure | null;
}

const unique = (values: readonly string[]) => new Set(values).size === values.length;

/**
 * A choice the act accepts: one ground at least, each of the list and once; the conditions of art. 11
 * named (one at least, each once) with their ground and never without it; the prior procedure named
 * with its ground and never without it.
 */
export function cureChoiceValid(choice: CureChoice): boolean {
  const { grounds, conditions, priorProcedure } = choice;
  if (grounds.length === 0 || !unique(grounds) || !grounds.every((g) => (CURE_GROUNDS as readonly string[]).includes(g))) return false;
  if (!unique(conditions) || !conditions.every((c) => (CURE_ACTION_CONDITIONS as readonly string[]).includes(c))) return false;
  if (grounds.includes('ACTION_CONDITIONS') !== conditions.length > 0) return false;
  if (priorProcedure !== null && !(CURE_PRIOR_PROCEDURES as readonly string[]).includes(priorProcedure)) return false;
  return grounds.includes('PRIOR_PROCEDURE') === (priorProcedure !== null);
}

/**
 * The legal basis of a warning: the articles of the grounds chosen, in order. A warning whose grounds
 * give no article (the judge's own, or another law's procedure) rests on the warning's own power,
 * art. 77 (art. 216 in appeal): «ينذر ... عند الاقتضاء كل طرف» (open question 82).
 */
export function cureWarningBasis(choice: Pick<CureChoice, 'grounds' | 'priorProcedure'>, kind: CaseKind): LegalBasis {
  const articles = new Set(choice.grounds.flatMap((g) => cureGroundArticles(g, kind, choice.priorProcedure)));
  if (articles.size === 0) return lawArticles(kind === 'APPEAL' ? 216 : 77);
  return lawArticles(...[...articles].sort((a, b) => a - b));
}

/**
 * Whether the basis of a warning is the fallback of `cureWarningBasis`: no ground chosen gives an
 * article, and the warning rests on the power of art. 77 (art. 216 in appeal), «قيمة مؤقتة غير مؤكدة»
 * (open question 82; review of the grounds, C-4).
 */
export function cureWarningBasisProvisional(choice: Pick<CureChoice, 'grounds' | 'priorProcedure'>, kind: CaseKind): boolean {
  return choice.grounds.every((g) => cureGroundArticles(g, kind, choice.priorProcedure).length === 0);
}

/**
 * Whether the order warns of inadmissibility (review of the grounds, C-1): the law attaches it to the
 * statements and the signature («تحت طائلة الحكم بعدم القبول», art. 77, paras. 6 and 7; art. 216, para.
 * 8; «تحت طائلة عدم القبول», art. 216, para. 7) and to the conditions of the action (art. 11, para. 4: no inadmissibility «إلا إذا أنذرت
 * الطرف المعني بتصحيح المسطرة»). Arts. 313 and 45 attach no penalty to the warning, nor does a ground
 * the judge writes: the order then states the limit alone.
 */
export function cureWarningPenalty(grounds: readonly CureGround[]): boolean {
  return grounds.some((g) => g === 'STATEMENTS' || g === 'UNSIGNED' || g === 'ACTION_CONDITIONS');
}

/** The sides that file the application (an appellant is a claimant, lot 4c). */
const CLAIMANT_SIDES: readonly string[] = ['PLAINTIFF', 'APPELLANT'];

/**
 * The parties a warning addresses by default, in the order of the parties: the claimant whose
 * statement is missing; every claimant for any other defect the warning names; none when the
 * checklist names no defect (the judge chooses).
 */
export function cureDefectsAddressees(checks: readonly FilingCheck[], parties: readonly { readonly key: string; readonly side: string }[]): string[] {
  const claimants = parties.filter((p) => CLAIMANT_SIDES.includes(p.side)).map((p) => p.key);
  const chosen = new Set<string>();
  for (const c of cureDefectChecks(checks)) {
    if (c.partyKey !== null && claimants.includes(c.partyKey)) chosen.add(c.partyKey);
    else for (const key of claimants) chosen.add(key);
  }
  return parties.map((p) => p.key).filter((key) => chosen.has(key));
}

/**
 * The parties a warning addresses by default for the grounds chosen (decision 117 as amended by
 * decision 120): for the statements and the signature, as the checklist names their defects; for the
 * conditions of the action, a prior procedure or another ground, the claimants, whose action they
 * concern. In the order of the parties, each once. The judge chooses otherwise at will.
 */
export function cureWarningAddressees(
  grounds: readonly CureGround[],
  checks: readonly FilingCheck[],
  parties: readonly { readonly key: string; readonly side: string }[],
): string[] {
  const chosen = new Set(cureDefectsAddressees(cureDefectChecks(checks).filter((c) => grounds.includes(groundOfDefect(c.code))), parties));
  if (grounds.some((g) => g === 'ACTION_CONDITIONS' || g === 'PRIOR_PROCEDURE' || g === 'OTHER')) {
    for (const p of parties) if (CLAIMANT_SIDES.includes(p.side)) chosen.add(p.key);
  }
  return parties.map((p) => p.key).filter((key) => chosen.has(key));
}

/** The days the judge may fix: whole days, from one to the bound (open question 78). */
export const CURE_DEFECTS_DAYS = { min: 1, max: 90 } as const;

export function cureDefectsDaysValid(days: number): boolean {
  return Number.isInteger(days) && days >= CURE_DEFECTS_DAYS.min && days <= CURE_DEFECTS_DAYS.max;
}

/** What the law reads of a party to know how it is served at first. */
export interface ServiceChannelParty {
  readonly counselUserIds: readonly string[];
  readonly litigantUserId: string | null;
  /** the litigant accepted electronic service (art. 627) */
  readonly eServiceAccepted: boolean;
  /** the institutional account of a public-law party */
  readonly organizationId: string | null;
  readonly publicEntityKind: string | null;
}

export type OriginalServiceChannel = 'COUNSEL_ACCOUNT' | 'LITIGANT_ACCOUNT' | 'INSTITUTION_ACCOUNT' | 'BAILIFF';

/**
 * The original channel of service of a party (plan of lot 4, decision 5): its counsel's electronic
 * account when represented (art. 78: his office is the domicile chosen for service; arts. 625 and
 * 629); the litigant's account when he accepted electronic service (art. 627); the institutional
 * account of an administration (art. 626), a public-law party linked to its organisation, save a
 * local authority (decision 106); otherwise the bailiff (art. 83). Only «الأمر بالتبليغ بطريقة أخرى»
 * orders another (decision 86).
 */
export function originalServiceChannel(party: ServiceChannelParty): OriginalServiceChannel {
  if (party.counselUserIds.length > 0) return 'COUNSEL_ACCOUNT';
  if (party.litigantUserId !== null && party.eServiceAccepted) return 'LITIGANT_ACCOUNT';
  // A public-law party alone has an institutional account (review of lot 4d, S-1).
  if (party.organizationId !== null && party.publicEntityKind !== null && party.publicEntityKind !== 'LOCAL_AUTHORITY') return 'INSTITUTION_ACCOUNT';
  return 'BAILIFF';
}
