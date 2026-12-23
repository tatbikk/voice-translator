// The time-limit engine (prompt, «النواة»; articles 602 to 604 and 639). Pure:
// the rule, the calendar and the instants are given; nothing is read here.
//
// Readings of the text, each tied to its article:
// - FULL counting (art. 602, first paragraph): neither the day of the act nor
//   the last day counts, so the act remains possible during the day after the
//   N-th day.
// - a last day that is a holiday extends to the first working day (art. 602,
//   second paragraph; holidays: art. 603).
// - an act done electronically: counted «بصورة مستمرة إلى غاية منتصف ليل اليوم
//   الأخير» (art. 602, third paragraph; art. 639). How this combines with the
//   two rules above is open (docs/open-questions.md, س1): the table setting
//   electronicCounting carries the reading in force, marked uncertain. While
//   it is marked uncertain, no act closes on the shorter reading: the limit
//   ends on the later of the continuous and the paper readings (decision 88,
//   IR-05), still marked; once the setting is settled, on the setting alone.
// - the time to appear (art. 88 and 89) is a span that must elapse before the
//   hearing: whole days (art. 602, first paragraph); and, when the table cites
//   art. 602 for it, its last whole day extends past a holiday (second
//   paragraph), the reading that protects the defence (art. 6), marked
//   uncertain (س54, V-22, decision 89).
// - an outage on the last day extends the limit to the first day after the
//   platform resumed its service (art. 639).
// - the result carries what it relied on that is not settled (review P1-A-09):
//   the date stays the date computed, and is shown «قيمة مؤقتة غير مؤكدة».
//   A limit opened by a deemed service after a refusal (art. 85) carries what
//   that service relied on too: whether art. 602 extends its tenth day is open
//   (س46), and the table marks the rule uncertain.
import { addDays, addMonths, isHoliday, moroccoDay, moroccoLocal, startOfMoroccoDay, weekday, type HolidayCalendar } from './calendar';
import type { Dated } from './in-force';

export type TimeLimitUnit = 'DAYS' | 'MONTHS' | 'YEARS' | 'HOURS';
export type TimeLimitCounting =
  /** art. 602: whole days, first and last excluded, holiday extension */
  | 'FULL'
  /** a plain calendar count without extension (the tenth day after a refusal, art. 85) */
  | 'CALENDAR'
  /** hours, every hour counts */
  | 'PLAIN_HOURS'
  /** hours, holidays and days off excluded (art. 487) */
  | 'WORKING_HOURS';

export interface TimeLimitRule {
  readonly code: string;
  readonly amount: number;
  readonly unit: TimeLimitUnit;
  readonly counting: TimeLimitCounting;
  /** the event the limit starts from, as an i18n key suffix (deadlines.start.*) */
  readonly startsFrom: string;
  /** a limit whose end the judge sets (art. 6, 77, 124): amount and unit are unused */
  readonly fixedByJudge?: boolean;
  /**
   * the amount is the most the judge may fix («داخل أجل أقصاه خمسة عشر (15) يوما», art. 119; IR-22): the order states the days,
   * counted as the table counts its own; an order that states none runs by the whole amount
   */
  readonly ceiling?: boolean;
  /** what its lapse entails, as an i18n key suffix (deadlines.effect.*) */
  readonly effectOnExpiry: string;
  readonly articles: readonly number[];
  readonly uncertain?: boolean;
  /**
   * The day from which the law the rule transcribes is in force, when a version of the table came to carry it later: an event
   * since that day runs by it (lot 4ز, R4G-7). Absent: the rule governs only the events of its own version's days.
   */
  readonly appliesFrom?: string;
}

/**
 * The rule of a code for an event of the given day: of the table in force that day; else, of the table in force today, when
 * its rule states that it applies from a day not after the event (appliesFrom). Null when neither carries it.
 */
export function limitRuleFor(code: string, day: string, ofDay: TimeLimitRuleSet, today: TimeLimitRuleSet): { readonly set: TimeLimitRuleSet; readonly rule: TimeLimitRule } | null {
  const rule = ofDay.rules.find((r) => r.code === code);
  if (rule) return { set: ofDay, rule };
  const later = today.rules.find((r) => r.code === code);
  return later?.appliesFrom !== undefined && day >= later.appliesFrom ? { set: today, rule: later } : null;
}

