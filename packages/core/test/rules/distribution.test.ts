// Runs packages/core/rules-tests/distribution.md against the distribution rule
// (rules/distribution.json): the proposal of a rapporteur by rotation, panel
// specialty and load, the exclusion of an apparent impediment (art. 4), and the
// table in force on a day. The rule proposes; it never assigns (decision 113).
import { describe, expect, it } from 'vitest';
import { DistributionRuleSetSchema, proposeRapporteur, ruleInForce, type DistributionCandidate, type DistributionRuleSet } from '../../src/index';
import { readRules, rows } from './md-tables';

const COURT = 'demo-fi-commercial';
const tables = readRules<DistributionRuleSet[]>('distribution.json');
const rules = ruleInForce(tables, '2026-12-08');
const REASONS = { 'صاحب الدور الموالي': 'NEXT_IN_ROTATION', 'الأقل حملا': 'LEAST_LOADED', 'لا مرشح': 'NO_CANDIDATE' } as const;

/** «أ، الهيئة التجارية الأولى، 2، 10، طرف» → a candidate, its id the judge's letter. */
function candidates(cell: string): DistributionCandidate[] {
  return cell.split('؛').map((part, order) => {
    const [name = '', panel = '', pending = '', previous = '', mark] = part.split('،').map((s) => s.trim());
    return {
      userId: name,
      panelId: panel === '—' ? null : `panel:${panel}`,
      panelName: panel === '—' ? null : panel,
      order,
      pending: Number(pending),
      previous: Number(previous),
      impediment: mark === 'طرف' ? 'PARTY' : null,
    };
  });
}

describe('the distribution rule (rules/distribution.json)', () => {
  it('is a valid dated table, marked provisional (s53)', () => {
    for (const table of tables) expect(() => DistributionRuleSetSchema.parse(table), table.version).not.toThrow();
    expect(rules).not.toBeNull();
    expect(rules?.uncertain).toBe(true);
  });

  for (const [name = '', caseType = '', judges = '', last = '', expected = '', reason = ''] of rows('distribution.md', 'الاقتراح')) {
    it(name, () => {
      if (!rules) throw new Error('no rule in force');
      const input = { rules, courtCode: COURT, caseType, candidates: candidates(judges), lastAssignedUserId: last === '—' ? null : last };
      const proposal = proposeRapporteur(input);
      expect(proposal.userId).toBe(expected === 'لا أحد' ? null : expected);
      expect(proposal.reason).toBe(REASONS[reason as keyof typeof REASONS]);
      expect(proposal.version).toBe(rules.version);
      expect(proposal.uncertain).toBe(true);
      if (proposal.userId) expect(proposal.panelId).toBe(input.candidates.find((c) => c.userId === proposal.userId)?.panelId);
      // Deterministic: the same data in any order give the same proposal.
      expect(proposeRapporteur({ ...input, candidates: [...input.candidates].reverse() })).toEqual(proposal);
      expect(proposeRapporteur(input)).toEqual(proposal);
    });
  }

  it('says, for each judge considered, his load and why he was left out', () => {
    if (!rules) throw new Error('no rule in force');
    const proposal = proposeRapporteur({
      rules,
      courtCode: COURT,
      caseType: '8201',
      candidates: candidates('أ، الهيئة التجارية الأولى، 2، 0؛ ب، الهيئة التجارية الثانية، 0، 0؛ ج، الهيئة التجارية الأولى، 0، 0، طرف'),
      lastAssignedUserId: null,
    });
    expect(proposal.considered).toEqual([
      { userId: 'أ', panelId: 'panel:الهيئة التجارية الأولى', load: 2, excludedFor: null },
      { userId: 'ب', panelId: 'panel:الهيئة التجارية الثانية', load: 0, excludedFor: 'SPECIALTY' },
      { userId: 'ج', panelId: 'panel:الهيئة التجارية الأولى', load: 0, excludedFor: 'IMPEDIMENT' },
    ]);
    expect(proposal.nextInRotation).toBe('أ');
  });

  it('applies no panel specialty in a court the table does not name, and proposes nobody without a candidate, never throwing', () => {
    if (!rules) throw new Error('no rule in force');
    const proposal = proposeRapporteur({ rules, courtCode: 'another-court', caseType: '8201', candidates: candidates('أ، —، 0، 0'), lastAssignedUserId: null });
    expect(proposal.userId).toBe('أ');
    expect(proposeRapporteur({ rules, courtCode: COURT, caseType: null, candidates: [], lastAssignedUserId: null })).toMatchObject({ userId: null, reason: 'NO_CANDIDATE' });
  });

  for (const [name = '', day = '', expected = ''] of rows('distribution.md', 'الجدول الساري')) {
    it(name, () => {
      expect(ruleInForce(tables, day)?.version ?? 'لا جدول').toBe(expected);
    });
  }
});
