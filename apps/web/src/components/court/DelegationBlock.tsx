'use client';

import { SECURITY_POLICY } from '@mahkama/core';
import { useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The president's delegation to a judge of his court (decision 87), in
// «قواعد التوزيع»: the delegations of the court, in force, to come or ended, each
// still running with «إنهاء التفويض»; and «تفويض قاض بالتعيين» with the judge,
// the first and last days, and the signing secret. Each opens the confirmation
// window with its three lines; the server checks everything again.

export interface DelegationRow {
  readonly id: string;
  readonly deputyUserId: string;
  readonly deputyName: string;
  /** the period as the page writes it, in Morocco's calendar */
  readonly period: string;
  readonly state: 'IN_FORCE' | 'UPCOMING' | 'ENDED';
  readonly inForce: boolean;
  readonly endable: boolean;
}

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

function SecretField({ id, dict, value, onChange }: { id: string; dict: Dict; value: string; onChange: (v: string) => void }) {
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {tr(dict, 'case.act.secret')}
      </label>
      <input id={id} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={value} onChange={(e) => { onChange(e.target.value); }} />
    </div>
  );
}

function EndButton({ delegation, dict, lines }: { delegation: DelegationRow; dict: Dict; lines: Lines }) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const end = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/court/delegations/${delegation.id}/end`, { secret });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };
  const label = t('actions.court.delegation.end.label');
  return (
    <>
      <Button variant="secondary" onClick={() => { setError(null); setSecret(''); setOpen(true); }}>
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void end()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <p>{delegation.deputyName} — {delegation.period}</p>
        <SecretField id={`end-${delegation.id}`} dict={dict} value={secret} onChange={setSecret} />
      </ConfirmDialog>
    </>
  );
}

export function DelegationBlock({
  delegations,
  deputies,
  dict,
  today,
  grantLines,
  endLines,
}: {
  delegations: readonly DelegationRow[];
  deputies: readonly { readonly id: string; readonly name: string }[];
  dict: Dict;
  /** the platform's day in Morocco, the first day a delegation may start */
  today: string;
  grantLines: Lines;
  endLines: Lines;
}) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deputy, setDeputy] = useState('');
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [secret, setSecret] = useState('');
  const grant = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost('/api/v1/court/delegations', { deputyUserId: deputy, startsOn, endsOn, secret });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };
  const label = t('actions.court.delegation.grant.label');
  return (
    <div>
      {delegations.length === 0 ? (
        <p className="text-text-muted">{t('distribution.delegations.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {delegations.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
              <span className="font-semibold">{d.deputyName}</span>
              <span>{d.period}</span>
              <span className="text-text-muted">{t(`distribution.delegations.state.${d.state}`)}</span>
              {d.endable ? <EndButton delegation={d} dict={dict} lines={endLines} /> : null}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5">
        <Button onClick={() => { setError(null); setSecret(''); setOpen(true); }}>{label}</Button>
      </div>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void grant()} lines={{ ...grantLines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          <div>
            <label htmlFor="delegation-deputy" className="mb-1.5 block font-medium">
              {t('distribution.delegations.deputy')}
            </label>
            <select id="delegation-deputy" className={CONTROL} value={deputy} onChange={(e) => { setDeputy(e.target.value); }}>
              <option value="">{t('filing.choose')}</option>
              {deputies.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="delegation-start" className="mb-1.5 block font-medium">
                {t('distribution.delegations.startsOn')}
              </label>
              <input id="delegation-start" type="date" min={today} className={CONTROL} value={startsOn} onChange={(e) => { setStartsOn(e.target.value); }} />
            </div>
            <div>
              <label htmlFor="delegation-end" className="mb-1.5 block font-medium">
                {t('distribution.delegations.endsOn')}
              </label>
              <input id="delegation-end" type="date" min={startsOn} className={CONTROL} value={endsOn} onChange={(e) => { setEndsOn(e.target.value); }} />
            </div>
          </div>
        </div>
        <SecretField id="delegation-secret" dict={dict} value={secret} onChange={setSecret} />
      </ConfirmDialog>
    </div>
  );
}
