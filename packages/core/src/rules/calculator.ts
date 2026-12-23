// The sums of the judge's calculator (Phase 4, lot 4ك; conception, line 355: «الفوائد والتعويضات اليومية والمجاميع، وتعرض خطوات
// الحساب»). Pure and exact: every product is made of whole numbers of any size, so that no cent is lost on a large sum. The time
// limits are the engine's (time-limits.ts). An aid: nothing here is a decision of the court.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 100 billion dirhams: more than any sum of a file, and a whole number a result keeps exactly. */
export const CALCULATOR_MAX_CENTS = 10_000_000_000_000;
/** 100 %: no legal rate reaches it. */
export const CALCULATOR_MAX_BASIS_POINTS = 10_000;
/** A century and a half: more than any period of a file (art. 449: thirty years). */
export const CALCULATOR_MAX_DAYS = 55_000;

/** Whether the text names a day of the calendar: «2026-02-31» names none. */
export function isCalendarDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const at = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
}

/** The days from one day to another, the first counted and the last not; neither may be out of the calendar, nor the period reversed. */
export function periodDays(from: string, to: string): number {
  if (!isCalendarDay(from) || !isCalendarDay(to)) throw new Error('not a calendar day');
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  if (days < 0) throw new Error('the period ends before it starts');
  if (days > CALCULATOR_MAX_DAYS) throw new Error('the period is too long');
  return days;
}

function whole(cents: number): bigint {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > CALCULATOR_MAX_CENTS) throw new Error('not a sum of the platform');
  return BigInt(cents);
}

function exact(value: bigint): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error('the result is out of bounds');
  return n;
}

/** principal × rate × days ÷ (10,000 × 365), to the nearest cent, half a cent up. */
export function interestCents(principalCents: number, annualRateBasisPoints: number, days: number): number {
  if (!Number.isInteger(annualRateBasisPoints) || annualRateBasisPoints < 0 || annualRateBasisPoints > CALCULATOR_MAX_BASIS_POINTS) throw new Error('not a rate');
  const numerator = whole(principalCents) * BigInt(annualRateBasisPoints) * BigInt(days);
  return exact((numerator * 2n + 3_650_000n) / 7_300_000n);
}

/** Simple interest by days, on a year of 365 (interest.ts). */
export function simpleInterest(input: { readonly principalCents: number; readonly annualRateBasisPoints: number; readonly from: string; readonly to: string }): { readonly days: number; readonly cents: number } {
  const days = periodDays(input.from, input.to);
  return { days, cents: interestCents(input.principalCents, input.annualRateBasisPoints, days) };
}

/** A sum by day, over the days of a period. */
export function dailyCompensation(input: { readonly dailyCents: number; readonly from: string; readonly to: string }): { readonly days: number; readonly cents: number } {
  const days = periodDays(input.from, input.to);
  return { days, cents: exact(whole(input.dailyCents) * BigInt(days)) };
}

/** The total of sums, those to subtract negative. */
export function sumOfAmounts(cents: readonly number[]): number {
  return exact(cents.reduce((total, c) => total + (c < 0 ? -whole(-c) : whole(c)), 0n));
}
