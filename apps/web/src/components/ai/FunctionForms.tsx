'use client';

import { useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { ActRefusal, API, PAGE, useAiAct, useTestedModels, type ReauthLabels } from './shared';

const noSubmit = (event: { preventDefault: () => void }) => {
  event.preventDefault();
};

export interface AssignLabels extends ReauthLabels {
  readonly function: string;
  readonly allText: string;
  readonly none: string;
  /** one per rank: the key's field and the model's */
  readonly ranks: readonly { readonly key: string; readonly model: string }[];
}

export function AssignmentForm({
  functions,
  textFunctions,
  keys,
  action,
  lines,
  labels,
  messages,
}: {
  functions: readonly { readonly code: string; readonly name: string }[];
  /** what «كل الوظائف النصية» stands for */
  textFunctions: readonly string[];
  keys: readonly { readonly id: string; readonly name: string }[];
  action: string;
  lines: ConfirmLines;
  labels: AssignLabels;
  messages: Record<string, string>;
}) {
  const act = useAiAct(messages);
  const ref = useRef<HTMLFormElement>(null);
  const tested = useTestedModels();
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const { id } = act;

  const send = async () => {
    const el = ref.current;
    if (!el) return true;
    const data = new FormData(el);
    const target = formText(data, 'function');
    const entries = labels.ranks
      .map((_, rank) => ({ keyId: formText(data, `key${String(rank)}`), model: formText(data, `model${String(rank)}`).trim() }))
      .filter((e) => e.keyId !== '' || e.model !== '');
    if ((await act.send(`${API}/assignments`, { functions: target === 'ALL' ? textFunctions : [target], entries })) !== null) navigate(PAGE);
    return true;
  };

  return (
    <form ref={ref} noValidate className="mt-4" onSubmit={noSubmit}>
      <ActRefusal act={act} labels={labels} />
      <Field id={`function-${id}`} label={labels.function} error={act.fields.functions}>
        <SelectInput id={`function-${id}`} name="function">
          <option value="ALL">{labels.allText}</option>
          {functions.map((f) => (
            <option key={f.code} value={f.code}>
              {f.name}
            </option>
          ))}
        </SelectInput>
      </Field>
      {labels.ranks.map((rank, i) => (
        <div key={rank.key} className="grid gap-x-4 sm:grid-cols-2">
          <Field id={`key${String(i)}-${id}`} label={rank.key}>
            <SelectInput id={`key${String(i)}-${id}`} name={`key${String(i)}`} onChange={(e) => { setChosen({ ...chosen, [i]: e.target.value }); }}>
              <option value="">{labels.none}</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field id={`model${String(i)}-${id}`} label={rank.model}>
            <TextInput id={`model${String(i)}-${id}`} name={`model${String(i)}`} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100} list={`models${String(i)}-${id}`} />
            <datalist id={`models${String(i)}-${id}`}>
              {(tested[chosen[i] ?? ''] ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
        </div>
      ))}
      {act.fields.entries ? <p className="mb-4 text-sm text-elapsed">{act.fields.entries}</p> : null}
      <ActionButton label={action} lines={lines} onConfirm={send} disabled={act.busy} />
    </form>
  );
}

export interface TrialLabels extends ReauthLabels {
  readonly suggestion: string;
  readonly document: string;
  readonly output: string;
  readonly parties: string;
  readonly amount: string;
  readonly noAmount: string;
  readonly summary: string;
  /** with {number} */
  readonly paragraph: string;
  /** with {provider}, {model}, {seconds} */
  readonly meta: string;
}

interface Report {
  readonly result: string;
  readonly output: {
    readonly parties: readonly { readonly name: string; readonly paragraph: number }[];
    readonly amount: { readonly text: string; readonly paragraph: number } | null;
    readonly summary: readonly { readonly text: string; readonly paragraph: number }[];
  } | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly durationMs: number | null;
}

/** «تجربة»: what the model answered is a text nobody trusts, shown as text beside the paragraphs it names. */
export function TrialRun({ code, document, action, lines, labels, messages }: { code: string; document: readonly string[]; action: string; lines: ConfirmLines; labels: TrialLabels; messages: Record<string, string> }) {
  const act = useAiAct(messages);
  const [report, setReport] = useState<Report | null>(null);

  const run = async () => {
    setReport(null);
    const data = await act.send<Report>(`${API}/functions/${code}/trial`, {});
    if (data) {
      setReport(data);
    }
    return true;
  };

  const at = (number: number) => <span className="text-sm text-text-muted"> ({labels.paragraph.replace('{number}', String(number))})</span>;
  const output = report?.output;

  return (
    <div className="mt-3">
      <ActRefusal act={act} labels={labels} />
      <ActionButton label={action} lines={lines} onConfirm={run} disabled={act.busy} variant="secondary" />
      {report && !output ? (
        <div className="mt-3" data-testid="trial-result">
          <Notice tone="error">{messages[`ai.result.${report.result}`] ?? report.result}</Notice>
        </div>
      ) : null}
      {report && output ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2" data-testid="trial-result">
          <section aria-label={labels.output} className="min-w-0 rounded-md border border-line px-4 py-3">
            <p className="mb-3 border-s-4 border-approaching bg-approaching-bg px-3 py-2 font-semibold">{labels.suggestion}</p>
            <h4 className="font-semibold">{labels.parties}</h4>
            <ul className="mb-3">
              {output.parties.map((p, i) => (
                <li key={i} className="break-words">
                  <bdi>{p.name}</bdi>
                  {at(p.paragraph)}
                </li>
              ))}
            </ul>
            <h4 className="font-semibold">{labels.amount}</h4>
            <p className="mb-3 break-words">
              {output.amount ? (
                <>
                  <bdi>{output.amount.text}</bdi>
                  {at(output.amount.paragraph)}
                </>
              ) : (
                labels.noAmount
              )}
            </p>
            <h4 className="font-semibold">{labels.summary}</h4>
            <ul className="mb-3">
              {output.summary.map((s, i) => (
                <li key={i} className="mb-1 break-words">
                  <bdi>{s.text}</bdi>
                  {at(s.paragraph)}
                </li>
              ))}
            </ul>
            <p className="text-sm text-text-muted">
              {labels.meta
                .replace('{provider}', messages[`ai.provider.${report.provider ?? ''}`] ?? '')
                .replace('{model}', `\u2066${report.model ?? ''}\u2069`)
                .replace('{seconds}', ((report.durationMs ?? 0) / 1000).toFixed(1))}
            </p>
          </section>
          <section aria-label={labels.document} className="min-w-0 rounded-md border border-line px-4 py-3">
            <h4 className="mb-2 font-semibold">{labels.document}</h4>
            <ol className="list-decimal ps-6">
              {document.map((paragraph, i) => (
                <li key={i} className="mb-2">
                  {paragraph}
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : null}
    </div>
  );
}

export function ActivateForm({
  code,
  courts,
  courtLabel,
  action,
  lines,
  labels,
  messages,
}: {
  code: string;
  courts: readonly { readonly id: string; readonly name: string }[];
  courtLabel: string;
  action: string;
  lines: ConfirmLines;
  labels: ReauthLabels;
  messages: Record<string, string>;
}) {
  const act = useAiAct(messages);
  const ref = useRef<HTMLFormElement>(null);
  const send = async () => {
    const el = ref.current;
    if (!el) return true;
    if ((await act.send(`${API}/functions/${code}/activate`, { courtId: formText(new FormData(el), 'courtId') })) !== null) navigate(PAGE);
    return true;
  };
  return (
    <form ref={ref} noValidate className="mt-3" onSubmit={noSubmit}>
      <ActRefusal act={act} labels={labels} />
      <Field id={`court-${act.id}`} label={courtLabel} error={act.fields.courtId}>
        <SelectInput id={`court-${act.id}`} name="courtId">
          {courts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectInput>
      </Field>
      <ActionButton label={action} lines={lines} onConfirm={send} disabled={act.busy} variant="secondary" />
    </form>
  );
}

export function DeactivateAct({ code, courtId, action, lines, labels, messages }: { code: string; courtId: string; action: string; lines: ConfirmLines; labels: ReauthLabels; messages: Record<string, string> }) {
  const act = useAiAct(messages);
  const send = async () => {
    if ((await act.send(`${API}/functions/${code}/deactivate`, { courtId })) !== null) navigate(PAGE);
    return true;
  };
  return (
    <div className="mt-2">
      <ActRefusal act={act} labels={labels} />
      <ActionButton label={action} lines={lines} onConfirm={send} disabled={act.busy} variant="secondary" />
    </div>
  );
}
