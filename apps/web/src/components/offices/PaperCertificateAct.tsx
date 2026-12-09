'use client';

import { useId, useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, TextInput } from '@/components/ui/Field';
import { apiPostBytes, navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { FormError } from '@/components/forms/FormError';

export interface PaperCertificateLabels {
  readonly record: string;
  readonly close: string;
  readonly title: string;
  readonly intro: string;
  readonly file: string;
  readonly fileHint: string;
  /** the clerk's signing secret (F3-20) */
  readonly secret: string;
  readonly secretHint: string;
  readonly missing: Readonly<Record<'file' | 'secret', string>>;
}

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»: the secret stays out of the URL). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * «إيداع شهادة تسليم ورقية» for one envelope (Phase 3; art. 85; decision 142, item 4): the office files the scan of the
 * certificate that came back, and nothing else: it transcribes nothing of a certificate that is not its own. The scan
 * alone and the clerk's secret; the act's three-line window confirms, then the scan travels as the body of the upload and
 * the envelope and the secret in the header «X-Certificate». The server checks all of it again.
 */
export function PaperCertificateAct({
  caseFileId,
  envelopeId,
  lines,
  labels,
  messages,
}: {
  caseFileId: string;
  envelopeId: string;
  /** the confirmation window of the act */
  lines: ConfirmLines;
  labels: PaperCertificateLabels;
  /** the error messages, by key */
  messages: Readonly<Record<string, string>>;
}) {
  const id = useId().replace(/:/g, '');
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (): Promise<boolean> => {
    const el = formRef.current;
    if (!el) return true;
    const data = new FormData(el);
    const file = (el.elements.namedItem('scan') as HTMLInputElement | null)?.files?.[0] ?? null;
    const secret = formText(data, 'secret');
    const missing = file === null ? labels.missing.file : secret === '' ? labels.missing.secret : null;
    if (missing !== null || file === null) {
      setError(missing);
      return true;
    }
    setBusy(true);
    setError(null);
    const res = await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/case.certificate.record-paper`, { name: file.name }, file, {
      'X-Certificate': base64Url(JSON.stringify({ envelopeId, secret })),
    });
    setBusy(false);
    if (!res.ok) {
      setError(messages[res.error.messageKey] ?? messages['errors.INTERNAL'] ?? res.error.messageKey);
      return true;
    }
    navigate('/service-office');
    return true;
  };

  if (!open) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        {labels.record}
      </Button>
    );
  }
  return (
    <form
      ref={formRef}
      noValidate
      aria-labelledby={`${id}-title`}
      className="mt-2 max-w-2xl border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h4 id={`${id}-title`} className="mb-2 text-lg font-semibold">
        {labels.title}
      </h4>
      <p className="mb-4 text-sm text-text-muted">{labels.intro}</p>
      <FormError text={error} />
      <div className="mb-5">
        <label htmlFor={`${id}-scan`} className="mb-1.5 block font-medium text-ink-900">
          {labels.file}
        </label>
        <p id={`${id}-scan-hint`} className="mb-2 text-sm text-text-muted">
          {labels.fileHint}
        </p>
        <input id={`${id}-scan`} name="scan" type="file" accept="application/pdf,image/*" aria-describedby={`${id}-scan-hint`} />
      </div>
      <Field id={`${id}-secret`} label={labels.secret} hint={labels.secretHint}>
        <TextInput id={`${id}-secret`} name="secret" type="password" autoComplete="off" maxLength={200} dir="ltr" required describedBy={`${id}-secret-hint ${id}-secret-error`} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton label={lines.title} lines={lines} onConfirm={send} disabled={busy} variant="primary" />
        <Button
          variant="quiet"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          {labels.close}
        </Button>
      </div>
    </form>
  );
}
