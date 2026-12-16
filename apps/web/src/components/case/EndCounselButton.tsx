'use client';

import { SECURITY_POLICY } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// «إنهاء النيابة» (decision 100): the rapporteur's, signed, beside each counsel of a party, with its reason. The server
// checks everything again under the file's lock; the lawyer is told, and the file closes to him.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const REASON_MAX = 2000;

export function EndCounselButton({
  caseFileId,
  representationId,
  lawyer,
  lines,
  dict,
}: {
  readonly caseFileId: string;
  readonly representationId: string;
  readonly lawyer: string;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly dict: Dict;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [secret, setSecret] = useState('');
  const requestKey = useRef('');
  const code = 'case.counsel.end';
  const keyCode = `${code}:${representationId}`;
  const id = `end-counsel-${representationId}`;
  const label = t('case.counselEnd.button', { lawyer });

  const act = async () => {
    if (reason.trim() === '') {
      setError(t('case.act.noReason'));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, { representationId, reason, secret }, { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, keyCode) });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, keyCode);
    requestKey.current = '';
    setOpen(false);
    setSecret('');
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setSecret('');
          setReason('');
          requestKey.current = requestKeyFor(caseFileId, keyCode);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          <div>
            <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">{t('case.act.reason')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('case.counselEnd.reasonHint')}</p>
            <textarea id={`${id}-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
          </div>
          <div>
            <label htmlFor={`${id}-secret`} className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('case.act.secretHint')}</p>
            <input id={`${id}-secret`} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
