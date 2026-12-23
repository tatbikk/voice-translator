'use client';

import { useId, useRef, useState } from 'react';
import { apiPost } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { DateTime } from '@/components/ui/DateTime';
import { Notice } from '@/components/ui/Notice';
import type { AddressChangeClient, AddressChangeOptions } from '@/server/cases/address-notice';

// «إشعار بتغيير العنوان» and «تعيين محل المخابرة» (arts. 77 and 78; Phase 4, lot 4ي): the two acts of counsel for his client.
// The first is shown with the files it will reach before it is confirmed, and asks for the signing secret when they are several (F4-28). The server decides everything.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const OTHER_CITY = 'other';
const ABROAD = 'abroad';

interface Done {
  readonly filedAt: string;
  readonly files: number;
  readonly remaining: number;
}

interface Props {
  readonly caseFileId: string;
  readonly label: string;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  /** errors., common., case.address., case.parties.address. and localities. */
  readonly dict: Dict;
  readonly options: AddressChangeOptions;
}

export function AddressActButton({ kind, caseFileId, label, lines, dict, options }: Props & { kind: 'change' | 'elect' }) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const code = kind === 'change' ? 'case.address.change-notice' : 'case.address.elect';
  const id = useId().replace(/:/g, '');
  const only = options.clients.length === 1 ? (options.clients[0]?.partyId ?? '') : '';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partyId, setPartyId] = useState(only);
  const [what, setWhat] = useState<'' | 'PLACE' | 'EMAIL'>('');
  const [place, setPlace] = useState('');
  const [value, setValue] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('');
  const [secret, setSecret] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const requestKey = useRef('');

  if (kind === 'elect' && options.districtLocalities.length === 0) {
    return (
      <div>
        <p className="font-semibold">{label}</p>
        <p className="mt-1 text-sm text-text-muted">{t('case.address.noDistrict')}</p>
      </div>
    );
  }

  const client: AddressChangeClient | undefined = options.clients.find((c) => c.partyId === partyId);
  const { otherLocality } = options;
  const otherNames = client?.otherNames ?? [];
  // More than one file moves with it: the server asks for the secret (F4-28).
  const several = kind === 'change' && (client?.files.length ?? 0) > 1;
  const email = kind === 'change' && what === 'EMAIL';
  const placing = kind === 'elect' || what === 'PLACE';

  const body = (): Record<string, unknown> | string => {
    if (!client) return t('case.address.missing.client');
    if (kind === 'change' && what === '') return t('case.address.missing.what');
    if (email) return value.trim() === '' ? t('case.address.missing.email') : { partyId, change: { kind: 'EMAIL', value: value.trim() } };
    if (kind === 'change' && !client.places.includes(place)) return t('case.address.missing.place');
    if (value.trim() === '') return t('case.address.missing.address');
    if (city === '') return t('case.address.missing.city');
    if (kind === 'elect') return { partyId, value: value.trim(), locality: city };
    if (city === ABROAD && country.trim() === '') return t('case.address.missing.country');
    // A place is of a locality or of a country, never of neither.
    const where = city === ABROAD ? { country: country.trim() } : { locality: city === OTHER_CITY ? otherLocality : city };
    return { partyId, change: { kind: 'PLACE', place, value: value.trim(), ...where } };
  };

  const act = async () => {
    const sent = body();
    if (typeof sent === 'string') {
      setError(sent);
      return;
    }
    if (several && secret === '') {
      setError(t('case.act.secretMissing'));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost<Done>(`/api/v1/cases/${caseFileId}/actions/${code}`, several ? { ...sent, secret } : sent, { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, code) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, code);
    requestKey.current = '';
    setOpen(false);
    setDone(res.data);
  };

  const radio = (name: string, held: string, optionValue: string, text: string, choose: () => void) => (
    <label key={optionValue} className="flex min-h-11 items-center gap-2">
      <input type="radio" name={`${id}-${name}`} className="h-5 w-5 shrink-0" checked={held === optionValue} onChange={choose} />
      <span>{text}</span>
    </label>
  );
  const textField = (name: string, fieldLabel: string, held: string, set: (v: string) => void, max: number, ltr = false) => (
    <div>
      <label htmlFor={`${id}-${name}`} className="mb-1.5 block font-medium">{fieldLabel}</label>
      <input id={`${id}-${name}`} type={ltr ? 'email' : 'text'} {...(ltr ? { dir: 'ltr' } : {})} maxLength={max} autoComplete="off" className={CONTROL} value={held} onChange={(e) => { set(e.target.value); }} />
    </div>
  );
  const cities = (kind === 'elect' ? options.districtLocalities : options.localities);

  return (
    <div>
      <Button
        variant="secondary"
        data-testid={code}
        onClick={() => {
          setError(null);
          setDone(null);
          setPartyId(only);
          setWhat('');
          setPlace('');
          setValue('');
          setCity('');
          setCountry('');
          setSecret('');
          requestKey.current = requestKeyFor(caseFileId, code);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <div aria-live="polite">
        {done ? (
          <div className="mt-3" data-testid="address-done">
            <Notice tone="success">
              <p>
                {kind === 'change' ? t('case.address.done.change', { count: done.files }) : t('case.address.done.elect')}{' '}
                <DateTime value={new Date(done.filedAt)} template={t('common.dateTime')} />
              </p>
              {done.remaining > 0 ? <p className="mt-1">{t('case.address.done.remaining', { count: done.remaining })}</p> : null}
              <p className="mt-1">
                {t('case.address.done.receipt')} <a href="/receipts">{t('case.address.done.receipts')}</a>
              </p>
              <p className="mt-1">
                <a href={`/cases/${caseFileId}`}>{t('case.address.done.reload')}</a>
              </p>
            </Notice>
          </div>
        ) : null}
      </div>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-1.5 block font-medium">{t('case.address.client')}</legend>
            {options.clients.map((c) => radio('client', partyId, c.partyId, c.name, () => { setPartyId(c.partyId); setPlace(''); }))}
          </fieldset>
          {kind === 'change' && client ? (
            <div data-testid="address-reach">
              <p className="font-medium">{t('case.address.reach', { count: client.files.length })}</p>
              <ul className="mt-1 list-disc ps-6">
                {client.files.map((number) => (
                  <li key={number}><bdi dir="ltr" className="ltr-run tabular-nums">{number}</bdi></li>
                ))}
              </ul>
              {otherNames.length > 0 ? (
                <div className="mt-2" data-testid="address-other-names">
                  <p className="text-sm text-elapsed">{t('case.address.otherNames')}</p>
                  <ul className="mt-1 list-disc ps-6 text-sm">
                    {otherNames.map((o) => (
                      <li key={o.number}>
                        <bdi dir="ltr" className="ltr-run tabular-nums">{o.number}</bdi>: {o.name}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {client.sameNameElsewhere > 0 ? <p className="mt-2 text-sm text-elapsed">{t('case.address.sameName', { count: client.sameNameElsewhere })}</p> : null}
            </div>
          ) : null}
          {kind === 'change' ? (
            <fieldset>
              <legend className="mb-1.5 block font-medium">{t('case.address.what')}</legend>
              {radio('what', what, 'PLACE', t('case.address.what.PLACE'), () => { setWhat('PLACE'); setValue(''); })}
              {radio('what', what, 'EMAIL', t('case.address.what.EMAIL'), () => { setWhat('EMAIL'); setValue(''); })}
            </fieldset>
          ) : null}
          {kind === 'change' && what === 'PLACE' && client ? (
            <fieldset>
              <legend className="mb-1.5 block font-medium">{t('case.address.place')}</legend>
              {client.places.map((p) => radio('place', place, p, t(`case.parties.address.${p}`), () => { setPlace(p); }))}
            </fieldset>
          ) : null}
          {email ? textField('email', t('case.address.email'), value, setValue, 254, true) : null}
          {placing ? textField('address', t(kind === 'elect' ? 'case.address.elected' : 'case.address.address'), value, setValue, 300) : null}
          {placing ? (
            <div>
              <label htmlFor={`${id}-city`} className="mb-1.5 block font-medium">{t('case.address.city')}</label>
              <select id={`${id}-city`} className={CONTROL} value={city} onChange={(e) => { setCity(e.target.value); }}>
                <option value="">{t('case.address.choose')}</option>
                {cities.map((l) => <option key={l} value={l}>{t(`localities.${l}`)}</option>)}
                {kind === 'change' ? <option value={OTHER_CITY}>{t('case.address.city.other')}</option> : null}
                {kind === 'change' ? <option value={ABROAD}>{t('case.address.city.abroad')}</option> : null}
              </select>
            </div>
          ) : null}
          {kind === 'change' && placing && city === ABROAD ? (
            <>
              {textField('country', t('case.address.country'), country, setCountry, 100)}
              <p className="text-sm text-text-muted">{t('case.address.countryHint')}</p>
            </>
          ) : null}
          {several ? (
            <div>
              <label htmlFor={`${id}-secret`} className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
              <p id={`${id}-secret-hint`} className="mb-2 text-sm text-text-muted">{t('case.address.secretHint')}</p>
              <input id={`${id}-secret`} type="password" autoComplete="off" aria-describedby={`${id}-secret-hint`} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
            </div>
          ) : null}
        </div>
      </ConfirmDialog>
    </div>
  );
}
