'use client';

import { SECURITY_POLICY, CONCILIATION_OUTCOMES } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { errorText, money, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The expert's signed acts on his mission (Phase 4, lot 4هـ; arts. 119, 126 and 127): «قبول المهمة» with the declaration
// that no ground of challenge exists, «الاعتذار عن المهمة», «استدعاء الأطراف», «محضر الخبرة» and «طلب رفع الأتعاب». Each is
// shown only when the server listed it, and checked again there. No act here records or moves money (art. 120).

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const SUM_PATTERN = /^(\d{1,8})(?:[.,](\d{1,2}))?$/;
const GROUNDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const REASON_MAX = 2000;
const PLACE_MAX = 300;

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;

interface Common {
  readonly caseFileId: string;
  readonly label: string;
  readonly lines: Lines;
  readonly dict: Dict;
}

export interface PartyPresence {
  readonly id: string;
  readonly name: string;
  readonly hasCounsel: boolean;
}

type Props =
  | (Common & { readonly kind: 'accept' })
  | (Common & { readonly kind: 'decline' })
  | (Common & { readonly kind: 'summon'; readonly supersedes: boolean })
  | (Common & { readonly kind: 'feeRaise'; readonly amountCents: number | null })
  | (Common & { readonly kind: 'minutes'; readonly parties: readonly PartyPresence[]; readonly maxMb: number });

const CODES = {
  accept: 'case.expert.accept',
  decline: 'case.expert.decline',
  summon: 'case.expert.summon-parties',
  feeRaise: 'case.expert.request-fee-raise',
  minutes: 'case.expert.attendance-minutes',
} as const;

function centsOf(text: string): number | null {
  const match = SUM_PATTERN.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents >= 1 ? cents : null;
}

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»: the secret stays out of the URL). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function ExpertActButton(props: Props) {
  const { caseFileId, label, lines, dict, kind } = props;
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const code = CODES[kind];
  const id = code.replace(/[^a-z0-9-]/gi, '-');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [noGround, setNoGround] = useState(false);
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [place, setPlace] = useState('');
  const [amount, setAmount] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [conciliation, setConciliation] = useState('');
  const [attended, setAttended] = useState<readonly string[]>([]);
  const [attendedCounsel, setAttendedCounsel] = useState<readonly string[]>([]);
  const requestKey = useRef('');

  const reset = () => {
    setError(null);
    setSecret('');
    setNoGround(false);
    setReason('');
    setDate('');
    setTime('');
    setPlace('');
    setAmount('');
    setFile(null);
    setConciliation('');
    setAttended([]);
    setAttendedCounsel([]);
  };

  const missing = (): string | null => {
    if (kind === 'decline' && reason.trim() === '') return 'expert.decline.missing';
    if (kind === 'summon' && (date === '' || time === '' || place.trim() === '')) return 'expert.summon.missing';
    if (kind === 'feeRaise' && centsOf(amount) === null) return 'expert.fee.missingAmount';
    if (kind === 'feeRaise' && reason.trim() === '') return 'expert.fee.missingReason';
    if (kind === 'minutes' && file === null) return 'expert.minutes.missingFile';
    if (kind === 'minutes' && conciliation === '') return 'expert.minutes.missingConciliation';
    if (secret === '') return 'expert.secret.missing';
    return null;
  };

  const body = (): Record<string, unknown> => {
    if (kind === 'accept') return { noGround: true, secret };
    if (kind === 'decline') return { reason: reason.trim(), secret };
    if (kind === 'summon') return { date, time, place: place.trim(), secret };
    return { amountCents: centsOf(amount), reason: reason.trim(), secret };
  };

  const act = async () => {
    const gap = missing();
    if (gap) {
      setError(t(gap));
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      kind === 'minutes' && file
        ? await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/${code}`, { name: file.name }, file, {
            'X-Certificate': base64Url(JSON.stringify({ secret, conciliation, attended: attended.join(','), attendedCounsel: attendedCounsel.join(',') })),
          })
        : await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, body(), { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, code) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, code);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };

  const toggle = (list: readonly string[], value: string, on: boolean) => (on ? [...list, value] : list.filter((v) => v !== value));

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          reset();
          requestKey.current = requestKeyFor(caseFileId, code);
          setOpen(true);
        }}
        data-testid={id}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} confirmDisabled={kind === 'accept' && !noGround} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          {kind === 'accept' ? (
            <>
              <details>
                <summary className="cursor-pointer font-medium">{t('expert.accept.grounds')}</summary>
                <ol className="mt-2 list-decimal space-y-1 ps-6 text-sm">
                  {GROUNDS.map((n) => <li key={n}>{t(`expert.accept.ground.${String(n)}`)}</li>)}
                </ol>
              </details>
              <div className="flex min-h-11 items-start gap-2">
                <input id={`${id}-declaration`} type="checkbox" className="mt-1 h-5 w-5" checked={noGround} onChange={(e) => { setNoGround(e.target.checked); }} />
                <label htmlFor={`${id}-declaration`}>{t('expert.accept.declaration')}</label>
              </div>
            </>
          ) : null}
          {kind === 'decline' ? (
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">{t('expert.decline.reason')}</label>
              <p className="mb-2 text-sm text-text-muted">{t('expert.decline.hint')}</p>
              <textarea id={`${id}-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
            </div>
          ) : null}
          {kind === 'summon' ? (
            <>
              <p className="text-sm text-text-muted">{t('expert.summon.hint')}</p>
              {props.supersedes ? <p className="text-sm font-medium">{t('expert.summon.supersede')}</p> : null}
              <div>
                <label htmlFor={`${id}-date`} className="mb-1.5 block font-medium">{t('expert.summon.date')}</label>
                <input id={`${id}-date`} type="date" className={CONTROL} value={date} onChange={(e) => { setDate(e.target.value); }} />
              </div>
              <div>
                <label htmlFor={`${id}-time`} className="mb-1.5 block font-medium">{t('expert.summon.time')}</label>
                <input id={`${id}-time`} type="time" className={CONTROL} value={time} onChange={(e) => { setTime(e.target.value); }} />
              </div>
              <div>
                <label htmlFor={`${id}-place`} className="mb-1.5 block font-medium">{t('expert.summon.place')}</label>
                <input id={`${id}-place`} type="text" maxLength={PLACE_MAX} className={CONTROL} value={place} onChange={(e) => { setPlace(e.target.value); }} />
              </div>
            </>
          ) : null}
          {kind === 'feeRaise' ? (
            <>
              <p className="text-sm text-text-muted">{t('expert.fee.hint')}</p>
              {props.amountCents !== null ? <p className="text-sm">{t('expert.fee.current', { amount: money(dict, props.amountCents) })}</p> : null}
              <div>
                <label htmlFor={`${id}-amount`} className="mb-1.5 block font-medium">{t('expert.fee.amount')}</label>
                <input id={`${id}-amount`} type="text" inputMode="decimal" dir="ltr" className={CONTROL} value={amount} onChange={(e) => { setAmount(e.target.value); }} />
              </div>
              <div>
                <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">{t('expert.fee.reason')}</label>
                <textarea id={`${id}-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
              </div>
            </>
          ) : null}
          {kind === 'minutes' ? (
            <>
              <div>
                <label htmlFor={`${id}-file`} className="mb-1.5 block font-medium">{t('expert.minutes.file')}</label>
                <p className="mb-2 text-sm text-text-muted">{t('expert.minutes.hint', { size: props.maxMb })}</p>
                <input id={`${id}-file`} type="file" accept="application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
              </div>
              <fieldset>
                <legend className="mb-1.5 block font-medium">{t('expert.minutes.present')}</legend>
                {props.parties.map((p) => (
                  <div key={p.id}>
                    <div className="flex min-h-11 items-center gap-2">
                      <input id={`${id}-party-${p.id}`} type="checkbox" className="h-5 w-5" checked={attended.includes(p.id)} onChange={(e) => { setAttended((l) => toggle(l, p.id, e.target.checked)); }} />
                      <label htmlFor={`${id}-party-${p.id}`}>{t('expert.minutes.party', { name: p.name })}</label>
                    </div>
                    {p.hasCounsel ? (
                      <div className="flex min-h-11 items-center gap-2 ps-6">
                        <input id={`${id}-counsel-${p.id}`} type="checkbox" className="h-5 w-5" checked={attendedCounsel.includes(p.id)} onChange={(e) => { setAttendedCounsel((l) => toggle(l, p.id, e.target.checked)); }} />
                        <label htmlFor={`${id}-counsel-${p.id}`}>{t('expert.minutes.counsel', { name: p.name })}</label>
                      </div>
                    ) : null}
                  </div>
                ))}
              </fieldset>
              <fieldset>
                <legend className="mb-1.5 block font-medium">{t('expert.minutes.conciliation')}</legend>
                {CONCILIATION_OUTCOMES.map((o) => (
                  <div key={o} className="flex min-h-11 items-center gap-2">
                    <input id={`${id}-conciliation-${o}`} type="radio" name={`${id}-conciliation`} className="h-5 w-5" checked={conciliation === o} onChange={() => { setConciliation(o); }} />
                    <label htmlFor={`${id}-conciliation-${o}`}>{t(`expert.conciliation.${o}`)}</label>
                  </div>
                ))}
              </fieldset>
            </>
          ) : null}
          <div>
            <label htmlFor={`${id}-secret`} className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('expert.secret.hint')}</p>
            <input id={`${id}-secret`} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
