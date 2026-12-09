'use client';

import { useState } from 'react';
import { SECURITY_POLICY } from '@mahkama/core';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

/**
 * «تأكيد التمديد» beside a provisional limit of a file the judge is rapporteur of (decision 111; art. 639): the
 * act of the procedure, signed with his secret, in the window of the three lines. The server checks everything.
 */
export function ConfirmExtensionButton({
  caseFileId,
  timeLimitId,
  label,
  lines,
  secretLabel,
  secretHint,
  dict,
}: {
  caseFileId: string;
  timeLimitId: string;
  label: string;
  lines: ConfirmLines;
  secretLabel: string;
  secretHint: string;
  dict: Dict;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const field = `secret-${timeLimitId}`;

  const act = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/cases/${caseFileId}/actions/case.time-limit.confirm-extension`, { timeLimitId, secret });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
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
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={lines}>
        <label htmlFor={field} className="mb-1.5 block font-medium">
          {secretLabel}
        </label>
        <p className="mb-2 text-sm text-text-muted">{secretHint}</p>
        <input
          id={field}
          type="password"
          autoComplete="off"
          maxLength={SECURITY_POLICY.fields.passwordMax}
          className={CONTROL}
          value={secret}
          onChange={(e) => { setSecret(e.target.value); }}
        />
      </ConfirmDialog>
    </>
  );
}