export interface Setting<T> {
  readonly value: T;
  readonly uncertain: boolean;
  readonly articles: readonly number[];
}

export interface TimeLimitRuleSet extends Dated {
  readonly source: string;
  readonly settings: {
    readonly electronicCounting: Setting<'CONTINUOUS_TO_END_OF_LAST_DAY' | 'AS_PAPER'>;
    readonly weekendIsHoliday: Setting<boolean>;
  };
  readonly rules: readonly TimeLimitRule[];
}

/**
 * An outage of the platform the register recorded (art. 639; decisions 110 and 111). An ongoing one is
 * given with `to` at the platform time of the computation.
 */
export interface Outage {
  /** the register's row; absent in the rule tests */
  readonly id?: string;
  readonly from: Date;
  readonly to: Date;
  /** the official bulletin of the outage is recorded (art. 639, third paragraph): its extension is settled */
  readonly settled?: boolean;
}

export interface OutageExtension {
  readonly lastDay: string;
  readonly steps: readonly TimeLimitStep[];
  /** the outages the extension relied on, in the order they extended it */
  readonly outageIds: readonly string[];
  /** an outage it relied on has no recorded bulletin: «قيمة مؤقتة غير مؤكدة» until the judge confirms it */
  readonly provisional: boolean;
}

export type TimeLimitStep =
  | { readonly kind: 'START'; readonly day: string }
  | { readonly kind: 'COUNT'; readonly day: string }
  | { readonly kind: 'LAST_DAY_EXCLUDED'; readonly day: string }
  | { readonly kind: 'ELECTRONIC_CONTINUOUS'; readonly day: string }
  /** while the electronic counting is uncertain: the two readings, the later one closes the limit (IR-05) */
  | { readonly kind: 'ELECTRONIC_LONGER_READING'; readonly continuous: string; readonly paper: string }
  | { readonly kind: 'FIXED_BY_JUDGE'; readonly day: string }
  | { readonly kind: 'HOLIDAY_EXTENSION'; readonly from: string; readonly to: string }
  | { readonly kind: 'OUTAGE_EXTENSION'; readonly from: string; readonly to: string }
  | { readonly kind: 'HOURS'; readonly hours: number; readonly workingOnly: boolean };

/** What a computed limit relied on that is not settled; any of them makes the result uncertain. */
export type TimeLimitUncertainty =
  /** the rule itself is marked uncertain in its table */
  | { readonly kind: 'RULE' }
  /** the limit starts from a deemed service whose rule is marked uncertain (art. 85, س46): that rule, not the limit's */
  | { readonly kind: 'DEEMED_SERVICE'; readonly rule: string }
  /** how art. 602 counts a limit for an act done electronically (س1) */
  | { readonly kind: 'ELECTRONIC_COUNTING' }
  /** whether the last whole day of the time to appear extends past a holiday (art. 602, second paragraph; س54) */
  | { readonly kind: 'APPEARANCE_EXTENSION' }
  /** Saturday and Sunday as days off (art. 603, س32) decided whether these days count */
  | { readonly kind: 'WEEKEND'; readonly days: readonly string[] }
  /** an estimated religious holiday (س33), or the day before or after one, was looked at */
  | { readonly kind: 'ESTIMATED_HOLIDAY'; readonly days: readonly string[] }
  /**
   * an outage the register recorded extended the last day (art. 639) and its bulletin is not recorded:
   * provisional until the judge confirms it in the file or the bulletin is recorded (decision 111)
   */
  | { readonly kind: 'OUTAGE'; readonly outageIds: readonly string[] }
  /**
   * the limit runs from a receipt notice issued in an account that is not a lawyer's professional account (the
   * litigant's, art. 627; the institutional account, art. 626): art. 629 ties the receipt notice to the professional
   * account alone (open question 2; lot 5د)
   */
  | { readonly kind: 'RECEIPT_NOTICE' }
  /** the time to appear of a party whose place is unknown, taken as the longest (arts. 88 and 89; open question 88) */
  | { readonly kind: 'APPEARANCE_PLACE' }
  /** days past the last day the holiday table covers were looked at (review P1-A-08) */
  | { readonly kind: 'BEYOND_CALENDAR'; readonly coversUntil: string | null; readonly days: readonly string[] };

