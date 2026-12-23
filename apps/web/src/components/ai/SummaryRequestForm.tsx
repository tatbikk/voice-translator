'use client';

import { useState, type SyntheticEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useApiForm } from '@/components/forms/useApiForm';
import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';

// The choice of the documents a summary reads (Phase 8, lot 8ب). The request names them by their identifiers; it carries no text.

export interface SourceChoice {
  readonly kind: 'document' | 'brief';
  readonly id: string;
  readonly label: string;
  /** why it cannot be chosen, or null */
  readonly unavailable: string | null;
}

export function SummaryRequestForm({
  caseId,
  sources,
  max,
  blocked,
  labels,
  messages,
}: {
  caseId: string;
  sources: readonly SourceChoice[];
  max: number;
  /** why no request is offered now, or null */
  blocked: string | null;
  labels: { readonly legend: string; readonly submit: string; readonly waiting: string; readonly tooMany: string };
  messages: Record<string, string>;
}) {
  const router = useRouter();
  const form = useApiForm(messages);
  const [left, setLeft] = useState<readonly string[]>([]);
  const chosen = sources.filter((s) => s.unavailable === null && !left.includes(s.id));
  const tooMany = chosen.length > max;

  const send = async (event: SyntheticEvent) => {
    event.preventDefault();
    const result = await form.submit(`/api/v1/cases/${caseId}/ai/summary`, { sources: chosen.map(({ kind, id }) => ({ kind, id })) });
    if (result.ok) router.refresh();
  };

  return (
    <form noValidate onSubmit={(event) => void send(event)}>
      <FormError text={form.error} />
      <fieldset>
        <legend className="mb-2 text-lg font-semibold">{labels.legend}</legend>
        <ul className="mb-4 space-y-2">
          {sources.map((s) => (
            <li key={s.id}>
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={s.unavailable === null && !left.includes(s.id)}
                  disabled={s.unavailable !== null || form.busy}
                  onChange={(e) => {
                    setLeft(e.target.checked ? left.filter((id) => id !== s.id) : [...left, s.id]);
                  }}
                />
                <span className="min-w-0 break-words">{s.label}</span>
              </label>
              {s.unavailable ? <p className="ps-8 text-sm text-text-muted">{s.unavailable}</p> : null}
            </li>
          ))}
        </ul>
      </fieldset>
      {tooMany ? (
        <div className="mb-4">
          <Notice tone="warning">{labels.tooMany}</Notice>
        </div>
      ) : null}
      <Button type="submit" disabled={blocked !== null || form.busy || chosen.length === 0 || tooMany}>
        {labels.submit}
      </Button>
      <p role="status" className={form.busy ? 'mt-3 text-text-muted' : 'sr-only'}>
        {form.busy ? labels.waiting : ''}
      </p>
      {blocked ? <p className="mt-3">{blocked}</p> : null}
    </form>
  );
}
