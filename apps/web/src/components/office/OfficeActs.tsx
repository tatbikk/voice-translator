'use client';

import { useState } from 'react';
import { navigate } from '@/components/client/api';
import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/useApiForm';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';

// The acts of «حساب المكتب» (art. 625; Phase 4, lot 4ي): «تفويض مساعد», «إنهاء التفويض» and, for the assistant,
// «إعداد مقال». The page shows each only where the core grants it; the server decides each again.

type Messages = Readonly<Record<string, string>>;
const reload = () => { navigate(window.location.pathname); };

export function DelegateButton({ roleAssignmentId, label, lines, messages }: { roleAssignmentId: string; label: string; lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const [reauth, setReauth] = useState(false);
  const send = async (): Promise<boolean> => {
    setReauth(false);
    const r = await form.submit('/api/v1/office/delegations', { assistantAssignmentId: roleAssignmentId });
    if (r.ok) reload();
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return true;
  };
  return (
    <div>
      {reauth ? (
        <Notice tone="warning">
          {messages['office.reauthNeeded']} <a href={`/reauth?next=${encodeURIComponent('/office')}`}>{messages['office.reauthLink']}</a>
        </Notice>
      ) : null}
      <FormError text={reauth ? null : form.error} />
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} />
    </div>
  );
}

export function EndDelegationButton({ delegationId, label, lines, messages }: { delegationId: string; label: string; lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const send = async (): Promise<boolean> => {
    const r = await form.submit(`/api/v1/office/delegations/${delegationId}/end`, {});
    if (r.ok) reload();
    return true;
  };
  return (
    <div>
      <FormError text={form.error} />
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} variant="secondary" />
    </div>
  );
}

export function PrepareApplicationButton({ lawyerUserId, label, lines, messages }: { lawyerUserId: string; label: string; lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const send = async (): Promise<boolean> => {
    const r = await form.submit<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId });
    if (r.ok) navigate(`/filings/${r.data.draftId}`);
    return true;
  };
  return (
    <div>
      <FormError text={form.error} />
      <ActionButton label={label} lines={lines} onConfirm={send} disabled={form.busy} />
    </div>
  );
}
