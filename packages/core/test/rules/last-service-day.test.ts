// Phase 3, lot 6أ, written before the code: the last day the bailiff may serve a summons and still respect the time
// to appear (arts. 88 and 89; conception, «تنبيه الأجل الفاصل عن الجلسة»; decision 140). A script, from the hearing,
// the party's place and the time-limit table: the latest day of service whose time to appear ends before the hearing.
//   - served on that day the time to appear is respected; served the day after it is not;
//   - where the rule cites art. 602 a last whole day that is a holiday extends, so the last day of service moves back;
//   - a hearing too near for any service leaves no day (null), never a day after the hearing.
import { describe, expect, it } from 'vitest';
import { addDays, appearanceCheck, lastServiceDay, ruleInForce, type HolidayCalendar, type TimeLimitRuleSet } from '../../src/index';
import { readRules } from './md-tables';

const sets = readRules<TimeLimitRuleSet[]>('time-limits.json');
const calendar: HolidayCalendar = { dates: ['2027-03-03'], weekendDays: [6, 0], uncertainDates: [], coversUntil: '2027-12-31' };

function found(code: string, date: string) {
  const set = ruleInForce(sets, date);
  const rule = set?.rules.find((r) => r.code === code);
  if (!set || !rule) throw new Error(`no rule ${code}`);
  return { set, rule };
}

const respected = (code: string, servedDay: string, hearingDay: string) => {
  const { set, rule } = found(code, servedDay);
  return appearanceCheck({ rule, settings: set.settings, servedDay, hearingDay, calendar }).respected;
};

describe('the last day of service before a hearing (arts. 88 and 89)', () => {
  for (const code of ['APPEARANCE_IN_DISTRICT', 'APPEARANCE_IN_KINGDOM', 'APPEARANCE_ABROAD'] as const) {
    for (const hearingDay of ['2027-03-15', '2027-04-30', '2027-06-14']) {
      it(`${code}, hearing on ${hearingDay}: served that day respects the time to appear, the next day does not`, () => {
        const { set, rule } = found(code, '2027-03-01');
        const day = lastServiceDay({ rule, settings: set.settings, hearingDay, calendar });
        expect(day).not.toBeNull();
        if (day === null) return;
        expect(day < hearingDay).toBe(true);
        expect(respected(code, day, hearingDay)).toBe(true);
        expect(respected(code, addDays(day, 1), hearingDay)).toBe(false);
      });
    }
  }

  it('moves back past a holiday that would extend the last whole day (art. 602, second paragraph)', () => {
    const { set, rule } = found('APPEARANCE_IN_DISTRICT', '2027-03-01');
    // Without the holiday of 3 March, a service on 25 February would end its five whole days on 2 March.
    const plain = lastServiceDay({ rule, settings: set.settings, hearingDay: '2027-03-04', calendar: { ...calendar, dates: [] } });
    const withHoliday = lastServiceDay({ rule, settings: set.settings, hearingDay: '2027-03-04', calendar });
    expect(plain).not.toBeNull();
    expect(withHoliday).not.toBeNull();
    if (plain === null || withHoliday === null) return;
    expect(withHoliday <= plain).toBe(true);
    expect(respected('APPEARANCE_IN_DISTRICT', withHoliday, '2027-03-04')).toBe(true);
  });

  it('is never the day of the hearing or after it', () => {
    const { set, rule } = found('APPEARANCE_IN_DISTRICT', '2027-03-01');
    const day = lastServiceDay({ rule, settings: set.settings, hearingDay: '2027-03-10', calendar });
    expect(day === null || day < '2027-03-10').toBe(true);
  });
});
