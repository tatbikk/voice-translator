'use client';

import { SECURITY_POLICY, WRITTEN_ORDER_OFFICES, WRITTEN_ORDER_TEMPLATES, WRITTEN_ORDER_TEXT_MAX, type WrittenOrderTemplate } from '@mahkama/core';
import { useId, useRef, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';

// «أمر بصيغة القاضي» (art. 105; conception, lines 269 and 349; س124; lot 4ك): a ready text filled with the file's data, or none,
// and the field stays the judge's: words he typed are replaced only when he says so.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const CODE = 'case.order.written';

export function WrittenOrderWindow({ caseFileId, label, lines, dict, data, parties }: {
  caseFileId: string;
  label: string;
  lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  /** errors., common., case.act., roles. and writtenOrders. */
  dict: Dict;
  data: { readonly number: string; readonly court: string; readonly hearing: string | null };
  parties: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = (key: string, params?: Readonly<Record<string, string>>) => tr(dict, key, params);
  const id = useId().replace(/:/g, '');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [template, setTemplate] = useState<WrittenOrderTemplate | ''>('');
  const [text, setText] = useState('');
  const [office, setOffice] = useState('');
  const [partyId, setPartyId] = useState('');
  const [openToParties, setOpenToParties] = useState(false);
  const [secret, setSecret] = useState('');
  /** the ready text waiting for the judge to agree it replaces his own */
  const [pending, setPending] = useState<WrittenOrderTemplate | null>(null);
  /** what the last ready text wrote: anything else is the judge's */
  const written = useRef('');
  const requestKey = useRef('');

  const ready = (code: WrittenOrderTemplate, party: string) => {
    const blank = t('writtenOrders.template.blankMark');
    if (code === 'BLANK') return '';
    return t(`writtenOrders.template.${code}`, {
      number: data.number,
      court: data.court,
      hearing: data.hearing ?? blank,
      party: parties.find((p) => p.id === party)?.name ?? blank,
    });
  };
  const apply = (code: WrittenOrderTemplate, party = partyId) => {
    const next = ready(code, party);
    written.current = next;
    setText(next);
    setPending(null);
  };
  const untouched = () => text.trim() === '' || text === written.current;
  const choose = (code: WrittenOrderTemplate | '') => {
    setTemplate(code);
    setPending(null);
    // It would tell the parties of the brief not served (review R4K-8).
    if (code === 'KEEP_BRIEF') setOpenToParties(false);
    if (code === '') return;
    if (untouched()) apply(code);
    else setPending(code);
  };

  const act = async () => {
    if (text.trim() === '') {
      setError(t('writtenOrders.window.textMissing'));
      return;
    }
    if (office === '') {
      setError(t('writtenOrders.window.officeMissing'));
      return;
    }
    if (secret === '') {
      setError(t('case.act.secretMissing'));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost(
      `/api/v1/cases/${caseFileId}/actions/${CODE}`,
      { template: template === '' ? 'BLANK' : template, text: text.trim(), office, ...(partyId ? { partyId } : {}), openToParties, secret },
      { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, CODE) },
    );
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, CODE);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        data-testid={CODE}
        onClick={() => {
          setError(null);
          setTemplate('');
          setText('');
          setOffice('');
          setPartyId('');
          setOpenToParties(false);
          setSecret('');
          setPending(null);
          written.current = '';
          requestKey.current = requestKeyFor(caseFileId, CODE);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          <Notice tone="warning">{t('writtenOrders.window.warning')}</Notice>
          <div>
            <label htmlFor={`${id}-party`} className="mb-1.5 block font-medium">{t('writtenOrders.window.party')}</label>
            <select
              id={`${id}-party`}
              className={CONTROL}
              value={partyId}
              onChange={(e) => {
                setPartyId(e.target.value);
                if (template !== '' && template !== 'BLANK' && text === written.current) apply(template, e.target.value);
              }}
            >
              <option value="">{t('writtenOrders.window.partyNone')}</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-template`} className="mb-1.5 block font-medium">{t('writtenOrders.window.template')}</label>
            <select id={`${id}-template`} className={CONTROL} value={template} onChange={(e) => { choose(e.target.value as WrittenOrderTemplate | ''); }}>
              <option value="">{t('writtenOrders.window.templateChoose')}</option>
              {WRITTEN_ORDER_TEMPLATES.map((code) => <option key={code} value={code}>{t(`writtenOrders.window.templateName.${code}`)}</option>)}
            </select>
            {pending ? (
              <div role="status" className="mt-2 rounded border border-line-strong px-3 py-2">
                <p>{t('writtenOrders.window.replace')}</p>
                <div className="mt-2 flex flex-wrap gap-3">
                  <Button variant="secondary" onClick={() => { apply(pending); }}>{t('writtenOrders.window.replaceYes')}</Button>
                  <Button variant="secondary" onClick={() => { setPending(null); }}>{t('writtenOrders.window.replaceNo')}</Button>
                </div>
              </div>
            ) : null}
          </div>
          <div>
            <label htmlFor={`${id}-text`} className="mb-1.5 block font-medium">{t('writtenOrders.window.text')}</label>
            <textarea id={`${id}-text`} rows={7} maxLength={WRITTEN_ORDER_TEXT_MAX} className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
          </div>
          <div>
            <label htmlFor={`${id}-office`} className="mb-1.5 block font-medium">{t('writtenOrders.window.office')}</label>
            <select id={`${id}-office`} className={CONTROL} value={office} onChange={(e) => { setOffice(e.target.value); }}>
              <option value="">{t('writtenOrders.window.officeChoose')}</option>
              {WRITTEN_ORDER_OFFICES.map((role) => <option key={role} value={role}>{t(`roles.${role}`)}</option>)}
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={openToParties} disabled={template === 'KEEP_BRIEF'} onChange={(e) => { setOpenToParties(e.target.checked); }} />
            <span>{t('writtenOrders.window.open')}</span>
          </label>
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
