'use client';

import { useId, useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { FormError } from './FormError';
import { useApiForm } from './useApiForm';

export interface Option {
  readonly code: string;
  readonly label: string;
}

/**
 * One act of the account's lifecycle (Phase 3, شطر 5ب; decision 130): «تعطيل الحساب», «إعادة تفعيل الحساب», «سحب
 * الصفة» or «تغيير وضعية المحامي». Shown only when the core allows it on this account or capacity; the reason is
 * chosen from the act's closed list, the documented reference typed, and the three-line window confirms it.
 */
export function AccountLifecycleAction({
  path,
  label,
  lines,
  reasons,
  standings,
  labels,
  messages,
  variant = 'secondary',
}: {
  path: string;
  label: string;
  lines: ConfirmLines;
  reasons: readonly Option[];
  /** the standings to choose from, for «تغيير وضعية المحامي» alone */
  standings?: readonly Option[];
  labels: { reason: string; standing: string; requestReference: string; requestReferenceHint: string; reauthNeeded: string; reauthLink: string; reauthNext: string };
  messages: Record<string, string>;
  variant?: 'primary' | 'secondary';
}) {
  const form = useApiForm(messages);
  const formRef = useRef<HTMLFormElement>(null);
  const [reauth, setReauth] = useState(false);
  const id = useId().replace(/:/g, '');

  const send = async (): Promise<boolean> => {
    const el = formRef.current;
    if (!el) return true;
    const data = new FormData(el);
    const body: Record<string, string> = { reason: formText(data, 'reason'), requestReference: formText(data, 'requestReference') };
    if (standings) body.standing = formText(data, 'standing');
    const r = await form.submit(path, body);
    if (r.ok) {
      navigate(window.location.pathname);
    } else if (r.error.code === 'REAUTH_REQUIRED') {
      setReauth(true);
    }
    return true;
  };

  return (
    <form ref={formRef} noValidate className="mt-3" onSubmit={(event) => { event.preventDefault(); }}>
      {reauth ? (
        <Notice tone="warning">
          {labels.reauthNeeded} <a href={`/reauth?next=${encodeURIComponent(labels.reauthNext)}`}>{labels.reauthLink}</a>
        </Notice>
      ) : null}
      <FormError text={reauth ? null : form.error} />
      {standings ? (
        <Field id={`standing-${id}`} label={labels.standing} error={form.fields.standing}>
          <SelectInput id={`standing-${id}`} name="standing" defaultValue={standings[0]?.code}>
            {standings.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </SelectInput>
        </Field>
      ) : null}
      <Field id={`reason-${id}`} label={labels.reason} error={form.fields.reason}>
        <SelectInput id={`reason-${id}`} name="reason" defaultValue={reasons[0]?.code}>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </SelectInput>
      </Field>
      <Field id={`reference-${id}`} label={labels.requestReference} hint={labels.requestReferenceHint} error={form.fields.requestReference}>
        <TextInput
          id={`reference-${id}`}
          name="requestReference"
          autoComplete="off"
          required
          minLength={8}
          maxLength={64}
          describedBy={`reference-${id}-hint reference-${id}-error`}
        />
      </Field>
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} variant={variant} />
    </form>
  );
}
