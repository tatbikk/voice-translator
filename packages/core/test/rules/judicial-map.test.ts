// Decision 134 (written before the code): the judicial map, the list of the
// first-instance courts (general, commercial, administrative) and of the courts
// of appeal (general, commercial, administrative), is dated, sourced reference
// data in rules/judicial-map.json, read like any rule table. Its schema refuses a
// table where a code or a name appears twice, where a first-instance court names
// no appeal court of the list, an appeal court of another specialty, or a court of
// the first degree as its appeal court, and where an appeal court names one.
import { describe, expect, it } from 'vitest';
import { COURT_CATEGORIES, JudicialMapRuleSetSchema, courtCategory, groupCourtsByCategory, judicialMapProblems, ruleInForce, type JudicialMapRuleSet } from '../../src/index';
import { readRules } from './md-tables';

const versions = readRules<JudicialMapRuleSet[]>('judicial-map.json');
const ON = '2026-12-09';
const map = ruleInForce(versions, ON)!;
type Entry = JudicialMapRuleSet['courts'][number];

const issuesOf = (set: unknown) => {
  const parsed = JudicialMapRuleSetSchema.safeParse(set);
  return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const withCourts = (change: (courts: Entry[]) => Entry[]) => ({ ...structuredClone(map), courts: change(structuredClone([...map.courts])) });
const byCode = (code: string) => map.courts.find((c) => c.code === code);

describe('the judicial map of rules/judicial-map.json', () => {
  it('has a version in force today, every version valid against its schema', () => {
    expect(map, `a version in force on ${ON}`).toBeTruthy();
    for (const version of versions) expect(issuesOf(version), version.version).toEqual([]);
    expect(map.source).toMatch(/2\.23\.665/);
    expect(map.uncertain, 'the court-by-court table is not yet checked against the official bulletin (s94)').toBe(true);
  });

  it('gives every court a stable ASCII code and its Arabic name, each once', () => {
    const codes = map.courts.map((c) => c.code);
    const names = map.courts.map((c) => c.name);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(names).size).toBe(names.length);
    for (const court of map.courts) {
      expect(court.code).toMatch(/^[a-z][a-z0-9-]{1,47}$/);
      expect(court.name).toMatch(/^(المحكمة الابتدائية|محكمة الاستئناف)/);
    }
  });

  it('attaches every first-instance court to an appeal court of the list, of the same specialty, and no appeal court to another', () => {
    for (const court of map.courts) {
      if (court.degree === 'APPEAL') {
        expect(court.appealCourtCode, court.code).toBeNull();
        continue;
      }
      const appeal = court.appealCourtCode ? byCode(court.appealCourtCode) : undefined;
      expect(appeal, `${court.code} → ${String(court.appealCourtCode)}`).toBeDefined();
      expect(appeal?.degree, court.code).toBe('APPEAL');
      expect(appeal?.specialty, court.code).toBe(court.specialty);
    }
  });

  it('counts the courts of each of the six categories of art. 1 of law 38.15 as the compiled list does', () => {
    const counts = Object.fromEntries(COURT_CATEGORIES.map((category) => [category, map.courts.filter((c) => courtCategory(c.degree, c.specialty) === category).length]));
    expect(counts).toEqual({
      // 86 general courts and the civil, social and criminal courts of Casablanca (art. 2 of the decree: 89)
      FIRST_INSTANCE: 89,
      FIRST_INSTANCE_COMMERCIAL: 10,
      FIRST_INSTANCE_ADMINISTRATIVE: 10,
      APPEAL: 24,
      APPEAL_COMMERCIAL: 5,
      APPEAL_ADMINISTRATIVE: 5,
    });
    expect(map.courts).toHaveLength(143);
  });

  it('keeps the codes of the three model courts of the demo for their real counterparts (decision 134)', () => {
    expect(byCode('demo-fi-commercial')).toMatchObject({ name: 'المحكمة الابتدائية التجارية بالدار البيضاء', degree: 'FIRST_INSTANCE', specialty: 'COMMERCIAL', appealCourtCode: 'demo-ap-commercial' });
    expect(byCode('demo-ap-commercial')).toMatchObject({ name: 'محكمة الاستئناف التجارية بالدار البيضاء', degree: 'APPEAL', specialty: 'COMMERCIAL', appealCourtCode: null });
    expect(byCode('demo-fi-general')).toMatchObject({ name: 'المحكمة الابتدائية المدنية بالدار البيضاء', degree: 'FIRST_INSTANCE', specialty: 'GENERAL', appealCourtCode: 'ap-casablanca' });
    // the social and criminal courts of Casablanca are general courts of the first degree too
    expect(byCode('fi-casablanca-social')).toMatchObject({ degree: 'FIRST_INSTANCE', specialty: 'GENERAL', appealCourtCode: 'ap-casablanca' });
    expect(byCode('fi-adm-casablanca')).toMatchObject({ specialty: 'ADMINISTRATIVE', appealCourtCode: 'ap-adm-rabat' });
  });
});

