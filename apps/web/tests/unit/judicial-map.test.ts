// Decision 134 (written before the code): the judicial map is dated reference data
// the release loads into the courts (rules/judicial-map.json), and the demo's
// three model courts are its real counterparts, kept under their codes: the demo
// fixture, the districts table and the distribution rule name courts of the map.
import { describe, expect, it } from 'vitest';
import type { DistributionRuleSet, DistrictRuleSet, JudicialMapRuleSet } from '@mahkama/core';
import { DEMO_COURTS } from '@/cli/seed-data/accounts';
import { JUDICIAL_MAP_VERSIONS, judicialMapFileProblems, judicialMapInForce } from '@/server/courts/judicial-map';
import { ruleSourceFiles } from '@/server/rules/store';

const files = ruleSourceFiles();
const ON = '2026-12-09';
const versionsOf = <T,>(kind: string) => files.filter((f) => f.kind === kind).map((f) => f.content as T & { version: string; validFrom: string; validTo: string | null });

describe('the judicial map the release loads into the courts', () => {
  const map: JudicialMapRuleSet | null = judicialMapInForce(ON);

  it('is valid, its versions apart, with a version in force', () => {
    expect(JUDICIAL_MAP_VERSIONS.length).toBeGreaterThan(0);
    expect(judicialMapFileProblems()).toEqual([]);
    expect(map).toBeTruthy();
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

  it('names no court of the demo by the model names any more (rule 11 lifted for court names, decision 134)', () => {
    for (const court of Object.values(DEMO_COURTS)) expect(court.name).not.toMatch(/النموذجية/);
  });
});