export interface TimeLimitResult {
  readonly startsAt: Date;
  /** exclusive: the limit is open while now < endsAt */
  readonly endsAt: Date;
  /** the last day on which the act is possible (Morocco) */
  readonly lastDay: string;
  /** the last day before any outage extended it (art. 639): the register's outages apply on top of it */
  readonly baseLastDay: string;
  /** the outages that extended it */
  readonly outageIds: readonly string[];
  readonly steps: readonly TimeLimitStep[];
  readonly articles: readonly number[];
  /** empty when the result relies on nothing unsettled */
  readonly uncertainties: readonly TimeLimitUncertainty[];
}

export interface TimeLimitInput {
  readonly rule: TimeLimitRule;
  readonly settings: TimeLimitRuleSet['settings'];
  /** the event the limit starts from (in service: the established date of receipt) */
  readonly trigger: Date;
  readonly electronic: boolean;
  readonly calendar: HolidayCalendar;
  readonly outages?: readonly Outage[];
  /** the day the judge set, for a limit fixed by the judge */
  readonly fixedDate?: string;
  /** the days the judge fixed under the ceiling of the rule (IR-22); absent: the rule's own amount */
  readonly days?: number;
  /** what the start itself relied on that is not settled: a deemed service after a refusal (art. 85, س46) */
  readonly startUncertainties?: readonly TimeLimitUncertainty[];
}

/**
 * The calendar as the engine reads it: the weekend counts only when the table
 * says so, and every day looked at is remembered, so that the result can say
 * what it relied on.
 */
interface CalendarReader {
  isHoliday(day: string): boolean;
  uncertainties(input: TimeLimitInput, electronicCountingUsed: boolean): TimeLimitUncertainty[];
}

/** An estimated holiday may be announced a day earlier or later: the days next to it are uncertain too. */
const ESTIMATE_MARGIN_DAYS = 1;

function calendarReader(calendar: HolidayCalendar, settings: TimeLimitRuleSet['settings']): CalendarReader {
  const effective: HolidayCalendar = settings.weekendIsHoliday.value ? calendar : { ...calendar, weekendDays: [] };
  const looked = new Set<string>();
  const near = new Set<string>();
  for (const estimated of calendar.uncertainDates) {
    for (let d = -ESTIMATE_MARGIN_DAYS; d <= ESTIMATE_MARGIN_DAYS; d += 1) near.add(addDays(estimated, d));
  }
  return {
    isHoliday(day) {
      looked.add(day);
      return isHoliday(effective, day);
    },
    uncertainties(input, electronicCountingUsed) {
      const days = [...looked].sort();
      const found: TimeLimitUncertainty[] = [...(input.startUncertainties ?? [])];
      if (input.rule.uncertain) found.push({ kind: 'RULE' });
      if (electronicCountingUsed && settings.electronicCounting.uncertain) found.push({ kind: 'ELECTRONIC_COUNTING' });
      const weekend = days.filter((d) => calendar.weekendDays.includes(weekday(d)) && !calendar.dates.includes(d));
      if (weekend.length > 0 && settings.weekendIsHoliday.uncertain) found.push({ kind: 'WEEKEND', days: weekend });
      const estimated = days.filter((d) => near.has(d));
      if (estimated.length > 0) found.push({ kind: 'ESTIMATED_HOLIDAY', days: estimated });
      const beyond = days.filter((d) => calendar.coversUntil === null || d > calendar.coversUntil);
      if (beyond.length > 0) found.push({ kind: 'BEYOND_CALENDAR', coversUntil: calendar.coversUntil, days: beyond });
      return found;
    },
  };
}

/** More days off in a row than any calendar has: past it the calendar is wrong, and no limit is given. */
const MAX_DAYS_OFF = 60;

function extendPastHolidays(calendar: CalendarReader, day: string, steps: TimeLimitStep[]): string {
  let current = day;
  for (let n = 0; calendar.isHoliday(current); n += 1) {
    if (n >= MAX_DAYS_OFF) throw new RangeError('no working day in the calendar');
    current = addDays(current, 1);
  }
  if (current !== day) steps.push({ kind: 'HOLIDAY_EXTENSION', from: day, to: current });
  return current;
}

