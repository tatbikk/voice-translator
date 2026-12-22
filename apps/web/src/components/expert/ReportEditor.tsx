'use client';

import { formatMoroccoDate, formatMoroccoTime, SECURITY_POLICY } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, apiPostBytes, navigate, type ApiResult } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import type { ReportDraftView } from '@/server/expert/report-drafts';

// «إيداع التقرير» (Phase 4, lot 4هـ; arts. 124, 127 and 631): the expert's draft, his own alone. Its text pasted or in Word
// becomes numbered paragraphs, its PDF is kept as it is, with its annexes; each is sent as it is given. The deposit is the
// act of the file, signed, offered only when the server listed it, and answers with the receipt.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base text-text';
const MIB = 1024 * 1024;

interface Receipt {
  readonly filedAt: string;
  readonly late: boolean;
  readonly textSha256: string | null;
  readonly documents: readonly { id: string; sha256: string; title: string | null }[];
}

export function ReportEditor({
  caseFileId,
  initialDraft,
  canDeposit,
  label,
  lines,
  dict,
  code,
  intro,
}: {
  caseFileId: string;
  initialDraft: ReportDraftView | null;
  /** whether the server grants the deposit now (the minutes are filed) */
  canDeposit: boolean;
  label: string;
  lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  dict: Dict;
  /** the deposit of the report, or «تدارك النقص» of one returned (art. 128; lot 4و) */
  code: 'case.expert.deposit-report' | 'case.expert.supplement';
  intro?: string;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [draft, setDraft] = useState<ReportDraftView | null>(initialDraft);
  const [text, setText] = useState(initialDraft ? initialDraft.paragraphs.join('\n') : '');
  const [annexFile, setAnnexFile] = useState<File | null>(null);
  const [annexTitle, setAnnexTitle] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const requestKey = useRef('');

  /** One change of the draft: each route answers the draft as it is after it. */
  const change = async (work: () => Promise<ApiResult<ReportDraftView>>, done: (view: ReportDraftView) => string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await work();
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return false;
    }
    setDraft(res.data);
    setMessage(done(res.data));
    return true;
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    const created = await apiPost<{ draftId: string }>(`/api/v1/expert/missions/${caseFileId}/report-drafts`, {});
    setBusy(false);
    if (!created.ok) {
      setError(errorText(dict, created.error.messageKey));
      return;
    }
    setDraft({ id: created.data.draftId, paragraphs: [], main: null, annexes: [] });
  };

  const saveText = () => {
    if (!draft) return;
    if (text.trim() === '') {
      setError(t('expert.report.textEmpty'));
      return;
    }
    void change(() => apiPost<ReportDraftView>(`/api/v1/report-drafts/${draft.id}/text`, { text }), (v) => t('expert.report.textSaved', { count: v.paragraphs.length }));
  };

  const uploadMain = async (file: File | undefined) => {
    if (!draft || !file) return;
    const ok = await change(
      () => apiPostBytes<ReportDraftView>(`/api/v1/report-drafts/${draft.id}/main`, { name: file.name }, file),
      (v) => {
        setText(v.paragraphs.join('\n'));
        return t('expert.report.mainSaved', { name: file.name });
      },
    );
    if (ok) setInputKey((k) => k + 1);
  };

  const addAnnex = async () => {
    if (!draft) return;
    if (!annexFile || annexTitle.trim() === '') {
      setError(t('expert.report.annexMissing'));
      return;
    }
    const file = annexFile;
    const title = annexTitle.trim();
    const ok = await change(
      () => apiPostBytes<ReportDraftView>(`/api/v1/report-drafts/${draft.id}/annexes`, { name: file.name, title }, file),
      () => t('expert.report.annexAdded', { title }),
    );
    if (ok) {
      setAnnexFile(null);
      setAnnexTitle('');
      setInputKey((k) => k + 1);
    }
  };

  const removeAnnex = (annexId: string) => {
    if (!draft) return;
    void change(() => apiPost<ReportDraftView>(`/api/v1/report-drafts/${draft.id}/annexes/${annexId}/remove`, {}), () => t('expert.report.annexRemoved'));
  };

  const ask = () => {
    if (!draft || (draft.paragraphs.length === 0 && !draft.main)) {
      setError(t('expert.report.incomplete'));
      return;
    }
    setError(null);
    setDialogError(null);
    setSecret('');
    requestKey.current = requestKeyFor(caseFileId, `${code}:${draft.id}`);
    setOpen(true);
  };

  const deposit = async () => {
    if (!draft) return;
    if (secret === '') {
      setDialogError(t('expert.secret.missing'));
      return;
    }
    setBusy(true);
    setDialogError(null);
    const res = await apiPost<Receipt>(`/api/v1/cases/${caseFileId}/actions/${code}`, { draftId: draft.id, secret }, { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, `${code}:${draft.id}`) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setDialogError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, `${code}:${draft.id}`);
    requestKey.current = '';
    setOpen(false);
    setReceipt(res.data);
  };

  if (receipt) {
    const filedAt = new Date(receipt.filedAt);
    return (
      <section aria-labelledby="report-receipt" className="card border-s-4 border-s-success px-5 py-5" role="status" data-testid="report-receipt">
        <h3 id="report-receipt" className="text-xl">{t('expert.receipt.title')}</h3>
        <dl className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
          <dt className="text-sm font-semibold text-text-muted">{t('expert.receipt.at')}</dt>
          <dd>{t('common.dateTime', { date: formatMoroccoDate(filedAt), time: formatMoroccoTime(filedAt) })}</dd>
        </dl>
        {receipt.late ? <p className="mt-3 text-elapsed">{t('expert.receipt.late')}</p> : null}
        {receipt.textSha256 ? (
          <p className="mt-3 text-sm" data-testid="receipt-text-sha">
            <span className="font-semibold">{t('expert.receipt.textSha')}</span>: <bdi dir="ltr" className="ltr-run break-all">{receipt.textSha256}</bdi>
          </p>
        ) : null}
        {receipt.documents.length > 0 ? (
          <>
            <h4 className="mt-4 text-base font-semibold">{t('expert.receipt.documents')}</h4>
            <ul className="mt-2 space-y-2">
              {receipt.documents.map((d) => (
                <li key={d.id} className="text-sm">
                  <span className="font-medium">{d.title ?? t('expert.receipt.report')}</span>
                  <span className="block text-text-muted">
                    {t('expert.receipt.sha')}: <bdi dir="ltr" className="ltr-run break-all">{d.sha256}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <Button variant="secondary" className="mt-5" onClick={() => { navigate(window.location.pathname); }}>{t('expert.receipt.reload')}</Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="report-editor" className="card px-5 py-5" data-testid="report-editor">
      <h3 id="report-editor" className="text-xl">{t('expert.report.title')}</h3>
      <p className="mt-1 text-sm text-text-muted">{intro ?? t('expert.report.intro')}</p>
      <div aria-live="polite" className="mt-3">
        <p role="status" className={message ? 'text-success' : 'sr-only'}>{message ?? ''}</p>
        <p role="alert" className={error ? 'text-elapsed' : 'sr-only'}>{error ?? ''}</p>
      </div>
      {!draft ? (
        <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => void start()}>{t('expert.report.start')}</Button>
      ) : (
        <div className="mt-4 space-y-5">
          <div>
            <label htmlFor="report-text" className="mb-1.5 block font-medium">{t('expert.report.text')}</label>
            <p id="report-text-hint" className="mb-2 text-sm text-text-muted">{t('expert.report.textHint')}</p>
            <textarea id="report-text" rows={10} maxLength={SECURITY_POLICY.applicationText.maxChars} aria-describedby="report-text-hint" className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
            <Button variant="secondary" className="mt-2" disabled={busy} onClick={saveText}>{t('expert.report.saveText')}</Button>
          </div>
          <div>
            <label htmlFor="report-main" className="mb-1.5 block font-medium">{t('expert.report.main')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('expert.report.mainHint', { size: SECURITY_POLICY.uploads.scanMaxBytes / MIB })}</p>
            <input key={`main-${String(inputKey)}`} id="report-main" type="file" accept=".docx,.pdf" disabled={busy} className="block" onChange={(e) => { void uploadMain(e.target.files?.[0]); }} />
          </div>
          <div>
            <h4 className="text-base font-semibold">{t('expert.report.state')}</h4>
            <p data-testid="report-state">
              {draft.main
                ? t('expert.report.statePdf', { sha: draft.main.sha256.slice(0, 16) })
                : draft.paragraphs.length > 0
                  ? t('expert.report.stateParagraphs', { count: draft.paragraphs.length })
                  : t('expert.report.stateNone')}
            </p>
          </div>
          <fieldset className="rounded border border-line px-4 py-4">
            <legend className="px-1 font-semibold">{t('expert.report.annexes')}</legend>
            {draft.annexes.length === 0 ? (
              <p className="mb-3">{t('expert.report.noAnnex')}</p>
            ) : (
              <ul className="mb-3 space-y-2">
                {draft.annexes.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-4 border-b border-line pb-2">
                    <span className="font-medium">{a.title}</span>
                    <Button variant="quiet" disabled={busy} onClick={() => { removeAnnex(a.id); }}>{t('expert.report.removeAnnex', { title: a.title })}</Button>
                  </li>
                ))}
              </ul>
            )}
            <label htmlFor="annex-file" className="mb-1.5 block font-medium">{t('expert.report.annexFile')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('expert.report.annexHint', { size: SECURITY_POLICY.uploads.exhibitMaxBytes / MIB })}</p>
            <input key={`annex-${String(inputKey)}`} id="annex-file" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} className="mb-3 block" onChange={(e) => { setAnnexFile(e.target.files?.[0] ?? null); }} />
            <label htmlFor="annex-title" className="mb-1.5 block font-medium">{t('expert.report.annexTitle')}</label>
            <input id="annex-title" className={CONTROL} maxLength={SECURITY_POLICY.uploads.titleMaxChars} value={annexTitle} onChange={(e) => { setAnnexTitle(e.target.value); }} />
            <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => void addAnnex()}>{t('expert.report.addAnnex')}</Button>
          </fieldset>
          {canDeposit ? (
            <Button disabled={busy} onClick={ask}>{label}</Button>
          ) : (
            <p className="text-sm font-medium">{t('expert.report.afterMinutes')}</p>
          )}
        </div>
      )}
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={dialogError} onConfirm={() => void deposit()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div>
          <label htmlFor="report-secret" className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
          <p className="mb-2 text-sm text-text-muted">{t('expert.secret.hint')}</p>
          <input id="report-secret" type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
        </div>
      </ConfirmDialog>
    </section>
  );
}
