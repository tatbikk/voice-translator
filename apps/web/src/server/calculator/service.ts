import 'server-only';
import { z } from 'zod';
import {
  CALCULATOR_MAX_BASIS_POINTS,
  CALCULATOR_MAX_CENTS,
  CALCULATOR_MAX_DAYS,
  computeTimeLimit,
  dailyCompensation,
  isCalendarDay,
  moroccoDay,
  moroccoInstant,
  periodDays,
  simpleInterest,
  sumOfAmounts,
  type TimeLimitRule,
} from '@mahkama/core';
import type { CaseView } from '../cases/view';
import { explanationOf, type LimitExplanation } from '../deadlines/explain';
import { getDb } from '../db';
import { registeredOutages } from '../outages/register';
import { holidayCalendar, interestRules, NoRuleInForceError, timeLimitRules } from '../rules/store';

// «الآلة الحاسبة» of a file (conception, line 355; arts. 602, 603 and 639; ت-259; Phase 4, lot 4ك): the time limits by the engine and
// the tables of the platform, interest, a compensation by day and a total, each with its steps, for a judge of the file. It takes
// the fields of its page's address, writes nothing and records nothing: an aid, not a decision. A field out of its bounds gives no
// result, never a corrected one.

export const CALCULATOR_TOOLS = ['limit', 'interest', 'daily', 'total'] as const;
export type CalculatorTool = (typeof CALCULATOR_TOOLS)[number];

/** The years the calculator counts in: beyond any file, and well within the calendar of the engine (review R4K-1). */
const FIRST_DAY = '1900-01-01';
const LAST_DAY = '2199-12-31';
const day = z.string().refine((d) => isCalendarDay(d) && d >= FIRST_DAY && d <= LAST_DAY);
/** «486000», «486000.50» or «486000,50», as cents. */
const sum = z
  .string()
  .trim()
  .regex(/^\d{1,11}(?:[.,]\d{1,2})?$/)
  .transform(toHundredths)
  .refine((cents) => cents <= CALCULATOR_MAX_CENTS);
/** «3» or «3.5», as basis points. */
const rate = z
  .string()
  .trim()
  .regex(/^\d{1,3}(?:[.,]\d{1,2})?$/)
  .transform(toHundredths)
  .refine((points) => points <= CALCULATOR_MAX_BASIS_POINTS);
const period = { from: day, to: day };
const ordered = (v: { from: string; to: string }) => v.from <= v.to && Date.parse(v.to) - Date.parse(v.from) <= CALCULATOR_MAX_DAYS * 86_400_000;

const UNITS = { DAYS: 3_650, MONTHS: 360, YEARS: 100 } as const;
export type CalculatorUnit = keyof typeof UNITS;

const Limit = z
  .object({
    /** a rule of the table in force, or none for a length the judge gives */
    rule: z.string().regex(/^[A-Z_]{2,40}$/).optional(),
    amount: z.string().trim().regex(/^\d{1,5}$/).transform(Number).refine((n) => n >= 1).optional(),
    unit: z.enum(['DAYS', 'MONTHS', 'YEARS']).optional(),
    from: day,
    electronic: z.literal('on').optional(),
  })
  .refine((v) => v.rule !== undefined || (v.amount !== undefined && v.unit !== undefined && v.amount <= UNITS[v.unit]));
const Interest = z.object({ principal: sum, rate, ...period }).refine(ordered);
const Daily = z.object({ daily: sum, ...period }).refine(ordered);
/** One sum a line, those to subtract with their sign. */
const Total = z.object({
  amounts: z
    .string()
    .max(2_000)
    .transform((v) => v.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== ''))
    .pipe(z.array(z.string().regex(/^-?\d{1,11}(?:[.,]\d{1,2})?$/).transform((v) => (v.startsWith('-') ? -toHundredths(v.slice(1)) : toHundredths(v)))).min(1).max(50)),
});

