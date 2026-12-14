'use client';

import { useId, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, TextInput } from '@/components/ui/Field';

// The acts of impossible service for one party (Phase 3, lot 6ج; art. 86; decision 105): «الاستعلام عن العنوان» (the
// rapporteur, no signature), «تحرير محضر تعذر التبليغ» (the notification clerk, signed) and «إثبات استنفاد إجراءات التبليغ»
// (the rapporteur, signed). Only the acts the party meets are offered (read on the server); each opens its confirmation
// window; the server decides again at the act. The secret never stays in the browser.

export type FailureActCode = 'case.address.lookup' | 'case.service.failure-minutes' | 'case.service.exhausted';
const SIGNED: readonly FailureActCode[] = ['case.service.failure-minutes', 'case.service.exhausted'];

export function FailedServiceActs({
  partyId,
  caseFileId,
  acts,
  lines,
  dict,
}: {
  partyId: string;
  caseFileId: string;
  acts: readonly FailureActCode[];
  /** the confirmation window of each act offered, its title being the act's label */
  lines: Readonly<Partial<Record<FailureActCode, ConfirmLines>>>;
  dict: Dict;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const id = useId().replace(/:/g, '');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<FailureActCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const needsSecret = acts.some((code) => SIGNED.includes(code));

  const send = async (code: FailureActCode) => {
    setBusy(true);
    setDialogError(null);
    const res = await apiPost(
      `/api/v1/cases/${caseFileId}/actions/${code}`,
      { partyId, ...(SIGNED.includes(code) ? { secret } : {}) },
      { 'Idempotency-Key': requestKeyFor(partyId, code) },
    );
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setDialogError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(partyId, code);
    setPending(null);
    navigate(window.location.pathname);
  };

  const open = (code: FailureActCode) => {
    if (SIGNED.includes(code) && secret === '') {
      setError(t('case.serviceFailure.missingSecret'));
      return;
    }
    setError(null);
    setDialogError(null);
    setPending(code);
  };

  const shown = pending ? lines[pending] : undefined;
  return (
    <form
      noValidate
      aria-label={t('case.serviceFailure.actsOf')}
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <FormError text={error} />
      {needsSecret ? (
        <Field id={`${id}-secret`} label={t('case.act.secret')} hint={t('case.serviceFailure.secretHint')}>
          <TextInput
            id={`${id}-secret`}
            type="password"
            autoComplete="off"
            maxLength={200}
            dir="ltr"
            describedBy={`${id}-secret-hint ${id}-secret-error`}
            value={secret}
            onChange={(e) => {
              setSecret(e.target.value);
            }}
          />
        </Field>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {acts.map((code) => {
          const l = lines[code];
          return l ? (
            <Button
              key={code}
              variant={code === 'case.address.lookup' ? 'primary' : 'secondary'}
              onClick={() => {
                open(code);
              }}
            >
              {l.title}
            </Button>
          ) : null;
        })}
      </div>
      {shown ? (
        <ConfirmDialog
          open={pending !== null}
          onOpenChange={(next) => {
            if (!next) setPending(null);
          }}
          busy={busy}
          lines={shown}
          onConfirm={() => {
            if (pending) void send(pending);
          }}
          error={dialogError}
        />
      ) : null}
    </form>
  );
}