describe('the schema of the judicial map refuses', () => {
  const fiRabat = () => structuredClone(byCode('fi-rabat')!);

  it('a code that appears twice', () => {
    expect(issuesOf(withCourts((courts) => [...courts, { ...fiRabat(), name: 'المحكمة الابتدائية بمدينة أخرى' }]))).not.toEqual([]);
  });

  it('a name that appears twice', () => {
    expect(issuesOf(withCourts((courts) => [...courts, { ...fiRabat(), code: 'fi-rabat-twin' }]))).not.toEqual([]);
  });

  it('a first-instance court whose appeal court is not in the list', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'fi-rabat' ? { ...c, appealCourtCode: 'ap-nowhere' } : c))))).not.toEqual([]);
  });

  it('a first-instance court without an appeal court', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'fi-rabat' ? { ...c, appealCourtCode: null } : c))))).not.toEqual([]);
  });

  it('an appeal court of another specialty', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'fi-rabat' ? { ...c, appealCourtCode: 'ap-com-casablanca' } : c))))).not.toEqual([]);
  });

  it('a court of the first degree as an appeal court', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'fi-rabat' ? { ...c, appealCourtCode: 'fi-sale' } : c))))).not.toEqual([]);
  });

  it('an appeal court that names an appeal court', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'ap-kenitra' ? { ...c, appealCourtCode: 'ap-rabat' } : c))))).not.toEqual([]);
  });

  it('two versions of the map that overlap, or one named twice', () => {
    expect(judicialMapProblems(versions)).toEqual([]);
    expect(judicialMapProblems([map, { ...map, version: '2026-06-01.1', validFrom: '2026-06-01' }])).not.toEqual([]);
    expect(judicialMapProblems([{ ...map, validTo: '2026-06-01' }, { ...map, validFrom: '2026-06-01' }])).not.toEqual([]);
    expect(judicialMapProblems([{ ...map, validTo: '2026-06-01' }, { ...map, version: '2026-06-01.1', validFrom: '2026-06-01' }])).toEqual([]);
  });

  it('a code that is not plain ASCII', () => {
    expect(issuesOf(withCourts((courts) => courts.map((c) => (c.code === 'ap-kenitra' ? { ...c, code: 'محكمة' } : c))))).not.toEqual([]);
  });
});

describe('the courts grouped by category', () => {
  const sample = [
    { id: '1', name: 'محكمة الاستئناف بفاس', degree: 'APPEAL', specialty: 'GENERAL' },
    { id: '2', name: 'المحكمة الابتدائية بطنجة', degree: 'FIRST_INSTANCE', specialty: 'GENERAL' },
    { id: '3', name: 'المحكمة الابتدائية الإدارية بالرباط', degree: 'FIRST_INSTANCE', specialty: 'ADMINISTRATIVE' },
    { id: '4', name: 'المحكمة الابتدائية بأكادير', degree: 'FIRST_INSTANCE', specialty: 'GENERAL' },
    { id: '5', name: 'المحكمة الابتدائية التجارية بفاس', degree: 'FIRST_INSTANCE', specialty: 'COMMERCIAL' },
    { id: '6', name: 'المحكمة الابتدائية بالرباط', degree: 'FIRST_INSTANCE', specialty: 'GENERAL' },
  ] as const;

  it('follow the order of art. 1 of law 38.15, leave out an empty category, and sort each by its Arabic names', () => {
    const groups = groupCourtsByCategory(sample);
    expect(groups.map((g) => g.category)).toEqual(['FIRST_INSTANCE', 'FIRST_INSTANCE_COMMERCIAL', 'FIRST_INSTANCE_ADMINISTRATIVE', 'APPEAL']);
    expect(groups[0]?.courts.map((c) => c.id)).toEqual(['4', '6', '2']);
  });

  it('name each category from the degree and the specialty', () => {
    expect(courtCategory('FIRST_INSTANCE', 'GENERAL')).toBe('FIRST_INSTANCE');
    expect(courtCategory('FIRST_INSTANCE', 'COMMERCIAL')).toBe('FIRST_INSTANCE_COMMERCIAL');
    expect(courtCategory('APPEAL', 'ADMINISTRATIVE')).toBe('APPEAL_ADMINISTRATIVE');
  });
});
