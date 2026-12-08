// Who may file without a lawyer (decision 115, lot 3). Law 66.23 on the legal
// profession, art. 38 (docs/sources/law-66-23-art-38.md): lawyers alone represent
// and assist the parties in every case, except, first, «القضايا التي تطبق في شأنها
// المسطرة الشفوية طبقا لمقتضيات قانون المسطرة المدنية». Law 58.25, art. 96, lists
// those cases; its item 1 is the cases the first-instance courts judge in first and
// last instance under art. 30, up to ten thousand dirhams. Both are read from the
// dated tables, never written here: the procedure of each case type
// (rules/case-types.json) and the ceiling of art. 30 (rules/jurisdiction.json).
// The other exceptions of art. 38 are not built (a party who is a judge or a
// lawyer, the other cases provided by law; misdemeanours are outside the
// platform): open question س78.
import type { CourtDegree } from '../roles';
import type { CaseTypeRule, JurisdictionRuleSet, Specialty } from './rules';

/** The ground on which a litigant files alone: a type of the oral procedure, or a claim of art. 30. */
export type SelfFilingGround = 'ORAL_PROCEDURE' | 'LAST_INSTANCE';

export interface SelfFilingInput {
  readonly caseType: CaseTypeRule | null;
  readonly courtSpecialty: Specialty | null;
  /** the degree of the court: the procedure is oral before the first-instance courts only (art. 95) */
  readonly courtDegree: CourtDegree | null;
  readonly claims: readonly { readonly amountCents: number | null }[];
  readonly jurisdiction: JurisdictionRuleSet;
}

/**
 * Why a litigant may file this case without a lawyer, or null when he may not. Only before a
 * first-instance court (art. 95: the procedure is oral «أمام المحاكم الابتدائية»), and one of the
 * type's own specialty. A type of the oral procedure (art. 96, items 2 to 6 as the table reads them);
 * otherwise a type the jurisdiction table lists as judged by the value of its claims, before a
 * general court, whose claims are all valued, none at zero (decision 68), and total no more than
 * the ceiling of art. 30 (review of decision 115, C115-01 and C115-04). A claim without an amount
 * leaves the value of the case unknown: the court would judge it in first instance only (art. 23:
 * «إذا كانت قيمة موضوع الطلب غير محددة»).
 */
export function selfFilingGround(input: SelfFilingInput): SelfFilingGround | null {
  const type = input.caseType;
  if (!type || input.courtDegree !== 'FIRST_INSTANCE' || input.courtSpecialty !== type.specialty) return null;
  if (type.procedure?.kind === 'ORAL') return 'ORAL_PROCEDURE';
  const rule = input.jurisdiction.lastInstance;
  if (!rule || type.specialty !== 'GENERAL' || !rule.caseTypes.includes(type.code)) return null;
  if (input.claims.length === 0 || input.claims.some((c) => c.amountCents === null || c.amountCents <= 0)) return null;
  const total = input.claims.reduce((sum, c) => sum + (c.amountCents ?? 0), 0);
  return total <= rule.ceilingCents ? 'LAST_INSTANCE' : null;
}

/**
 * The role that files electronically for himself, without a lawyer (decision 115, lot 3): his account
 * carries a national identity number, he signs with his declaration of art. 627, the checks of his
 * filing are his own, and registration creates no representation for him. The one place outside the
 * action table that names it, so that no service compares a role code (architecture rule 1).
 */
export function filesForHimself(role: string | null | undefined): boolean {
  return role === 'LITIGANT';
}