function toHundredths(value: string): number {
  const [whole = '0', fraction = ''] = value.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export type CalculatorResult =
  | { readonly kind: 'limit'; readonly from: string; readonly lastDay: string; readonly rule: string | null; readonly amount: number; readonly unit: CalculatorUnit; readonly articles: readonly number[]; readonly explanation: LimitExplanation }
  | { readonly kind: 'interest'; readonly principalCents: number; readonly rateBasisPoints: number; readonly from: string; readonly to: string; readonly days: number; readonly cents: number; readonly totalCents: number }
  | { readonly kind: 'daily'; readonly dailyCents: number; readonly from: string; readonly to: string; readonly days: number; readonly cents: number }
  | { readonly kind: 'total'; readonly lines: readonly number[]; readonly cents: number };

export interface CalculatorState {
  readonly tool: CalculatorTool;
  /** the fields as they were typed, to fill the form again */
  readonly values: Readonly<Record<string, string>>;
  /** null while nothing was asked, or when a field is out of its bounds */
  readonly result: CalculatorResult | null;
  /** a field is out of its bounds */
  readonly invalid: boolean;
}

export const CALCULATOR_FIELDS = ['rule', 'amount', 'unit', 'from', 'to', 'electronic', 'principal', 'rate', 'daily', 'amounts'] as const;

async function limitOf(input: z.infer<typeof Limit>, now: Date): Promise<CalculatorResult | null> {
  const trigger = moroccoInstant(`${input.from} 12:00`);
  let table: Awaited<ReturnType<typeof timeLimitRules>>;
  try {
    table = await timeLimitRules(trigger);
  } catch (error) {
    // Before the law, or after the last table: today's, whose rules the page offers.
    if (!(error instanceof NoRuleInForceError)) throw error;
    table = await timeLimitRules(now);
  }
  const named = input.rule === undefined ? null : ((table.rules.find((r) => r.code === input.rule) ?? (await timeLimitRules(now)).rules.find((r) => r.code === input.rule)) ?? null);
  if (input.rule !== undefined && (named === null || !offered(named))) return null;
  const rule: TimeLimitRule = named ?? { code: 'CALCULATOR', amount: input.amount ?? 0, unit: input.unit ?? 'DAYS', counting: 'FULL', startsFrom: 'service', effectOnExpiry: '', articles: [602] };
  const electronic = input.electronic === 'on';
  const result = computeTimeLimit({ rule, settings: table.settings, trigger, electronic, calendar: await holidayCalendar(now), outages: await registeredOutages(getDb(), now) });
  return {
    kind: 'limit',
    from: input.from,
    lastDay: result.lastDay,
    rule: named?.code ?? null,
    amount: rule.amount,
    unit: rule.unit as CalculatorUnit,
    articles: rule.articles,
    explanation: explanationOf({ steps: result.steps, uncertainties: result.uncertainties }, electronic),
  };
}

/** The rules the calculator offers: those of a length the law fixes, in days, months or years; never one a judge fixes, under a ceiling or not. */
const offered = (rule: TimeLimitRule) => rule.fixedByJudge !== true && rule.ceiling !== true && rule.unit !== 'HOURS';

/** What the page was asked, from its address: read field by field, anything else left aside. */
export async function calculate(query: Readonly<Record<string, string | string[] | undefined>>, now: Date): Promise<CalculatorState> {
  const one = (name: string): string | undefined => {
    const value = Object.hasOwn(query, name) ? query[name] : undefined;
    return typeof value === 'string' && value.trim() !== '' ? value.slice(0, 2_000) : undefined;
  };
  const asked = one('tool');
  const tool = CALCULATOR_TOOLS.find((name) => name === asked) ?? 'limit';
  const values = Object.fromEntries(CALCULATOR_FIELDS.flatMap((name) => {
    const value = one(name);
    return value === undefined ? [] : [[name, value]];
  }));
  if (asked === undefined || tool !== asked || Object.keys(values).length === 0) return { tool, values, result: null, invalid: asked !== undefined && tool !== asked };
  const none: CalculatorState = { tool, values, result: null, invalid: true };
  if (tool === 'limit') {
    const parsed = Limit.safeParse(values);
    const result = parsed.success ? await limitOf(parsed.data, now) : null;
    return result ? { tool, values, result, invalid: false } : none;
  }
  if (tool === 'interest') {
    const parsed = Interest.safeParse(values);
    if (!parsed.success) return none;
    const { principal: principalCents, rate: rateBasisPoints, from, to } = parsed.data;
    const { days, cents } = simpleInterest({ principalCents, annualRateBasisPoints: rateBasisPoints, from, to });
    return { tool, values, invalid: false, result: { kind: 'interest', principalCents, rateBasisPoints, from, to, days, cents, totalCents: sumOfAmounts([principalCents, cents]) } };
  }
  if (tool === 'daily') {
    const parsed = Daily.safeParse(values);
    if (!parsed.success || parsed.data.daily * periodDays(parsed.data.from, parsed.data.to) > Number.MAX_SAFE_INTEGER) return none;
    const { daily: dailyCents, from, to } = parsed.data;
    return { tool, values, invalid: false, result: { kind: 'daily', dailyCents, from, to, ...dailyCompensation({ dailyCents, from, to }) } };
  }
  const parsed = Total.safeParse(values);
  if (!parsed.success) return none;
  return { tool, values, invalid: false, result: { kind: 'total', lines: parsed.data.amounts, cents: sumOfAmounts(parsed.data.amounts) } };
}

/** What the page offers of the file, so that nothing is typed again: days, sums, the rate in force, the rules of the table. */
export interface CalculatorData {
  readonly today: string;
  readonly days: readonly { readonly kind: 'REGISTERED' | 'SERVED' | 'LIMIT'; readonly party: string | null; readonly ruleCode: string | null; readonly day: string }[];
  readonly amounts: readonly { readonly nature: string; readonly cents: number }[];
  /** null on a day no table of interest is in force */
  readonly rate: { readonly basisPoints: number; readonly uncertain: boolean } | null;
  readonly rules: readonly { readonly code: string; readonly amount: number; readonly unit: CalculatorUnit; readonly articles: readonly number[] }[];
}

export async function calculatorData(view: CaseView, now: Date): Promise<CalculatorData> {
  let rateInForce: CalculatorData['rate'] = null;
  try {
    const { rate: setting } = await interestRules(now);
    rateInForce = { basisPoints: setting.value, uncertain: setting.uncertain };
  } catch (error) {
    if (!(error instanceof NoRuleInForceError)) throw error;
  }
  const registered = view.timeline[0];
  return {
    today: moroccoDay(now),
    days: [
      ...(registered ? [{ kind: 'REGISTERED' as const, party: null, ruleCode: null, day: moroccoDay(registered.occurredAt) }] : []),
      ...view.services.flatMap((s) => {
        const at = s.servedAt ?? s.deemedServedAt;
        return at ? [{ kind: 'SERVED' as const, party: s.party, ruleCode: null, day: moroccoDay(at) }] : [];
      }),
      ...view.deadlines.map((d) => ({ kind: 'LIMIT' as const, party: d.party, ruleCode: d.ruleCode, day: moroccoDay(d.startsAt) })),
    ],
    amounts: view.claims.flatMap((c) => (c.amountCents !== null && c.amountCents > 0n && c.amountCents <= BigInt(CALCULATOR_MAX_CENTS) ? [{ nature: c.nature, cents: Number(c.amountCents) }] : [])),
    rate: rateInForce,
    rules: (await timeLimitRules(now)).rules.filter(offered).map((r) => ({ code: r.code, amount: r.amount, unit: r.unit as CalculatorUnit, articles: r.articles })),
  };
}
