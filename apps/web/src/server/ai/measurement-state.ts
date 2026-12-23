import 'server-only';
import { measurementState, type AiFunctionCode, type MeasurementState } from '@mahkama/core';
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

export async function measurementStateOf(code: AiFunctionCode): Promise<MeasurementState> {
  const versions = measureVersions(code);
  if (versions === null) return 'NONE';
  const [chain, reports] = await Promise.all([
    currentChain(code),
    getDb().aiMeasurement.findMany({ where: { functionCode: code, completedAt: { not: null } }, select: { provider: true, model: true, instructionsVersion: true, setVersion: true } }),
  ]);
  return measurementState(chain.map(({ model, key }) => ({ provider: key.provider, model })), reports, versions);
}

export async function isMeasured(code: AiFunctionCode): Promise<boolean> {
  return aiFunction(code).measured ?? (await measurementStateOf(code)) === 'CURRENT';
}
