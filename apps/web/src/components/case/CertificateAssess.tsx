'use client';

import { useId, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { FormError } from '@/components/forms/FormError';
import { moroccoLocalToIso } from '@/components/outages/morocco-time';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';

// «ترتيب أثر الشهادة» (Phase 3, lot 6ب-2; decision 142; arts. 84 to 86): the rapporteur has read the scan of a certificate
// filed and draws its effect: «ثبوت التسليم», «رفض التسلم» or «تعذر التبليغ», at the date and hour he reads on it (never
// after now, never before the dispatch), with the ground of an impossible service, signed with his secret. One window per
// outcome states the effect. The server checks everything again, once per certificate.

export type AssessOutcome = 'served' | 'refused' | 'failed';
const OUTCOMES: readonly AssessOutcome[] = ['served', 'refused', 'failed'];
const GROUNDS = ['UNKNOWN_AT_ADDRESS', 'MOVED'] as const;

export function CertificateAssess({
  envelopeId,
  caseFileId,
  lines,
  dict,
}: {
  envelopeId: string;
  caseFileId: string;
  /** the confirmation window of each outcome's act, its title being the act's label */
  lines: Readonly<Record<AssessOutcome, ConfirmLines>>;
  dict: Dict;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const id = useId().replace(/:/g, '');
  const [at, setAt] = useState('');
  const [ground, setGround] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<AssessOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const check = (outcome: AssessOutcome): string | null => {
    if (moroccoLocalToIso(at) === null) return t('case.certificates.missing.occurredAt');
    if (outcome === 'failed' && ground === '') return t('case.certificates.missing.ground');
    if (secret === '') return t('case.certificates.missing.secret');
    return null;
  };

  const send = async (outcome: AssessOutcome) => {
    const occurredAt = moroccoLocalToIso(at);
    if (occurredAt === null) return;
    const code = `case.certificate.assess.${outcome}`;
    setBusy(true);
    setDialogError(null);
    const res = await apiPost(
      `/api/v1/cases/${caseFileId}/actions/${code}`,
      { envelopeId, occurredAt, ...(outcome === 'failed' ? { ground } : {}), secret },
      { 'Idempotency-Key': requestKeyFor(envelopeId, code) },
    );
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setDialogError(
        res.error.messageKey === 'errors.ENVELOPE_NOT_AWAITING_CERTIFICATE'
          ? t('case.certificates.error.ENVELOPE_NOT_AWAITING_CERTIFICATE')
          : errorText(dict, res.error.messageKey),
      );
      return;
    }
    clearRequestKey(envelopeId, code);
    setPending(null);
    navigate(window.location.pathname);
  };

  return (
    <form
      noValidate
      aria-labelledby={`${id}-title`}
      className="mt-4 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h4 id={`${id}-title`} className="mb-3 font-semibold">
        {t('case.certificates.assess')}
      </h4>
      <FormError text={error} />
      <Field id={`${id}-at`} label={t('case.certificates.occurredAt')} hint={t('case.certificates.occurredAtHint')}>
        <TextInput
          id={`${id}-at`}
          type="datetime-local"
          required
          value={at}
          describedBy={`${id}-at-hint ${id}-at-error`}
          onChange={(e) => {
            setAt(e.target.value);
          }}
        />
      </Field>
      <Field id={`${id}-ground`} label={t('case.certificates.ground')} hint={t('case.certificates.groundHint')}>
        <SelectInput
          id={`${id}-ground`}
          value={ground}
          onChange={(e) => {
            setGround(e.target.value);
          }}
        >
          <option value="">{t('case.certificates.groundPlaceholder')}</option>
          {GROUNDS.map((g) => (
            <option key={g} value={g}>
              {t(`case.certificates.ground.${g}`)}
            </option>
          ))}
        </SelectInput>
      </Field>
      <Field id={`${id}-secret`} label={t('case.act.secret')} hint={t('case.certificates.secretHint')}>
        <TextInput
          id={`${id}-secret`}
          type="password"
          autoComplete="off"
          maxLength={200}
          dir="ltr"
          required
          describedBy={`${id}-secret-hint ${id}-secret-error`}
          value={secret}
          onChange={(e) => {
            setSecret(e.target.value);
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        {OUTCOMES.map((outcome) => (
          <Button
            key={outcome}
            variant={outcome === 'served' ? 'primary' : 'secondary'}
            onClick={() => {
              const problem = check(outcome);
              setError(problem);
              if (problem === null) {
                setDialogError(null);
                setPending(outcome);
              }
            }}
          >
            {lines[outcome].title}
          </Button>
        ))}
      </div>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(next) => {
          if (!next) setPending(null);
        }}
        busy={busy}
        lines={lines[pending ?? 'served']}
        onConfirm={() => {
          if (pending) void send(pending);
        }}
        error={dialogError}
      />
    </form>
  );
}
