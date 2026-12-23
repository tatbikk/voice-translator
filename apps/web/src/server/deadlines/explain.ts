import 'server-only';
import { z } from 'zod';
import type { TimeLimitStep, TimeLimitUncertainty } from '@mahkama/core';

// How a stored limit was counted (conception, line 177: «مشروحا مع تاريخ التبليغ الذي بني عليه، على أنه معطى استرشادي»; arts. 602
// and 639; Phase 4, lot 4ك): the steps the engine recorded with it, read again, never computed again with today's tables. A step
// this version does not know, or a computation without its steps, is left out and the explanation is said incomplete.

const day = z.iso.date();
const Step = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('START'), day }),
  z.object({ kind: z.literal('COUNT'), day }),
  z.object({ kind: z.literal('LAST_DAY_EXCLUDED'), day }),
  z.object({ kind: z.literal('ELECTRONIC_CONTINUOUS'), day }),
  z.object({ kind: z.literal('ELECTRONIC_LONGER_READING'), continuous: day, paper: day }),
  z.object({ kind: z.literal('FIXED_BY_JUDGE'), day }),
  z.object({ kind: z.literal('HOLIDAY_EXTENSION'), from: day, to: day }),
  z.object({ kind: z.literal('OUTAGE_EXTENSION'), from: day, to: day }),
  z.object({ kind: z.literal('HOURS'), hours: z.number(), workingOnly: z.boolean() }),
]);
const UNCERTAINTIES = ['RULE', 'DEEMED_SERVICE', 'ELECTRONIC_COUNTING', 'APPEARANCE_EXTENSION', 'WEEKEND', 'ESTIMATED_HOLIDAY', 'OUTAGE', 'RECEIPT_NOTICE', 'APPEARANCE_PLACE', 'BEYOND_CALENDAR'] as const satisfies readonly TimeLimitUncertainty['kind'][];
export type UncertaintyKind = (typeof UNCERTAINTIES)[number];

export interface LimitExplanation {
  readonly steps: readonly TimeLimitStep[];
  /** the act the limit runs from was done electronically (art. 602, last paragraph) */
  readonly electronic: boolean;
  /** what its date relied on that is not settled, by kind */
  readonly uncertainties: readonly UncertaintyKind[];
  /** false when the computation kept no step this version reads */
  readonly complete: boolean;
}

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

export function explanationOf(computation: unknown, electronic: boolean): LimitExplanation {
  const stored = (typeof computation === 'object' && computation !== null ? computation : {}) as { steps?: unknown; uncertainties?: unknown };
  const parsed = list(stored.steps).map((s) => Step.safeParse(s));
  const steps = parsed.flatMap((p) => (p.success ? [p.data] : []));
  const kinds = new Set(list(stored.uncertainties).map((u) => (typeof u === 'object' && u !== null ? (u as { kind?: unknown }).kind : null)));
  return { steps, electronic, uncertainties: UNCERTAINTIES.filter((k) => kinds.has(k)), complete: steps.length > 0 && steps.length === parsed.length };
}
