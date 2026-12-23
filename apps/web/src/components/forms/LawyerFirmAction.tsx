'use client';

import { useId, useState } from 'react';
import { navigate } from '@/components/client/api';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { FormError } from './FormError';
import { useApiForm } from './useApiForm';
import type { Option } from './AccountLifecycleAction';

/**
 * «إلحاق المحامي بمكتب أو شركة» (art. 625; س120; Phase 4, lot 4ي): an existing firm, a new one by its name and form, or
 * none; whether the lawyer manages it; the documented reference of the request.
 */
export function LawyerFirmAction({
  path,
  label,
  lines,
  firms,
  kinds,
  current,
  labels,
  messages,
}: {
  path: string;
  label: string;
  lines: ConfirmLines;
  firms: readonly { readonly id: string; readonly name: string }[];
  kinds: readonly Option[];
  current: { readonly firmId: string | null; readonly manager: boolean };
  labels: { choose: string; none: string; newFirm: string; name: string; kind: string; manager: string; requestReference: string; requestReferenceHint: string; reauthNeeded: string; reauthLink: string; reauthNext: string };
  messages: Record<string, string>;
}) {
  const form = useApiForm(messages);
  const [choice, setChoice] = useState(current.firmId ?? '');
  const [name, setName] = useState('');
  const [kind, setKind] = useState(kinds[0]?.code ?? '');
  const [manager, setManager] = useState(current.manager);
  const [reference, setReference] = useState('');
  const [reauth, setReauth] = useState(false);
  const id = useId().replace(/:/g, '');
  const NEW = 'new';

  const send = async (): Promise<boolean> => {
    setReauth(false);
    const firm = choice === '' ? null : choice === NEW ? { name, kind } : { organizationId: choice };
    const r = await form.submit(path, { firm, manager: firm !== null && manager, requestReference: reference });
    if (r.ok) navigate(window.location.pathname);
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return true;
  };

  return (
    <form noValidate className="mt-3" onSubmit={(event) => { event.preventDefault(); }}>
      {reauth ? (
        <Notice tone="warning">
          {labels.reauthNeeded} <a href={`/reauth?next=${encodeURIComponent(labels.reauthNext)}`}>{labels.reauthLink}</a>
        </Notice>
      ) : null}
      <FormError text={reauth ? null : form.error} />
      <Field id={`firm-${id}`} label={labels.choose} error={form.fields.firm}>
        <SelectInput id={`firm-${id}`} name="firm" value={choice} onChange={(event) => { setChoice(event.target.value); }}>
          <option value="">{labels.none}</option>
          {firms.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
          <option value={NEW}>{labels.newFirm}</option>
        </SelectInput>
      </Field>
      {choice === NEW ? (
        <>
          <Field id={`firm-name-${id}`} label={labels.name}>
            <TextInput id={`firm-name-${id}`} name="firmName" maxLength={200} autoComplete="off" value={name} onChange={(event) => { setName(event.target.value); }} />
          </Field>
          <Field id={`firm-kind-${id}`} label={labels.kind}>
            <SelectInput id={`firm-kind-${id}`} name="firmKind" value={kind} onChange={(event) => { setKind(event.target.value); }}>
              {kinds.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </SelectInput>
          </Field>
        </>
      ) : null}
      {choice === '' ? null : (
        <div className="mb-5 flex items-center gap-3">
          <input id={`firm-manager-${id}`} type="checkbox" className="size-5 shrink-0" checked={manager} onChange={(event) => { setManager(event.target.checked); }} />
          <label htmlFor={`firm-manager-${id}`}>{labels.manager}</label>
        </div>
      )}
      <Field id={`firm-reference-${id}`} label={labels.requestReference} hint={labels.requestReferenceHint} error={form.fields.requestReference}>
        <TextInput
          id={`firm-reference-${id}`}
          name="requestReference"
          autoComplete="off"
          required
          minLength={8}
          maxLength={64}
          describedBy={`firm-reference-${id}-hint firm-reference-${id}-error`}
          value={reference}
          onChange={(event) => { setReference(event.target.value); }}
        />
      </Field>
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} variant="secondary" />
    </form>
  );
}
