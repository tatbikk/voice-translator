'use client';

import { SECURITY_POLICY, formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CardSection, FilingCard } from '@mahkama/core';
import { apiGet, apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { errorText, money, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import type { DraftView } from '@/server/filings/drafts';
import { CardStep } from './CardStep';
import { DocumentsStep } from './DocumentsStep';
import { FeeStep } from './FeeStep';
import { CONTROL, Choice, Field, LabeledInput, StepFrame, type StepProps } from './parts';
import { stepKeys, stepNumber, stepTitleKey } from './steps';

// «دعوى جديدة» (study, «واجهة المحامي» and «المرحلة الأولى»): six screens the
// lawyer moves between freely, each saving its own part of the draft. The
// server decides everything (the court suggested, the fee, the checks, whether
// the signature stands); the screens only show what it answered. The lawyer
// signs on screen 5, «فحص المقال والتوقيع», then pays on screen 6, and the
// payment that succeeds registers the file (decision 120). The registry clerk
// walks the same screens for a paper filing (decision 59), the counter payment
// first, the signature replaced by the clerk's authentication of the card.

export interface WizardProps {
  readonly initial: DraftView;
  readonly dict: Dict;
  readonly initialStep: number;
  readonly demo: boolean;
  /** the courts list in force is marked uncertain (judicial map, F3-11): the court select says so */
  readonly courtsUncertain?: boolean;
  /** the three lines of the confirmation window of «التوقيع والإيداع» (rule 1 of the prompt) */
  readonly submitLines: { readonly effect: string; readonly notified: string; readonly basis: string };
}

export function FilingWizard({ initial, dict, initialStep, demo, courtsUncertain = false, submitLines }: WizardProps) {
  const [view, setView] = useState<DraftView>(initial);
  const keys = stepKeys(initial.draft.channel);
  const [step, setStep] = useState(Math.min(Math.max(initialStep, 0), keys.length - 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const t = useCallback((key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params), [dict]);
  const base = `/api/v1/filings/${view.draft.id}`;

  const refresh = useCallback(async () => {
    const res = await apiGet<DraftView>(base);
    if (res.ok) setView(res.data);
    return res.ok ? res.data : null;
  }, [base]);

  /** Runs one change of the draft; true when the server accepted it. */
  const run = useCallback(
    async (work: () => Promise<{ ok: true; data?: unknown } | { ok: false; error: { messageKey: string } }>, savedText = t('filing.saved')): Promise<boolean> => {
      setBusy(true);
      setError(null);
      setSaved(null);
      const res = await work();
      setBusy(false);
      if (!res.ok) {
        setError(errorText(dict, res.error.messageKey));
        return false;
      }
      await refresh();
      setSaved(savedText);
      return true;
    },
    [dict, refresh, t],
  );

  const update = useCallback((body: Record<string, unknown>) => run(() => apiPost<DraftView>(base, body)), [base, run]);

  const goTo = (index: number) => {
    setError(null);
    setSaved(null);
    setStep(index);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const props: StepProps = { view, dict, t, busy, update, run, refresh, base };
  const paper = view.draft.channel === 'PAPER';

  return (
    <div>
      {demo ? (
        <div className="mb-6">
          <Notice tone="warning">{t('filing.demoNotice')}</Notice>
        </div>
      ) : null}
      <nav aria-label={t('filing.steps.label')} className="mb-8">
        <ol className="flex flex-wrap gap-2">
          {keys.map((key, index) => (
            <li key={key}>
              {/* Links, not buttons: a screen's name never doubles the name of the button that acts on it. */}
              <a
                href={`/filings/${view.draft.id}?step=${String(index + 1)}`}
                className={
                  index === step
                    ? 'inline-block rounded border border-ink-800 bg-ink-800 px-3 py-1.5 text-sm text-white no-underline'
                    : 'inline-block rounded border border-line-strong bg-paper px-3 py-1.5 text-sm text-ink-800 no-underline hover:border-ink-800'
                }
                aria-current={index === step ? 'step' : undefined}
              >
                {t('filing.steps.position', { n: index + 1 })} {t(stepTitleKey(view.draft.channel, key))}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {view.preparing ? (
        <div className="mb-6" data-testid="filing-preparing">
          <Notice tone="info">
            {t('filing.preparing.note')}
            {view.signature.status === 'VALID' ? ` ${t('filing.preparing.signed')}` : ''}
          </Notice>
        </div>
      ) : view.preparedBy ? (
        <p className="mb-6 font-semibold" data-testid="filing-prepared-by">{t('filing.preparedBy', { name: view.preparedBy })}</p>
      ) : null}

      <StepFrame
        headingRef={headingRef}
        title={t(stepTitleKey(view.draft.channel, keys[step] ?? 'court'))}
        region={keys[step] === 'fee'}
      >
        {/* Once the lawyer signed, his assistant reads only (lot 4ي): every control of the screen is inert. */}
        <fieldset disabled={view.preparing && view.signature.status === 'VALID'}>
        {keys[step] === 'court' ? <CourtStep {...props} uncertain={courtsUncertain} /> : null}
        {keys[step] === 'application' ? <ApplicationStep {...props} /> : null}
        {/* Remounted when the stored card changes: the form shows what the server kept (an address it
            no longer holds «from the register», an attestation it dropped), never only what was typed. */}
        {keys[step] === 'card' ? <CardStep key={contentKey(view.draft.card, view.draft.attestations)} {...props} /> : null}
        {keys[step] === 'documents' ? <DocumentsStep {...props} /> : null}
        {keys[step] === 'fee' ? <FeeStep {...props} /> : null}
        {keys[step] === 'sign' ? <SignStep {...props} submitLines={submitLines} paper={paper} /> : null}
        </fieldset>
      </StepFrame>

      <p aria-live="polite" className={error ? 'mt-4 text-elapsed' : saved ? 'mt-4 text-text-muted' : 'sr-only'}>
        {error ?? saved ?? ''}
      </p>

      {step < keys.length - 1 ? (
        <div className="mt-8 border-t border-line pt-5">
          <Button
            variant="secondary"
            onClick={() => {
              goTo(step + 1);
            }}
          >
            {t('filing.next')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. The case type and the court

function CourtStep({ view, dict, t, busy, update, uncertain = false }: StepProps & { uncertain?: boolean }) {
  const d = view.draft;
  const filer = view.filer;
  const paper = d.channel === 'PAPER';
  const [caseType, setCaseType] = useState(d.caseType ?? '');
  const [locality, setLocality] = useState(d.defendantLocality ?? '');
  const [courtId, setCourtId] = useState(d.courtId ?? '');
  const [courtFilter, setCourtFilter] = useState('');
  const suggestion = view.suggestion;
  const groups = courtGroups(view.courts, courtFilter, courtId);
  // The count read out is that of the courts that match: the court chosen, kept whatever the filter, counts only
  // if it matches too (F3-R-19).
  const shownCourts = courtGroups(view.courts, courtFilter, '').reduce((n, g) => n + g.courts.length, 0);

  useEffect(() => {
    setCourtId(view.draft.courtId ?? '');
  }, [view.draft.courtId]);

  const save = async () => {
    const body: Record<string, unknown> = { caseType: caseType === '' ? null : caseType };
    if (!paper) body.defendantLocality = locality === '' ? null : locality;
    if (!paper && courtId !== '') body.courtId = courtId;
    const accepted = await update(body);
    if (!accepted || paper) return;
    // The suggestion fills the court the lawyer has not chosen yet; the choice stays his.
    const res = await apiGet<DraftView>(`/api/v1/filings/${d.id}`);
    if (res.ok && !res.data.draft.courtId && res.data.suggestion?.courtId) await update({ courtId: res.data.suggestion.courtId });
  };

  return (
    <div>
      <p className="mb-5 text-text-muted">{t(paper ? 'filing.court.introPaper' : 'filing.court.intro')}</p>
      {filer.kind === 'LITIGANT' ? (
        // What a litigant may file himself (decision 120, lot 3), read from the dated tables the server sent:
        // the types of the oral procedure, and the ceiling of art. 30 before the first-instance court.
        <section role="region" title={t('filing.court.selfFiling.title')} className="mb-6 rounded border border-line bg-ink-50 px-4 py-4">
          <h3 className="text-lg font-semibold">{t('filing.court.selfFiling.title')}</h3>
          <p className="mt-2">{t('filing.court.selfFiling.intro')}</p>
          <ul className="mt-2 list-disc space-y-1 ps-6">
            <li>{t('filing.court.selfFiling.oral', { types: view.caseTypes.filter((c) => c.oral).map((c) => t(`case.type.${c.code}`)).join(t('filing.listSeparator')) })}</li>
            {filer.lastInstanceCeilingCents !== null && filer.lastInstanceCaseTypes.length > 0 ? (
              <li>
                {t('filing.court.selfFiling.lastInstance', {
                  ceiling: money(dict, filer.lastInstanceCeilingCents),
                  types: filer.lastInstanceCaseTypes.map((code) => t(`case.type.${code}`)).join(t('filing.listSeparator')),
                })}
              </li>
            ) : null}
          </ul>
          <p className="mt-2">{t('filing.court.selfFiling.otherwise')}</p>
        </section>
      ) : null}
      <Field id="caseType" label={t('filing.court.caseType')}>
        <select id="caseType" className={CONTROL} value={caseType} onChange={(e) => { setCaseType(e.target.value); }}>
          <option value="">{t('filing.choose')}</option>
          {view.caseTypes.map((c) => (
            <option key={c.code} value={c.code}>
              {t(filer.kind === 'LITIGANT' && c.oral ? 'filing.court.caseTypeOptionOral' : 'filing.court.caseTypeOption', { code: c.code, name: t(`case.type.${c.code}`) })}
            </option>
          ))}
        </select>
      </Field>
      {paper ? null : (
        <Field id="defendantLocality" label={t('filing.court.defendantLocality')} hint={t('filing.court.defendantLocalityHint')}>
          <select id="defendantLocality" className={CONTROL} value={locality} onChange={(e) => { setLocality(e.target.value); }}>
            <option value="">{t('filing.choose')}</option>
            {view.localities.map((code) => (
              <option key={code} value={code}>
                {t(`localities.${code}`)}
              </option>
            ))}
          </select>
        </Field>
      )}

      {!paper && suggestion ? (
        // Named by its title, not by a label: the court field below must stay the only one named «المحكمة».
        <section role="region" title={t('filing.court.suggested')} className="mb-6 rounded border border-line bg-ink-50 px-4 py-4">
          <h3 className="text-lg font-semibold">{t('filing.court.suggested')}</h3>
          {suggestion.courtId ? (
            <>
              <p className="mt-2 font-semibold">{suggestion.courtName}</p>
              <p className="mt-1 text-sm text-text-muted">{t(`filing.court.reason.${suggestion.reason}`)}</p>
            </>
          ) : (
            <p className="mt-2">{t(`filing.court.reason.${suggestion.reason}`)}</p>
          )}
          {suggestion.articles.length > 0 ? <p className="mt-1 text-sm">{t('filing.court.basis', { basis: basisOf(t, suggestion.articles) })}</p> : null}
          {suggestion.thresholdExceeded === false ? <p className="mt-2 text-sm text-elapsed">{t('filing.court.thresholdNotExceeded')}</p> : null}
          <p className="mt-2 text-sm text-text-muted">{t('filing.court.choiceIsYours')}</p>
        </section>
      ) : null}

      {paper ? null : (
        // Some hundred courts (decision 134): a filter narrows the select by name, the court chosen kept.
        <div className="mb-3">
          <label htmlFor="courtFilter" className="mb-1.5 block font-medium text-ink-900">
            {t('filing.court.filter')}
          </label>
          <p id="courtFilterHint" className="mb-2 text-sm text-text-muted">
            {t('filing.court.filterHint')}
          </p>
          <input
            id="courtFilter"
            type="search"
            className={CONTROL}
            value={courtFilter}
            autoComplete="off"
            aria-describedby="courtFilterHint courtFilterCount"
            onChange={(e) => { setCourtFilter(e.target.value); }}
          />
          <p id="courtFilterCount" className="mt-1 text-sm text-text-muted" aria-live="polite">
            {t('filing.court.filterCount', { count: shownCourts })}
          </p>
        </div>
      )}
      <Field id="courtId" label={t('filing.court.court')}>
        <select id="courtId" className={CONTROL} value={courtId} disabled={paper} onChange={(e) => { setCourtId(e.target.value); }}>
          <option value="">{t('filing.choose')}</option>
          {groups.map((group) => (
            <optgroup key={group.category} label={t(`courts.category.${group.category}`)}>
              {group.courts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {uncertain ? <ProvisionalMark block text={t('common.provisionalValue')} /> : null}
      </Field>
      <Button disabled={busy} onClick={() => void save()}>
        {t('filing.save')}
      </Button>
    </div>
  );
}

/** Arabic text compared without the forms of alif, final yā' and diacritics, so «اكادير» finds «أكادير». */
function folded(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, String.fromCharCode(0x0627))
    .replace(/\u0649/g, String.fromCharCode(0x064a))
    .trim();
}

/**
 * The courts of the select by category, in the server's order (decision 134), narrowed to the names that
 * hold the filter; the court chosen stays whatever the filter, and a category left empty is not shown.
 */
function courtGroups(courts: DraftView['courts'], filter: string, chosenId: string): { category: string; courts: DraftView['courts'] }[] {
  const wanted = folded(filter);
  const groups: { category: string; courts: DraftView['courts'][number][] }[] = [];
  for (const court of courts) {
    if (wanted !== '' && court.id !== chosenId && !folded(court.name).includes(wanted)) continue;
    const last = groups.at(-1);
    if (last && last.category === court.category) last.courts.push(court);
    else groups.push({ category: court.category, courts: [court] });
  }
  return groups;
}

function basisOf(t: StepProps['t'], articles: readonly number[]): string {
  const list = articles.join(t('actions.basis.articleSeparator'));
  const key = articles.length === 1 ? 'actions.basis.article' : articles.length === 2 ? 'actions.basis.articles.two' : 'actions.basis.articles.many';
  return t(key, { articles: list });
}

// ---------------------------------------------------------------------------
// 2. The application

const POLL_MS = 2000;
const POLL_ROUNDS = 45;

function ApplicationStep({ view, t, busy, run, refresh, base }: StepProps) {
  const d = view.draft;
  const paper = d.channel === 'PAPER';
  const [mode, setMode] = useState<'UPLOAD' | 'PASTE'>(d.applicationMode === 'UPLOAD' ? 'UPLOAD' : 'PASTE');
  const [text, setText] = useState(d.applicationText ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState('');
  const [location, setLocation] = useState('');
  const application = view.documents.find((doc) => doc.kind === 'APPLICATION_COPY') ?? view.documents.find((doc) => doc.kind === 'APPLICATION_ORIGINAL') ?? null;

  // The fixed copy is printed by the worker: the screen asks again until it is ready.
  useEffect(() => {
    if (d.fixedCopyStatus !== 'PENDING') return undefined;
    let rounds = 0;
    const timer = setInterval(() => {
      rounds += 1;
      void refresh().then((next) => {
        if (!next || next.draft.fixedCopyStatus !== 'PENDING' || rounds >= POLL_ROUNDS) clearInterval(timer);
      });
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [d.fixedCopyStatus, refresh]);

  const save = async () => {
    if (!paper && mode === 'PASTE') {
      await run(() => apiPost(`${base}/application-text`, { text }));
      return;
    }
    if (!file) return;
    await run(() =>
      apiPostBytes(`${base}/documents`, { kind: 'APPLICATION', name: file.name, ...(paper ? { pages: pages === '' ? undefined : Number(pages), location } : {}) }, file),
    );
    setFile(null);
  };

  return (
    <div>
      <p className="mb-5 text-text-muted">{t(paper ? 'filing.application.introPaper' : 'filing.application.intro')}</p>
      {paper ? (
        <>
          <LabeledInput id="applicationFile" label={t('filing.application.upload')} hint={t('filing.application.scanTypes', { size: SECURITY_POLICY.uploads.scanMaxBytes / (1024 * 1024) })}>
            <input id="applicationFile" type="file" accept=".pdf,.jpg,.jpeg,.png" className="block" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
          </LabeledInput>
          <LabeledInput id="applicationPages" label={t('filing.application.pages')}>
            <input id="applicationPages" type="number" min={1} inputMode="numeric" className={CONTROL} value={pages} onChange={(e) => { setPages(e.target.value); }} />
          </LabeledInput>
          <LabeledInput id="applicationLocation" label={t('filing.application.originalLocation')}>
            <input id="applicationLocation" className={CONTROL} value={location} onChange={(e) => { setLocation(e.target.value); }} />
          </LabeledInput>
        </>
      ) : (
        <>
          <fieldset className="mb-5">
            <legend className="mb-2 font-medium">{t('filing.application.mode')}</legend>
            <div className="flex flex-wrap gap-6">
              <Choice name="applicationMode" checked={mode === 'PASTE'} onChange={() => { setMode('PASTE'); }} label={t('filing.application.paste')} />
              <Choice name="applicationMode" checked={mode === 'UPLOAD'} onChange={() => { setMode('UPLOAD'); }} label={t('filing.application.upload')} />
            </div>
          </fieldset>
          {mode === 'PASTE' ? (
            <LabeledInput id="applicationText" label={t('filing.application.text')} hint={t('filing.application.textHint')}>
              <textarea id="applicationText" rows={12} className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
            </LabeledInput>
          ) : (
            <LabeledInput id="applicationFile" label={t('filing.application.file')} hint={t('filing.application.fileTypes', { size: SECURITY_POLICY.uploads.applicationMaxBytes / (1024 * 1024) })}>
              <input id="applicationFile" type="file" accept=".pdf,.docx" className="block" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
            </LabeledInput>
          )}
        </>
      )}
      <Button disabled={busy} onClick={() => void save()}>
        {t('filing.save')}
      </Button>

      <div className="mt-6" aria-live="polite">
        {d.fixedCopyStatus === 'PENDING' ? <p>{t('filing.application.fixedCopyPending')}</p> : null}
        {d.fixedCopyStatus === 'READY' && application ? (
          <p>
            {t('filing.application.fixedCopyReady')}{' '}
            <a href={`${base}/documents/${application.id}/file`}>{t('filing.download')}</a>
          </p>
        ) : null}
        {d.fixedCopyStatus === 'FAILED' ? <p className="text-elapsed">{t('filing.application.fixedCopyFailed')}</p> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// «فحص المقال والتوقيع»: the check before signature, the bailiff and the signature (screen 5,
// decision 120); on paper, the clerk's authentication of the card after the counter payment (screen 6)

function SignStep({ view, t, busy, update, refresh, base, submitLines, paper, dict }: StepProps & { submitLines: WizardProps['submitLines']; paper: boolean }) {
  const d = view.draft;
  // A choice no longer on its list (a bailiff or a lawyer who left) starts empty, so that saving clears it.
  const [bailiff, setBailiff] = useState(view.bailiffs.some((b) => b.userId === d.designatedBailiffUserId) ? (d.designatedBailiffUserId ?? '') : '');
  const [secret, setSecret] = useState('');
  // The declaration of art. 627 of a litigant who files for himself: never ticked beforehand (memo row 39).
  const litigant = view.filer.kind === 'LITIGANT' ? view.filer : null;
  const [eServiceAccepted, setEServiceAccepted] = useState(false);
  const [depositor, setDepositor] = useState({ name: d.paperDepositor?.name ?? '', idNumber: d.paperDepositor?.idNumber ?? '', quality: d.paperDepositor?.quality ?? '' });
  const [lawyer, setLawyer] = useState(view.lawyers.some((l) => l.userId === d.paperLawyerUserId) ? (d.paperLawyerUserId ?? '') : '');
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const blocking = view.checks.filter((c) => c.level === 'BLOCKING');
  const warnings = view.checks.filter((c) => c.level === 'WARNING');
  const paid = view.payment.status === 'SUCCEEDED';
  // On paper the fee is paid at the counter before the authentication; online the lawyer signs first.
  const needsPayment = paper && !paid;

  // The receipt of a counter payment names the depositor: once paid, the recorded one stays (fix review L4).
  const depositorLocked = paid && (d.paperDepositor?.name ?? '').trim() !== '';
  const shownDepositor = depositorLocked ? { name: d.paperDepositor?.name ?? '', idNumber: d.paperDepositor?.idNumber ?? '', quality: d.paperDepositor?.quality ?? '' } : depositor;

  // What this screen holds and the draft does not yet: saved by «حفظ», and again before filing.
  // Only what differs from the draft is sent, compared as the server stores it, trimmed (fix review L5).
  const changes = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if ((d.designatedBailiffUserId ?? '') !== bailiff) out.bailiffUserId = bailiff === '' ? null : bailiff;
    if (paper) {
      const of = (p: { name?: string; idNumber?: string; quality?: string } | null | undefined) => {
        const name = (p?.name ?? '').trim();
        const idNumber = (p?.idNumber ?? '').trim();
        const quality = (p?.quality ?? '').trim();
        return name === '' ? null : { name, ...(idNumber ? { idNumber } : {}), ...(quality ? { quality } : {}) };
      };
      const typed = of(depositor);
      if (!depositorLocked && JSON.stringify(typed) !== JSON.stringify(of(d.paperDepositor))) out.paperDepositor = typed;
      if ((d.paperLawyerUserId ?? '') !== lawyer) out.paperLawyerUserId = lawyer === '' ? null : lawyer;
    }
    return out;
  };
  // A depositor typed on this screen, before payment, is saved before filing: its check does not hold the button back.
  const holding = blocking.filter((c) => !(c.code === 'PAPER_DEPOSITOR_MISSING' && !depositorLocked && depositor.name.trim() !== ''));

  const file = async () => {
    setWorking(true);
    setDialogError(null);
    // What the lawyer signs is what was on the screen when he confirmed (lot 4ي), never read again here.
    const pending = changes();
    // His own draft with a change saved just below is bound to what the server then holds; one an assistant prepared never is.
    const shownContent = paper || (Object.keys(pending).length > 0 && view.preparedBy === null) ? {} : { contentSha256: view.contentSha256 };
    if (Object.keys(pending).length > 0 && !(await update(pending))) {
      setWorking(false);
      setOpen(false);
      return;
    }
    const res = await apiPost<{ caseFileId?: string; registered?: { caseFileId: string } | null }>(`${base}/submit`, { ...(paper ? {} : litigant ? { secret, eServiceAccepted } : { secret }), ...shownContent });
    setWorking(false);
    if (!res.ok) {
      if (res.error.code === 'DRAFT_CHANGED') {
        // The draft is read again: the lawyer checks it before he confirms anew.
        await refresh();
        setOpen(false);
        setSecret('');
        setChanged(errorText(dict, res.error.messageKey));
        return;
      }
      setDialogError(errorText(dict, res.error.messageKey));
      return;
    }
    // Signed online: on to «الرسم القضائي», unless the fee was paid already and the file is registered.
    if (!paper && !res.data.registered) {
      navigate(`/filings/${d.id}?step=${String(stepNumber('ELECTRONIC', 'fee'))}`);
      return;
    }
    navigate(`/filings/${d.id}/receipt`);
  };

  return (
    <div>
      <section aria-labelledby="checks-title" className="mb-8">
        <h3 id="checks-title" className="text-lg font-semibold">
          {t('filing.checks.title')}
        </h3>
        <p className="mt-1 text-sm text-text-muted">{t('filing.checks.intro')}</p>
        {/* «فحص المقال» (conception; decision 99): the server computes the remarks again from the draft as saved. */}
        <button type="button" className="mt-3 rounded border border-border px-3 py-1 text-sm" disabled={busy} onClick={() => void refresh()}>
          {t('filing.checks.run')}
        </button>
        {view.checks.length === 0 ? <p className="mt-3">{t('filing.checks.none')}</p> : null}
        {blocking.length > 0 ? (
          <>
            <h4 className="mt-4 font-semibold">{t('filing.checks.blocking')}</h4>
            <ul className="mt-2 list-disc space-y-1 ps-6">
              {blocking.map((c, i) => (
                <li key={`${c.code}:${String(i)}`}>{checkText(t, view, c)}</li>
              ))}
            </ul>
          </>
        ) : null}
        {warnings.length > 0 ? (
          <>
            <h4 className="mt-4 font-semibold">{t('filing.checks.warnings')}</h4>
            <ul className="mt-2 list-disc space-y-1 ps-6">
              {warnings.map((c, i) => (
                <li key={`${c.code}:${String(i)}`}>{checkText(t, view, c)}</li>
              ))}
            </ul>
          </>
        ) : null}
        {needsPayment ? <p className="mt-4 text-elapsed">{t('filing.checks.notPaid')}</p> : null}
      </section>

      {!paper ? (
        <div className="mb-6">
          {/* Whether the lawyer's signature stands, as the server read it again (decision 120). */}
          <Notice tone={view.signature.status === 'VOID' ? 'warning' : 'info'}>
            {view.signature.status === 'VALID' && view.signature.signedAt
              ? t('filing.sign.status.VALID', { at: t('common.dateTime', { date: formatMoroccoDate(new Date(view.signature.signedAt)), time: formatMoroccoTime(new Date(view.signature.signedAt)) }) })
              : t(`filing.sign.status.${view.signature.status}`)}
          </Notice>
        </div>
      ) : null}

      <Field id="bailiff" label={t('filing.sign.bailiff')} hint={t('filing.sign.bailiffHint')}>
        <select id="bailiff" className={CONTROL} value={bailiff} onChange={(e) => { setBailiff(e.target.value); }}>
          <option value="">{t('filing.sign.noBailiff')}</option>
          {view.bailiffs.map((b) => (
            <option key={b.userId} value={b.userId}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      {/* The roster stands for the professional body's table: its answer carries «مصدر محاكى» (prompt, «السجلات»). */}
      <p className="-mt-3 mb-5 text-sm text-text-muted">{t('registers.simulatedSource')}</p>

      {paper ? (
        <fieldset className="mb-6 rounded border border-line px-4 py-4">
          <legend className="px-1 font-semibold">{t('filing.paper.depositor')}</legend>
          <LabeledInput id="depositorName" label={t('filing.paper.depositorName')}>
            <input id="depositorName" className={CONTROL} disabled={depositorLocked} value={shownDepositor.name} onChange={(e) => { setDepositor({ ...depositor, name: e.target.value }); }} />
          </LabeledInput>
          <LabeledInput id="depositorId" label={t('filing.paper.depositorId')}>
            <input id="depositorId" className={CONTROL} disabled={depositorLocked} value={shownDepositor.idNumber} onChange={(e) => { setDepositor({ ...depositor, idNumber: e.target.value }); }} />
          </LabeledInput>
          <LabeledInput id="depositorQuality" label={t('filing.paper.depositorQuality')}>
            <input id="depositorQuality" className={CONTROL} disabled={depositorLocked} value={shownDepositor.quality} onChange={(e) => { setDepositor({ ...depositor, quality: e.target.value }); }} />
          </LabeledInput>
          <Field id="paperLawyer" label={t('filing.paper.lawyer')} hint={t('filing.paper.lawyerHint')}>
            <select id="paperLawyer" className={CONTROL} value={lawyer} onChange={(e) => { setLawyer(e.target.value); }}>
              <option value="">{t('filing.paper.noLawyer')}</option>
              {view.lawyers.map((l) => (
                <option key={l.userId} value={l.userId}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
          <p className="-mt-3 mb-2 text-sm text-text-muted">{t('registers.simulatedSource')}</p>
        </fieldset>
      ) : (
        <>
          {litigant ? (
            <fieldset className="mb-6 rounded border border-line px-4 py-4">
              <legend className="px-1 font-semibold">{t('filing.sign.eService.legend')}</legend>
              <p className="mb-3 text-sm">{t('filing.sign.eService.effects')}</p>
              {/* The values the declaration names, those of the account, which registration writes (review C115-03). */}
              <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-text-muted">{t('filing.card.email')}</dt>
                <dd dir="ltr" className="text-start">{litigant.email}</dd>
                <dt className="text-text-muted">{t('filing.card.phone')}</dt>
                <dd dir="ltr" className="text-start">{litigant.phone}</dd>
              </dl>
              {/* A question the text leaves open, said as such: not a value to mark as provisional (review C115-07). */}
              <p className="mb-3 text-sm text-text-muted">{t('filing.sign.eService.uncertain')}</p>
              <label className="flex items-start gap-2">
                <input id="eServiceAccepted" type="checkbox" className="mt-1" checked={eServiceAccepted} onChange={(e) => { setEServiceAccepted(e.target.checked); }} />
                <span>{t('filing.sign.eService.label', { email: litigant.email, phone: litigant.phone })}</span>
              </label>
            </fieldset>
          ) : null}
          {litigant && !litigant.verified ? (
            <div className="mb-4">
              <Notice tone="warning">{t('filing.sign.unverified')}</Notice>
            </div>
          ) : null}
          {view.preparing ? null : (
            <LabeledInput id="signingSecret" label={t('filing.sign.secret')} hint={t('filing.sign.secretHint')}>
              <input id="signingSecret" type="password" autoComplete="off" className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
            </LabeledInput>
          )}
        </>
      )}

      <p role="alert" className={changed ? 'mb-4 text-elapsed' : 'sr-only'}>{changed ?? ''}</p>
      <div className="flex flex-wrap items-center gap-4">
        <Button
          variant="quiet"
          disabled={busy || working || Object.keys(changes()).length === 0}
          onClick={() => {
            const pending = changes();
            if (Object.keys(pending).length > 0) void update(pending);
          }}
        >
          {t('filing.save')}
        </Button>
        {view.preparing ? null : (
          <Button
            disabled={busy || working || holding.length > 0 || needsPayment || (!paper && secret === '') || (litigant !== null && (!eServiceAccepted || !litigant.verified))}
            onClick={() => {
              setDialogError(null);
              setChanged(null);
              setOpen(true);
            }}
          >
            {t(paper ? 'filing.paper.file' : 'filing.sign.file')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        busy={working}
        error={dialogError}
        onConfirm={() => void file()}
        lines={{
          title: t(paper ? 'filing.paper.file' : 'filing.sign.file'),
          effectLabel: t('actions.confirm.effect'),
          effect: submitLines.effect,
          notifiedLabel: t('actions.confirm.notified'),
          notified: submitLines.notified,
          basisLabel: t('actions.confirm.legalBasis'),
          basis: submitLines.basis,
          confirm: t('common.confirm'),
          cancel: t('common.cancel'),
        }}
      />
    </div>
  );
}

/** A short key for a content: a change of the card or of its attestations remounts the form. */
function contentKey(...parts: readonly unknown[]): string {
  const text = JSON.stringify(parts);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${String(text.length)}:${String(hash >>> 0)}`;
}

export function checkText(t: StepProps['t'], view: DraftView, check: DraftView['checks'][number]): ReactNode {
  const party = check.partyKey ? view.draft.card.parties.find((p) => p.key === check.partyKey) : undefined;
  const document = check.documentId ? view.documents.find((doc) => doc.id === check.documentId) : undefined;
  const subject = party?.name ?? document?.title ?? (check.section ? t(`filing.card.section.${check.section}`) : null);
  const text = t(`filing.check.${check.code}`);
  return (
    <>
      {subject ? `${subject}: ` : ''}
      {text}
      {check.article ? ` (${t('actions.basis.article', { articles: check.article })})` : ''}
      {check.uncertain ? ` — ${t('common.provisionalValue')}` : ''}
    </>
  );
}

export type { CardSection, FilingCard };