function hoursLimit(input: TimeLimitInput, calendar: CalendarReader, steps: TimeLimitStep[]): Date {
  const { rule, trigger } = input;
  steps.push({ kind: 'HOURS', hours: rule.amount, workingOnly: rule.counting === 'WORKING_HOURS' });
  if (rule.counting !== 'WORKING_HOURS') return new Date(trigger.getTime() + rule.amount * 3_600_000);
  let remaining = rule.amount * 3_600_000;
  let cursor = trigger;
  for (let guard = 0; remaining > 0 && guard < 1000; guard += 1) {
    const day = moroccoDay(cursor);
    const next = startOfMoroccoDay(addDays(day, 1));
    if (calendar.isHoliday(day)) {
      cursor = next;
      continue;
    }
    const available = next.getTime() - cursor.getTime();
    if (available >= remaining) return new Date(cursor.getTime() + remaining);
    remaining -= available;
    cursor = next;
  }
  return cursor;
}

/** Whether the judge may fix these days for the limit: whole, at least one, never above the ceiling of the table (IR-22). */
export function daysUnderCeiling(rule: TimeLimitRule, days: number): boolean {
  return rule.ceiling === true && rule.unit === 'DAYS' && Number.isInteger(days) && days >= 1 && days <= rule.amount;
}

export function computeTimeLimit(input: TimeLimitInput): TimeLimitResult {
  if (input.days !== undefined && !daysUnderCeiling(input.rule, input.days)) throw new RangeError(`time limit ${input.rule.code}: ${String(input.days)} days are not under its ceiling`);
  const rule = input.days === undefined ? input.rule : { ...input.rule, amount: input.days };
  const { settings, trigger, electronic } = input;
  const calendar = calendarReader(input.calendar, settings);
  const steps: TimeLimitStep[] = [];
  const startDay = moroccoDay(trigger);
  steps.push({ kind: 'START', day: startDay });

  if (rule.unit === 'HOURS' && !rule.fixedByJudge) {
    const endsAt = hoursLimit(input, calendar, steps);
    const local = moroccoLocal(endsAt);
    const lastDay = local.hour === 0 && local.minute === 0 && local.second === 0 ? addDays(moroccoDay(endsAt), -1) : moroccoDay(endsAt);
    // A limit in hours ends at an hour, not with a day (art. 639 extends a last day): no outage applies to it.
    return { startsAt: trigger, endsAt, lastDay, baseLastDay: lastDay, outageIds: [], steps, articles: rule.articles, uncertainties: calendar.uncertainties(input, false) };
  }

  let lastDay: string;
  let electronicCountingUsed = false;
  if (rule.fixedByJudge) {
    if (!input.fixedDate) throw new Error(`time limit ${rule.code}: the judge's date is required`);
    steps.push({ kind: 'FIXED_BY_JUDGE', day: input.fixedDate });
    lastDay = extendPastHolidays(calendar, input.fixedDate, steps);
  } else {
    const counted =
      rule.unit === 'DAYS' ? addDays(startDay, rule.amount) : addMonths(startDay, rule.unit === 'MONTHS' ? rule.amount : rule.amount * 12);
    steps.push({ kind: 'COUNT', day: counted });
    const continuous = electronic && settings.electronicCounting.value === 'CONTINUOUS_TO_END_OF_LAST_DAY';
    electronicCountingUsed = electronic && rule.counting !== 'CALENDAR';
    if (rule.counting === 'CALENDAR') {
      lastDay = counted;
    } else if (continuous && settings.electronicCounting.uncertain) {
      // Not settled (س1): the later reading closes the act (IR-05); both are kept in the steps.
      const paperSteps: TimeLimitStep[] = [];
      const paper = extendPastHolidays(calendar, addDays(counted, 1), paperSteps);
      steps.push({ kind: 'ELECTRONIC_LONGER_READING', continuous: counted, paper });
      lastDay = paper > counted ? paper : counted;
    } else if (continuous) {
      steps.push({ kind: 'ELECTRONIC_CONTINUOUS', day: counted });
      lastDay = counted;
    } else {
      const excluded = addDays(counted, 1);
      steps.push({ kind: 'LAST_DAY_EXCLUDED', day: excluded });
      lastDay = extendPastHolidays(calendar, excluded, steps);
    }
  }

  const baseLastDay = lastDay;
  const extension = extendForOutages(baseLastDay, input.outages ?? []);
  steps.push(...extension.steps);
  lastDay = extension.lastDay;
  const uncertainties = calendar.uncertainties(input, electronicCountingUsed);

  return {
    startsAt: trigger,
    endsAt: startOfMoroccoDay(addDays(lastDay, 1)),
    lastDay,
    baseLastDay,
    outageIds: extension.outageIds,
    steps,
    articles: rule.articles,
    uncertainties: extension.provisional ? [...uncertainties, { kind: 'OUTAGE', outageIds: extension.outageIds }] : uncertainties,
  };
}

