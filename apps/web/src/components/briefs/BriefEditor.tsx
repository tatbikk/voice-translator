'use client';

import { formatMoroccoDate, formatMoroccoTime, SECURITY_POLICY, type BriefKind } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiGet, apiPost, apiPostBytes, type ApiResult } from '@/components/client/api';
import { errorText, money, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button, ButtonLink } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';
import { claimsDirty, claimsOfRows, ClaimsSection, rowsOf, type ClaimRow } from './ClaimsSection';
import type { ClaimsFee } from '@/server/briefs/claims';
import type { BriefDraftView } from '@/server/briefs/drafts';

// «إيداع مذكرة» (arts. 103, 628 and 631; lot 4ب) and «إيداع ورقي» (س63). The draft is made first, for a party and a kind, and is
// its author's alone; its text pasted or its file (Word, PDF), its exhibits each with a type and a nature, are sent as they are
// given; filing is the act of the file, signed with the author's secret in the confirmation window, and answers with the
// receipt: the date and the hour (art. 628) and the fingerprint of each document. A paper draft is the registration clerk's:
// the scan, its exhibits scanned, and the place where the original is kept. A brief may state claims, and some kinds must
// (lot 4ط): their court fee, computed by the platform, is paid on the simulated gateway in the same act that files it.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base text-text';
const OUTCOMES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;
const NATURES = ['ORIGINAL', 'CERTIFIED_COPY', 'PHOTOCOPY'] as const;
const MIB = 1024 * 1024;

/** The draft as its route answers it: with the court fee its claims call for now. */
export type DraftDetail = BriefDraftView & { readonly fee: ClaimsFee | null };

export interface BriefEditorProps {
  readonly caseFileId: string;
  readonly numberText: string;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  /** each with the kinds its side may file now (lot 4ط), computed by the server */
  readonly parties: readonly { readonly id: string; readonly name: string; readonly kinds: readonly BriefKind[] }[];
  /** the kinds offered before a party is chosen */
  readonly defaultKinds: readonly BriefKind[];
  /** the kinds that are nothing without a claim */
  readonly requiredKinds: readonly BriefKind[];
  /** the natures of a claim */
  readonly natures: readonly string[];
  /** whether claims may be filed in the file now (art. 106) */
  readonly claimsAdmitted: boolean;
  readonly initialDraft: DraftDetail | null;
  /** the act's window; none for an assistant, who prepares and never files (lot 4ي) */
  readonly lines?: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly title?: string;
  readonly dict: Dict;
}

interface Receipt {
  readonly briefId: string;
  readonly filedAt: Date;
  readonly documents: readonly { id: string; sha256: string; title: string | null }[];
  readonly textSha256: string | null;
  readonly fee: { readonly amountCents: number; readonly operationRef: string } | null;
}

