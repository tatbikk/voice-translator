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
import type { CaseTypeRule, JurisdictionRuleSet, Specialty } from './rules';

/** The ground on which a litigant files alone: a type of the oral procedure, or a claim of art. 30. */
export type SelfFilingGround = 'ORAL_PROCEDURE' | 'LAST_INSTANCE';

export interface SelfFilingInput {
  readonly caseType: CaseTypeRule | null;
  readonly courtSpecialty: Specialty | null;
  readonly claims: readonly { readonly amountCents: number | null }[];
  readonly jurisdiction: JurisdictionRuleSet;
}

/**
 * Why a litigant may file this case without a lawyer, or null when he may not. A type of the
 * oral procedure (art. 96, items 2 to 6 as the table reads them); otherwise a general type before
 * a general first-instance court whose claims are all valued, none at zero (decision 68), and
 * total no more than the ceiling of art. 30. A claim without an amount leaves the value of the
 * case unknown: the court would judge it in first instance only (art. 34: «أو كان الطلب غير محدد»).
 */
export function selfFilingGround(input: SelfFilingInput): SelfFilingGround | null {
  if (input.caseType?.procedure?.kind === 'ORAL') return 'ORAL_PROCEDURE';
  const ceiling = input.jurisdiction.lastInstance?.ceilingCents;
  if (ceiling === undefined || input.courtSpecialty !== 'GENERAL' || input.caseType?.specialty !== 'GENERAL') return null;
  if (input.claims.length === 0 || input.claims.some((c) => c.amountCents === null || c.amountCents <= 0)) return null;
  const total = input.claims.reduce((sum, c) => sum + (c.amountCents ?? 0), 0);
  return total <= ceiling ? 'LAST_INSTANCE' : null;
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
