'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SUMMARY_SECTIONS, type SummaryOutput, type SummarySection } from '@mahkama/core';
import { useApiForm } from '@/components/forms/useApiForm';
import { FormError } from '@/components/forms/FormError';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';
import { SummaryBlocks, type SourceBlock, type SummaryLabels } from './SummaryBlocks';

// One proposal of «المذكرة التركيبية» and its end (Phase 8, lot 8ب; decision 303): accepted, edited or rejected once, and nothing
// of it written in the file.

export interface ProposalCardView {
  readonly id: string;
  readonly status: string;
  /** «اعتمد بتاريخ ...», once closed by an acceptance or an edit */
  readonly closedLine: string | null;
  /** provider and model */
  readonly meta: string;
  readonly changed: boolean;
  /** null when it cannot be shown */
  readonly blocks: readonly SourceBlock[] | null;
}

export interface ProposalLabels extends SummaryLabels {
  readonly suggestion: string;
  readonly synthesis: string;
  readonly unshowable: string;
  readonly changed: string;
  readonly accept: string;
  readonly edit: string;
  readonly reject: string;
  readonly saveEdit: string;
  readonly cancelEdit: string;
  readonly remove: string;
  /** with {number}, {section}, {source} */
  readonly entryLabel: string;
}

const draftOf = (blocks: readonly SourceBlock[]): SummaryOutput => ({ sources: blocks.map((b) => b.block) });

export function ProposalCard({
  caseId,
  proposal,
  labels,
  rejectLines,
  messages,
}: {
  caseId: string;
  proposal: ProposalCardView;
  labels: ProposalLabels;
  rejectLines: ConfirmLines;
  messages: Record<string, string>;
}) {
  const router = useRouter();
  const form = useApiForm(messages);
  const [draft, setDraft] = useState<SummaryOutput | null>(null);
  const pending = proposal.status === 'PENDING';
  const { blocks } = proposal;
  const editing = pending && draft !== null;

  const close = async (body: unknown): Promise<boolean> => {
    const result = await form.submit(`/api/v1/cases/${caseId}/ai/summary/${proposal.id}/close`, body);
    if (result.ok) {
      setDraft(null);
      router.refresh();
    }
    return true;
  };

  const change = (source: number, section: SummarySection, entry: number, text: string | null) => {
    if (!draft) return;
    setDraft({
      sources: draft.sources.map((block, i) => {
        if (i !== source) return block;
        const list = block[section];
        return { ...block, [section]: text === null ? list.filter((_, j) => j !== entry) : list.map((e, j) => (j === entry ? { ...e, text } : e)) };
      }),
    });
  };

  const field = (source: number, section: SummarySection, entry: number) => {
    const label = labels.entryLabel
      .replace('{number}', String(entry + 1))
      .replace('{section}', labels.sections[section])
      .replace('{source}', blocks?.[source]?.title ?? '');
    return (
      <div>
        <textarea
          aria-label={label}
          rows={4}
          maxLength={1500}
          value={draft?.sources[source]?.[section][entry]?.text ?? ''}
          onChange={(e) => { change(source, section, entry, e.target.value); }}
          className="block w-full rounded border border-line-strong bg-paper px-3 py-2 text-base"
        />
        <Button variant="quiet" onClick={() => { change(source, section, entry, null); }}>
          {labels.remove}
        </Button>
      </div>
    );
  };

  const shown = blocks && editing ? blocks.map((b, i) => ({ ...b, block: draft.sources[i] ?? b.block })) : blocks;
  const paragraphsKept = (output: SummaryOutput) => ({
    sources: output.sources.map((block) => Object.fromEntries(SUMMARY_SECTIONS.map((s) => [s, block[s].map(({ text, paragraphs }) => ({ text, paragraphs }))]))),
  });

  return (
    <div data-testid="ai-proposal">
      <p className={`mb-3 border-s-4 px-3 py-2 font-semibold ${pending ? 'border-approaching bg-approaching-bg' : 'border-ink-800 bg-ink-50'}`}>
        {pending ? labels.suggestion : labels.synthesis}
        {proposal.closedLine ? <span className="block text-sm font-normal">{proposal.closedLine}</span> : null}
      </p>
      {proposal.changed && shown ? (
        <div className="mb-3">
          <Notice tone="warning">{labels.changed}</Notice>
        </div>
      ) : null}
      <FormError text={form.error} />
      {shown ? <SummaryBlocks blocks={shown} labels={labels} {...(editing ? { renderText: field } : {})} /> : <p>{labels.unshowable}</p>}
      {pending ? (
        <div className="mt-4 flex flex-wrap gap-3">
          {editing ? (
            <>
              <Button disabled={form.busy} onClick={() => void close({ decision: 'EDIT', output: paragraphsKept(draft) })}>
                {labels.saveEdit}
              </Button>
              <Button variant="secondary" disabled={form.busy} onClick={() => { setDraft(null); }}>
                {labels.cancelEdit}
              </Button>
            </>
          ) : shown && !proposal.changed ? (
            <>
              <Button disabled={form.busy} onClick={() => void close({ decision: 'ACCEPT' })}>
                {labels.accept}
              </Button>
              <Button variant="secondary" disabled={form.busy} onClick={() => { setDraft(draftOf(shown)); }}>
                {labels.edit}
              </Button>
            </>
          ) : null}
          <ActionButton label={labels.reject} lines={rejectLines} variant="secondary" disabled={form.busy} onConfirm={() => close({ decision: 'REJECT' })} />
        </div>
      ) : null}
      <p className="mt-3 text-sm text-text-muted">{proposal.meta}</p>
    </div>
  );
}
