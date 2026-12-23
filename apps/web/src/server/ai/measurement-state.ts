import 'server-only';
import { measurementState, measurementTotals, type AiFunctionCode, type MeasureVerdict, type MeasuredItem, type MeasurementState } from '@mahkama/core';
import { getDb } from '../db';
import { currentChain } from './chain';
import { aiFunction } from './functions';
import { instructionsVersion } from './locked-instructions';
import summarySet from './measurement-sets/summary.v1.json';
import { SUMMARY_INSTRUCTIONS } from './summary';

// Whether a function stands measured (Phase 8, lot 8ب; decision 303): a whole report of each model assigned to it, for its
// instructions and its set in force. A function without a set is not built.

export interface MeasureVersions {
  readonly instructionsVersion: string;
  readonly setVersion: string;
}

const VERSIONS: Partial<Record<AiFunctionCode, MeasureVersions>> = {
  SUMMARY: { instructionsVersion: instructionsVersion(SUMMARY_INSTRUCTIONS), setVersion: instructionsVersion(summarySet) },
};
export const measureVersions = (code: AiFunctionCode): MeasureVersions | null => VERSIONS[code] ?? null;

/** An item of a report as the core counts it. */
export const measuredItem = (row: { result: string; durationMs: number; expected: number; found: number; trapped: number; verdict: string | null }): MeasuredItem => ({ ...row, verdict: row.verdict as MeasureVerdict | null });

export async function measurementStateOf(code: AiFunctionCode): Promise<MeasurementState> {
  const versions = measureVersions(code);
  if (versions === null) return 'NONE';
  const [chain, reports] = await Promise.all([
    currentChain(code),
    getDb().aiMeasurement.findMany({ where: { functionCode: code, completedAt: { not: null } }, include: { items: true } }),
  ]);
  // A completed report ran its whole set: one no output of which passed the check stands for nothing (review R8B-1).
  const standing = reports.filter((r) => measurementTotals(r.items.map(measuredItem), r.items.length).stands);
  return measurementState(chain.map(({ model, key }) => ({ provider: key.provider, model })), standing, versions);
}

export async function isMeasured(code: AiFunctionCode): Promise<boolean> {
  return aiFunction(code).measured ?? (await measurementStateOf(code)) === 'CURRENT';
}
