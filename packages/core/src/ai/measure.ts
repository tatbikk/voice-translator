import { SUMMARY_SECTIONS, type SummaryOutput, type SummarySection } from './summary-shape';

// The measurement of a function before its activation (Phase 8, lot 8ب; conception, line 27; the prompt, «تفعيل الوظائف في
// المحاكم»; decision 303): the outputs of one model on a locked set of fictitious documents, what a rule can count in them, and what
// the administrator judged of each. A report stands for its model, its instructions and its set; once one of them changes it is old.

export const MEASURE_VERDICTS = ['ACCEPTED', 'EDITED', 'REJECTED'] as const;
export type MeasureVerdict = (typeof MEASURE_VERDICTS)[number];

/** What an item of a set waits for: the paragraphs a good summary names in each section, and the words it must not hold. */
export interface SummaryExpectation {
  readonly expected: readonly { readonly source: number; readonly section: SummarySection; readonly paragraph: number }[];
  readonly traps: readonly string[];
}

export interface MeasureScore {
  readonly expected: number;
  readonly found: number;
  readonly trapped: number;
}

export function scoreSummary(output: SummaryOutput, item: SummaryExpectation): MeasureScore {
  const found = item.expected.filter((point) => output.sources[point.source - 1]?.[point.section].some((entry) => entry.paragraphs.includes(point.paragraph)));
  const words = output.sources.flatMap((block) => SUMMARY_SECTIONS.flatMap((section) => block[section].map((entry) => entry.text)));
  return { expected: item.expected.length, found: found.length, trapped: item.traps.filter((trap) => words.some((text) => text.includes(trap))).length };
}

export interface MeasuredItem extends MeasureScore {
  /** OK, or why the output is shown to nobody */
  readonly result: string;
  readonly durationMs: number;
  readonly verdict: MeasureVerdict | null;
}
export interface MeasurementTotals extends MeasureScore {
  /** every item of the set ran, and every output that passed the check was assessed */
  readonly complete: boolean;
  /** whole, and at least one output passed the check and was judged: only then does it open an activation (review R8B-1) */
  readonly stands: boolean;
  readonly items: number;
  readonly valid: number;
  readonly accepted: number;
  readonly edited: number;
  readonly rejected: number;
  readonly averageMs: number;
}

export function measurementTotals(ran: readonly MeasuredItem[], setSize: number): MeasurementTotals {
  const valid = ran.filter((item) => item.result === 'OK');
  const sum = (of: (item: MeasuredItem) => number) => ran.reduce((total, item) => total + of(item), 0);
  const judged = (verdict: MeasureVerdict) => valid.filter((item) => item.verdict === verdict).length;
  const complete = setSize > 0 && ran.length === setSize && valid.every((item) => item.verdict !== null);
  return {
    complete,
    stands: complete && valid.length > 0,
    items: ran.length,
    valid: valid.length,
    accepted: judged('ACCEPTED'),
    edited: judged('EDITED'),
    rejected: judged('REJECTED'),
    expected: sum((i) => i.expected),
    found: sum((i) => i.found),
    trapped: sum((i) => i.trapped),
    averageMs: ran.length === 0 ? 0 : Math.round(sum((i) => i.durationMs) / ran.length),
  };
}

export interface MeasuredVersions {
  readonly instructionsVersion: string;
  readonly setVersion: string;
}
export interface MeasuredModel {
  readonly provider: string;
  readonly model: string;
}
/** CURRENT opens the activation; STALE is «قياس قديم»: the function works where it is active, and is activated nowhere else. */
export type MeasurementState = 'NONE' | 'STALE' | 'CURRENT';

/** The state of a function by its reports that stand: every model of its assignment must have one, for the versions in force. */
export function measurementState(chain: readonly MeasuredModel[], reports: readonly (MeasuredModel & MeasuredVersions)[], now: MeasuredVersions): MeasurementState {
  if (reports.length === 0) return 'NONE';
  const standing = reports.filter((r) => r.instructionsVersion === now.instructionsVersion && r.setVersion === now.setVersion);
  const covered = chain.every((m) => standing.some((r) => r.provider === m.provider && r.model === m.model));
  return chain.length > 0 && covered ? 'CURRENT' : 'STALE';
}
