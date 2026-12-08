// Runs packages/core/rules-tests/indicative-deadlines.md against the table of
// indicative deadlines (rules/indicative-deadlines.json): what has elapsed of the
// deadline of a file's case type since its registration, what remains, and by
// how much it is passed. An indicative deadline has no legal effect (decision 109).
import { describe, expect, it } from 'vitest';
import { IndicativeDeadlineRuleSetSchema, indicativeDeadline, ruleInForce, type IndicativeDeadlineRuleSet } from '../../src/index';
import { readRules, rows } from './md-tables';

const tables = readRules<IndicativeDeadlineRuleSet[]>('indicative-deadlines.json');

describe('the indicative deadlines (rules/indicative-deadlines.json)', () => {
  it('is a valid dated table, every value marked provisional (s64)', () => {
    for (const table of tables) expect(() => IndicativeDeadlineRuleSetSchema.parse(table), table.version).not.toThrow();
    const rules = ruleInForce(tables, '2026-12-08');
    expect(rules?.uncertain).toBe(true);
    expect(rules?.source).toMatch(/س64/);
  });

  for (const [name = '', caseType = '', registered = '', today = '', days = '', elapsed = '', remaining = '', overdue = ''] of rows('indicative-deadlines.md', 'الأجل')) {
    it(name, () => {
      const rules = ruleInForce(tables, today);
      if (!rules) throw new Error('no table in force');
      const result = indicativeDeadline({ rules, caseType: caseType === '—' ? null : caseType, registeredDay: registered, today });
      if (days === 'لا أجل') {
        expect(result).toBeNull();
        return;
      }
      expect(result).toEqual({
        days: Number(days),
        elapsed: Number(elapsed),
        remaining: Number(remaining),
        overdue: Number(overdue),
        version: rules.version,
        uncertain: true,
      });
    });
  }

  it('counts nothing elapsed for a day before the registration (a clock behind)', () => {
    const rules = ruleInForce(tables, '2026-12-08');
    if (!rules) throw new Error('no table in force');
    expect(indicativeDeadline({ rules, caseType: '8201', registeredDay: '2026-12-09', today: '2026-12-08' })).toMatchObject({ elapsed: 0, remaining: 120, overdue: 0 });
  });
});
