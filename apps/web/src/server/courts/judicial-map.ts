import 'server-only';
import { createHash } from 'node:crypto';
import { canonicalJson, judicialMapProblems, ruleInForce, type JudicialMapRuleSet } from '@mahkama/core';
import judicialMapData from '../../../../../rules/judicial-map.json';

// The judicial map (decision 134): dated, sourced versions in rules/judicial-map.json,
// reviewed like the rule tables. It is reference data for the Court table, not a rule
// an act applies: the release writes the version in force into the courts
// (src/cli/load-courts.ts), and the application reads the courts from there. Its
// versions are checked before anything is written; each event of the release names
// the version and the hash of its content.

/** The versions of the file, as read; check them with judicialMapProblems before use. */
export const JUDICIAL_MAP_VERSIONS: readonly unknown[] = judicialMapData;

/** The hash of a version's canonical content (sorted keys, F3-R-18), recorded with each court the release writes. */
export const judicialMapSha256 = (set: JudicialMapRuleSet): string => createHash('sha256').update(canonicalJson(set)).digest('hex');

/** The problems of the file's versions (schema, overlap), or nothing. */
export const judicialMapFileProblems = (): string[] => judicialMapProblems(JUDICIAL_MAP_VERSIONS);

/** The version in force on a calendar day in Morocco, or null; the file must have no problem. */
export function judicialMapInForce(day: string): JudicialMapRuleSet | null {
  if (judicialMapFileProblems().length > 0) return null;
  return ruleInForce(JUDICIAL_MAP_VERSIONS as readonly JudicialMapRuleSet[], day);
}
