'use client';

import { useId, useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/useApiForm';
import { moroccoLocalToIso } from './morocco-time';

export type OutageActKind = 'record' | 'end' | 'bulletin';

export interface OutageActLabels {
  readonly startedAt: string;
  readonly endedAtOptional: string;
  readonly endedAt: string;
  readonly endedAtHint: string;
  readonly reference: string;
  readonly referenceHint: string;
  readonly zone: string;
  readonly reauthNeeded: string;
  readonly reauthLink: string;
  readonly reauthNext: string;
}

/**
 * One act of the outage register (Phase 3, lot «سجل الأعطال والشهادة الورقية»): «تسجيل عطب», «إنهاء العطب» or
 * «تسجيل مرجع البلاغ». The fields sit above the button; the three-line window confirms; a re-authentication the
 * server asks for is said with the link to it, as on the account page.
 */
export function OutageAct({
  kind,
  path,
  label,
  lines,
  labels,
  messages,
  variant = 'secondary',
}: {
  kind: OutageActKind;
  path: string;
  label: string;
  lines: ConfirmLines;
  labels: OutageActLabels;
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
    // A date and time left empty or incomplete is sent as it is: the server refuses it with its field.
    const instant = (name: string) => moroccoLocalToIso(formText(data, name)) ?? formText(data, name);
    const body: Record<string, string> =
      kind === 'record'
        ? { startedAt: instant('startedAt'), ...(formText(data, 'endedAt') ? { endedAt: instant('endedAt') } : {}) }
        : kind === 'end'
          ? { endedAt: instant('endedAt') }
          : { reference: formText(data, 'reference') };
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
      {kind === 'record' ? (
        <Field id={`started-${id}`} label={labels.startedAt} hint={labels.zone} error={form.fields.startedAt}>
          <TextInput id={`started-${id}`} name="startedAt" type="datetime-local" required describedBy={`started-${id}-hint started-${id}-error`} />
        </Field>
      ) : null}
      {kind === 'record' || kind === 'end' ? (
        <Field
          id={`ended-${id}`}
          label={kind === 'record' ? labels.endedAtOptional : labels.endedAt}
          hint={kind === 'record' ? undefined : `${labels.endedAtHint} ${labels.zone}`}
          error={form.fields.endedAt}
        >
          <TextInput
            id={`ended-${id}`}
            name="endedAt"
            type="datetime-local"
            required={kind === 'end'}
            describedBy={kind === 'record' ? `ended-${id}-error` : `ended-${id}-hint ended-${id}-error`}
          />
        </Field>
      ) : null}
      {kind === 'bulletin' ? (
        <Field id={`reference-${id}`} label={labels.reference} hint={labels.referenceHint} error={form.fields.reference}>
          <TextInput
            id={`reference-${id}`}
            name="reference"
            autoComplete="off"
            required
            maxLength={120}
            describedBy={`reference-${id}-hint reference-${id}-error`}
          />
        </Field>
      ) : null}
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} variant={variant} />
    </form>
  );
}
