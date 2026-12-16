'use client';

import { formatMoroccoDate, formatMoroccoTime, SECURITY_POLICY } from '@mahkama/core';
import { useState } from 'react';
import { apiPost } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button, ButtonLink } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// «الإدلاء بالنيابة» (decision 100; arts. 102 and 628), from the lawyer's own space: the file named by its court and number
// (the search step above), its party named by the summons code or by the identity number the case card states, the text of the
// power, then the signing secret in the confirmation window as the platform's other signed acts. The answer to anything that
// does not match is one: it tells nothing of the file. On success: the receipt, with the date and the hour, and the link.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base text-text';

export interface AppearanceFormProps {
  readonly courtId: string;
  readonly courtName: string;
  /** the number as written, number/code/year */
  readonly numberText: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly title: string;
  readonly dict: Dict;
  /** the address of the search, to change the file */
  readonly changeHref: string;
}

type Key = 'summonsCode' | 'idNumber';

interface Receipt {
  readonly caseFileId: string;
  readonly filedAt: Date;
  readonly textSha256: string;
}

export function AppearanceForm({ courtId, courtName, numberText, number, code, year, lines, title, dict, changeHref }: AppearanceFormProps) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [key, setKey] = useState<Key>('summonsCode');
  const [party, setParty] = useState('');
  const [power, setPower] = useState('');
  const [secret, setSecret] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const ask = () => {
    setFormError(null);
    if (party.trim() === '' || power.trim() === '') {
      setFormError(t('appearance.missing'));
      return;
    }
    setError(null);
    setSecret('');
    setOpen(true);
  };

  const act = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost<{ caseFileId: string; filedAt: string; textSha256: string }>('/api/v1/appearances', {
      courtId,
      number,
      code,
      year,
      party: key === 'summonsCode' ? { summonsCode: party.trim() } : { idNumber: party.trim() },
      powerText: power,
      secret,
    });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    setReceipt({ caseFileId: res.data.caseFileId, filedAt: new Date(res.data.filedAt), textSha256: res.data.textSha256 });
  };

  if (receipt) {
    return (
      <section aria-labelledby="appearance-receipt" className="card border-s-4 border-s-success px-5 py-5 sm:px-7" role="status">
        <h2 id="appearance-receipt" className="text-xl">{t('appearance.receipt.title')}</h2>
        <dl className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
          <dt className="text-sm font-semibold text-text-muted">{t('appearance.receipt.file')}</dt>
          <dd>
            {courtName} — <bdi dir="ltr" className="ltr-run tabular-nums">{numberText}</bdi>
          </dd>
          <dt className="text-sm font-semibold text-text-muted">{t('appearance.receipt.at')}</dt>
          <dd>{t('common.dateTime', { date: formatMoroccoDate(receipt.filedAt), time: formatMoroccoTime(receipt.filedAt) })}</dd>
        </dl>
        <p className="mt-4 text-sm" data-testid="receipt-text-sha">
          <span className="font-semibold">{t('exchange.receipt.powerSha')}</span>: <bdi dir="ltr" className="ltr-run break-all">{receipt.textSha256}</bdi>
        </p>
        <p className="mt-4 text-text-muted">{t('appearance.receipt.note')}</p>
        <div className="mt-5">
          <ButtonLink href={`/cases/${receipt.caseFileId}`} variant="primary">{t('appearance.receipt.open')}</ButtonLink>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="appearance-title" className="card px-5 py-6 sm:px-7">
      <h2 id="appearance-title" className="text-xl">{t('appearance.title')}</h2>
      <p className="mt-2 max-w-3xl text-text-muted">{t('appearance.intro')}</p>
      <p className="mt-4">
        <span className="font-semibold">{t('appearance.file')}: </span>
        {courtName} — <bdi dir="ltr" className="ltr-run tabular-nums">{numberText}</bdi>{' '}
        <a href={changeHref}>{t('appearance.changeFile')}</a>
      </p>
      <form
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <fieldset className="mb-5">
          <legend className="mb-1.5 font-medium text-ink-900">{t('appearance.party.legend')}</legend>
          <div className="flex flex-wrap gap-x-6">
            {(['summonsCode', 'idNumber'] as const).map((k) => (
              <label key={k} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                <input type="radio" name="partyKey" className="size-5" checked={key === k} onChange={() => { setKey(k); }} />
                <span>{t(`appearance.party.${k}`)}</span>
              </label>
            ))}
          </div>
          <label htmlFor="partyValue" className="mt-2 mb-1.5 block font-medium text-ink-900">{t(`appearance.party.${key}`)}</label>
          <p id="partyValue-hint" className="mb-2 text-sm text-text-muted">{t(`appearance.party.${key}Hint`)}</p>
          <input id="partyValue" dir="ltr" autoComplete="off" maxLength={key === 'summonsCode' ? 64 : 40} aria-describedby="partyValue-hint" className={CONTROL} value={party} onChange={(e) => { setParty(e.target.value); }} />
        </fieldset>
        <div className="mb-5">
          <label htmlFor="powerText" className="mb-1.5 block font-medium text-ink-900">{t('appearance.power')}</label>
          <p id="powerText-hint" className="mb-2 text-sm text-text-muted">{t('appearance.powerHint')}</p>
          <textarea id="powerText" rows={6} maxLength={SECURITY_POLICY.appearance.powerTextMaxChars} aria-describedby="powerText-hint" className={CONTROL} value={power} onChange={(e) => { setPower(e.target.value); }} />
        </div>
        <p aria-live="polite" className={formError ? 'mb-3 text-elapsed' : 'sr-only'}>{formError ?? ''}</p>
        <Button type="submit">{t('appearance.submit')}</Button>
      </form>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div>
          <label htmlFor="appearance-secret" className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
          <p className="mb-2 text-sm text-text-muted">{t('case.act.secretHint')}</p>
          <input id="appearance-secret" type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
        </div>
      </ConfirmDialog>
    </section>
  );
}
