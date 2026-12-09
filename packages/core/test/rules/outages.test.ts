// Phase 3, lot «سجل الأعطال والشهادة الورقية» (decisions 110, 111 and 137; art. 639), written before the
// code: the outages the register records extend a limit whose last day they met to the first day after
// the platform resumed its service. The extension is provisional, marked «قيمة مؤقتة غير مؤكدة», until
// an official bulletin is recorded for every outage it relied on (or the judge confirms it in the file,
// which the server records); while provisional, the later day governs (as IR-05): no act closes on the
// original day.
import { describe, expect, it } from 'vitest';
import { computeTimeLimit, extendForOutages, moroccoInstant, ruleInForce, type HolidayCalendar, type TimeLimitRuleSet } from '../../src/index';
import { readRules } from './md-tables';

const calendar: HolidayCalendar = { dates: [], weekendDays: [6, 0], uncertainDates: [], coversUntil: '2027-12-31' };
const sets = readRules<TimeLimitRuleSet[]>('time-limits.json');

const outage = (id: string, from: string, to: string, settled = false) => ({ id, from: moroccoInstant(from), to: moroccoInstant(to), settled });

describe('extendForOutages (art. 639)', () => {
  it('extends a last day the outage met to the first day after the platform resumed', () => {
    const result = extendForOutages('2027-03-10', [outage('a', '2027-03-10 09:00', '2027-03-10 13:00')]);
    expect(result.lastDay).toBe('2027-03-11');
    expect(result.outageIds).toEqual(['a']);
    expect(result.provisional).toBe(true);
    expect(result.steps).toEqual([{ kind: 'OUTAGE_EXTENSION', from: '2027-03-10', to: '2027-03-11' }]);
  });

  it('an outage spanning several days extends to the day after its end', () => {
    const result = extendForOutages('2027-03-10', [outage('a', '2027-03-09 22:00', '2027-03-12 08:00')]);
    expect(result.lastDay).toBe('2027-03-13');
  });

  it('an outage that did not meet the last day changes nothing, and nothing is marked', () => {
    for (const o of [outage('a', '2027-03-09 08:00', '2027-03-09 23:59'), outage('b', '2027-03-11 00:00', '2027-03-11 10:00')]) {
      const result = extendForOutages('2027-03-10', [o]);
      expect(result).toEqual({ lastDay: '2027-03-10', steps: [], outageIds: [], provisional: false });
    }
  });

  it('chains outages: one on the extended day extends again, whatever the order given', () => {
    const first = outage('a', '2027-03-10 09:00', '2027-03-10 10:00');
    const second = outage('b', '2027-03-11 09:00', '2027-03-11 10:00');
    for (const list of [[first, second], [second, first]]) {
      const result = extendForOutages('2027-03-10', list);
      expect(result.lastDay).toBe('2027-03-12');
      expect(result.outageIds).toEqual(['a', 'b']);
    }
  });

  it('a settled outage (bulletin recorded) extends without marking; one unsettled outage marks the whole extension', () => {
    expect(extendForOutages('2027-03-10', [outage('a', '2027-03-10 09:00', '2027-03-10 10:00', true)]).provisional).toBe(false);
    const mixed = extendForOutages('2027-03-10', [outage('a', '2027-03-10 09:00', '2027-03-10 10:00', true), outage('b', '2027-03-11 09:00', '2027-03-11 10:00')]);
    expect(mixed.lastDay).toBe('2027-03-12');
    expect(mixed.provisional).toBe(true);
  });

  it('never shortens a limit', () => {
    const result = extendForOutages('2027-03-10', [outage('a', '2027-03-10 00:00', '2027-03-10 01:00')]);
    expect(result.lastDay >= '2027-03-10').toBe(true);
  });
});

describe('computeTimeLimit with recorded outages', () => {
  const set = ruleInForce(sets, '2027-03-01');
  const rule = set?.rules.find((r) => r.code === 'APPEAL');

  it('marks a provisional extension among the uncertainties, with the outages it relied on, and the later day governs', () => {
    if (!set || !rule) throw new Error('no rule in force');
    const base = computeTimeLimit({ rule, settings: set.settings, trigger: moroccoInstant('2027-03-01 10:00'), electronic: false, calendar });
    const day = base.lastDay;
    const extended = computeTimeLimit({
      rule,
      settings: set.settings,
      trigger: moroccoInstant('2027-03-01 10:00'),
      electronic: false,
      calendar,
      outages: [outage('x', `${day} 09:00`, `${day} 10:00`)],
    });
    expect(extended.lastDay > day).toBe(true);
    expect(extended.endsAt.getTime()).toBeGreaterThan(base.endsAt.getTime());
    expect(extended.uncertainties).toContainEqual({ kind: 'OUTAGE', outageIds: ['x'] });
    expect(extended.baseLastDay).toBe(day);
  });

  it('a settled outage extends with no outage uncertainty', () => {
    if (!set || !rule) throw new Error('no rule in force');
    const base = computeTimeLimit({ rule, settings: set.settings, trigger: moroccoInstant('2027-03-01 10:00'), electronic: false, calendar });
    const extended = computeTimeLimit({
      rule,
      settings: set.settings,
      trigger: moroccoInstant('2027-03-01 10:00'),
      electronic: false,
      calendar,
      outages: [outage('x', `${base.lastDay} 09:00`, `${base.lastDay} 10:00`, true)],
    });
    expect(extended.lastDay > base.lastDay).toBe(true);
    expect(extended.uncertainties.some((u) => u.kind === 'OUTAGE')).toBe(false);
  });
});
