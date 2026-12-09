// The referrals the system makes of its own motion on registration (study,
// «المرحلة الثانية»; art. 18, 20, 101): a script applies the rules of
// rules/referrals.json and of rules/case-types.json to the file's structured
// data. Its answer, even empty, is recorded: «فيسجل النظام أنه راجعها ولم يجد
// موجبا للإحالة».
import { lawArticles, type LegalBasis } from '../legal-basis';
import type { CardParty } from './card';
import type { CaseTypeRule, ReferralRuleSet, Specialty } from './rules';

export interface Referral {
  readonly target: 'PROSECUTION' | 'ROYAL_COMMISSIONER';
  readonly ground: 'PRINCIPAL_PARTY' | 'COMMUNICATION' | 'ADMINISTRATIVE_COURT';
  readonly article: number;
  readonly item: number | null;
  /**
   * what in the file triggered it; COURT_REFERRAL: the rapporteur referred it after its registration
   * («إحالة على النيابة العامة», art. 19, item 4; IR-13, Phase 3, lot 4ز)
   */
  readonly reasonCode: 'CASE_TYPE' | 'PARTY_CAPACITY' | 'PUBLIC_PARTY' | 'ADMINISTRATIVE_COURT' | 'COURT_REFERRAL';
}

export interface ReferralInput {
  readonly courtSpecialty: Specialty;
  readonly caseType: CaseTypeRule | null;
  readonly parties: readonly Pick<CardParty, 'personKind' | 'publicEntityKind' | 'capacityStatus'>[];
  readonly rules: ReferralRuleSet;
}

export function referralsFor(input: ReferralInput): Referral[] {
  const found: Referral[] = [];
  const add = (referral: Referral) => {
    if (!found.some((r) => r.target === referral.target && r.ground === referral.ground)) found.push(referral);
  };
  const { prosecution, royalCommissioner } = input.rules;

  // Art. 18: the prosecution is a principal party.
  const typed = input.caseType?.prosecution;
  if (typed) add({ target: 'PROSECUTION', ground: 'PRINCIPAL_PARTY', article: typed.article, item: typed.item, reasonCode: 'CASE_TYPE' });
  for (const party of input.parties) {
    // A natural person's only: a field kept from another kind of person refers nothing (fix review M2).
    const item = party.personKind === 'NATURAL' && party.capacityStatus ? prosecution.principalParty.capacityStatuses[party.capacityStatus] : undefined;
    if (item !== undefined) add({ target: 'PROSECUTION', ground: 'PRINCIPAL_PARTY', article: prosecution.principalParty.article, item, reasonCode: 'PARTY_CAPACITY' });
  }

  // Art. 20, first case: cases concerning the State and the other public-law persons. The table
  // gives the item of each category, and the item of any public-law person whatever its category,
  // even none (independent review IR-01, decision 66); a category kept on another kind of person counts for nothing.
  const { publicEntityKinds, anyPublicLawPerson } = prosecution.communication;
  for (const party of input.parties) {
    if (party.personKind !== 'PUBLIC') continue;
    const item = (party.publicEntityKind ? publicEntityKinds[party.publicEntityKind] : undefined) ?? anyPublicLawPerson;
    if (item !== undefined) add({ target: 'PROSECUTION', ground: 'COMMUNICATION', article: prosecution.communication.article, item, reasonCode: 'PUBLIC_PARTY' });
  }

  // Art. 101: a copy of the application to the royal commissioner before administrative courts.
  if (royalCommissioner.specialties.includes(input.courtSpecialty)) {
    add({ target: 'ROYAL_COMMISSIONER', ground: 'ADMINISTRATIVE_COURT', article: royalCommissioner.article, item: null, reasonCode: 'ADMINISTRATIVE_COURT' });
  }

  return sortReferrals(found);
}

/** The order referrals are recorded in, at registration and after a reclassification alike. */
export function sortReferrals<T extends Pick<Referral, 'target' | 'ground'>>(referrals: readonly T[]): T[] {
  const order = (r: T) => (r.target === 'PROSECUTION' ? (r.ground === 'PRINCIPAL_PARTY' ? 0 : 1) : 2);
  return [...referrals].sort((a, b) => order(a) - order(b));
}

// ---------------------------------------------------------------------------
// «إحالة على النيابة العامة» after registration (IR-13; Phase 3, lot 4ز; plan of lot 4, decision 12).
// The prosecution joins «القضايا التي تحال عليها تلقائيا من طرف المحكمة» (art. 19, item 4): the rapporteur
// refers a file whose ground the script did not see at registration. The grounds he may choose are those
// the referral table in force knows for the prosecution, each with its article and item: art. 18 (a
// principal party) and art. 20 (a file communicated to it). A ground the table does not hold, the public
// order of art. 18, item 1, among them, is not offered: it is a rule to date and source first (س85).

/** The prosecution's grounds a court referral may rest on. */
export const COURT_REFERRAL_GROUNDS = ['PRINCIPAL_PARTY', 'COMMUNICATION'] as const;
export type CourtReferralGroundCode = (typeof COURT_REFERRAL_GROUNDS)[number];

export interface CourtReferralGround {
  readonly ground: CourtReferralGroundCode;
  readonly article: number;
  readonly item: number;
}

const distinctItems = (values: readonly (number | undefined)[]): number[] =>
  [...new Set(values.filter((v): v is number => v !== undefined))].sort((a, b) => a - b);

/** The grounds of the table, art. 18 first, each item once, in the order of the table's articles. */
export function courtReferralGrounds(rules: ReferralRuleSet): CourtReferralGround[] {
  const { principalParty, communication } = rules.prosecution;
  const principal = distinctItems(Object.values(principalParty.capacityStatuses)).map((item) => ({ ground: 'PRINCIPAL_PARTY' as const, article: principalParty.article, item }));
  const communicated = distinctItems([...Object.values(communication.publicEntityKinds), communication.anyPublicLawPerson]).map((item) => ({
    ground: 'COMMUNICATION' as const,
    article: communication.article,
    item,
  }));
  return [...principal, ...communicated];
}

/** The ground of the table in force a referral names, or null when the table does not know it. */
export function courtReferralGround(rules: ReferralRuleSet, ground: string, item: number): CourtReferralGround | null {
  return courtReferralGrounds(rules).find((g) => g.ground === ground && g.item === item) ?? null;
}

/** The basis of a court referral: art. 19 (the court refers of its own motion) and the article of its ground. */
export function courtReferralBasis(ground: CourtReferralGround): LegalBasis {
  return lawArticles(...[...new Set([19, ground.article])].sort((a, b) => a - b));
}
