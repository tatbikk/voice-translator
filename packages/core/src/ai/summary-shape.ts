// The shape of a summary (Phase 8, lot 8ب), apart from its check (summary.ts): the pages read it in the browser, where the library
// of the check may not go, since it tries to compile code, which the content security policy refuses.

export const SUMMARY_SECTIONS = ['facts', 'grounds', 'exhibits', 'requests'] as const;
export type SummarySection = (typeof SUMMARY_SECTIONS)[number];

export interface SummaryEntry {
  readonly text: string;
  /** the paragraphs of its document, from 1 */
  readonly paragraphs: readonly number[];
}
export type SummaryBlock = Readonly<Record<SummarySection, readonly SummaryEntry[]>>;
export interface SummaryOutput {
  /** one for each document, in the order they were sent */
  readonly sources: readonly SummaryBlock[];
}
