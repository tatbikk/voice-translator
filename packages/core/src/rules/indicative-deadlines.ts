// The indicative deadline of a file (decision 109): the deadline set for each kind
// of case by the High Council of the Judicial Power, shown beside the file in the
// rapporteur's list and in its header, with what has elapsed of it and what
// remains. It has no legal effect: it opens no limit, closes no button, decides
// nothing. It is counted in calendar days from the day of registration, in
// Morocco, holidays included: it is no time limit of the procedure. The values of
// the demo are presumed (s64). The cases in plain language:
// packages/core/rules-tests/indicative-deadlines.md.
import { z } from 'zod';
import type { Dated } from './in-force';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const IndicativeDeadlineRuleSetSchema = z
  .object({
    version: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
    validFrom: z.string().regex(DAY),
    validTo: z.string().regex(DAY).nullable(),
    source: z.string().min(1),
    /** every value of the version is presumed until the official deadlines are known (s64) */
    uncertain: z.boolean(),
    /** the deadline of each case type, in calendar days from registration */
    deadlines: z.array(z.object({ caseType: z.string().regex(/^\d{3,5}$/), days: z.number().int().positive() }).strict()).min(1),
  })
  .strict()
  .refine((t) => new Set(t.deadlines.map((d) => d.caseType)).size === t.deadlines.length, { error: 'a case type twice', path: ['deadlines'] });
export type IndicativeDeadlineRuleSet = z.infer<typeof IndicativeDeadlineRuleSetSchema> & Dated;

export interface IndicativeDeadline {
  /** the deadline of the file's case type, in days */
  readonly days: number;
  /** the days elapsed since registration */
  readonly elapsed: number;
  /** the days left, zero once reached */
  readonly remaining: number;
  /** the days beyond it, zero until passed */
  readonly overdue: number;
  readonly version: string;
  readonly uncertain: boolean;
}

const dayNumber = (day: string): number => {
  if (!DAY.test(day)) throw new Error(`not a calendar day: ${day}`);
  return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
};

/** The indicative deadline of a file of a case type registered on a day, as on another day; null without one. */
export function indicativeDeadline(input: {
  readonly rules: IndicativeDeadlineRuleSet;
  readonly caseType: string | null;
  readonly registeredDay: string;
  readonly today: string;
}): IndicativeDeadline | null {
  const { rules, caseType, registeredDay, today } = input;
  if (caseType === null) return null;
  const entry = rules.deadlines.find((d) => d.caseType === caseType);
  if (!entry) return null;
  const elapsed = Math.max(0, dayNumber(today) - dayNumber(registeredDay));
  return {
    days: entry.days,
    elapsed,
    remaining: Math.max(0, entry.days - elapsed),
    overdue: Math.max(0, elapsed - entry.days),
    version: rules.version,
    uncertain: rules.uncertain,
  };
}
