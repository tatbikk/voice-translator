'use client';

import { SECURITY_POLICY } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { cx } from '@/components/ui/cx';

// The three acts of the exchange of briefs (Phase 4, lot 4ج), each signed by the rapporteur and each shown only when the
// server listed it: «تبليغ المذكرة» beside a brief not served (the parties ticked, the filing party never offered, the
// ones served in an account marked), «منح أجل للتعقيب» (the parties and the days) and «اعتبار القضية جاهزة» (a hearing of the
// panel, and the reason when a brief remains unserved). The server checks everything again under the file's lock.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const REASON_MAX = 2000;
const DAYS_MAX = 90;

export interface ExchangePartyChoice {
  readonly id: string;
  readonly name: string;
  readonly sideLabel: string;
  readonly electronic: boolean;
}

export interface ReadyHearingChoice {
  readonly id: string;
  readonly label: string;
  readonly room: string;
  readonly current: boolean;
}

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;

interface Common {
  readonly caseFileId: string;
  readonly label: string;
  readonly lines: Lines;
  readonly dict: Dict;
}

type Props =
  | (Common & { readonly kind: 'serve'; readonly briefId: string; readonly briefLine: string; readonly parties: readonly ExchangePartyChoice[] })
  | (Common & { readonly kind: 'reply'; readonly parties: readonly ExchangePartyChoice[] })
  | (Common & { readonly kind: 'ready'; readonly hearings: readonly ReadyHearingChoice[]; /** the briefs not served, as shown to the rapporteur (PH4-R-4) */ readonly unserved: readonly string[] });

const CODES = { serve: 'case.brief.serve', reply: 'case.order.reply-deadline', ready: 'case.declare-ready' } as const;

export function ExchangeActButton(props: Props) {
  const { caseFileId, label, lines, dict, kind } = props;
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const code = CODES[kind];
  const scope = kind === 'serve' ? props.briefId : 'file';
  const keyCode = `${code}:${scope}`;
  const id = `${code}-${scope}`.replace(/[^a-z0-9-]/gi, '-');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [days, setDays] = useState('');
  const [hearingId, setHearingId] = useState(kind === 'ready' ? (props.hearings.find((h) => h.current)?.id ?? '') : '');
  const [reason, setReason] = useState('');
  const requestKey = useRef('');
  const toggle = (value: string, on: boolean) => { setPicked((list) => (on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value))); };

  const missing = (): string | null => {
    if (kind === 'serve' && picked.length === 0) return 'case.act.noParty';
    if (kind === 'reply') {
      if (picked.length === 0) return 'case.act.noParty';
      const n = Number(days);
      if (!Number.isInteger(n) || n < 1 || n > DAYS_MAX) return 'exchange.reply.noDays';
    }
    if (kind === 'ready') {
      if (hearingId === '') return 'exchange.ready.noHearing';
      if (props.unserved.length > 0 && reason.trim() === '') return 'exchange.ready.noReason';
    }
    return null;
  };

  const body = (): Record<string, unknown> => {
    if (kind === 'serve') return { briefId: props.briefId, partyIds: picked, secret };
    if (kind === 'reply') return { partyIds: picked, days: Number(days), secret };
    return { hearingId, ...(props.unserved.length > 0 ? { unservedReason: reason.trim(), unservedBriefIds: props.unserved } : {}), secret };
  };

  const act = async () => {
    const gap = missing();
    if (gap) {
      setError(t(gap, { max: DAYS_MAX }));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, body(), { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, keyCode) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, keyCode);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };

  const partyList = kind === 'serve' || kind === 'reply' ? props.parties : [];
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setSecret('');
          setPicked([]);
          setDays('');
          setReason('');
          setHearingId(kind === 'ready' ? (props.hearings.find((h) => h.current)?.id ?? '') : '');
          requestKey.current = requestKeyFor(caseFileId, keyCode);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          {kind === 'serve' ? <p className="font-medium">{props.briefLine}</p> : null}
          {kind === 'serve' || kind === 'reply' ? (
            <fieldset aria-describedby={`${id}-parties-hint`}>
              <legend className="mb-1.5 block font-medium">{t(kind === 'serve' ? 'exchange.serve.parties' : 'exchange.reply.parties')}</legend>
              <p id={`${id}-parties-hint`} className="mb-2 text-sm text-text-muted">{t(partyList.length === 0 ? 'exchange.serve.none' : kind === 'serve' ? 'exchange.serve.hint' : 'exchange.reply.hint')}</p>
              <ul className="space-y-2">
                {partyList.map((p) => (
                  <li key={p.id} className={cx('flex min-h-11 items-center gap-2 rounded px-2', p.electronic && 'border-s-4 border-s-success bg-ink-50')} data-electronic={p.electronic ? 'true' : 'false'}>
                    <input id={`${id}-party-${p.id}`} type="checkbox" className="h-5 w-5" checked={picked.includes(p.id)} onChange={(e) => { toggle(p.id, e.target.checked); }} />
                    <label htmlFor={`${id}-party-${p.id}`}>
                      {t('exchange.party.label', { name: p.name, side: p.sideLabel })}
                      <span className={cx('ms-2 text-sm', p.electronic ? 'font-semibold text-success' : 'text-text-muted')}>{t(p.electronic ? 'exchange.party.electronic' : 'exchange.party.paper')}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : null}
          {kind === 'reply' ? (
            <div>
              <label htmlFor={`${id}-days`} className="mb-1.5 block font-medium">{t('exchange.reply.days')}</label>
              <p className="mb-2 text-sm text-text-muted">{t('exchange.reply.daysHint', { max: DAYS_MAX })}</p>
              <input id={`${id}-days`} type="number" inputMode="numeric" min={1} max={DAYS_MAX} className={CONTROL} value={days} onChange={(e) => { setDays(e.target.value); }} />
            </div>
          ) : null}
          {kind === 'ready' ? (
            <>
              <fieldset aria-describedby={`${id}-hearing-hint`}>
                <legend className="mb-1.5 block font-medium">{t('exchange.ready.hearing')}</legend>
                <p id={`${id}-hearing-hint`} className="mb-2 text-sm text-text-muted">{t(props.hearings.length === 0 ? 'exchange.ready.none' : 'exchange.ready.hearingHint')}</p>
                <ul className="space-y-2">
                  {props.hearings.map((h) => (
                    <li key={h.id} className="flex min-h-11 items-center gap-2">
                      <input id={`${id}-hearing-${h.id}`} type="radio" name={`${id}-hearing`} className="h-5 w-5" checked={hearingId === h.id} onChange={() => { setHearingId(h.id); }} />
                      <label htmlFor={`${id}-hearing-${h.id}`}>
                        {t('case.act.hearingOption', { label: h.label, room: h.room })}
                        {h.current ? <strong className="ms-2">{t('exchange.ready.current')}</strong> : null}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              {props.unserved.length > 0 ? (
                <div>
                  <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">{t('exchange.ready.reason')}</label>
                  <p className="mb-2 text-sm text-text-muted">{t('exchange.ready.reasonHint')}</p>
                  <textarea id={`${id}-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
                </div>
              ) : null}
            </>
          ) : null}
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