/**
 * Art. 639, second paragraph: «في حالة تعذر الولوج إلى المنصة الإلكترونية في اليوم الأخير من الأجل القانوني،
 * يمدد هذا الأجل إلى أول يوم يلي استئناف المنصة تقديم خدماتها بكيفية عادية». An outage that met the last day
 * extends it to the day after the platform resumed; one that meets the extended day extends it again, whatever
 * the order the outages are given in. Never shortens. The extension is provisional while an outage it relied on
 * has no recorded bulletin (decision 111): the later day governs meanwhile, as IR-05, so that no act closes on
 * the original day.
 */
export function extendForOutages(baseLastDay: string, outages: readonly Outage[]): OutageExtension {
  const sorted = [...outages].sort((a, b) => a.from.getTime() - b.from.getTime());
  const steps: TimeLimitStep[] = [];
  const outageIds: string[] = [];
  let lastDay = baseLastDay;
  let provisional = false;
  for (let changed = true; changed; ) {
    changed = false;
    for (const outage of sorted) {
      const dayStart = startOfMoroccoDay(lastDay).getTime();
      const dayEnd = startOfMoroccoDay(addDays(lastDay, 1)).getTime();
      if (outage.from.getTime() >= dayEnd || outage.to.getTime() <= dayStart) continue;
      const resumed = addDays(moroccoDay(outage.to), 1);
      if (resumed <= lastDay) continue;
      steps.push({ kind: 'OUTAGE_EXTENSION', from: lastDay, to: resumed });
      if (outage.id !== undefined && !outageIds.includes(outage.id)) outageIds.push(outage.id);
      if (outage.settled !== true) provisional = true;
      lastDay = resumed;
      changed = true;
    }
  }
  return { lastDay, steps, outageIds, provisional };
}

/**
 * The day a refused summons counts as duly delivered: the tenth day after the
 * refusal (art. 85), never extended (the table's reading, marked uncertain
 * while س46 is open). What it relies on goes to the limit it opens
 * (startUncertainties of computeTimeLimit).
 */
export function deemedServiceDate(refusalAt: Date, rule: TimeLimitRule): { day: string; at: Date; uncertainties: readonly TimeLimitUncertainty[] } {
  const day = addDays(moroccoDay(refusalAt), rule.amount);
  return { day, at: startOfMoroccoDay(day), uncertainties: rule.uncertain ? [{ kind: 'DEEMED_SERVICE', rule: rule.code }] : [] };
}

/**
 * Whether the tenth day after a refusal has come for a party (art. 85: «يعتبر الاستدعاء مسلما تسليما صحيحا… في اليوم العاشر
 * الموالي لتاريخ الرفض»; review of lot 6ج, R6C-11 and R6C-5): on that day counted from the date of the refusal, never
 * before; never for a party whose service the rapporteur established exhausted; never for a party served by a later
 * envelope before that day, whose time to appear already runs from its service (lot 7, F3-36).
 */
export type DeemedServiceDue =
  | { readonly due: true; readonly tenth: { day: string; at: Date; uncertainties: readonly TimeLimitUncertainty[] } }
  | { readonly due: false; readonly reason: 'NOT_YET' | 'EXHAUSTED' | 'SERVED_LATER' };

