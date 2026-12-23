// Runs packages/core/rules-tests/time-limits.md against the time-limit engine
// and the rule table in force (rules/time-limits.json).
import { describe, expect, it } from 'vitest';
import {
  addDays,
  appearanceCheck,
  computeTimeLimit,
  limitRuleFor,
  deadlineState,
  deemedServiceDate,
  moroccoDay,
  moroccoInstant,
  ruleInForce,
  type DeadlineCode,
  type HolidayCalendar,
  type TimeLimitResult,
  type TimeLimitRule,
  type TimeLimitRuleSet,
  type TimeLimitStep,
  type TimeLimitUncertainty,
} from '../../src/index';
import { readRules, rows, tablesOf, yes } from './md-tables';

const FILE = 'time-limits.md';
const sets = readRules<TimeLimitRuleSet[]>('time-limits.json');
const calendar: HolidayCalendar = {
  dates: rows(FILE, 'العطل المعتمدة في هذه الحالات').map(([date]) => date ?? ''),
  weekendDays: [6, 0],
  uncertainDates: [],
  coversUntil: '2027-12-31',
};

function ruleAt(code: string, date: string) {
  const set = ruleInForce(sets, date);
  if (!set) return null;
  const rule = set.rules.find((r) => r.code === code);
  if (!rule) throw new Error(`no rule ${code} in ${set.version}`);
  return { set, rule };
}

/** The articles of a «السند» cell: «م 204 و602 و603» is [204, 602, 603]. */
function articlesOf(cell: string): number[] {
  const parts = cell.startsWith('م ') ? cell.slice(2).split(' و') : [];
  if (parts.length === 0 || !parts.every((p) => /^\d+$/.test(p))) throw new Error(`«السند» not read: «${cell}»`);
  return parts.map(Number);
}

/** Art. 602, second paragraph: a last day that is a holiday extends to the first working day. */
const HOLIDAY_EXTENSION_ARTICLE = 602;

/** What happened in the computation of a case, which alone may add articles to those of its rules. */
interface Computed {
  /** the act was done electronically, or an outage was declared (art. 602, third paragraph, and 639) */
  readonly electronic: boolean;
  readonly steps: readonly TimeLimitStep[];
}

/**
 * The «السند» of a case against the table (independent review IR-19, and the
 * review of its fix): every article of the rules applied is cited, and nothing
 * else but what the computation used: art. 602 and the holidays' article (603)
 * when the last day was carried past a holiday, and the electronic counting's
 * articles (602, 639) for an act done electronically.
 */
function expectBasis(cell: string | undefined, set: TimeLimitRuleSet, applied: readonly TimeLimitRule[], computed: Computed): void {
  const cited = articlesOf(cell ?? '');
  for (const rule of applied) {
    for (const article of rule.articles) expect(cited, `«${cell ?? ''}» cites art. ${String(article)} of ${rule.code}`).toContain(article);
  }
  const extended = computed.steps.some((s) => s.kind === 'HOLIDAY_EXTENSION');
  const allowed = new Set([
    ...applied.flatMap((r) => r.articles),
    ...(extended ? [HOLIDAY_EXTENSION_ARTICLE, ...set.settings.weekendIsHoliday.articles] : []),
    ...(computed.electronic ? set.settings.electronicCounting.articles : []),
  ]);
  expect(
    cited.filter((a) => !allowed.has(a)),
    `«${cell ?? ''}» cites only articles of ${applied.map((r) => r.code).join(', ')}${extended ? ', of the holiday extension' : ''}${computed.electronic ? ', of the electronic counting' : ''}`,
  ).toEqual([]);
}