export function BriefEditor({ caseFileId, numberText, channel, parties, defaultKinds, requiredKinds, natures, claimsAdmitted, initialDraft, lines, title, dict }: BriefEditorProps) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const paper = channel === 'PAPER';
  const code = paper ? 'case.brief.file-paper' : 'case.brief.file';
  const [draft, setDraft] = useState<DraftDetail | null>(initialDraft);
  const [partyId, setPartyId] = useState(parties.length === 1 ? (parties[0]?.id ?? '') : '');
  const claimsRequired = (value: BriefKind) => requiredKinds.includes(value);
  const [kind, setKind] = useState<BriefKind>('REPLY');
  const [rows, setRows] = useState<readonly ClaimRow[]>(initialDraft ? rowsOf(initialDraft.claims, claimsRequired(initialDraft.kind)) : []);
  const [outcome, setOutcome] = useState<(typeof OUTCOMES)[number] | ''>('');
  const [text, setText] = useState(initialDraft ? initialDraft.paragraphs.join('\n') : '');
  const [exhibitFile, setExhibitFile] = useState<File | null>(null);
  const [exhibitTitle, setExhibitTitle] = useState('');
  const [exhibitNature, setExhibitNature] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const [location, setLocation] = useState('');
  const [secret, setSecret] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(initialDraft ? t('briefs.resumed') : null);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const requestKey = useRef('');

  const failure = (res: Extract<ApiResult<unknown>, { ok: false }>): string => (res.error.code === 'DRAFT_LIMIT' ? t('briefs.draftLimit') : errorText(dict, res.error.messageKey));

  /** One change of the draft, followed by a reading of it; says what was done, or why not. */
  const change = async (work: () => Promise<ApiResult<unknown>>, done: string | ((view: DraftDetail) => string)): Promise<boolean> => {
    if (!draft) return false;
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await work();
    if (!res.ok) {
      setBusy(false);
      setError(failure(res));
      return false;
    }
    const fresh = await apiGet<DraftDetail>(`/api/v1/brief-drafts/${draft.id}`);
    setBusy(false);
    if (!fresh.ok) {
      setError(failure(fresh));
      return false;
    }
    setDraft(fresh.data);
    setMessage(typeof done === 'function' ? done(fresh.data) : done);
    return true;
  };

  const start = async () => {
    if (partyId === '') {
      setError(t('briefs.party'));
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const created = await apiPost<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId, kind: chosen });
    if (!created.ok) {
      setBusy(false);
      setError(failure(created));
      return;
    }
    const view = await apiGet<DraftDetail>(`/api/v1/brief-drafts/${created.data.draftId}`);
    setBusy(false);
    if (!view.ok) {
      setError(failure(view));
      return;
    }
    setDraft(view.data);
    setRows(rowsOf(view.data.claims, claimsRequired(view.data.kind)));
  };

  const saveClaims = (claims: readonly Record<string, unknown>[] | null) => {
    if (!draft) return;
    const built = claims ? { ok: true as const, claims } : claimsOfRows(rows);
    if (!built.ok) {
      setMessage(null);
      setError(t(built.key, { n: built.n }));
      return;
    }
    void change(
      () => apiPost(`/api/v1/brief-drafts/${draft.id}/claims`, { claims: built.claims }),
      (view) => {
        setRows(rowsOf(view.claims, claimsRequired(view.kind)));
        return t('briefs.claims.saved');
      },
    );
  };

  const saveText = () => {
    if (!draft) return Promise.resolve(false);
    if (text.trim() === '') {
      setError(t('briefs.text.empty'));
      return Promise.resolve(false);
    }
    return change(() => apiPost(`/api/v1/brief-drafts/${draft.id}/text`, { text }), (v) => t('briefs.text.saved', { count: v.paragraphs.length }));
  };

  const uploadMain = async (file: File | undefined) => {
    if (!draft || !file) return;
    const ok = await change(
      () => apiPostBytes(`/api/v1/brief-drafts/${draft.id}/main`, { name: file.name }, file),
      (view) => {
        // A Word file becomes numbered paragraphs: the text area shows them; a PDF is kept as it is.
        setText(view.paragraphs.join('\n'));
        return t('briefs.main.saved', { name: file.name });
      },
    );
    if (ok) setInputKey((k) => k + 1);
  };

  const addExhibit = async () => {
    if (!draft) return;
    if (!exhibitFile || exhibitTitle.trim() === '' || exhibitNature === '') {
      setError(t('briefs.exhibit.missing'));
      return;
    }
    const file = exhibitFile;
    const ok = await change(
      () => apiPostBytes(`/api/v1/brief-drafts/${draft.id}/exhibits`, { name: file.name, title: exhibitTitle.trim(), nature: exhibitNature }, file),
      t('briefs.exhibit.added', { title: exhibitTitle.trim() }),
    );
    if (ok) {
      setExhibitFile(null);
      setExhibitTitle('');
      setExhibitNature('');
      setInputKey((k) => k + 1);
    }
  };

  const removeExhibit = (exhibitId: string) => {
    if (!draft) return Promise.resolve(false);
    return change(() => apiPost(`/api/v1/brief-drafts/${draft.id}/exhibits/${exhibitId}/remove`, {}), t('briefs.exhibit.removed'));
  };

  const ready = !!draft && (paper ? draft.main !== null && location.trim() !== '' : draft.paragraphs.length > 0 || draft.main !== null);

  const ask = () => {
    if (!draft) return;
    if (!ready) {
      setError(t(paper ? 'briefs.file.incomplete.paper' : 'briefs.file.incomplete.electronic'));
      return;
    }
    // What is filed and paid is what is saved: a claim typed and not saved stops the filing.
    if (claimsAdmitted && claimsDirty(rows, draft.claims)) {
      setError(t('briefs.claims.unsaved'));
      return;
    }
    if (claimsRequired(draft.kind) && draft.claims.length === 0) {
      setError(t('errors.CLAIMS_REQUIRED'));
      return;
    }
    if (draft.claims.length > 0 && !draft.fee) {
      setError(t('filing.fee.unavailable'));
      return;
    }
    setError(null);
    setDialogError(null);
    setSecret('');
    setOutcome('');
    requestKey.current = requestKeyFor(caseFileId, `${code}:${draft.id}`);
    setOpen(true);
  };

  const file = async () => {
    if (!draft) return;
    const owed = draft.claims.length > 0 ? draft.fee : null;
    if (owed && outcome === '') {
      setDialogError(t('briefs.pay.missing'));
      return;
    }
    setBusy(true);
    setDialogError(null);
    // The brief filed is the one on the screen (lot 4ي). TODO(4ي): `draft.contentSha256` once BriefDraftView declares it.
    const { contentSha256 } = draft as DraftDetail & { readonly contentSha256?: string };
    const body: Record<string, unknown> = {
      draftId: draft.id,
      secret,
      ...(!paper && contentSha256 ? { contentSha256 } : {}),
      ...(paper ? { originalLocation: location.trim() } : {}),
      // The amount shown, never one the browser computes: the server refuses it if it is no longer the amount due.
      ...(owed ? { payment: { outcome, amountCents: owed.totalCents, claimsSha256: owed.claimsSha256 } } : {}),
    };
    const res = await apiPost<{ briefId: string; filedAt: string; textSha256: string | null; fee: Receipt['fee']; documents: Receipt['documents'] }>(`/api/v1/cases/${caseFileId}/actions/${code}`, body, { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, `${code}:${draft.id}`) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setDialogError(errorText(dict, res.error.messageKey));
      if (res.error.code === 'FEE_PAYMENT_NOT_COMPLETED') {
        // Nothing was filed: the next attempt is a new request.
        clearRequestKey(caseFileId, `${code}:${draft.id}`);
        requestKey.current = '';
      }
      if (res.error.code === 'CLAIM_FEE_CHANGED' || res.error.code === 'DRAFT_CHANGED') {
        const fresh = await apiGet<DraftDetail>(`/api/v1/brief-drafts/${draft.id}`);
        // He reads the claims and their fee again before he pays (R4I-2), and a draft changed since it was shown (lot 4ي).
        if (fresh.ok) {
          clearRequestKey(caseFileId, `${code}:${draft.id}`);
          requestKey.current = '';
          setDraft(fresh.data);
          setText(fresh.data.paragraphs.join('\n'));
          setRows(rowsOf(fresh.data.claims, claimsRequired(fresh.data.kind)));
          setOpen(false);
          setError(errorText(dict, res.error.messageKey));
        }
      }
      return;
    }
    clearRequestKey(caseFileId, `${code}:${draft.id}`);
    requestKey.current = '';
    setOpen(false);
    setReceipt({ briefId: res.data.briefId, filedAt: new Date(res.data.filedAt), textSha256: res.data.textSha256, fee: res.data.fee, documents: res.data.documents });
  };

  const partyName = (id: string) => parties.find((p) => p.id === id)?.name ?? '';
  const live = (
    <div aria-live="polite" className="mb-4">
      <p role="status" className={message ? 'text-success' : 'sr-only'}>{message ?? ''}</p>
      <p role="alert" className={error ? 'text-elapsed' : 'sr-only'}>{error ?? ''}</p>
    </div>
  );

  if (receipt) {
    return (
      <section aria-labelledby="brief-receipt" className="card border-s-4 border-s-success px-5 py-5 sm:px-7" role="status">
        <h2 id="brief-receipt" className="text-xl">{t('briefs.receipt.title')}</h2>
        <dl className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
          <dt className="text-sm font-semibold text-text-muted">{t('briefs.receipt.file')}</dt>
          <dd><bdi dir="ltr" className="ltr-run tabular-nums">{numberText}</bdi></dd>
          <dt className="text-sm font-semibold text-text-muted">{t('briefs.receipt.at')}</dt>
          <dd>{t('common.dateTime', { date: formatMoroccoDate(receipt.filedAt), time: formatMoroccoTime(receipt.filedAt) })}</dd>
        </dl>
        {receipt.fee ? (
          <p className="mt-4" data-testid="receipt-fee">
            {t('briefs.receipt.fee', { amount: money(dict, receipt.fee.amountCents) })}
            <span className="block text-sm text-text-muted">{t('briefs.receipt.operation')}: <bdi dir="ltr" className="ltr-run">{receipt.fee.operationRef}</bdi></span>
          </p>
        ) : null}
        {receipt.textSha256 ? (
          <p className="mt-4 text-sm" data-testid="receipt-text-sha">
            <span className="font-semibold">{t('exchange.receipt.textSha')}</span>: <bdi dir="ltr" className="ltr-run break-all">{receipt.textSha256}</bdi>
          </p>
        ) : null}
        <h3 className="mt-5 text-base font-semibold">{t('briefs.receipt.documents')}</h3>
        <ul className="mt-2 space-y-2">
          {receipt.documents.map((d) => (
            <li key={d.id} className="text-sm">
              <span className="font-medium">{d.title ?? t('case.docType.BRIEF')}</span>
              <span className="block text-text-muted">
                {t('briefs.receipt.sha')}: <bdi dir="ltr" className="ltr-run break-all">{d.sha256}</bdi>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-text-muted">{t('briefs.receipt.notServed')}</p>
        {paper ? <p className="mt-1 text-text-muted">{t('briefs.receipt.paper')}</p> : null}
        <div className="mt-5">
          <ButtonLink href={`/cases/${caseFileId}`} variant="primary">{t('briefs.back')}</ButtonLink>
        </div>
      </section>
    );
  }

  const kinds = parties.find((p) => p.id === partyId)?.kinds ?? defaultKinds;
  const chosen = kinds.includes(kind) ? kind : 'REPLY';

  if (!draft) {
    return (
      <section aria-labelledby="brief-start" className="card px-5 py-6 sm:px-7">
        <h2 id="brief-start" className="mb-4 text-xl">{t('briefs.draft.title')}</h2>
        {live}
        <div className="mb-5">
          <label htmlFor="brief-party" className="mb-1.5 block font-medium text-ink-900">{t('briefs.party')}</label>
          <select id="brief-party" className={CONTROL} value={partyId} onChange={(e) => { setPartyId(e.target.value); }}>
            <option value="">{t('filing.choose')}</option>
            {parties.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className="mb-5">
          <label htmlFor="brief-kind" className="mb-1.5 block font-medium text-ink-900">{t('briefs.kind')}</label>
          <select id="brief-kind" className={CONTROL} value={chosen} onChange={(e) => { setKind(e.target.value as BriefKind); }}>
            {kinds.map((k) => (
              <option key={k} value={k}>{t(`briefs.kind.${k}`)}</option>
            ))}
          </select>
        </div>
        <p className="mb-4 text-sm text-text-muted">{t('briefs.start.hint')}</p>
        <Button disabled={busy} onClick={() => void start()}>{t('briefs.start')}</Button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="brief-draft" className="card px-5 py-6 sm:px-7">
        <h2 id="brief-draft" className="text-xl">{t('briefs.draft.title')}</h2>
        <p className="mt-1 text-text-muted">{t('briefs.draft.summary', { party: partyName(draft.partyId), kind: t(`briefs.kind.${draft.kind}`) })}</p>
        {draft.prepared && lines ? <p className="mt-1 text-sm font-semibold" data-testid="brief-prepared">{t('briefs.prepared')}</p> : null}
        <div className="mt-4">{live}</div>

        {paper ? (
          <div className="mb-5">
            <label htmlFor="brief-main" className="mb-1.5 block font-medium text-ink-900">{t('briefs.scan.label')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('briefs.scan.hint', { size: SECURITY_POLICY.uploads.scanMaxBytes / MIB })}</p>
            <input key={`main-${String(inputKey)}`} id="brief-main" type="file" accept=".pdf" disabled={busy} className="block" onChange={(e) => { void uploadMain(e.target.files?.[0]); }} />
          </div>
        ) : (
          <>
            <div className="mb-3">
              <label htmlFor="brief-text" className="mb-1.5 block font-medium text-ink-900">{t('briefs.text.label')}</label>
              <p id="brief-text-hint" className="mb-2 text-sm text-text-muted">{t('briefs.text.hint')}</p>
              <textarea id="brief-text" rows={10} maxLength={SECURITY_POLICY.applicationText.maxChars} aria-describedby="brief-text-hint" className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
            </div>
            <div className="mb-6">
              <Button variant="secondary" disabled={busy} onClick={() => void saveText()}>{t('briefs.text.save')}</Button>
            </div>
            <div className="mb-5">
              <label htmlFor="brief-main" className="mb-1.5 block font-medium text-ink-900">{t('briefs.main.label')}</label>
              <p className="mb-2 text-sm text-text-muted">{t('briefs.main.hint', { size: SECURITY_POLICY.uploads.scanMaxBytes / MIB })}</p>
              <input key={`main-${String(inputKey)}`} id="brief-main" type="file" accept=".docx,.pdf" disabled={busy} className="block" onChange={(e) => { void uploadMain(e.target.files?.[0]); }} />
            </div>
          </>
        )}

        <h3 className="text-base font-semibold">{t('briefs.state.title')}</h3>
        <p className="mt-1 mb-5">
          {draft.main
            ? t('briefs.state.pdf', { sha: draft.main.sha256.slice(0, 16) })
            : draft.paragraphs.length > 0
              ? t('briefs.state.paragraphs', { count: draft.paragraphs.length })
              : t('briefs.state.none')}
        </p>
        {paper ? (
          <div className="mb-5">
            <label htmlFor="brief-location" className="mb-1.5 block font-medium text-ink-900">{t('briefs.paper.location')}</label>
            <p id="brief-location-hint" className="mb-2 text-sm text-text-muted">{t('briefs.paper.locationHint')}</p>
            <input id="brief-location" maxLength={300} aria-describedby="brief-location-hint" className={CONTROL} value={location} onChange={(e) => { setLocation(e.target.value); }} />
          </div>
        ) : null}
      </section>

      <section aria-labelledby="brief-exhibits" className="card px-5 py-6 sm:px-7">
        <h2 id="brief-exhibits" className="mb-4 text-xl">{t('briefs.exhibits.title')}</h2>
        {draft.exhibits.length === 0 ? (
          <p className="mb-5">{t('briefs.exhibits.none')}</p>
        ) : (
          <ul className="mb-5 space-y-2">
            {draft.exhibits.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-2">
                <span className="font-medium">{e.title}</span>
                <span className="text-sm text-text-muted">{t(`case.nature.${e.declaredNature}`)}</span>
                <Button variant="quiet" disabled={busy} aria-label={t('briefs.exhibit.remove', { title: e.title })} onClick={() => void removeExhibit(e.id)}>
                  {t('filing.documents.remove')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <fieldset className="rounded border border-line px-4 py-4">
          <legend className="px-1 font-semibold">{t('filing.documents.add')}</legend>
          <div className="mb-4">
            <label htmlFor="exhibit-file" className="mb-1.5 block font-medium text-ink-900">{t('briefs.exhibit.file')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('briefs.exhibit.fileHint', { size: SECURITY_POLICY.uploads.exhibitMaxBytes / MIB })}</p>
            <input key={`exhibit-${String(inputKey)}`} id="exhibit-file" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} className="block" onChange={(e) => { setExhibitFile(e.target.files?.[0] ?? null); }} />
          </div>
          <div className="grid gap-x-6 sm:grid-cols-2">
            <div className="mb-4">
              <label htmlFor="exhibit-title" className="mb-1.5 block font-medium text-ink-900">{t('briefs.exhibit.type')}</label>
              <p id="exhibit-title-hint" className="mb-2 text-sm text-text-muted">{t('briefs.exhibit.typeHint')}</p>
              <input id="exhibit-title" aria-describedby="exhibit-title-hint" className={CONTROL} value={exhibitTitle} maxLength={SECURITY_POLICY.uploads.titleMaxChars} onChange={(e) => { setExhibitTitle(e.target.value); }} />
            </div>
            <div className="mb-4">
              <label htmlFor="exhibit-nature" className="mb-1.5 block font-medium text-ink-900">{t('terms.documentNature')}</label>
              <select id="exhibit-nature" className={CONTROL} value={exhibitNature} onChange={(e) => { setExhibitNature(e.target.value); }}>
                <option value="">{t('filing.choose')}</option>
                {NATURES.map((n) => (
                  <option key={n} value={n}>{t(`case.nature.${n}`)}</option>
                ))}
              </select>
            </div>
          </div>
          <Button variant="secondary" disabled={busy} onClick={() => void addExhibit()}>{t('briefs.exhibit.add')}</Button>
        </fieldset>
      </section>

      {claimsAdmitted ? (
        <ClaimsSection natures={natures} rows={rows} onChange={setRows} onSave={() => { saveClaims(null); }} required={claimsRequired(draft.kind)} fee={draft.fee} hasSaved={draft.claims.length > 0} busy={busy} dict={dict} t={t} />
      ) : draft.claims.length > 0 ? (
        // Claims kept with a draft since claims stopped being admitted: they can only be taken out.
        <section className="card px-5 py-6 sm:px-7">
          <p className="mb-3">{t('errors.CLAIMS_NOT_ADMITTED')}</p>
          <Button variant="secondary" disabled={busy} onClick={() => { saveClaims([]); }}>{t('briefs.claims.removeStale')}</Button>
        </section>
      ) : null}

      {lines ? (
      <>
      <div>
        <Button disabled={busy} onClick={ask}>{t(draft.claims.length > 0 ? 'briefs.file.submit.claims' : paper ? 'briefs.file.submit.paper' : 'briefs.file.submit.electronic')}</Button>
      </div>

      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={dialogError} onConfirm={() => void file()} lines={{ ...lines, title: title ?? '', confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        {draft.claims.length > 0 && draft.fee ? (
          <div className="mb-4">
            <p className="font-semibold" data-testid="amount-due">{t('briefs.pay.amount', { amount: money(dict, draft.fee.totalCents) })}</p>
            {draft.fee.uncertain ? <p className="text-sm text-elapsed">{t('common.provisionalValue')}</p> : null}
            <p className="mt-2 text-sm text-text-muted">{t('investigations.deposit.simulated')}</p>
            <fieldset className="mt-2">
              <legend className="font-medium">{t('briefs.pay.outcome')}</legend>
              {OUTCOMES.map((o) => (
                <label key={o} className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="brief-outcome" value={o} checked={outcome === o} onChange={() => { setOutcome(o); }} />
                  {t(`investigations.deposit.outcome.${o}`)}
                </label>
              ))}
            </fieldset>
          </div>
        ) : null}
        <div>
          <label htmlFor="brief-secret" className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
          <p className="mb-2 text-sm text-text-muted">{t('case.act.secretHint')}</p>
          <input id="brief-secret" type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
        </div>
      </ConfirmDialog>
      </>
      ) : (
        <Notice tone="info">{t('briefs.preparing.note')}</Notice>
      )}
    </div>
  );
}