export function deemedServiceDue(input: {
  readonly refusedAt: Date;
  readonly rule: TimeLimitRule;
  readonly now: Date;
  readonly partyFacts: readonly string[];
  /** the party was served by another envelope of the same purpose after this refusal */
  readonly servedAfterRefusal: boolean;
}): DeemedServiceDue {
  if (input.partyFacts.includes('SERVICE_EXHAUSTED')) return { due: false, reason: 'EXHAUSTED' };
  if (input.servedAfterRefusal) return { due: false, reason: 'SERVED_LATER' };
  const tenth = deemedServiceDate(input.refusedAt, input.rule);
  if (tenth.day > moroccoDay(input.now)) return { due: false, reason: 'NOT_YET' };
  return { due: true, tenth };
}

export interface AppearanceCheck {
  /** the first day a hearing may be held: the day after the last whole day of the time to appear */
  readonly earliestHearingDay: string;
  readonly respected: boolean;
  readonly steps: readonly TimeLimitStep[];
  /** what the earliest day relied on that is not settled */
  readonly uncertainties: readonly TimeLimitUncertainty[];
}

/**
 * The time to appear between a service and a hearing (art. 88 and 89): whole
 * days, neither the day of service nor the day of the hearing counting (art.
 * 602, first paragraph). When the rule cites art. 602, its last whole day
 * extends past a holiday (second paragraph), marked uncertain (س54, V-22).
 */
export function appearanceCheck(input: {
  readonly rule: TimeLimitRule;
  readonly settings: TimeLimitRuleSet['settings'];
  readonly servedDay: string;
  readonly hearingDay: string;
  readonly calendar: HolidayCalendar;
}): AppearanceCheck {
  const { rule, settings, servedDay, hearingDay } = input;
  const calendar = calendarReader(input.calendar, settings);
  const steps: TimeLimitStep[] = [{ kind: 'START', day: servedDay }];
  const counted = rule.unit === 'DAYS' ? addDays(servedDay, rule.amount) : addMonths(servedDay, rule.unit === 'MONTHS' ? rule.amount : rule.amount * 12);
  steps.push({ kind: 'COUNT', day: counted });
  const extends602 = rule.articles.includes(602);
  const lastWholeDay = extends602 ? extendPastHolidays(calendar, counted, steps) : counted;
  const earliestHearingDay = addDays(lastWholeDay, 1);
  const base = calendar.uncertainties({ rule, settings, trigger: new Date(0), electronic: false, calendar: input.calendar }, false);
  const uncertainties = lastWholeDay !== counted ? [...base, { kind: 'APPEARANCE_EXTENSION' as const }] : base;
  return { earliestHearingDay, respected: hearingDay >= earliestHearingDay, steps, uncertainties };
}

/** How far back the last day of service is looked for: no time to appear is longer (art. 89). */
const LAST_SERVICE_SEARCH_DAYS = 400;

/**
 * The last day a summons may be served and still leave the whole time to appear before the hearing (arts. 88 and
 * 89; conception, «تنبيه الأجل الفاصل عن الجلسة»; lot 6أ): the latest day of service the appearance check respects.
 * A script; the place of the party, which gives the rule, stays the bailiff's and the court's to judge. Null when no
 * day within the search does.
 */
export function lastServiceDay(input: {
  readonly rule: TimeLimitRule;
  readonly settings: TimeLimitRuleSet['settings'];
  readonly hearingDay: string;
  readonly calendar: HolidayCalendar;
}): string | null {
  return lastServiceDayCheck(input).day;
}

/**
 * The last day of service and what it relies on that is not settled: the uncertainties of the appearance check of that
 * day (a rule, a weekend, an estimated holiday, a day beyond the calendar, an extension: F3-27, lot 6ب). None without a day.
 */
export function lastServiceDayCheck(input: {
  readonly rule: TimeLimitRule;
  readonly settings: TimeLimitRuleSet['settings'];
  readonly hearingDay: string;
  readonly calendar: HolidayCalendar;
}): { readonly day: string | null; readonly uncertainties: readonly TimeLimitUncertainty[] } {
  for (let back = 1; back <= LAST_SERVICE_SEARCH_DAYS; back += 1) {
    const servedDay = addDays(input.hearingDay, -back);
    const check = appearanceCheck({ rule: input.rule, settings: input.settings, servedDay, hearingDay: input.hearingDay, calendar: input.calendar });
    if (check.respected) return { day: servedDay, uncertainties: check.uncertainties };
  }
  return { day: null, uncertainties: [] };
}
