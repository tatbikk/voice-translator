'use client';

import { useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { ActRefusal, API, PAGE, rememberModels, useAiAct, type ReauthLabels } from './shared';

/** Reads the key typed in the form and empties its field at once: no key stays in the page after a submission. */
function takeKey(form: HTMLFormElement): string {
  const input = form.elements.namedItem('key') as HTMLInputElement;
  const value = input.value;
  input.value = '';
  return value;
}

const noSubmit = (event: { preventDefault: () => void }) => {
  event.preventDefault();
};

export interface AddKeyLabels extends ReauthLabels {
  readonly provider: string;
  readonly label: string;
  readonly labelHint: string;
  readonly key: string;
  readonly keyHint: string;
  readonly dailyCap: string;
}

export function AddKeyForm({
  providers,
  lines,
  action,
  labels,
  messages,
}: {
  providers: readonly { readonly code: string; readonly name: string }[];
  lines: ConfirmLines;
  action: string;
  labels: AddKeyLabels;
  messages: Record<string, string>;
}) {
  const act = useAiAct(messages);
  const ref = useRef<HTMLFormElement>(null);
  const { id, fields } = act;

  const send = async () => {
    const el = ref.current;
    if (!el) return true;
    const data = new FormData(el);
    const body = { provider: formText(data, 'provider'), label: formText(data, 'label'), dailyCap: Number(formText(data, 'dailyCap')), key: takeKey(el) };
    if ((await act.send(`${API}/keys`, body)) !== null) navigate(PAGE);
    return true;
  };

  return (
    <form ref={ref} noValidate className="mt-4" onSubmit={noSubmit}>
      <ActRefusal act={act} labels={labels} />
      <Field id={`provider-${id}`} label={labels.provider} error={fields.provider}>
        <SelectInput id={`provider-${id}`} name="provider">
          {providers.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </SelectInput>
      </Field>
      <Field id={`label-${id}`} label={labels.label} hint={labels.labelHint} error={fields.label}>
        <TextInput id={`label-${id}`} name="label" autoComplete="off" maxLength={60} describedBy={`label-${id}-hint label-${id}-error`} />
      </Field>
      <Field id={`key-${id}`} label={labels.key} hint={labels.keyHint} error={fields.key}>
        <TextInput id={`key-${id}`} name="key" type="password" autoComplete="off" dir="ltr" describedBy={`key-${id}-hint key-${id}-error`} />
      </Field>
      <Field id={`cap-${id}`} label={labels.dailyCap} error={fields.dailyCap}>
        <TextInput id={`cap-${id}`} name="dailyCap" type="number" inputMode="numeric" min={1} defaultValue={200} />
      </Field>
      <ActionButton label={action} lines={lines} onConfirm={send} disabled={act.busy} />
    </form>
  );
}

export interface KeyLabels extends ReauthLabels {
  readonly newKey: string;
  readonly dailyCap: string;
  readonly disable: string;
  readonly manage: string;
  readonly models: string;
  readonly noModels: string;
}

type KeyAct = 'test' | 'replace' | 'settings' | 'delete';

export function KeyActs({
  keyId,
  dailyCap,
  disabled,
  lines,
  actions,
  labels,
  messages,
}: {
  keyId: string;
  dailyCap: number;
  disabled: boolean;
  lines: Record<KeyAct, ConfirmLines>;
  actions: Record<KeyAct, string>;
  labels: KeyLabels;
  messages: Record<string, string>;
}) {
  const test = useAiAct(messages);
  const replace = useAiAct(messages);
  const settings = useAiAct(messages);
  const remove = useAiAct(messages);
  const replaceRef = useRef<HTMLFormElement>(null);
  const settingsRef = useRef<HTMLFormElement>(null);
  const [answer, setAnswer] = useState<{ result: string; models: readonly string[] } | null>(null);
  const base = `${API}/keys/${keyId}`;

  // The answer is shown where it was asked, without refreshing the server's part of the page: a refresh would bring the nonce of
  // another response, which the confirmation windows would then use against this document's policy.
  const runTest = async () => {
    setAnswer(null);
    const data = await test.send<{ result: string; models: readonly string[] }>(`${base}/test`, {});
    if (data) {
      setAnswer(data);
      rememberModels(keyId, data.models);
    }
    return true;
  };
  const sendReplace = async () => {
    const el = replaceRef.current;
    if (!el) return true;
    if ((await replace.send(`${base}/replace`, { key: takeKey(el) })) !== null) navigate(PAGE);
    return true;
  };
  const sendSettings = async () => {
    const el = settingsRef.current;
    if (!el) return true;
    const data = new FormData(el);
    if ((await settings.send(`${base}/settings`, { dailyCap: Number(formText(data, 'dailyCap')), disabled: data.get('disabled') !== null })) !== null) navigate(PAGE);
    return true;
  };
  const sendDelete = async () => {
    if ((await remove.send(`${base}/delete`, {})) !== null) navigate(PAGE);
    return true;
  };

  return (
    <div className="mt-4">
      <ActRefusal act={test} labels={labels} />
      <ActionButton label={actions.test} lines={lines.test} onConfirm={runTest} disabled={test.busy} variant="secondary" />
      {answer ? (
        <div className="mt-3" data-testid="test-result">
          <Notice tone={answer.result === 'OK' ? 'success' : 'error'} live>
            {messages[`ai.result.${answer.result}`] ?? answer.result}
          </Notice>
          {answer.result === 'OK' ? (
            answer.models.length === 0 ? (
              <p className="mt-2 text-text-muted">{labels.noModels}</p>
            ) : (
              <>
                <p className="mt-2 font-medium">{labels.models}</p>
                {/* Scrolled when long, and reachable by the keyboard. */}
                <ul dir="ltr" tabIndex={0} aria-label={labels.models} className="mt-1 max-h-48 overflow-y-auto rounded border border-line px-3 py-2 text-start font-mono text-sm">
                  {answer.models.map((m) => (
                    <li key={m} className="break-all">
                      {m}
                    </li>
                  ))}
                </ul>
              </>
            )
          ) : null}
        </div>
      ) : null}
      <details className="mt-4">
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-ink-900">{labels.manage}</summary>
        <form ref={replaceRef} noValidate className="mt-3 border-t border-line pt-4" onSubmit={noSubmit}>
          <ActRefusal act={replace} labels={labels} />
          <Field id={`new-${replace.id}`} label={labels.newKey} error={replace.fields.key}>
            <TextInput id={`new-${replace.id}`} name="key" type="password" autoComplete="off" dir="ltr" />
          </Field>
          <ActionButton label={actions.replace} lines={lines.replace} onConfirm={sendReplace} disabled={replace.busy} variant="secondary" />
        </form>
        <form ref={settingsRef} noValidate className="mt-5 border-t border-line pt-4" onSubmit={noSubmit}>
          <ActRefusal act={settings} labels={labels} />
          <Field id={`cap-${settings.id}`} label={labels.dailyCap} error={settings.fields.dailyCap}>
            <TextInput id={`cap-${settings.id}`} name="dailyCap" type="number" inputMode="numeric" min={1} defaultValue={dailyCap} />
          </Field>
          <label className="mb-4 flex min-h-11 items-center gap-3">
            <input type="checkbox" name="disabled" defaultChecked={disabled} className="size-5" />
            {labels.disable}
          </label>
          <ActionButton label={actions.settings} lines={lines.settings} onConfirm={sendSettings} disabled={settings.busy} variant="secondary" />
        </form>
        <div className="mt-5 border-t border-line pt-4">
          <ActRefusal act={remove} labels={labels} />
          <ActionButton label={actions.delete} lines={lines.delete} onConfirm={sendDelete} disabled={remove.busy} variant="secondary" />
        </div>
      </details>
    </div>
  );
}

export function UserCapForm({ cap, label, action, lines, labels, messages }: { cap: number; label: string; action: string; lines: ConfirmLines; labels: ReauthLabels; messages: Record<string, string> }) {
  const act = useAiAct(messages);
  const ref = useRef<HTMLFormElement>(null);
  const send = async () => {
    const el = ref.current;
    if (!el) return true;
    if ((await act.send(`${API}/user-cap`, { dailyCap: Number(formText(new FormData(el), 'dailyCap')) })) !== null) navigate(PAGE);
    return true;
  };
  return (
    <form ref={ref} noValidate className="mt-3" onSubmit={noSubmit}>
      <ActRefusal act={act} labels={labels} />
      <Field id={`user-cap-${act.id}`} label={label} error={act.fields.dailyCap}>
        <TextInput id={`user-cap-${act.id}`} name="dailyCap" type="number" inputMode="numeric" min={1} defaultValue={cap} />
      </Field>
      <ActionButton label={action} lines={lines} onConfirm={send} disabled={act.busy} variant="secondary" />
    </form>
  );
}
