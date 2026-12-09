// Decision 121 (written before the code): the judicial map is a rule table loaded
// by the release (rules/judicial-map.json, kind JUDICIAL_MAP), and the demo's
// three model courts are its real counterparts, kept under their codes: the demo
// fixture, the districts table and the distribution rule name courts of the map.
import { describe, expect, it } from 'vitest';
import { ruleInForce, type DistributionRuleSet, type DistrictRuleSet, type JudicialMapRuleSet } from '@mahkama/core';
import { DEMO_COURTS } from '@/cli/seed-data/accounts';
import { ruleSourceFiles } from '@/server/rules/store';
import { ruleFileProblems } from '@/server/rules/validation';

const files = ruleSourceFiles();
const ON = '2026-12-09';
const versionsOf = <T,>(kind: string) => files.filter((f) => f.kind === kind).map((f) => f.content as T & { version: string; validFrom: string; validTo: string | null });

describe('the judicial map among the rule tables', () => {
  const maps = versionsOf<JudicialMapRuleSet>('JUDICIAL_MAP');
  const map = ruleInForce(maps, ON);

  it('is loaded with the other rule tables, valid, with a version in force', () => {
    expect(maps.length).toBeGreaterThan(0);
    expect(map).toBeTruthy();
    expect(ruleFileProblems(files.filter((f) => f.kind === 'JUDICIAL_MAP'))).toEqual([]);
  });

  it('holds every court of the demo fixture under its code, with its name, degree and specialty', () => {
    for (const [key, court] of Object.entries(DEMO_COURTS)) {
      const entry = map?.courts.find((c) => c.code === court.code);
      expect(entry, key).toBeDefined();
      expect({ name: entry?.name, degree: entry?.degree, specialty: entry?.specialty }, key).toEqual({ name: court.name, degree: court.degree, specialty: court.specialty });
    }
    expect(map?.courts.find((c) => c.code === DEMO_COURTS.firstInstance.code)?.appealCourtCode).toBe(DEMO_COURTS.appeal.code);
  });

  it('holds every court the districts tables and the distribution rule name', () => {
    const codes = new Set(map?.courts.map((c) => c.code));
    for (const districts of versionsOf<DistrictRuleSet>('DISTRICTS')) {
      for (const d of districts.districts) expect(codes.has(d.courtCode), `${districts.version}: ${d.courtCode}`).toBe(true);
    }
    for (const rule of versionsOf<DistributionRuleSet>('DISTRIBUTION')) {
      for (const p of rule.panels) expect(codes.has(p.courtCode), `${rule.version}: ${p.courtCode}`).toBe(true);
    }
  });

  it('names no court of the demo by the model names any more (rule 11 lifted for court names, decision 121)', () => {
    for (const court of Object.values(DEMO_COURTS)) expect(court.name).not.toMatch(/النموذجية/);
  });
});
