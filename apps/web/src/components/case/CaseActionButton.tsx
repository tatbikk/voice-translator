'use client';

import {
  CONCLUSION_MENTIONS_MAX,
  CURE_ACTION_CONDITIONS,
  CURE_DEFECTS_DAYS,
  CURE_GROUNDS,
  CURE_PRIOR_PROCEDURES,
  cureWarningPenalty,
  NOTE_REASONS,
  orderableChannels,
  ORDERED_CHANNELS,
  SECURITY_POLICY,
  type CureActionCondition,
  type CureGround,
  type CurePriorProcedure,
  type NoteReason,
  type OrderedChannel,
} from '@mahkama/core';
import { useRef, useState } from 'react';
import { composeCureText, type CureTextParts } from '@/components/case/cure-text';
import { apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';

// A procedural act executed from a button (decision 46): the server listed it
// as available, the confirmation window shows its three lines, and the fields
// the act needs sit above them — a reason and a text for the note to the judge,
// a PDF for written conclusions,
// and for the acts of station 3 the judge named, the reason of a departure or a
// change, and the signing secret (decision 113); for «إنذار بتصحيح المسطرة» its grounds, each with its
// article (decision 124), its ready text composed from them, editable or replaced, the days and the
// addressees (lot 4d); for «تعيين الجلسة» one of «جدول جلسات
// الهيئة», the proposed one marked with its reason, and a warning when an earlier one is chosen (lot 4هـ,
// decision 55); for «استدعاء الأطراف وتبليغ المقال الافتتاحي» the parties and the channel of each, for
// «إعادة الاستدعاء» the parties summoned again, and for «الأمر بالتبليغ بطريقة أخرى» the parties, the channel
// and the reason, each signed (lot 4و); the last two also beside each party, for that party alone. The
// «إحالة على النيابة العامة» the ground, from the referral table in force, and the reason, signed (lot 4ز).
// «تنفيذ» at the notification office lists the envelopes it dispatches, signed (شطر 5أ). The
// server checks everything again under the file's lock.

export type ActKind =
  | 'plain'
  | 'note'
  | 'upload'
  | 'confirm-assignment'
  | 'named-judge'
  | 'cure-defects'
  | 'hearing-set'
  | 'summons'
  | 'summons-reissue'
  | 'order-channel'
  | 'prosecution-refer'
  | 'dispatch'
  | 'bailiff-designate';

/** A party a summons calls, with the channel of its next summons as shown (lot 4و). */
export interface SummonsPartyChoice {
  readonly id: string;
  readonly name: string;
  readonly channel: string;
  readonly channelLabel: string;
  /** whether the law gives it an account: the electronic account may be ordered for it alone (plan decision 5) */
  readonly account: boolean;
}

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

/** A party a warning may address, chosen by default when the checklist names it, or for the grounds it lists. */
export interface AddresseeChoice {
  readonly id: string;
  readonly name: string;
  readonly chosen: boolean;
  readonly grounds?: readonly CureGround[];
}

/** A ground of the referral table in force «إحالة على النيابة العامة» may rest on, as the window shows it (lot 4ز). */
export interface ReferralGroundChoice {
  readonly ground: string;
  readonly item: number;
  readonly label: string;
  /** the file already has a referral on this ground: shown, not offered */
  readonly recorded: boolean;
}

/** An envelope «تنفيذ» dispatches, as the window lists it (شطر 5أ): its party, purpose and channel in words. */
export interface DispatchEnvelopeChoice {
  readonly id: string;
  readonly label: string;
}

/** A bailiff of the court's directory, as «تعيين المفوض القضائي» offers him (lot 6أ). */
export interface BailiffChoice {
  readonly userId: string;
  readonly name: string;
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
  /** where to go once the act is done (the page shows the new state) */
  readonly after?: string;
  /** for «تعيين»: the judge the rule proposes, the only one it assigns, and his name shown in the window */
  readonly proposedUserId?: string;
  readonly proposedName?: string;
  /** for «تغيير» and «تغيير القاضي المقرر»: the judges it may name */
  readonly judges?: readonly JudgeChoice[];
  /** for «إنذار بتصحيح المسطرة»: the ready text of the grounds pre-filled, and the parties it may address */
  readonly readyText?: string;
  readonly addressees?: readonly AddresseeChoice[];
  /** the pieces of its ready text, the grounds the checklist pre-fills, and the articles of each (decision 124) */
  readonly readyParts?: CureTextParts;
  readonly defaultGrounds?: readonly CureGround[];
  readonly groundArticles?: Readonly<Record<CureGround, readonly number[]>>;
  readonly priorArticles?: Readonly<Record<CurePriorProcedure, readonly number[]>>;
  /** the article the warning rests on when no ground chosen gives one, provisional (review of the grounds, C-4) */
  readonly fallbackArticles?: readonly number[];
  /** for «تعيين الجلسة»: the panel's scheduled hearings and the proposal */
  readonly hearings?: readonly HearingChoice[];
  readonly proposal?: HearingProposalView;
  /** for the summons and the two acts of each party: the parties summoned and their channels (lot 4و) */
  readonly summonsParties?: readonly SummonsPartyChoice[];
  /** the parties a button beside a party acts for: that party alone, no choice */
  readonly fixedPartyIds?: readonly string[];
  /** for «الأمر بالتبليغ بطريقة أخرى»: the channels offered */
  readonly channels?: readonly OrderedChannel[];
  /** for «إحالة على النيابة العامة»: the grounds of the referral table in force */
  readonly referralGrounds?: readonly ReferralGroundChoice[];
  /** for «تنفيذ»: the ready envelopes of the file it dispatches (شطر 5أ) */
  readonly dispatchEnvelopes?: readonly DispatchEnvelopeChoice[];
  /** for «تعيين المفوض القضائي»: the bailiffs of the directory of the file's court (art. 87; lot 6أ) */
  readonly bailiffs?: readonly BailiffChoice[];
  /** for an upload: what is said of the file before it is chosen */
  readonly uploadNotice?: string;
  /** for the prosecution's conclusions: the briefs not served they may be declared to mention (lot 5أ, F4-22) */
  readonly mentions?: readonly { readonly id: string; readonly label: string }[];
  /** the id of a warning shown beside the button, linked to it with aria-describedby */
  readonly describedBy?: string;
}

/** The text of a warning the server accepts (server/cases/cure-defects.ts, CURE_TEXT_MAX, CURE_OTHER_MAX). */
const CURE_TEXT_MAX = 6000;
const CURE_OTHER_MAX = 1000;
/** The reason of an order of another channel the server accepts (server/cases/summons.ts, CHANNEL_REASON_MAX). */
const CHANNEL_REASON_MAX = 2000;
/** The reason of a referral the server accepts (server/cases/referral.ts, REFERRAL_REASON_MAX). */
const REFERRAL_REASON_MAX = 2000;

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function CaseActionButton({
  caseFileId,
  code,
  kind,
  label,
  lines,
  dict,
  after,
  proposedUserId,
  proposedName,
  judges = [],
  readyText = '',
  addressees = [],
  readyParts,
  defaultGrounds = [],
  groundArticles,
  priorArticles,
  fallbackArticles = [],
  hearings = [],
  proposal,
  summonsParties = [],
  fixedPartyIds,
  channels = ORDERED_CHANNELS,
  uploadNotice,
  mentions = [],
  referralGrounds = [],
  dispatchEnvelopes = [],
  bailiffs = [],
  describedBy,
}: ActButtonProps) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<NoteReason>('OTHER');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [judge, setJudge] = useState('');
  const [bailiffUserId, setBailiffUserId] = useState('');
  const [secret, setSecret] = useState('');
  const [mentioned, setMentioned] = useState<readonly string[]>([]);
  const [grounds, setGrounds] = useState<readonly CureGround[]>(defaultGrounds);
  const [conditions, setConditions] = useState<readonly CureActionCondition[]>([]);
  const [prior, setPrior] = useState<CurePriorProcedure | null>(null);
  const [otherGround, setOtherGround] = useState('');
  // The procedure another law requires, named by the judge (review of the grounds, C-2).
  const [priorLaw, setPriorLaw] = useState('');
  // The text the judge wrote, once he edits it; until then, the ready text of the grounds ticked.
  const [editedText, setEditedText] = useState<string | null>(null);
  const [days, setDays] = useState('');
  // The addressees the judge chose, once he changes them; until then, the defaults of the grounds ticked.
  const [pickedAddressees, setPickedAddressees] = useState<readonly string[] | null>(null);
  const choice = { grounds, conditions: grounds.includes('ACTION_CONDITIONS') ? conditions : [], priorProcedure: grounds.includes('PRIOR_PROCEDURE') ? prior : null, priorLaw, otherGround };
  const ready = readyParts ? composeCureText(readyParts, choice) : readyText;
  const cureText = editedText ?? ready;
  const defaultsOf = (ticked: readonly CureGround[]) =>
    addressees.filter((a) => (a.grounds ? a.grounds.some((g) => ticked.includes(g)) : a.chosen)).map((a) => a.id);
  const chosen = pickedAddressees ?? defaultsOf(grounds);
  const toggle = <T extends string>(list: readonly T[], value: T, on: boolean): T[] => (on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value));
  const articlesOfGround = (g: CureGround) => (g === 'PRIOR_PROCEDURE' ? (choice.priorProcedure ? (priorArticles?.[choice.priorProcedure] ?? []) : []) : (groundArticles?.[g] ?? []));
  // No ground chosen gives an article: the warning rests on art. 77 (art. 216 in appeal), provisional.
  const fallbackBasis = grounds.length > 0 && groundArticles !== undefined && grounds.every((g) => articlesOfGround(g).length === 0);
  const articleText = (articles: readonly number[] | undefined) => (articles && articles.length > 0 ? ` ${t('case.act.cureArticle', { article: articles.join(t('case.act.cureArticleSeparator')) })}` : '');
  const [hearingId, setHearingId] = useState(proposal?.hearingId ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  const picked = hearings.find((h) => h.id === hearingId);
  // Earlier than the first day the time to appear allows: a warning, never a refusal (decision 55).
  const earlier = picked !== undefined && proposal !== undefined && picked.day < proposal.earliestDay;
  const [pickedParties, setPickedParties] = useState<readonly string[]>([]);
  const [channel, setChannel] = useState<OrderedChannel | ''>('');
  // The ground of the referral, as «GROUND:item» (lot 4ز).
  const [referral, setReferral] = useState('');
  const referralChoice = referralGrounds.find((g) => `${g.ground}:${String(g.item)}` === referral && !g.recorded);
  const partyIds = fixedPartyIds ?? pickedParties;
  // The channels offered for the parties ticked: the electronic account only when each has one (plan decision 5;
  // review of lot 4و, finding 3). A button beside a party was given its own already.
  const orderable = orderableChannels(partyIds.map((p) => summonsParties.find((s) => s.id === p)?.account ?? false));
  const offered = fixedPartyIds ? channels : channels.filter((c) => orderable.includes(c));
  const accountWithheld = !fixedPartyIds && partyIds.length > 0 && channels.includes('ELECTRONIC') && !offered.includes('ELECTRONIC');
  const fixedNames = (fixedPartyIds ?? []).map((p) => summonsParties.find((s) => s.id === p)?.name ?? '').filter((n) => n !== '');
  // One window per button: a button beside a party has its own ids.
  const requestKey = useRef('');
  const keyCode = fixedPartyIds ? `${code}:${fixedPartyIds.join(',')}` : code;
  const id = `${code}-${caseFileId}${fixedPartyIds ? `-${fixedPartyIds.join('-')}` : ''}`.replace(/[^a-z0-9-]/gi, '-');

  const bodyOf = (): Record<string, unknown> => {
    if (kind === 'note') return { reason, text };
    if (kind === 'confirm-assignment') return { proposedUserId, secret };
    if (kind === 'named-judge') return { judgeUserId: judge, reason: text, secret };
    if (kind === 'cure-defects') {
      return {
        grounds: CURE_GROUNDS.filter((g) => grounds.includes(g)),
        ...(choice.conditions.length > 0 ? { conditions: CURE_ACTION_CONDITIONS.filter((c) => choice.conditions.includes(c)) } : {}),
        ...(choice.priorProcedure ? { priorProcedure: choice.priorProcedure } : {}),
        ...(choice.priorProcedure === 'OTHER_LAW' ? { priorLaw } : {}),
        ...(grounds.includes('OTHER') ? { otherGround } : {}),
        text: cureText,
        days: Number(days),
        partyIds: chosen,
        secret,
      };
    }
    if (kind === 'hearing-set') return { hearingId };
    if (kind === 'summons') return { secret };
    if (kind === 'summons-reissue') return { partyIds, secret };
    if (kind === 'order-channel') return { partyIds, channel, reason: text, secret };
    if (kind === 'prosecution-refer') return { ground: referralChoice?.ground, item: referralChoice?.item, reason: text, secret };
    // The envelopes the window lists: the server refuses if those ready differ (review of شطر 5أ, F3-R-02).
    if (kind === 'dispatch') return { envelopeIds: dispatchEnvelopes.map((e) => e.id), secret };
    if (kind === 'bailiff-designate') return { bailiffUserId };
    return {};
  };
  const signed =
    kind === 'confirm-assignment' || kind === 'named-judge' || kind === 'cure-defects' || kind === 'summons' || kind === 'summons-reissue' || kind === 'order-channel' || kind === 'prosecution-refer' || kind === 'dispatch';

  const act = async () => {
    // An empty choice of grounds or addressees is said in the dialog, before any request (review of lot 4d, M-6; decision 124).
    if (kind === 'cure-defects') {
      const missing =
        grounds.length === 0
          ? 'case.act.noGround'
          : grounds.includes('ACTION_CONDITIONS') && conditions.length === 0
            ? 'case.act.noCondition'
            : grounds.includes('PRIOR_PROCEDURE') && prior === null
              ? 'case.act.noPrior'
              : choice.priorProcedure === 'OTHER_LAW' && priorLaw.trim() === ''
                ? 'case.act.noPriorLaw'
              : grounds.includes('OTHER') && otherGround.trim() === ''
                ? 'case.act.noOther'
                : chosen.length === 0
                  ? 'case.act.noAddressee'
                  : null;
      if (missing) {
        setError(t(missing));
        return;
      }
    }
    if (kind === 'bailiff-designate' && bailiffUserId === '') {
      setError(t('case.act.noBailiff'));
      return;
    }
    if (kind === 'hearing-set' && hearingId === '') {
      setError(t('case.act.noHearing'));
      return;
    }
    // An empty choice is said in the dialog, before any request (lot 4و).
    if (kind === 'summons-reissue' || kind === 'order-channel') {
      const missing =
        partyIds.length === 0 ? 'case.act.noParty' : kind === 'order-channel' && channel === '' ? 'case.act.noChannel' : kind === 'order-channel' && text.trim() === '' ? 'case.act.noReason' : null;
      if (missing) {
        setError(t(missing));
        return;
      }
    }
    if (kind === 'prosecution-refer') {
      const missing = !referralChoice ? 'case.act.noReferralGround' : text.trim() === '' ? 'case.act.noReason' : null;
      if (missing) {
        setError(t(missing));
        return;
      }
    }
    if (kind === 'upload' && mentioned.length > CONCLUSION_MENTIONS_MAX) {
      setError(t('case.prosecution.mentions.tooMany', { max: CONCLUSION_MENTIONS_MAX }));
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      kind === 'upload'
        ? file
          ? await apiPostBytes(
              `/api/v1/cases/${caseFileId}/uploads/${code}`,
              { name: file.name },
              file,
              mentioned.length > 0 ? { 'X-Certificate': base64Url(JSON.stringify({ mentions: mentioned.join(',') })) } : {},
            )
          : { ok: false as const, error: { code: 'INVALID_INPUT', messageKey: 'errors.INVALID_INPUT' } }
        : await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, bodyOf(), { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, keyCode) });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    if (kind !== 'upload') {
      clearRequestKey(caseFileId, keyCode);
      requestKey.current = '';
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
        {...(describedBy ? { 'aria-describedby': describedBy } : {})}
        onClick={() => {
          setError(null);
          setSecret('');
          setMentioned([]);
          setEditedText(null);
          setHearingId(proposal?.hearingId ?? '');
          setBailiffUserId('');
          setPickedParties([]);
          setChannel('');
          if (kind === 'order-channel' || kind === 'prosecution-refer') setText('');
          setReferral('');
          requestKey.current = requestKeyFor(caseFileId, keyCode);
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
            <fieldset aria-describedby={`${id}-grounds-hint`}>
              <legend className="mb-1.5 block font-medium">{t('case.act.cureGrounds')}</legend>
              <p id={`${id}-grounds-hint`} className="mb-2 text-sm text-text-muted">{t('case.act.cureGroundsHint')}</p>
              <ul className="space-y-2">
                {CURE_GROUNDS.map((g) => (
                  <li key={g}>
                    <div className="flex min-h-11 items-center gap-2">
                      <input
                        id={`${id}-ground-${g}`}
                        type="checkbox"
                        className="h-5 w-5"
                        checked={grounds.includes(g)}
                        // The grounds with choices of their own show them below when ticked (review of the grounds, C-6).
                        {...(g === 'STATEMENTS' || g === 'UNSIGNED' ? {} : { 'aria-expanded': grounds.includes(g), 'aria-controls': `${id}-ground-${g}-more` })}
                        onChange={(e) => { setGrounds(toggle(grounds, g, e.target.checked)); }}
                      />
                      <label htmlFor={`${id}-ground-${g}`}>
                        {t(`case.act.cureGround.${g}`)}
                        {articleText(groundArticles?.[g])}
                      </label>
                    </div>
                    {g === 'ACTION_CONDITIONS' ? (
                      <fieldset id={`${id}-ground-${g}-more`} hidden={!grounds.includes(g)} className="ms-7 mt-1">
                        <legend className="mb-1 text-sm font-medium">
                          {t('case.act.cureConditions')}
                          {articleText(groundArticles?.ACTION_CONDITIONS)}
                        </legend>
                        <ul className="space-y-1">
                          {CURE_ACTION_CONDITIONS.map((c) => (
                            <li key={c} className="flex min-h-11 items-center gap-2">
                              <input
                                id={`${id}-condition-${c}`}
                                type="checkbox"
                                className="h-5 w-5"
                                checked={conditions.includes(c)}
                                onChange={(e) => { setConditions(toggle(conditions, c, e.target.checked)); }}
                              />
                              <label htmlFor={`${id}-condition-${c}`}>{readyParts?.conditionNames[c] ?? c}</label>
                            </li>
                          ))}
                        </ul>
                      </fieldset>
                    ) : null}
                    {g === 'PRIOR_PROCEDURE' ? (
                      <fieldset id={`${id}-ground-${g}-more`} hidden={!grounds.includes(g)} className="ms-7 mt-1">
                        <legend className="mb-1 text-sm font-medium">{t('case.act.curePriorLegend')}</legend>
                        <ul className="space-y-1">
                          {CURE_PRIOR_PROCEDURES.map((p) => (
                            <li key={p} className="flex min-h-11 items-center gap-2">
                              <input
                                id={`${id}-prior-${p}`}
                                type="radio"
                                name={`${id}-prior`}
                                className="h-5 w-5"
                                checked={prior === p}
                                onChange={() => { setPrior(p); }}
                              />
                              <label htmlFor={`${id}-prior-${p}`}>
                                {t(`case.act.curePrior.${p}`)}
                                {priorArticles?.[p].length ? articleText(priorArticles[p]) : (
                                  <>
                                    {' '}
                                    {t('case.act.curePriorNoArticle')}
                                    {/* No general article requires a prior procedure (open question 82). */}
                                    <ProvisionalMark text={t('common.provisionalValue')} />
                                  </>
                                )}
                              </label>
                            </li>
                          ))}
                        </ul>
                        {prior === 'OTHER_LAW' ? (
                          <div className="ms-7 mt-1">
                            <label htmlFor={`${id}-prior-law`} className="mb-1 block text-sm font-medium">
                              {t('case.act.curePriorLaw')}
                            </label>
                            <p id={`${id}-prior-law-hint`} className="mb-1 text-sm text-text-muted">{t('case.act.curePriorLawHint')}</p>
                            <textarea
                              id={`${id}-prior-law`}
                              rows={2}
                              maxLength={CURE_OTHER_MAX}
                              required
                              aria-describedby={`${id}-prior-law-hint`}
                              className={CONTROL}
                              value={priorLaw}
                              onChange={(e) => { setPriorLaw(e.target.value); }}
                            />
                          </div>
                        ) : null}
                      </fieldset>
                    ) : null}
                    {g === 'OTHER' ? (
                      <div id={`${id}-ground-${g}-more`} hidden={!grounds.includes(g)} className="ms-7 mt-1">
                        <label htmlFor={`${id}-other`} className="mb-1 block text-sm font-medium">
                          {t('case.act.cureOther')}
                        </label>
                        <textarea
                          id={`${id}-other`}
                          rows={2}
                          maxLength={CURE_OTHER_MAX}
                          required={grounds.includes(g)}
                          className={CONTROL}
                          value={otherGround}
                          onChange={(e) => { setOtherGround(e.target.value); }}
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {fallbackBasis ? (
                <p className="mt-2 text-sm">
                  {t('case.act.cureBasisFallback', { article: fallbackArticles.join(t('case.act.cureArticleSeparator')) })}
                  {/* No ground chosen gives an article (open question 82; review of the grounds, C-4). */}
                  <ProvisionalMark text={t('common.provisionalValue')} />
                </p>
              ) : null}
              {grounds.length > 0 ? (
                <p className="mt-2 text-sm text-text-muted">{t(cureWarningPenalty(grounds) ? 'case.act.curePenalty' : 'case.act.cureNoPenalty')}</p>
              ) : null}
            </fieldset>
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
                onChange={(e) => { setEditedText(e.target.value); }}
              />
              {/* Once edited, the text no longer follows the grounds ticked: said, with the way back (review of the grounds, C-6). */}
              <p aria-live="polite" className="mt-2 text-sm">
                {editedText !== null && editedText !== ready ? t('case.act.cureEditedNotice') : null}
              </p>
              {editedText !== null && editedText !== ready ? (
                <button type="button" className="mt-1 text-sm underline" onClick={() => { setEditedText(null); }}>
                  {t('case.act.cureRestore')}
                </button>
              ) : null}
            </div>
            <div>
              <label htmlFor={`${id}-days`} className="mb-1.5 block font-medium">
                {t('case.act.days')}
              </label>
              {/* The judge fixes the days (art. 77); the bound is the platform's guard of the input, not the law's: shown apart, provisional (open question 86). */}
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
                {t(defaultsOf(grounds).length > 0 ? 'case.act.addresseesHint' : 'case.act.addresseesHintNone')}
              </p>
              <ul className="space-y-2">
                {addressees.map((a) => (
                  <li key={a.id} className="flex min-h-11 items-center gap-2">
                    <input
                      id={`${id}-party-${a.id}`}
                      type="checkbox"
                      className="h-5 w-5"
                      checked={chosen.includes(a.id)}
                      onChange={(e) => { setPickedAddressees(toggle(chosen, a.id, e.target.checked)); }}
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
        {kind === 'summons' ? (
          <div id={`${id}-parties`}>
            <p className="mb-1.5 font-medium">{t('case.act.summonsParties')}</p>
            <p className="mb-2 text-sm text-text-muted">{t(summonsParties.length === 0 ? 'case.act.summonsNone' : 'case.act.summonsPartiesHint')}</p>
            <ul className="list-disc space-y-1 ps-5">
              {summonsParties.map((p) => (
                <li key={p.id}>{t('case.act.summonsParty', { name: p.name, channel: p.channelLabel })}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {kind === 'bailiff-designate' ? (
          <div>
            <label htmlFor={`${id}-bailiff`} className="mb-1.5 block font-medium">
              {t('case.act.bailiff')}
            </label>
            <p id={`${id}-bailiff-hint`} className="mb-2 text-sm text-text-muted">
              {t(bailiffs.length === 0 ? 'case.act.bailiffNone' : 'case.act.bailiffHint')}
            </p>
            <select
              id={`${id}-bailiff`}
              required
              aria-describedby={`${id}-bailiff-hint`}
              className={CONTROL}
              value={bailiffUserId}
              onChange={(e) => { setBailiffUserId(e.target.value); }}
            >
              <option value="">{t('case.act.bailiffPlaceholder')}</option>
              {bailiffs.map((b) => (
                <option key={b.userId} value={b.userId}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {kind === 'dispatch' ? (
          <div id={`${id}-envelopes`}>
            <p className="mb-1.5 font-medium">{t('case.act.dispatchEnvelopes')}</p>
            <p className="mb-2 text-sm text-text-muted">{t('case.act.dispatchHint')}</p>
            <ul className="list-disc space-y-1 ps-5">
              {dispatchEnvelopes.map((e) => (
                <li key={e.id}>{e.label}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {(kind === 'summons-reissue' || kind === 'order-channel') && fixedPartyIds ? (
          <p className="font-medium">{t('case.act.forParty', { name: fixedNames.join(t('case.act.cureArticleSeparator')) })}</p>
        ) : null}
        {(kind === 'summons-reissue' || kind === 'order-channel') && !fixedPartyIds ? (
          <fieldset aria-describedby={`${id}-parties-hint`}>
            <legend className="mb-1.5 block font-medium">{t(kind === 'summons-reissue' ? 'case.act.reissueParties' : 'case.act.summonsParties')}</legend>
            <p id={`${id}-parties-hint`} className="mb-2 text-sm text-text-muted">
              {t(summonsParties.length === 0 ? 'case.act.summonsNone' : kind === 'summons-reissue' ? 'case.act.reissueHint' : 'case.act.summonsPartiesHint')}
            </p>
            <ul className="space-y-2">
              {summonsParties.map((p) => (
                <li key={p.id} className="flex min-h-11 items-center gap-2">
                  <input
                    id={`${id}-party-${p.id}`}
                    type="checkbox"
                    className="h-5 w-5"
                    checked={pickedParties.includes(p.id)}
                    onChange={(e) => {
                      const next = toggle(pickedParties, p.id, e.target.checked);
                      setPickedParties(next);
                      // A channel no longer offered for the parties now ticked is unchosen.
                      if (channel === 'ELECTRONIC' && !orderableChannels(next.map((n) => summonsParties.find((s) => s.id === n)?.account ?? false)).includes('ELECTRONIC')) setChannel('');
                    }}
                  />
                  <label htmlFor={`${id}-party-${p.id}`}>{t('case.act.summonsParty', { name: p.name, channel: p.channelLabel })}</label>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : null}
        {kind === 'order-channel' ? (
          <div className="mt-4 space-y-4">
            <fieldset aria-describedby={`${id}-channel-hint`}>
              <legend className="mb-1.5 block font-medium">{t('case.act.channel')}</legend>
              <p id={`${id}-channel-hint`} className="mb-2 text-sm text-text-muted">
                {t('case.act.channelHint')}
                {accountWithheld ? ` ${t('case.act.channelNoAccount')}` : ''}
              </p>
              <ul className="space-y-2">
                {offered.map((c) => (
                  <li key={c} className="flex min-h-11 items-center gap-2">
                    <input id={`${id}-channel-${c}`} type="radio" name={`${id}-channel`} className="h-5 w-5" checked={channel === c} onChange={() => { setChannel(c); }} />
                    <label htmlFor={`${id}-channel-${c}`}>{t(`case.act.channelOption.${c}`)}</label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">
                {t('case.act.channelReason')}
              </label>
              <p id={`${id}-reason-hint`} className="mb-2 text-sm text-text-muted">{t('case.act.channelReasonHint')}</p>
              <textarea
                id={`${id}-reason`}
                rows={4}
                maxLength={CHANNEL_REASON_MAX}
                required
                aria-describedby={`${id}-reason-hint`}
                className={CONTROL}
                value={text}
                onChange={(e) => { setText(e.target.value); }}
              />
            </div>
          </div>
        ) : null}
        {kind === 'prosecution-refer' ? (
          <div className="space-y-4">
            <fieldset aria-describedby={`${id}-referral-hint`}>
              <legend className="mb-1.5 block font-medium">{t('case.act.referralGround')}</legend>
              <p id={`${id}-referral-hint`} className="mb-2 text-sm text-text-muted">
                {t('case.act.referralGroundHint')}
                {referralGrounds.every((g) => g.recorded) ? ` ${t('case.act.referralNone')}` : ''}
              </p>
              <ul className="space-y-2">
                {referralGrounds.map((g) => {
                  const key = `${g.ground}:${String(g.item)}`;
                  return (
                    <li key={key} className="flex min-h-11 items-center gap-2">
                      <input
                        id={`${id}-referral-${key.replace(':', '-')}`}
                        type="radio"
                        name={`${id}-referral`}
                        className="h-5 w-5"
                        disabled={g.recorded}
                        checked={referral === key}
                        {...(g.recorded ? { 'aria-describedby': `${id}-referral-${key.replace(':', '-')}-recorded` } : {})}
                        onChange={() => { setReferral(key); }}
                      />
                      <label htmlFor={`${id}-referral-${key.replace(':', '-')}`}>
                        {g.label}
                        {g.recorded ? (
                          <span id={`${id}-referral-${key.replace(':', '-')}-recorded`} className="ms-2 text-sm text-text-muted">
                            {t('case.act.referralRecorded')}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            <div>
              <label htmlFor={`${id}-referral-reason`} className="mb-1.5 block font-medium">
                {t('case.act.referralReason')}
              </label>
              <p id={`${id}-referral-reason-hint`} className="mb-2 text-sm text-text-muted">{t('case.act.referralReasonHint')}</p>
              <textarea
                id={`${id}-referral-reason`}
                rows={4}
                maxLength={REFERRAL_REASON_MAX}
                required
                aria-describedby={`${id}-referral-reason-hint`}
                className={CONTROL}
                value={text}
                onChange={(e) => { setText(e.target.value); }}
              />
            </div>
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
            {uploadNotice ? (
              <div className="mb-3">
                <Notice tone="warning">{uploadNotice}</Notice>
              </div>
            ) : null}
            <label htmlFor={`${id}-file`} className="mb-1.5 block font-medium">
              {t('case.act.file')}
            </label>
            <p className="mb-2 text-sm text-text-muted">{t('case.act.fileHint', { size: SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024) })}</p>
            <input id={`${id}-file`} type="file" accept=".pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
            {mentions.length > 0 ? (
              <fieldset className="mt-4">
                <legend className="mb-1.5 block font-medium">{t('case.prosecution.mentions.title')}</legend>
                <div className="mb-2">
                  <Notice tone="warning">{t('case.prosecution.mentions.warning')}</Notice>
                </div>
                {mentions.map((m) => (
                  <div key={m.id} className="flex min-h-11 items-center gap-2">
                    <input
                      id={`${id}-mention-${m.id}`}
                      type="checkbox"
                      className="h-5 w-5"
                      checked={mentioned.includes(m.id)}
                      onChange={(e) => { setMentioned(toggle(mentioned, m.id, e.target.checked)); }}
                    />
                    <label htmlFor={`${id}-mention-${m.id}`}>{m.label}</label>
                  </div>
                ))}
              </fieldset>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
