'use client';

import { CURE_DEFECTS_DAYS, NOTE_REASONS, SECURITY_POLICY, type NoteReason } from '@mahkama/core';
import { useState } from 'react';
import { apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';

// A procedural act executed from a button (decision 46): the server listed it
// as available, the confirmation window shows its three lines, and the fields
// the act needs sit above them — a case type to correct the classification, a
// reason and a text for the note to the judge, a PDF for written conclusions,
// and for the acts of station 3 the judge named, the reason of a departure or a
// change, and the signing secret (decision 113); for «إنذار بتدارك البيانات» its ready text,
// editable or replaced, the days and the addressees (lot 4d); for «تعيين الجلسة» one of «جدول جلسات
// الهيئة», the proposed one marked with its reason, and a warning when an earlier one is chosen (lot 4هـ,
// decision 55). The server checks everything again under the file's lock.

export type ActKind = 'plain' | 'reclassify' | 'note' | 'upload' | 'confirm-assignment' | 'named-judge' | 'cure-defects' | 'hearing-set';

/** A hearing of the panel the judge may choose: its day (Morocco), its date and time as shown, its room. */
export interface HearingChoice {
  readonly id: string;
  readonly day: string;
  readonly label: string;
  readonly room: string;
  readonly proposed: boolean;
}

/** The proposal of the script (a suggestion, not a decision): the first day a hearing may be held, and why. */
export interface HearingProposalView {
  readonly earliestDay: string;
  readonly earliestLabel: string;
  readonly hearingId: string | null;
  readonly reason: string;
  readonly provisional: boolean;
  /** the warning of an earlier hearing, by the rule that governs (art. 88, or art. 89 with no consequence) */
  readonly earlierWarning: string;
}

/** A party a warning may address, chosen by default when the checklist names it. */
export interface AddresseeChoice {
  readonly id: string;
  readonly name: string;
  readonly chosen: boolean;
}

/** A judge an act of station 3 may name, with his load as the distribution rule counted it. */
export interface JudgeChoice {
  readonly id: string;
  readonly name: string;
  readonly load?: number;
}

export interface ActButtonProps {
  readonly caseFileId: string;
  readonly code: string;
  readonly kind: ActKind;
  readonly label: string;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly dict: Dict;
  /** for «تصحيح التصنيف»: the case types of the table in force */
  readonly caseTypes?: readonly { readonly code: string; readonly name: string }[];
  readonly currentCaseType?: string | null;
  /** where to go once the act is done (the page shows the new state) */
  readonly after?: string;
  /** for «تعيين»: the judge the rule proposes, the only one it assigns, and his name shown in the window */
  readonly proposedUserId?: string;
  readonly proposedName?: string;
  /** for «تغيير» and «تغيير القاضي المقرر»: the judges it may name */
  readonly judges?: readonly JudgeChoice[];
  /** for «إنذار بتدارك البيانات»: the ready text from the checklist, and the parties it may address */
  readonly readyText?: string;
  readonly addressees?: readonly AddresseeChoice[];
  /** for «تعيين الجلسة»: the panel's scheduled hearings and the proposal */
  readonly hearings?: readonly HearingChoice[];
  readonly proposal?: HearingProposalView;
}

/** The text of a warning the server accepts (server/cases/cure-defects.ts, CURE_TEXT_MAX). */
const CURE_TEXT_MAX = 6000;

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

export function CaseActionButton({
  caseFileId,
  code,
  kind,
  label,
  lines,
  dict,
  caseTypes = [],
  currentCaseType = null,
  after,
  proposedUserId,
  proposedName,
  judges = [],
  readyText = '',
  addressees = [],
  hearings = [],
  proposal,
}: ActButtonProps) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [caseType, setCaseType] = useState('');
  const [reason, setReason] = useState<NoteReason>('OTHER');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [judge, setJudge] = useState('');
  const [secret, setSecret] = useState('');
  const [cureText, setCureText] = useState(readyText);
  const [days, setDays] = useState('');
  const [chosen, setChosen] = useState<readonly string[]>(addressees.filter((a) => a.chosen).map((a) => a.id));
  const [hearingId, setHearingId] = useState(proposal?.hearingId ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  const picked = hearings.find((h) => h.id === hearingId);
  // Earlier than the first day the time to appear allows: a warning, never a refusal (decision 55).
  const earlier = picked !== undefined && proposal !== undefined && picked.day < proposal.earliestDay;
  const id = `${code}-${caseFileId}`.replace(/[^a-z0-9-]/gi, '-');

  const bodyOf = (): Record<string, unknown> => {
    if (kind === 'reclassify') return { caseType };
    if (kind === 'note') return { reason, text };
    if (kind === 'confirm-assignment') return { proposedUserId, secret };
    if (kind === 'named-judge') return { judgeUserId: judge, reason: text, secret };
    if (kind === 'cure-defects') return { text: cureText, days: Number(days), partyIds: chosen, secret };
    if (kind === 'hearing-set') return { hearingId };
    return {};
  };
  const signed = kind === 'confirm-assignment' || kind === 'named-judge' || kind === 'cure-defects';

  const act = async () => {
    // An empty choice of addressees is said in the dialog, before any request (review of lot 4d, M-6).
    if (kind === 'cure-defects' && chosen.length === 0) {
      setError(t('case.act.noAddressee'));
      return;
    }
    if (kind === 'hearing-set' && hearingId === '') {
      setError(t('case.act.noHearing'));
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      kind === 'upload'
        ? file
          ? await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/${code}`, { name: file.name }, file)
          : { ok: false as const, error: { code: 'INVALID_INPUT', messageKey: 'errors.INVALID_INPUT' } }
        : await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, bodyOf());
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    setSecret('');
    // The server's warning of an earlier hearing stays said after the window closes (decision 55).
    const data = res.data as { earlierThanProposal?: unknown };
    if (kind === 'hearing-set' && data.earlierThanProposal === true) {
      setNotice(t('case.act.hearingWarned'));
      return;
    }
    navigate(after ?? window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setSecret('');
          setCureText(readyText);
          setHearingId(proposal?.hearingId ?? '');
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {kind === 'hearing-set' ? (
        // Mounted empty beside the button, then filled (review of lot 4هـ, C-4).
        <p role="status" aria-live="polite" className="mt-2 text-sm text-approaching">
          {notice ? (
            <>
              {notice}{' '}
              <button type="button" className="underline" onClick={() => { navigate(after ?? window.location.pathname); }}>
                {t('case.act.hearingShow')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        busy={busy}
        error={error}
        onConfirm={() => void act()}
        lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}
      >
        {kind === 'reclassify' ? (
          <div>
            <label htmlFor={`${id}-type`} className="mb-1.5 block font-medium">
              {t('registry.reclassify.caseType')}
            </label>
            <select id={`${id}-type`} className={CONTROL} value={caseType} onChange={(e) => { setCaseType(e.target.value); }}>
              <option value="">{t('filing.choose')}</option>
              {caseTypes
                .filter((c) => c.code !== currentCaseType)
                .map((c) => (
                  <option key={c.code} value={c.code}>
                    {t('filing.court.caseTypeOption', { code: c.code, name: c.name })}
                  </option>
                ))}
            </select>
          </div>
        ) : null}
        {kind === 'note' ? (
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">
                {t('registry.note.reason')}
              </label>
              <select id={`${id}-reason`} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value as NoteReason); }}>
                {NOTE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`registry.note.reasons.${r}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-text`} className="mb-1.5 block font-medium">
                {t('registry.note.text')}
              </label>
              <textarea id={`${id}-text`} rows={4} maxLength={2000} className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
            </div>
          </div>
        ) : null}
        {kind === 'confirm-assignment' && proposedName ? (
          <p>
            <span className="font-semibold">{t('case.act.proposed')}</span> {proposedName}
          </p>
        ) : null}
        {kind === 'named-judge' ? (
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-judge`} className="mb-1.5 block font-medium">
                {t('case.act.judge')}
              </label>
              <select id={`${id}-judge`} className={CONTROL} value={judge} onChange={(e) => { setJudge(e.target.value); }}>
                <option value="">{t('filing.choose')}</option>
                {judges.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.load === undefined ? j.name : t('case.act.judgeWithLoad', { name: j.name, load: j.load })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">
                {t('case.act.reason')}
              </label>
              <p className="mb-2 text-sm text-text-muted">{t('case.act.reasonHint')}</p>
              <textarea id={`${id}-reason`} rows={4} maxLength={2000} required className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
            </div>
          </div>
        ) : null}
        {kind === 'cure-defects' ? (
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-text`} className="mb-1.5 block font-medium">
                {t('case.act.cureText')}
              </label>
              <p id={`${id}-text-hint`} className="mb-2 text-sm text-text-muted">{t('case.act.cureTextHint')}</p>
              <textarea
                id={`${id}-text`}
                rows={8}
                maxLength={CURE_TEXT_MAX}
                required
                aria-describedby={`${id}-text-hint`}
                className={CONTROL}
                value={cureText}
                onChange={(e) => { setCureText(e.target.value); }}
              />
              {readyText !== '' && cureText !== readyText ? (
                <button type="button" className="mt-2 text-sm underline" onClick={() => { setCureText(readyText); }}>
                  {t('case.act.cureRestore')}
                </button>
              ) : null}
            </div>
            <div>
              <label htmlFor={`${id}-days`} className="mb-1.5 block font-medium">
                {t('case.act.days')}
              </label>
              {/* The judge fixes the days (art. 77); the bound is the platform's guard of the input, not the law's: shown apart, provisional (open question 78). */}
              <p id={`${id}-days-hint`} className="mb-2 text-sm text-text-muted">
                {t('case.act.daysHint')} {t('case.act.daysBound', { min: CURE_DEFECTS_DAYS.min, max: CURE_DEFECTS_DAYS.max })}
                <ProvisionalMark text={t('common.provisionalValue')} />
              </p>
              <input
                id={`${id}-days`}
                type="number"
                inputMode="numeric"
                min={CURE_DEFECTS_DAYS.min}
                max={CURE_DEFECTS_DAYS.max}
                step={1}
                required
                aria-describedby={`${id}-days-hint`}
                className={CONTROL}
                value={days}
                onChange={(e) => { setDays(e.target.value); }}
              />
            </div>
            <fieldset aria-describedby={`${id}-addressees-hint`}>
              <legend className="mb-1.5 block font-medium">{t('case.act.addressees')}</legend>
              <p id={`${id}-addressees-hint`} className="mb-2 text-sm text-text-muted">
                {t(addressees.some((a) => a.chosen) ? 'case.act.addresseesHint' : 'case.act.addresseesHintNone')}
              </p>
              <ul className="space-y-2">
                {addressees.map((a) => (
                  <li key={a.id} className="flex min-h-11 items-center gap-2">
                    <input
                      id={`${id}-party-${a.id}`}
                      type="checkbox"
                      className="h-5 w-5"
                      checked={chosen.includes(a.id)}
                      onChange={(e) => { setChosen(e.target.checked ? [...chosen, a.id] : chosen.filter((c) => c !== a.id)); }}
                    />
                    <label htmlFor={`${id}-party-${a.id}`}>{a.name}</label>
                  </li>
                ))}
              </ul>
            </fieldset>
          </div>
        ) : null}
        {kind === 'hearing-set' ? (
          <div className="space-y-4">
            {proposal ? (
              <div id={`${id}-proposal`}>
                <p className="font-medium">{t('case.hearing.proposal.title')}</p>
                <p className="text-sm">
                  {proposal.reason}
                  {proposal.provisional ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                </p>
              </div>
            ) : null}
            <fieldset aria-describedby={proposal ? `${id}-proposal ${id}-hearing-hint` : `${id}-hearing-hint`}>
              <legend className="mb-1.5 block font-medium">{t('case.act.hearing')}</legend>
              <p id={`${id}-hearing-hint`} className="mb-2 text-sm text-text-muted">
                {t(hearings.length === 0 ? 'case.act.hearingNone' : 'case.act.hearingHint')}
              </p>
              <ul className="space-y-2">
                {hearings.map((h) => (
                  <li key={h.id} className="flex min-h-11 items-center gap-2">
                    <input
                      id={`${id}-hearing-${h.id}`}
                      type="radio"
                      name={`${id}-hearing`}
                      className="h-5 w-5"
                      checked={hearingId === h.id}
                      onChange={() => { setHearingId(h.id); }}
                    />
                    <label htmlFor={`${id}-hearing-${h.id}`}>
                      {t('case.act.hearingOption', { label: h.label, room: h.room })}
                      {h.proposed ? <strong className="ms-2">{t('case.act.hearingProposed')}</strong> : null}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            {/* Mounted empty with the window, then filled: a live region inserted already filled is not announced (review of lot 4هـ, C-4). */}
            <p role="status" aria-live="polite" className="text-sm text-approaching">
              {earlier ? proposal.earlierWarning : ''}
            </p>
          </div>
        ) : null}
        {signed ? (
          <div className="mt-4">
            <label htmlFor={`${id}-secret`} className="mb-1.5 block font-medium">
              {t('case.act.secret')}
            </label>
            <p className="mb-2 text-sm text-text-muted">{t('case.act.secretHint')}</p>
            <input
              id={`${id}-secret`}
              type="password"
              autoComplete="off"
              maxLength={SECURITY_POLICY.fields.passwordMax}
              className={CONTROL}
              value={secret}
              onChange={(e) => { setSecret(e.target.value); }}
            />
          </div>
        ) : null}
        {kind === 'upload' ? (
          <div>
            <label htmlFor={`${id}-file`} className="mb-1.5 block font-medium">
              {t('case.act.file')}
            </label>
            <p className="mb-2 text-sm text-text-muted">{t('case.act.fileHint', { size: SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024) })}</p>
            <input id={`${id}-file`} type="file" accept=".pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
