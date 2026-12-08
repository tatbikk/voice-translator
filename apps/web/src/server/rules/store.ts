import 'server-only';
import { createHash } from 'node:crypto';
import {
  moroccoDay,
  ruleInForce,
  type CaseTypeRuleSet,
  type DistributionRuleSet,
  type DistrictRuleSet,
  type JurisdictionRuleSet,
  type ReferralRuleSet,
  type FeeRuleSet,
  type HolidayCalendar,
  type InterestRuleSet,
  type TimeLimitRuleSet,
} from '@mahkama/core';
import feesData from '../../../../../rules/fees.json';
import holidaysData from '../../../../../rules/holidays.json';
import interestData from '../../../../../rules/interest.json';
import timeLimitsData from '../../../../../rules/time-limits.json';
import caseTypesData from '../../../../../rules/case-types.json';
import districtsData from '../../../../../rules/districts.json';
import referralsData from '../../../../../rules/referrals.json';
import jurisdictionData from '../../../../../rules/jurisdiction.json';
import distributionData from '../../../../../rules/distribution.json';
import { getDb } from '../db';

// The dated, sourced rule tables (prompt, rule 5: «القواعد القانونية معطيات لا
// كود»). Their content lives in rules/*.json, reviewed like any document; the
// release step loads each version into the RuleSet table (loadRuleTables), and
// the application reads them from there only, by the date of the act. The
// runtime role may read the table and never write it (src/cli/db-roles.ts).

export type RuleKind = 'TIME_LIMITS' | 'FEES' | 'HOLIDAYS' | 'INTEREST' | 'CASE_TYPES' | 'DISTRICTS' | 'REFERRALS' | 'JURISDICTION' | 'DISTRIBUTION';

export interface HolidayRuleSet {
  readonly version: string;
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly source: string;
  /** the last day the list is complete for (review P1-A-08); absent: no declared horizon */
  readonly coversUntil?: string;
  readonly holidays: readonly { date: string; name: string; uncertain: boolean }[];
}

const SOURCE_FILES: Readonly<Record<RuleKind, readonly { version: string; validFrom: string; validTo: string | null }[]>> = {
  TIME_LIMITS: timeLimitsData,
  FEES: feesData,
  HOLIDAYS: holidaysData,
  INTEREST: interestData,
  CASE_TYPES: caseTypesData,
  DISTRICTS: districtsData,
  REFERRALS: referralsData,
  JURISDICTION: jurisdictionData,
  DISTRIBUTION: distributionData,
};

const canonical = (value: unknown) => JSON.stringify(value);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** The hash of a table's canonical content, as recorded in RuleSet.contentSha256. */
export const ruleContentSha256 = (set: unknown): string => sha256(canonical(set));

/** The tables of rules/*.json with the hash of their canonical content (load-rules). */
export function ruleSourceFiles(): { kind: RuleKind; version: string; validFrom: string; validTo: string | null; contentSha256: string; content: unknown }[] {
  return (Object.entries(SOURCE_FILES) as [RuleKind, (typeof SOURCE_FILES)[RuleKind]][]).flatMap(([kind, sets]) =>
    sets.map((set) => ({
      kind,
      version: set.version,
      validFrom: set.validFrom,
      validTo: set.validTo,
      contentSha256: ruleContentSha256(set),
      content: set,
    })),
  );
}

// The tables are read from the database once per process: they change only
// with a release, which restarts the processes. An empty read is not kept.
let cache: Map<RuleKind, unknown[]> | null = null;
/** the row id of each loaded version, for the records that cite the rule they applied */
let ids: Map<string, string> | null = null;
/** each loaded version by its row id, for a record that kept the id of the version it applied */
let byId: Map<string, unknown> | null = null;

async function setsOf<T>(kind: RuleKind): Promise<T[]> {
  if (!cache) {
    const rows = await getDb().ruleSet.findMany({ select: { id: true, kind: true, version: true, content: true } });
    const sets = new Map<RuleKind, unknown[]>();
    const rowIds = new Map<string, string>();
    const contents = new Map<string, unknown>();
    for (const row of rows) {
      const list = sets.get(row.kind as RuleKind) ?? [];
      list.push(row.content);
      sets.set(row.kind as RuleKind, list);
      rowIds.set(`${row.kind}|${row.version}`, row.id);
      contents.set(row.id, row.content);
    }
    if (rows.length > 0) {
      cache = sets;
      ids = rowIds;
      byId = contents;
    }
    return (sets.get(kind) ?? []) as T[];
  }
  return (cache.get(kind) ?? []) as T[];
}

export function forgetRuleCache(): void {
  cache = null;
  ids = null;
  byId = null;
}

export class NoRuleInForceError extends Error {
  constructor(readonly kind: RuleKind, readonly day: string) {
    super(`no ${kind} rule table in force on ${day}`);
    this.name = 'NoRuleInForceError';
  }
}

async function inForce<T extends { version: string; validFrom: string; validTo: string | null }>(kind: RuleKind, at: Date): Promise<T> {
  const day = moroccoDay(at);
  const set = ruleInForce(await setsOf<T>(kind), day);
  if (!set) throw new NoRuleInForceError(kind, day);
  return set;
}

export const timeLimitRules = (at: Date) => inForce<TimeLimitRuleSet>('TIME_LIMITS', at);
// Phase 2: case types, districts, referrals, the threshold of art. 35.
export const caseTypeRules = (at: Date) => inForce<CaseTypeRuleSet>('CASE_TYPES', at);
export const districtRules = (at: Date) => inForce<DistrictRuleSet>('DISTRICTS', at);
export const referralRules = (at: Date) => inForce<ReferralRuleSet>('REFERRALS', at);
export const jurisdictionRules = (at: Date) => inForce<JurisdictionRuleSet>('JURISDICTION', at);
/** The distribution rule of rapporteurs (decision 113): presumed values, s53. */
export const distributionRules = (at: Date) => inForce<DistributionRuleSet>('DISTRIBUTION', at);

/** The RuleSet row of a version in force, for the records that cite the rule they applied. */
export async function ruleSetId(kind: RuleKind, version: string): Promise<string> {
  await setsOf(kind);
  const id = ids?.get(`${kind}|${version}`);
  if (!id) throw new NoRuleInForceError(kind, version);
  return id;
}
/**
 * The time-limit table a limit was computed with, by the row id kept with it (review IR-27): a
 * running limit stays on its rule (art. 643), whatever version is in force on the day it is shown.
 */
export async function timeLimitRulesById(id: string): Promise<TimeLimitRuleSet | null> {
  await setsOf('TIME_LIMITS');
  return (byId?.get(id) as TimeLimitRuleSet | undefined) ?? null;
}
export const feeSchedule = (at: Date) => inForce<FeeRuleSet>('FEES', at);
export const interestRules = (at: Date) => inForce<InterestRuleSet>('INTEREST', at);

/**
 * The calendar of holidays and days off in force on a day (art. 603), with its
 * version and its horizon. Saturday and Sunday are the weekly days off; the
 * engine counts them as holidays only as the time-limit table's setting says.
 */
export async function holidayCalendar(at: Date): Promise<HolidayCalendar & { version: string }> {
  const holidays = await inForce<HolidayRuleSet>('HOLIDAYS', at);
  return {
    version: holidays.version,
    dates: holidays.holidays.map((h) => h.date),
    uncertainDates: holidays.holidays.filter((h) => h.uncertain).map((h) => h.date),
    weekendDays: [6, 0],
    coversUntil: holidays.coversUntil ?? null,
  };
}
