// The claims filed in the course of a case (Phase 4, lot 4ط; arts. 26, 69, 106, 173, 176, 183 and 619; س117 to س119): the counter
// claim, the incidental claim, and the additional and corrective applications, which the law does not name (decision 145, item 13).
// Each is a kind of brief: filed, served and read as one. What the core adds is whose each kind is, whether it needs a claim, and
// how its claims count among those of the file.
import { z } from 'zod';
import { CARD_LIMITS, CLAIM_NATURE_CODES, stripInvisible } from '../filing/card';
import type { CaseKind, CaseStatus } from './states';
import type { PartySide } from './snapshot';
import { answeringSide } from './summons';

/** The kinds of brief that conclude (art. 103): they meet a time to reply, and the first of the defence opens the month (art. 104). */
export const CONCLUSION_KINDS = ['REPLY', 'REJOINDER', 'POST_EXPERTISE'] as const;
/** The kinds that claim: no conclusions by themselves. */
export const CLAIM_BRIEF_KINDS = ['COUNTER_CLAIM', 'INCIDENTAL_CLAIM', 'ADDITIONAL_APPLICATION', 'CORRECTIVE_APPLICATION'] as const;
export const BRIEF_KINDS = [...CONCLUSION_KINDS, ...CLAIM_BRIEF_KINDS] as const;
export type BriefKind = (typeof BRIEF_KINDS)[number];
/** The category of a claim filed in the course of a case: never the application's own (PRINCIPAL). */
export type CaseClaimCategory = 'COUNTER' | 'INCIDENTAL';

export const concludes = (kind: BriefKind): boolean => (CONCLUSION_KINDS as readonly BriefKind[]).includes(kind);

/** Whether a party of this side files this kind: a counter claim answers a claim; the two applications are the claimant's own. */
export function briefKindAllowed(kind: BriefKind, side: PartySide): boolean {
  if (kind === 'COUNTER_CLAIM') return answeringSide(side);
  if (kind === 'ADDITIONAL_APPLICATION' || kind === 'CORRECTIVE_APPLICATION') return side === 'PLAINTIFF';
  return true;
}

/** The kinds a party of this side may choose from. */
export const briefKindsOf = (side: PartySide): readonly BriefKind[] => BRIEF_KINDS.filter((kind) => briefKindAllowed(kind, side));

/** How a claim of the brief counts among those of the file (arts. 26 and 69): of a defence brief, a counter claim. */
export function claimCategoryOf(kind: BriefKind, side: PartySide): CaseClaimCategory {
  return answeringSide(side) && (kind === 'COUNTER_CLAIM' || concludes(kind)) ? 'COUNTER' : 'INCIDENTAL';
}

/** Whether the kind is nothing without a claim: a corrective application may correct the first one and claim nothing more. */
export const claimsRequired = (kind: BriefKind): boolean => kind !== 'CORRECTIVE_APPLICATION' && !concludes(kind);

export function briefClaimsIssue(kind: BriefKind, claims: number): 'CLAIMS_REQUIRED' | null {
  return claims === 0 && claimsRequired(kind) ? 'CLAIMS_REQUIRED' : null;
}

/**
 * Whether a claim may be filed now: at first instance (a new claim on appeal has rules of its own, Phase 6), and until the case is
 * declared ready, after which the court takes no account of it (art. 106, para. 2; س117): no fee is taken for it.
 */
export function claimsAdmitted(kind: CaseKind, status: CaseStatus): boolean {
  return kind === 'FIRST_INSTANCE' && (status === 'IN_NOTIFICATION' || status === 'IN_PREPARATION' || status === 'IN_EXPERTISE');
}

/** The claims of a brief as its author states them, with the natures of the case card; null for a claim without a fixed amount. */
export const BriefClaimsSchema = z
  .array(
    z.strictObject({
      nature: z.enum(CLAIM_NATURE_CODES),
      amountCents: z.number().int().min(1).max(100_000_000_000_000).nullable(),
      description: z.string().transform(stripInvisible).pipe(z.string().trim().max(500)).optional(),
    }),
  )
  .max(CARD_LIMITS.claims);
export type BriefClaim = z.infer<typeof BriefClaimsSchema>[number];
