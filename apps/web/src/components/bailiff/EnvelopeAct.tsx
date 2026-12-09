'use client';

import { useId, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// One act of the bailiff on his envelope («قبول الطي»، «الاعتذار عن الطي»، «بدء الإنجاز»; lot 6أ, decision 140),
// through the platform's confirmation window of three lines. «الاعتذار عن الطي» asks for its reason, from the closed
// list, first. The request carries the key the browser keeps for (envelope, act) until the act succeeds.

export interface EnvelopeActProps {
  readonly envelopeId: string;
  readonly code: string;
  readonly label: string;
  readonly lines: ConfirmLines;
  readonly dict: Dict;
  /** the reasons of an apology, in the order of the list; only for «الاعتذار عن الطي» */
  readonly reasons?: readonly { readonly value: string; readonly label: string }[];
}

export function EnvelopeAct({ envelopeId, code, label, lines, dict, reasons }: EnvelopeActProps) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const id = useId();
  const asksReason = reasons !== undefined;

  const act = async () => {
    if (asksReason && reason === '') {
      setError(t('bailiff.declineReasonRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/envelopes/${envelopeId}/actions/${code}`, asksReason ? { reason } : {}, { 'Idempotency-Key': requestKeyFor(envelopeId, code) });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(envelopeId, code);
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant={code === 'envelope.decline' ? 'secondary' : 'primary'}
        onClick={() => {
          setError(null);
          setReason('');
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} lines={lines} onConfirm={() => void act()} error={error}>
        {reasons ? (
          <div>
            <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">
              {t('bailiff.declineTitle')}
            </label>
            <p className="mb-2 text-sm text-text-muted">{t('bailiff.declineReasonHint')}</p>
            <select
              id={`${id}-reason`}
              required
              className="block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
            >
              <option value="">{t('bailiff.declineReasonPlaceholder')}</option>
              {reasons.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
