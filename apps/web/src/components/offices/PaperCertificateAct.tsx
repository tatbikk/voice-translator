'use client';

import { useId, useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { apiPostBytes, navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { FormError } from '@/components/forms/FormError';
import { moroccoLocalToIso } from '@/components/outages/morocco-time';

export type PaperOutcome = 'served' | 'refused' | 'failed';

export interface PaperCertificateLabels {
  readonly record: string;
  readonly close: string;
  readonly title: string;
  readonly outcome: string;
  readonly outcomes: Readonly<Record<PaperOutcome, string>>;
  readonly occurredAt: string;
  readonly occurredAtHint: string;
  readonly agentSigned: string;
  readonly recipientName: string;
  readonly recipientNameRefused: string;
  readonly recipientIdNumber: string;
  readonly recipientIdNumberRefused: string;
  readonly recipientIdNumberOptional: string;
  readonly identityRefused: string;
  readonly identityRefusedHint: string;
  readonly capacity: string;
  readonly capacityHint: string;
  readonly capacities: Readonly<Record<string, string>>;
  readonly signature: string;
  readonly signatureHint: string;
  readonly signatures: Readonly<Record<string, string>>;
  readonly ground: string;
  readonly groundHint: string;
  readonly grounds: Readonly<Record<string, string>>;
  readonly file: string;
  readonly fileHint: string;
  readonly choose: string;
  /** the clerk's signing secret (F3-20) */
  readonly secret: string;
  readonly secretHint: string;
  /** the visa of a territorial collectivity's delivery (art. 84, third paragraph; lot 6ب) */
  readonly visa: string;
  readonly visaHint: string;
  readonly visas: Readonly<Record<string, string>>;
  readonly missing: Readonly<Record<'occurredAt' | 'agentSigned' | 'recipient' | 'refusal' | 'ground' | 'file' | 'secret' | 'visa', string>>;
}

const CAPACITIES = ['SELF', 'COHABITANT', 'LEGAL_REPRESENTATIVE', 'SUBSTITUTE', 'REGISTRY_OFFICE'] as const;
const SIGNATURES = ['SIGNED', 'UNABLE', 'REFUSED'] as const;
const GROUNDS = ['UNKNOWN_AT_ADDRESS', 'MOVED'] as const;
const VISAS = ['COUNCIL_PRESIDENT', 'DIRECTOR_GENERAL', 'SERVICES_DIRECTOR', 'REGISTRY_OFFICE'] as const;
const OUTCOMES: readonly PaperOutcome[] = ['served', 'refused', 'failed'];

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»: personal data stays out of the URL). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * «تسجيل شهادة تسليم ورقية» for one envelope (Phase 3, lot «سجل الأعطال والشهادة الورقية»; arts. 84, 85 and 86): the
 * button opens the form: the outcome, what art. 85 or 86 requires for it, and the scan; the act's three-line window
 * confirms, then the scan travels as the body of the upload and the fields in the header «X-Certificate». The server
 * checks all of it again and refuses what is missing.
 */
export function PaperCertificateAct({
  caseFileId,
  envelopeId,
  localAuthority = false,
  lines,
  labels,
  messages,
}: {
  caseFileId: string;
  envelopeId: string;
  /** the party is a territorial collectivity: a delivery needs the visa of art. 84 */
  localAuthority?: boolean;
  /** the confirmation window of each outcome's act */
  lines: Readonly<Record<PaperOutcome, ConfirmLines>>;
  labels: PaperCertificateLabels;
  /** the error messages, by key */
  messages: Readonly<Record<string, string>>;
}) {
  const id = useId().replace(/:/g, '');
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<PaperOutcome | ''>('');
  const [identityRefused, setIdentityRefused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (): Promise<boolean> => {
    const el = formRef.current;
    if (!el || outcome === '') return true;
    const data = new FormData(el);
    const file = (el.elements.namedItem('scan') as HTMLInputElement | null)?.files?.[0] ?? null;
    const typed = formText(data, 'occurredAt');
    const occurredAt = moroccoLocalToIso(typed);
    const name = formText(data, 'recipientName').trim();
    const idNumber = formText(data, 'recipientIdNumber').trim();
    const capacity = formText(data, 'recipientCapacity');
    const signature = formText(data, 'recipientSignature');
    const ground = formText(data, 'ground');
    const visa = formText(data, 'localAuthorityVisa');
    const secret = formText(data, 'secret');
    const missing =
      occurredAt === null
        ? labels.missing.occurredAt
        : data.get('agentSigned') !== 'true'
          ? labels.missing.agentSigned
          : outcome === 'served' && (name === '' || capacity === '' || signature === '')
            ? labels.missing.recipient
            : outcome === 'refused' && !identityRefused && (name === '' || idNumber === '')
              ? labels.missing.refusal
              : outcome === 'failed' && ground === ''
                ? labels.missing.ground
                : outcome === 'served' && localAuthority && visa === ''
                  ? labels.missing.visa
                  : file === null
                    ? labels.missing.file
                    : secret === ''
                      ? labels.missing.secret
                      : null;
    if (missing !== null || occurredAt === null || file === null) {
      setError(missing);
      return true;
    }
    const fields: Record<string, string> = { envelopeId, occurredAt, agentSigned: 'true' };
    if (outcome === 'served') Object.assign(fields, { recipientName: name, recipientCapacity: capacity, recipientSignature: signature, ...(idNumber ? { recipientIdNumber: idNumber } : {}) });
    if (outcome === 'refused') {
      if (identityRefused) fields.identityRefused = 'true';
      if (name) fields.recipientName = name;
      if (idNumber) fields.recipientIdNumber = idNumber;
    }
    if (outcome === 'failed') fields.ground = ground;
    if (outcome === 'served' && localAuthority) fields.localAuthorityVisa = visa;
    fields.secret = secret;
    setBusy(true);
    setError(null);
    const res = await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/case.certificate.record-paper.${outcome}`, { name: file.name }, file, {
      'X-Certificate': base64Url(JSON.stringify(fields)),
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
      <h4 id={`${id}-title`} className="mb-3 text-lg font-semibold">
        {labels.title}
      </h4>
      <FormError text={error} />
      <fieldset className="mb-5">
        <legend className="mb-1.5 font-medium text-ink-900">{labels.outcome}</legend>
        <ul>
          {OUTCOMES.map((o) => (
            <li key={o} className="flex min-h-11 items-center gap-2">
              <input
                id={`${id}-outcome-${o}`}
                type="radio"
                name="outcome"
                value={o}
                className="h-5 w-5"
                checked={outcome === o}
                onChange={() => {
                  setOutcome(o);
                  setError(null);
                }}
              />
              <label htmlFor={`${id}-outcome-${o}`}>{labels.outcomes[o]}</label>
            </li>
          ))}
        </ul>
      </fieldset>
      {outcome !== '' ? (
        <>
          <Field id={`${id}-at`} label={labels.occurredAt} hint={labels.occurredAtHint}>
            <TextInput id={`${id}-at`} name="occurredAt" type="datetime-local" required describedBy={`${id}-at-hint ${id}-at-error`} />
          </Field>
          {outcome === 'refused' ? (
            <div className="mb-5 flex min-h-11 items-start gap-2">
              <input
                id={`${id}-identity`}
                type="checkbox"
                name="identityRefused"
                className="mt-1 h-5 w-5"
                aria-describedby={`${id}-identity-hint`}
                checked={identityRefused}
                onChange={(e) => {
                  setIdentityRefused(e.target.checked);
                }}
              />
              <div>
                <label htmlFor={`${id}-identity`} className="font-medium text-ink-900">
                  {labels.identityRefused}
                </label>
                <p id={`${id}-identity-hint`} className="text-sm text-text-muted">
                  {labels.identityRefusedHint}
                </p>
              </div>
            </div>
          ) : null}
          {outcome === 'served' || outcome === 'refused' ? (
            <>
              <Field id={`${id}-name`} label={outcome === 'served' ? labels.recipientName : labels.recipientNameRefused}>
                <TextInput id={`${id}-name`} name="recipientName" autoComplete="off" maxLength={120} required={outcome === 'served' || !identityRefused} />
              </Field>
              <Field
                id={`${id}-idn`}
                label={outcome === 'served' ? labels.recipientIdNumber : labels.recipientIdNumberRefused}
                hint={outcome === 'served' || identityRefused ? labels.recipientIdNumberOptional : undefined}
              >
                <TextInput
                  id={`${id}-idn`}
                  name="recipientIdNumber"
                  autoComplete="off"
                  maxLength={20}
                  dir="ltr"
                  required={outcome === 'refused' && !identityRefused}
                  describedBy={outcome === 'served' || identityRefused ? `${id}-idn-hint ${id}-idn-error` : `${id}-idn-error`}
                />
              </Field>
            </>
          ) : null}
          {outcome === 'served' ? (
            <>
              <Field id={`${id}-capacity`} label={labels.capacity} hint={labels.capacityHint}>
                <SelectInput id={`${id}-capacity`} name="recipientCapacity" required defaultValue="">
                  <option value="">{labels.choose}</option>
                  {CAPACITIES.map((c) => (
                    <option key={c} value={c}>
                      {labels.capacities[c]}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field id={`${id}-signature`} label={labels.signature} hint={labels.signatureHint}>
                <SelectInput id={`${id}-signature`} name="recipientSignature" required defaultValue="">
                  <option value="">{labels.choose}</option>
                  {SIGNATURES.map((s) => (
                    <option key={s} value={s}>
                      {labels.signatures[s]}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </>
          ) : null}
          {outcome === 'failed' ? (
            <Field id={`${id}-ground`} label={labels.ground} hint={labels.groundHint}>
              <SelectInput id={`${id}-ground`} name="ground" required defaultValue="">
                <option value="">{labels.choose}</option>
                {GROUNDS.map((g) => (
                  <option key={g} value={g}>
                    {labels.grounds[g]}
                  </option>
                ))}
              </SelectInput>
            </Field>
          ) : null}
          {outcome === 'served' && localAuthority ? (
            <Field id={`${id}-visa`} label={labels.visa} hint={labels.visaHint}>
              <SelectInput id={`${id}-visa`} name="localAuthorityVisa" required defaultValue="">
                <option value="">{labels.choose}</option>
                {VISAS.map((v) => (
                  <option key={v} value={v}>
                    {labels.visas[v]}
                  </option>
                ))}
              </SelectInput>
            </Field>
          ) : null}
          <div className="mb-5 flex min-h-11 items-center gap-2">
            <input id={`${id}-signed`} type="checkbox" name="agentSigned" value="true" className="h-5 w-5" />
            <label htmlFor={`${id}-signed`} className="font-medium text-ink-900">
              {labels.agentSigned}
            </label>
          </div>
          <div className="mb-5">
            <label htmlFor={`${id}-scan`} className="mb-1.5 block font-medium text-ink-900">
              {labels.file}
            </label>
            <p className="mb-2 text-sm text-text-muted">{labels.fileHint}</p>
            <input id={`${id}-scan`} name="scan" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" />
          </div>
          <Field id={`${id}-secret`} label={labels.secret} hint={labels.secretHint}>
            <TextInput id={`${id}-secret`} name="secret" type="password" autoComplete="off" maxLength={200} dir="ltr" required describedBy={`${id}-secret-hint ${id}-secret-error`} />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton label={lines[outcome].title} lines={lines[outcome]} onConfirm={send} disabled={busy} variant="primary" />
            <Button
              variant="quiet"
              onClick={() => {
                setOpen(false);
                setOutcome('');
                setError(null);
              }}
            >
              {labels.close}
            </Button>
          </div>
        </>
      ) : (
        <Button
          variant="quiet"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          {labels.close}
        </Button>
      )}
    </form>
  );
}