// Review P1-A-08 and P1-A-09: what the result relied on that is not settled.
const REASONS: Readonly<Record<string, TimeLimitUncertainty['kind'] | null>> = {
  'لا شيء': null,
  'السبت والأحد': 'WEEKEND',
  'عطلة تقديرية': 'ESTIMATED_HOLIDAY',
  'احتساب الأجل الإلكتروني': 'ELECTRONIC_COUNTING',
  'تجاوز أفق قائمة العطل': 'BEYOND_CALENDAR',
  'قاعدة غير مؤكدة': 'RULE',
  'تسليم حكمي غير مؤكد': 'DEEMED_SERVICE',
};

/** The «قيمة مؤقتة غير مؤكدة» and «ما بني عليه» cells of a case against the result. */
function expectUncertainty(result: TimeLimitResult, flagged: string | undefined, reasons: string): void {
  expect(result.uncertainties.length > 0, `flagged «${flagged ?? ''}»`).toBe(yes(flagged));
  const kinds = reasons.split('، ').map((r) => {
    if (!(r in REASONS)) throw new Error(`unknown reason «${r}»`);
    return REASONS[r];
  });
  expect(result.uncertainties.map((u) => u.kind).sort()).toEqual(kinds.filter((k) => k !== null).sort());
}

/**
 * A limit counted in days, months or years ends at 00:00 in Morocco of the day
 * after its last day: open an instant before, elapsed at it (review IR-19).
 */
function expectEndOfLastDay(result: TimeLimitResult, code: string): void {
  const end = moroccoInstant(`${addDays(result.lastDay, 1)} 00:00`);
  expect(result.endsAt.toISOString(), `${code} ends at midnight at the end of ${result.lastDay}`).toBe(end.toISOString());
  const deadlines = [{ code: code as DeadlineCode, partyId: null, endsAt: result.endsAt }];
  expect(deadlineState(deadlines, code as DeadlineCode, null, new Date(end.getTime() - 1)), 'open a millisecond before its end').toBe('OPEN');
  expect(deadlineState(deadlines, code as DeadlineCode, null, end), 'elapsed at its end').toBe('ELAPSED');
}

