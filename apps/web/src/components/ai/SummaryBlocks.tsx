import type { ReactNode } from 'react';
import { SUMMARY_SECTIONS, type SummaryBlock, type SummarySection } from '@mahkama/core';

// The entries of a summary, each with the paragraphs of its document it names, shared by «المذكرة التركيبية» and the report of
// a measurement (Phase 8, lot 8ب; conception, line 45). Every word is rendered as text: what a model wrote is never markup.

export interface SourceBlock {
  readonly key: string;
  readonly title: string;
  readonly paragraphs: readonly { readonly number: number; readonly text: string }[];
  readonly block: SummaryBlock;
}

export interface SummaryLabels {
  readonly sections: Readonly<Record<SummarySection, string>>;
  /** with {number} */
  readonly paragraph: string;
}

export function SummaryBlocks({
  blocks,
  labels,
  beside = true,
  renderText,
}: {
  blocks: readonly SourceBlock[];
  labels: SummaryLabels;
  /** false: the paragraphs stand elsewhere on the screen, and each entry names their numbers only */
  beside?: boolean;
  /** what stands for the words of an entry while they are edited */
  renderText?: (source: number, section: SummarySection, entry: number) => ReactNode;
}) {
  const numbered = (n: number) => labels.paragraph.replace('{number}', String(n));
  return (
    <div className="space-y-6">
      {blocks.map((source, i) => (
        <section key={source.key} aria-label={source.title} className="min-w-0">
          <h4 className="mb-2 font-semibold text-ink-900">{source.title}</h4>
          {SUMMARY_SECTIONS.map((section) =>
            source.block[section].length === 0 ? null : (
              <div key={section} className="mb-3">
                <h5 className="mb-1 text-sm font-semibold text-text-muted">{labels.sections[section]}</h5>
                <ul className="divide-y divide-line rounded-md border border-line">
                  {source.block[section].map((entry, j) => (
                    <li key={j} className={beside ? 'grid gap-3 px-3 py-3 lg:grid-cols-2' : 'px-3 py-3'}>
                      <div className="min-w-0 break-words">
                        {renderText ? renderText(i, section, j) : <bdi>{entry.text}</bdi>}
                        {beside ? null : entry.paragraphs.map((n) => <span key={n} className="text-sm text-text-muted"> ({numbered(n)})</span>)}
                      </div>
                      {beside ? (
                        <div className="min-w-0 space-y-2 rounded bg-ink-50 px-3 py-2 text-sm">
                          {source.paragraphs
                            .filter((p) => entry.paragraphs.includes(p.number))
                            .map((p) => (
                              <p key={p.number} className="break-words">
                                <span className="font-semibold">{numbered(p.number)}: </span>
                                <bdi>{p.text}</bdi>
                              </p>
                            ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ),
          )}
        </section>
      ))}
    </div>
  );
}