describe('time limits in plain language', () => {
  for (const [caseText, code = '', date = '', electronic, expected, basis] of rows(FILE, 'الآجال بالأيام والأشهر والسنوات')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, date);
      if (expected === 'لا قاعدة سارية') {
        expect(found).toBeNull();
        // The entry into force of the law (art. 643), before which no table is in force.
        expect(articlesOf(basis ?? '')).toEqual([643]);
        return;
      }
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: moroccoInstant(`${date} 10:00`),
        electronic: yes(electronic),
        calendar,
      });
      expect(result.lastDay).toBe(expected);
      expectEndOfLastDay(result, code);
      expectBasis(basis, found.set, [found.rule], { electronic: yes(electronic), steps: result.steps });
    });
  }

  // IR-22 (art. 119): the days the judge fixes under the ceiling of the table, counted whole as the table counts its own.
  for (const [caseText, code = '', date = '', days, expected, basis] of rows(FILE, 'الأجل الذي يحدده القاضي داخل سقف')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, date);
      if (!found) throw new Error('no rule in force');
      const compute = () => computeTimeLimit({ rule: found.rule, settings: found.set.settings, trigger: moroccoInstant(`${date} 10:00`), electronic: false, calendar, days: Number(days) });
      if (expected === 'مرفوض') {
        expect(compute).toThrow(/ceiling/);
        return;
      }
      const result = compute();
      expect(result.lastDay).toBe(expected);
      expectBasis(basis, found.set, [found.rule], { electronic: false, steps: result.steps });
    });
  }

  for (const [caseText, code = '', at = '', electronic, expected, endsAt = '', flagged, reasons = '', basis] of rows(FILE, 'حدود الأجل')) {
    it(caseText ?? '', () => {
      const trigger = moroccoInstant(at);
      // A case a few minutes after midnight in Morocco is still the day before in UTC: the case tests that.
      if (at.endsWith(' 00:10')) expect(trigger.toISOString().slice(0, 10), 'the UTC day is the day before').toBe(addDays(at.slice(0, 10), -1));
      expect(moroccoDay(trigger)).toBe(at.slice(0, 10));
      const found = ruleAt(code, at.slice(0, 10));
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({ rule: found.rule, settings: found.set.settings, trigger, electronic: yes(electronic), calendar });
      expect(result.lastDay).toBe(expected);
      expect(result.endsAt.toISOString()).toBe(moroccoInstant(endsAt).toISOString());
      expectEndOfLastDay(result, code);
      // An electronic act relies on the counting still open (س1), a day past the list's horizon on that horizon.
      expectUncertainty(result, flagged, reasons);
      expectBasis(basis, found.set, [found.rule], { electronic: yes(electronic), steps: result.steps });
    });
  }

  for (const [caseText, code = '', date = '', expected, basis] of rows(FILE, 'الآجال التي يحددها القاضي')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, '2027-03-15');
      if (!found) throw new Error('no rule in force');
      expect(found.rule.fixedByJudge).toBe(true);
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: moroccoInstant('2027-03-15 10:00'),
        fixedDate: date,
        electronic: false,
        calendar,
      });
      expect(result.lastDay).toBe(expected);
      expectEndOfLastDay(result, code);
      expectBasis(basis, found.set, [found.rule], { electronic: false, steps: result.steps });
    });
  }

  for (const [caseText, code = '', at = '', expected, basis] of rows(FILE, 'الآجال بالساعات')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, at.slice(0, 10));
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: moroccoInstant(at),
        electronic: false,
        calendar,
      });
      expect(result.endsAt.getTime()).toBe(moroccoInstant(expected ?? '').getTime());
      expectBasis(basis, found.set, [found.rule], { electronic: false, steps: result.steps });
    });
  }

  for (const [caseText, code = '', date = '', from = '', to = '', expected, basis] of rows(FILE, 'تعذر الولوج إلى المنصة')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, date);
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: moroccoInstant(`${date} 10:00`),
        electronic: true,
        calendar,
        outages: [{ from: moroccoInstant(from), to: moroccoInstant(to) }],
      });
      expect(result.lastDay).toBe(expected);
      expectEndOfLastDay(result, code);
      expectBasis(basis, found.set, [found.rule], { electronic: true, steps: result.steps });
    });
  }

  for (const [caseText, served = '', hearing = '', place, earliest, respected, flagged, basis] of rows(FILE, 'أجل الحضور')) {
    it(caseText ?? '', () => {
      const code = place === 'داخل الدائرة' ? 'APPEARANCE_IN_DISTRICT' : place === 'خارج المملكة' ? 'APPEARANCE_ABROAD' : 'APPEARANCE_IN_KINGDOM';
      const found = ruleAt(code, served);
      if (!found) throw new Error('no rule in force');
      const check = appearanceCheck({ rule: found.rule, settings: found.set.settings, servedDay: served, hearingDay: hearing, calendar });
      expect(check.earliestHearingDay).toBe(earliest);
      expect(check.respected).toBe(yes(respected));
      expect(check.uncertainties.length > 0, `flagged «${flagged ?? ''}»`).toBe(yes(flagged));
      expectBasis(basis, found.set, [found.rule], { electronic: false, steps: check.steps });
    });
  }

  it('reads the extension of the time to appear from the table: a rule that does not cite art. 602 counts whole days alone (V-22)', () => {
    const found = ruleAt('APPEARANCE_IN_DISTRICT', '2027-03-01');
    if (!found) throw new Error('no rule in force');
    const withoutArticle = { ...found.rule, articles: [88] };
    const check = appearanceCheck({ rule: withoutArticle, settings: found.set.settings, servedDay: '2027-03-01', hearingDay: '2027-03-08', calendar });
    expect(check.earliestHearingDay).toBe('2027-03-07');
    expect(check.respected).toBe(true);
    expect(check.steps.some((s) => s.kind === 'HOLIDAY_EXTENSION')).toBe(false);
    // The extension, when the rule cites art. 602, is marked as the reading it relies on.
    const extended = appearanceCheck({ rule: found.rule, settings: found.set.settings, servedDay: '2027-03-01', hearingDay: '2027-03-09', calendar });
    expect(extended.uncertainties.map((u) => u.kind)).toContain('APPEARANCE_EXTENSION');
  });

  it('closes an electronic limit on the longer reading while the electronic counting is marked uncertain, and on the setting alone once it is settled (IR-05)', () => {
    const found = ruleAt('APPEAL', '2027-03-01');
    if (!found) throw new Error('no rule in force');
    const trigger = moroccoInstant('2027-03-01 10:00');
    const uncertain = computeTimeLimit({ rule: found.rule, settings: found.set.settings, trigger, electronic: true, calendar });
    expect(found.set.settings.electronicCounting).toMatchObject({ value: 'CONTINUOUS_TO_END_OF_LAST_DAY', uncertain: true });
    expect(uncertain.lastDay).toBe('2027-04-01');
    expect(uncertain.steps).toContainEqual({ kind: 'ELECTRONIC_LONGER_READING', continuous: '2027-03-31', paper: '2027-04-01' });
    expect(uncertain.uncertainties.map((u) => u.kind)).toContain('ELECTRONIC_COUNTING');
    const settled = computeTimeLimit({
      rule: found.rule,
      settings: { ...found.set.settings, electronicCounting: { ...found.set.settings.electronicCounting, uncertain: false } },
      trigger,
      electronic: true,
      calendar,
    });
    expect(settled.lastDay).toBe('2027-03-31');
    expect(settled.steps.some((s) => s.kind === 'ELECTRONIC_LONGER_READING')).toBe(false);
    // A paper limit is not touched.
    expect(computeTimeLimit({ rule: found.rule, settings: found.set.settings, trigger, electronic: false, calendar }).lastDay).toBe('2027-04-01');
  });

  const uncertainCalendar: HolidayCalendar = {
    dates: rows(FILE, 'العطل في حالات القيم المؤقتة').map(([date]) => date ?? ''),
    uncertainDates: rows(FILE, 'العطل في حالات القيم المؤقتة')
      .filter(([, , estimated]) => yes(estimated))
      .map(([date]) => date ?? ''),
    weekendDays: [6, 0],
    coversUntil: rows(FILE, 'أفق قائمة العطل في هذه الحالات')[0]?.[0] ?? null,
  };
  for (const [caseText, code = '', date = '', electronic, expected, flagged, reasons = '', basis] of rows(FILE, 'حالات القيم المؤقتة')) {
    it(caseText ?? '', () => {
      const found = ruleAt(code, date);
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: moroccoInstant(`${date} 10:00`),
        electronic: yes(electronic),
        calendar: uncertainCalendar,
      });
      expect(result.lastDay).toBe(expected);
      expectEndOfLastDay(result, code);
      expectBasis(basis, found.set, [found.rule], { electronic: yes(electronic), steps: result.steps });
      expectUncertainty(result, flagged, reasons);
    });
  }

  // The tenth day after a refusal (art. 85): whether art. 602 extends it is open (س46), so the
  // deemed service and every limit it opens carry the mark, with what the limit itself relied on.
  for (const [caseText, refusal = '', deemed = '', code = '', expected, flagged, reasons = '', basis] of rows(FILE, 'رفض التسلم في حالات القيم المؤقتة')) {
    it(caseText ?? '', () => {
      const deemedRule = ruleAt('DEEMED_SERVICE_AFTER_REFUSAL', refusal);
      if (!deemedRule) throw new Error('no rule in force');
      const servedAt = deemedServiceDate(moroccoInstant(`${refusal} 10:00`), deemedRule.rule);
      expect(servedAt.day).toBe(deemed);
      // Served from the first instant of the tenth day, in Morocco.
      expect(servedAt.at.toISOString()).toBe(moroccoInstant(`${deemed} 00:00`).toISOString());
      // Its own kind, naming its rule: the rule of the limit it opens is not the uncertain one (review of IR-19).
      expect(servedAt.uncertainties, 'the deemed service carries the mark of its rule').toEqual([{ kind: 'DEEMED_SERVICE', rule: 'DEEMED_SERVICE_AFTER_REFUSAL' }]);
      const found = ruleAt(code, servedAt.day);
      if (!found) throw new Error('no rule in force');
      const result = computeTimeLimit({
        rule: found.rule,
        settings: found.set.settings,
        trigger: servedAt.at,
        startUncertainties: servedAt.uncertainties,
        electronic: false,
        calendar,
      });
      expect(result.lastDay).toBe(expected);
      expectEndOfLastDay(result, code);
      expectBasis(basis, found.set, [deemedRule.rule, found.rule], { electronic: false, steps: result.steps });
      expectUncertainty(result, flagged, reasons);
    });
  }

  it('marks a deemed service only as its rule is marked, and a limit with what its start relied on', () => {
    const deemedRule = ruleAt('DEEMED_SERVICE_AFTER_REFUSAL', '2027-03-01');
    const appeal = ruleAt('APPEAL', '2027-03-11');
    if (!deemedRule || !appeal) throw new Error('no rule in force');
    const refusedAt = moroccoInstant('2027-03-01 10:00');
    expect(deemedServiceDate(refusedAt, { ...deemedRule.rule, uncertain: false }).uncertainties).toEqual([]);
    const served = deemedServiceDate(refusedAt, deemedRule.rule);
    const input = { rule: appeal.rule, settings: appeal.set.settings, trigger: served.at, electronic: false, calendar };
    expect(computeTimeLimit(input).uncertainties.map((u) => u.kind)).toEqual(['WEEKEND']);
    expect(computeTimeLimit({ ...input, startUncertainties: served.uncertainties }).uncertainties.map((u) => u.kind).sort()).toEqual(['DEEMED_SERVICE', 'WEEKEND']);
    // A limit whose own rule is uncertain says both, each once.
    const both = computeTimeLimit({ ...input, rule: { ...appeal.rule, uncertain: true }, startUncertainties: served.uncertainties });
    expect(both.uncertainties.map((u) => u.kind).sort()).toEqual(['DEEMED_SERVICE', 'RULE', 'WEEKEND']);
  });

  it('marks every computation that looked past an undeclared horizon, and none within a declared one', () => {
    const found = ruleAt('FEE_OBJECTION', '2027-03-15');
    if (!found) throw new Error('no rule in force');
    const input = { rule: found.rule, settings: found.set.settings, trigger: moroccoInstant('2027-03-15 10:00'), electronic: false };
    expect(computeTimeLimit({ ...input, calendar: { ...uncertainCalendar, coversUntil: null } }).uncertainties).toEqual([
      { kind: 'BEYOND_CALENDAR', coversUntil: null, days: ['2027-03-26'] },
    ]);
    expect(computeTimeLimit({ ...input, calendar: uncertainCalendar }).uncertainties).toEqual([]);
  });

  it('marks a rule its table marks uncertain, and a weekend counted or not by an unsettled setting', () => {
    const found = ruleAt('APPEAL', '2027-03-03');
    if (!found) throw new Error('no rule in force');
    const input = { trigger: moroccoInstant('2027-03-03 10:00'), electronic: false, calendar: uncertainCalendar };
    const uncertainRule = computeTimeLimit({ ...input, rule: { ...found.rule, uncertain: true }, settings: found.set.settings });
    expect(uncertainRule.uncertainties.map((u) => u.kind)).toContain('RULE');
    // Saturday and Sunday not counted as days off: the last day is the Saturday, still uncertain.
    const noWeekend = { ...found.set.settings, weekendIsHoliday: { ...found.set.settings.weekendIsHoliday, value: false } };
    const result = computeTimeLimit({ ...input, rule: found.rule, settings: noWeekend });
    expect(result.lastDay).toBe('2027-04-03');
    expect(result.uncertainties).toEqual([{ kind: 'WEEKEND', days: ['2027-04-03'] }]);
    // A settled setting relies on nothing.
    const settled = { ...found.set.settings, weekendIsHoliday: { ...found.set.settings.weekendIsHoliday, uncertain: false } };
    expect(computeTimeLimit({ ...input, rule: found.rule, settings: settled }).uncertainties).toEqual([]);
  });

  it('runs an event by a rule written after it only when that rule states it applies from an earlier day (lot 4ز, R4G-7)', () => {
    const [today] = sets.filter((set) => set.validTo === null);
    // The version in force before the two rules of lot 4ز were written.
    const before = sets.filter((set) => !set.rules.some((r) => r.code === 'INCOMPETENCE_RULING')).at(-1);
    if (!today || !before) throw new Error('two versions of the table');
    expect(limitRuleFor('INCOMPETENCE_RULING', '2026-12-10', before, today)).toMatchObject({ set: { version: today.version } });
    expect(limitRuleFor('INCOMPETENCE_RULING', '2026-08-22', before, today)).toBeNull();
    expect(limitRuleFor('PROSECUTION_REVIEW', '2026-12-10', before, today)).toBeNull();
    expect(limitRuleFor('APPEAL', '2026-12-10', before, today)).toMatchObject({ set: { version: before.version } });
  });

  it('gives every rule of the table in force at least one case in plain language (review P1-A-17)', () => {
    const covered = new Set<string>();
    for (const table of tablesOf(FILE).values()) for (const cells of table) for (const cell of cells) covered.add(cell);
    const refusal = rows(FILE, 'رفض التسلم في حالات القيم المؤقتة');
    if (refusal.length > 0) covered.add('DEEMED_SERVICE_AFTER_REFUSAL');
    const places: Readonly<Record<string, string>> = { 'داخل الدائرة': 'APPEARANCE_IN_DISTRICT', 'خارج الدائرة': 'APPEARANCE_IN_KINGDOM', 'خارج المملكة': 'APPEARANCE_ABROAD' };
    for (const [, , , place = ''] of rows(FILE, 'أجل الحضور')) if (places[place]) covered.add(places[place]);
    for (const set of sets) {
      const missing = set.rules.map((r) => r.code).filter((c) => !covered.has(c));
      expect(missing, `rules of ${set.version} without a plain-language case`).toEqual([]);
    }
  });

  it('gives every rule of the table its article, and marks unsettled settings as uncertain', () => {
    for (const set of sets) {
      for (const rule of set.rules) expect(rule.articles.length, rule.code).toBeGreaterThan(0);
      expect(set.settings.electronicCounting.uncertain).toBe(true);
      expect(set.settings.weekendIsHoliday.uncertain).toBe(true);
    }
  });

  // The review of the fix of IR-19: a rule counted in whole days without art. 602 among its
  // articles passed, because 602 was allowed in every case whatever the rule.
  const inForce = sets.filter((s) => s.validTo === null);

  it('cites art. 602 for every limit of the table in force counted in whole days from an event (art. 602, first paragraph)', () => {
    expect(inForce).toHaveLength(1);
    for (const set of inForce) {
      const missing = set.rules.filter((r) => r.counting === 'FULL' && r.fixedByJudge !== true && !r.articles.includes(602)).map((r) => r.code);
      expect(missing, `rules of ${set.version} counted in whole days without art. 602`).toEqual([]);
    }
  });

  it('marks uncertain, in the table in force, the tenth day after a refusal: whether art. 602 extends it is open (س46)', () => {
    for (const set of inForce) {
      const rule = set.rules.find((r) => r.code === 'DEEMED_SERVICE_AFTER_REFUSAL');
      expect(rule).toMatchObject({ amount: 10, unit: 'DAYS', counting: 'CALENDAR', articles: [85], uncertain: true });
      expect(set.source).toContain('س46');
    }
  });
});
