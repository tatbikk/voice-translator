'use client';

import { INVESTIGATION_KINDS, INVESTIGATION_SOURCES, MISSION_POINTS, REPORT_DAYS, SECURITY_POLICY } from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { errorText, money, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/Notice';

// The acts of the measures of investigation (Phase 4, lot 4د; arts. 105, 116 to 119 and 123), each shown only when the server
// listed it: the rapporteur's «الأمر بإجراء تحقيق» (the kind, the source, who asked, the numbered points, the expert of the
// simulated roll by specialty, the sum or the legal-aid reference), «الإذن للطرف الآخر بالإيداع», «صرف النظر عن الإجراء»,
// «التراجع عن الإجراء» and «تسجيل إنجاز الإجراء» (the scanned minutes), and the deposit panel of the party charged (the three
// answers of the simulated gateway). Lot 4هـ adds the rapporteur's «تبليغ المأمورية إلى الخبير» (the documents and briefs
// ticked, none beforehand, and the days of the report) and «الإذن بأجل أقصر للاستدعاء». The server checks everything again under the file's lock; the sum of a deposit is the
// order's and never travels from here.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const SPECIALTIES = ['ACCOUNTING', 'BUILDING', 'HANDWRITING', 'TOPOGRAPHY', 'AUTOMOTIVE'] as const;
const REASON_MAX = 2000;
const OPERATIVE_MAX = 4000;
const SUM_PATTERN = /^(\d{1,8})(?:[.,](\d{1,2}))?$/;

export interface InvestigationPartyChoice {
  readonly id: string;
  readonly name: string;
  readonly sideLabel: string;
}

export interface RollChoice {
  readonly id: string;
  readonly name: string;
  readonly specialty: string;
  readonly hasAccount: boolean;
}

export interface MissionDocumentChoice {
  readonly id: string;
  readonly label: string;
}

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;

interface Common {
  readonly caseFileId: string;
  readonly label: string;
  readonly lines: Lines;
  readonly dict: Dict;
}

type Props =
  // depositDaysMax: the ceiling of the days of the deposit (IR-22); null when the table in force leaves none to fix
  | (Common & { readonly kind: 'order'; readonly parties: readonly InvestigationPartyChoice[]; readonly roll: readonly RollChoice[]; readonly depositDaysMax: number | null })
  | (Common & { readonly kind: 'authorize'; readonly parties: readonly InvestigationPartyChoice[] })
  | (Common & { readonly kind: 'abandon' })
  | (Common & { readonly kind: 'withdraw' })
  | (Common & { readonly kind: 'held'; readonly maxMb: number })
  | (Common & { readonly kind: 'transmit'; readonly documents: readonly MissionDocumentChoice[]; readonly briefs: readonly MissionDocumentChoice[] })
  | (Common & { readonly kind: 'shortNotice' });

const CODES = {
  order: 'case.investigation.order',
  authorize: 'case.investigation.authorize-other-party',
  abandon: 'case.investigation.abandon',
  withdraw: 'case.investigation.withdraw',
  held: 'case.investigation.held',
  transmit: 'case.expert.transmit-mission',
  shortNotice: 'case.expert.authorize-short-notice',
} as const;

/** Dirhams as typed («1.500» or «1500,50» is read as 1500 and 1500,50; a thousands point is not accepted) to cents, or null. */
function centsOf(text: string): number | null {
  const match = SUM_PATTERN.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents >= 1 ? cents : null;
}

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»: the secret stays out of the URL). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function InvestigationActButton(props: Props) {
  const { caseFileId, label, lines, dict, kind } = props;
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const code = CODES[kind];
  const id = code.replace(/[^a-z0-9-]/gi, '-');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  // the order
  const [orderKind, setOrderKind] = useState<string>(INVESTIGATION_KINDS[0]);
  const [source, setSource] = useState<string>(INVESTIGATION_SOURCES[0]);
  const [judgmentDate, setJudgmentDate] = useState('');
  const [operative, setOperative] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [depositParty, setDepositParty] = useState('');
  const [points, setPoints] = useState<readonly string[]>(['']);
  const [specialty, setSpecialty] = useState<string>(SPECIALTIES[0]);
  const [expertId, setExpertId] = useState('');
  const [byAgreement, setByAgreement] = useState(false);
  const [legalAid, setLegalAid] = useState(false);
  const [legalAidReference, setLegalAidReference] = useState('');
  const [amount, setAmount] = useState('');
  const [depositDays, setDepositDays] = useState('');
  // the other acts
  const [partyId, setPartyId] = useState('');
  const [reason, setReason] = useState('');
  const [heldOn, setHeldOn] = useState('');
  const [file, setFile] = useState<File | null>(null);
  // lot 4هـ: nothing is ticked beforehand
  const [documentIds, setDocumentIds] = useState<readonly string[]>([]);
  const [briefIds, setBriefIds] = useState<readonly string[]>([]);
  const [reportDays, setReportDays] = useState('');
  const requestKey = useRef('');

  const expertise = orderKind === 'EXPERTISE';
  const preliminary = source === 'PRELIMINARY_JUDGMENT';
  const charged = requestedBy !== '' ? requestedBy : depositParty;
  const daysMax = props.kind === 'order' ? props.depositDaysMax : null;

  const reset = () => {
    setError(null);
    setSecret('');
    setOrderKind(INVESTIGATION_KINDS[0]);
    setSource(INVESTIGATION_SOURCES[0]);
    setJudgmentDate('');
    setOperative('');
    setRequestedBy('');
    setDepositParty('');
    setPoints(['']);
    setSpecialty(SPECIALTIES[0]);
    setExpertId('');
    setByAgreement(false);
    setLegalAid(false);
    setLegalAidReference('');
    setAmount('');
    setDepositDays('');
    setPartyId('');
    setReason('');
    setHeldOn('');
    setFile(null);
    setDocumentIds([]);
    setBriefIds([]);
    setReportDays('');
  };

  const missing = (): string | null => {
    if (kind === 'order') {
      if (preliminary && judgmentDate === '') return 'investigations.order.missing.judgmentDate';
      if (preliminary && operative.trim() === '') return 'investigations.order.missing.operative';
      if (charged === '') return 'investigations.order.missing.depositParty';
      if (points.length === 0 || points.some((p) => p.trim() === '')) return 'investigations.order.missing.points';
      if (expertise && expertId === '') return 'investigations.order.missing.expert';
      if (legalAid && legalAidReference.trim() === '') return 'investigations.order.missing.legalAid';
      if (!legalAid && centsOf(amount) === null) return 'investigations.order.missing.amount';
      const days = Number(depositDays);
      if (!legalAid && daysMax !== null && (!Number.isInteger(days) || days < 1 || days > daysMax)) return 'investigations.order.missing.depositDays';
    }
    if (kind === 'authorize' && partyId === '') return 'investigations.authorize.missing';
    if (kind === 'withdraw' && reason.trim() === '') return 'investigations.withdraw.missing';
    if (kind === 'held') {
      if (heldOn === '') return 'investigations.held.missingDate';
      if (file === null) return 'investigations.held.missingFile';
    }
    if (kind === 'shortNotice' && reason.trim() === '') return 'investigations.shortNotice.missing';
    if (kind === 'transmit') {
      const days = Number(reportDays);
      if (!Number.isInteger(days) || days < REPORT_DAYS.min || days > REPORT_DAYS.max) return 'investigations.transmit.missingDays';
    }
    if (secret === '') return 'investigations.order.missing.secret';
    return null;
  };

  const body = (): Record<string, unknown> => {
    if (kind === 'order') {
      const cents = centsOf(amount);
      return {
        kind: orderKind,
        source,
        ...(preliminary ? { judgmentDate, operative: operative.trim() } : {}),
        requestedByPartyId: requestedBy === '' ? null : requestedBy,
        points: points.map((p) => p.trim()),
        ...(expertise ? { expertEntryId: expertId, ...(byAgreement ? { byAgreement: true } : {}) } : {}),
        ...(legalAid ? { legalAidReference: legalAidReference.trim() } : cents === null ? {} : { amountCents: cents }),
        ...(daysMax !== null && !legalAid && cents !== null ? { depositDays: Number(depositDays) } : {}),
        depositPartyId: charged,
        secret,
      };
    }
    if (kind === 'authorize') return { partyId, secret };
    if (kind === 'withdraw' || kind === 'shortNotice') return { reason: reason.trim(), secret };
    if (kind === 'transmit') return { documentIds, briefIds, reportDays: Number(reportDays), secret };
    return { secret };
  };

  const act = async () => {
    const gap = missing();
    if (gap) {
      setError(t(gap, { min: REPORT_DAYS.min, max: gap === 'investigations.order.missing.depositDays' ? (daysMax ?? 0) : REPORT_DAYS.max }));
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      kind === 'held' && file
        ? await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/${code}`, { name: file.name }, file, { 'X-Certificate': base64Url(JSON.stringify({ secret, heldOn })) })
        : await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, body(), { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, code) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, code);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };

  const roll = kind === 'order' ? props.roll : [];
  const experts = roll.filter((r) => r.specialty === specialty);
  const parties = kind === 'order' || kind === 'authorize' ? props.parties : [];
  const partyLabel = (p: InvestigationPartyChoice) => t('exchange.party.label', { name: p.name, side: p.sideLabel });
  const setPoint = (index: number, value: string) => { setPoints((list) => list.map((p, i) => (i === index ? value : p))); };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          reset();
          requestKey.current = requestKeyFor(caseFileId, code);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          {kind === 'order' ? (
            <>
              <p className="text-sm text-text-muted">{t('investigations.order.intro')}</p>
              <div>
                <label htmlFor={`${id}-kind`} className="mb-1.5 block font-medium">{t('investigations.order.kind')}</label>
                <select id={`${id}-kind`} className={CONTROL} value={orderKind} onChange={(e) => { setOrderKind(e.target.value); setExpertId(''); }}>
                  {INVESTIGATION_KINDS.map((k) => <option key={k} value={k}>{t(`investigations.kind.${k}`)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-source`} className="mb-1.5 block font-medium">{t('investigations.order.source')}</label>
                <select id={`${id}-source`} className={CONTROL} value={source} onChange={(e) => { setSource(e.target.value); }}>
                  {INVESTIGATION_SOURCES.map((s) => <option key={s} value={s}>{t(`investigations.source.${s}`)}</option>)}
                </select>
              </div>
              {preliminary ? (
                <>
                  <div>
                    <label htmlFor={`${id}-judgment-date`} className="mb-1.5 block font-medium">{t('investigations.order.judgmentDate')}</label>
                    <input id={`${id}-judgment-date`} type="date" className={CONTROL} value={judgmentDate} onChange={(e) => { setJudgmentDate(e.target.value); }} />
                  </div>
                  <div>
                    <label htmlFor={`${id}-operative`} className="mb-1.5 block font-medium">{t('investigations.order.operative')}</label>
                    <p className="mb-2 text-sm text-text-muted">{t('investigations.order.operativeHint')}</p>
                    <textarea id={`${id}-operative`} rows={4} maxLength={OPERATIVE_MAX} className={CONTROL} value={operative} onChange={(e) => { setOperative(e.target.value); }} />
                  </div>
                </>
              ) : null}
              <div>
                <label htmlFor={`${id}-requested`} className="mb-1.5 block font-medium">{t('investigations.order.requestedBy')}</label>
                <p className="mb-2 text-sm text-text-muted">{t('investigations.order.requestedByHint')}</p>
                <select id={`${id}-requested`} className={CONTROL} value={requestedBy} onChange={(e) => { setRequestedBy(e.target.value); }}>
                  <option value="">{t('investigations.order.requestedByCourt')}</option>
                  {parties.map((p) => <option key={p.id} value={p.id}>{partyLabel(p)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-charged`} className="mb-1.5 block font-medium">{t('investigations.order.depositParty')}</label>
                <p className="mb-2 text-sm text-text-muted">{t(requestedBy === '' ? 'investigations.order.depositPartyHint' : 'investigations.order.differentParty')}</p>
                <select id={`${id}-charged`} className={CONTROL} value={charged} disabled={requestedBy !== ''} onChange={(e) => { setDepositParty(e.target.value); }}>
                  <option value="">{t('investigations.order.choose')}</option>
                  {parties.map((p) => <option key={p.id} value={p.id}>{partyLabel(p)}</option>)}
                </select>
              </div>
              <fieldset>
                <legend className="mb-1.5 block font-medium">{t(expertise ? 'investigations.order.questions' : 'investigations.order.points')}</legend>
                <p className="mb-2 text-sm text-text-muted">{t('investigations.order.pointsHint', { max: MISSION_POINTS.max })}</p>
                <ol className="space-y-2">
                  {points.map((p, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-3 w-6 text-center font-semibold" aria-hidden="true">{i + 1}</span>
                      <textarea aria-label={t('investigations.order.point', { n: i + 1 })} rows={2} maxLength={MISSION_POINTS.characters} className={CONTROL} value={p} onChange={(e) => { setPoint(i, e.target.value); }} />
                      {points.length > 1 ? (
                        <Button variant="quiet" aria-label={t('investigations.order.remove', { n: i + 1 })} onClick={() => { setPoints((list) => list.filter((_, j) => j !== i)); }}>
                          {t('investigations.order.removeShort')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ol>
                {points.length < MISSION_POINTS.max ? (
                  <Button variant="secondary" className="mt-2" onClick={() => { setPoints((list) => [...list, '']); }}>{t('investigations.order.add')}</Button>
                ) : null}
              </fieldset>
              {expertise ? (
                <fieldset>
                  <legend className="mb-1.5 block font-medium">{t('investigations.order.expert')} <span className="ms-2 rounded border border-line-strong px-2 text-sm">{t('investigations.order.simulated')}</span></legend>
                  <p className="mb-2 text-sm text-text-muted">{t('investigations.order.expertHint')}</p>
                  <label htmlFor={`${id}-specialty`} className="mb-1.5 block text-sm font-medium">{t('investigations.order.specialty')}</label>
                  <select id={`${id}-specialty`} className={`${CONTROL} mb-3`} value={specialty} onChange={(e) => { setSpecialty(e.target.value); setExpertId(''); }}>
                    {SPECIALTIES.map((s) => <option key={s} value={s}>{t(`investigations.specialty.${s}`)}</option>)}
                  </select>
                  {experts.length === 0 ? <p className="text-sm text-text-muted">{t('investigations.order.noExperts')}</p> : null}
                  <ul className="space-y-2">
                    {experts.map((x) => (
                      <li key={x.id} className="flex min-h-11 items-center gap-2" data-has-account={x.hasAccount ? 'true' : 'false'}>
                        <input id={`${id}-expert-${x.id}`} type="radio" name={`${id}-expert`} className="h-5 w-5" disabled={!x.hasAccount} checked={expertId === x.id} onChange={() => { setExpertId(x.id); }} />
                        <label htmlFor={`${id}-expert-${x.id}`} className={x.hasAccount ? '' : 'text-text-muted'}>
                          {x.name}
                          {x.hasAccount ? null : <span className="ms-2 text-sm">{t('investigations.order.noAccount')}</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex min-h-11 items-start gap-2">
                    <input id={`${id}-agreement`} type="checkbox" className="mt-1 h-5 w-5" aria-describedby={`${id}-agreement-hint`} checked={byAgreement} onChange={(e) => { setByAgreement(e.target.checked); }} />
                    <div>
                      <label htmlFor={`${id}-agreement`}>{t('investigations.order.byAgreement')}</label>
                      <p id={`${id}-agreement-hint`} className="text-sm text-text-muted">{t('investigations.order.byAgreementHint')}</p>
                    </div>
                  </div>
                </fieldset>
              ) : null}
              <div className="flex min-h-11 items-center gap-2">
                <input id={`${id}-legal-aid`} type="checkbox" className="h-5 w-5" checked={legalAid} onChange={(e) => { setLegalAid(e.target.checked); }} />
                <label htmlFor={`${id}-legal-aid`}>{t('investigations.order.legalAid')}</label>
              </div>
              {legalAid ? (
                <div>
                  <label htmlFor={`${id}-legal-aid-ref`} className="mb-1.5 block font-medium">{t('investigations.order.legalAidReference')}</label>
                  <p className="mb-2 text-sm text-text-muted">{t('investigations.order.legalAidHint')}</p>
                  <input id={`${id}-legal-aid-ref`} type="text" dir="ltr" maxLength={100} className={CONTROL} value={legalAidReference} onChange={(e) => { setLegalAidReference(e.target.value); }} />
                </div>
              ) : (
                <div>
                  <label htmlFor={`${id}-amount`} className="mb-1.5 block font-medium">{t('investigations.order.amount')}</label>
                  <p className="mb-2 text-sm text-text-muted">{t('investigations.order.amountHint')}</p>
                  <input id={`${id}-amount`} type="text" inputMode="decimal" dir="ltr" className={CONTROL} value={amount} onChange={(e) => { setAmount(e.target.value); }} />
                </div>
              )}
              {daysMax !== null && !legalAid ? (
                <div>
                  <label htmlFor={`${id}-deposit-days`} className="mb-1.5 block font-medium">{t('investigations.order.depositDays')}</label>
                  <p className="mb-2 text-sm text-text-muted">{t('investigations.order.depositDaysHint', { max: daysMax })}</p>
                  <input id={`${id}-deposit-days`} type="number" min={1} max={daysMax} required dir="ltr" className={CONTROL} value={depositDays} onChange={(e) => { setDepositDays(e.target.value); }} />
                </div>
              ) : null}
            </>
          ) : null}
          {kind === 'authorize' ? (
            <div>
              <label htmlFor={`${id}-party`} className="mb-1.5 block font-medium">{t('investigations.authorize.party')}</label>
              <p className="mb-2 text-sm text-text-muted">{t(parties.length === 0 ? 'investigations.authorize.none' : 'investigations.authorize.hint')}</p>
              <select id={`${id}-party`} className={CONTROL} value={partyId} onChange={(e) => { setPartyId(e.target.value); }}>
                <option value="">{t('investigations.order.choose')}</option>
                {parties.map((p) => <option key={p.id} value={p.id}>{partyLabel(p)}</option>)}
              </select>
            </div>
          ) : null}
          {kind === 'abandon' ? <p className="text-sm text-text-muted">{t('investigations.abandon.hint')}</p> : null}
          {kind === 'withdraw' ? (
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">{t('investigations.withdraw.reason')}</label>
              <p className="mb-2 text-sm text-text-muted">{t('investigations.withdraw.hint')}</p>
              <textarea id={`${id}-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
            </div>
          ) : null}
          {kind === 'held' ? (
            <>
              <div>
                <label htmlFor={`${id}-held-on`} className="mb-1.5 block font-medium">{t('investigations.held.date')}</label>
                <input id={`${id}-held-on`} type="date" className={CONTROL} value={heldOn} onChange={(e) => { setHeldOn(e.target.value); }} />
              </div>
              <div>
                <label htmlFor={`${id}-file`} className="mb-1.5 block font-medium">{t('investigations.held.file')}</label>
                <p className="mb-2 text-sm text-text-muted">{t('investigations.held.hint', { size: props.maxMb })}</p>
                <input id={`${id}-file`} type="file" accept="application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} />
              </div>
            </>
          ) : null}
          {kind === 'transmit' ? (
            <>
              <p className="text-sm text-text-muted">{t('investigations.transmit.intro')}</p>
              <Ticks id={`${id}-document`} legend={t('investigations.transmit.documents')} choices={props.documents} picked={documentIds} onChange={setDocumentIds} />
              {props.briefs.length > 0 ? (
                <Ticks id={`${id}-brief`} legend={t('investigations.transmit.briefs')} choices={props.briefs} picked={briefIds} onChange={setBriefIds} />
              ) : (
                <p className="text-sm text-text-muted">{t('investigations.transmit.noBriefs')}</p>
              )}
              <div>
                <label htmlFor={`${id}-days`} className="mb-1.5 block font-medium">{t('investigations.transmit.days')}</label>
                <input id={`${id}-days`} type="number" min={REPORT_DAYS.min} max={REPORT_DAYS.max} dir="ltr" className={CONTROL} value={reportDays} onChange={(e) => { setReportDays(e.target.value); }} />
              </div>
            </>
          ) : null}
          {kind === 'shortNotice' ? (
            <div>
              <label htmlFor={`${id}-short-reason`} className="mb-1.5 block font-medium">{t('investigations.shortNotice.reason')}</label>
              <p className="mb-2 text-sm text-text-muted">{t('investigations.shortNotice.hint')}</p>
              <textarea id={`${id}-short-reason`} rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
            </div>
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

/** A list of boxes to tick, none beforehand. */
function Ticks({ id, legend, choices, picked, onChange }: { id: string; legend: string; choices: readonly MissionDocumentChoice[]; picked: readonly string[]; onChange: (ids: readonly string[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 block font-medium">{legend}</legend>
      {choices.map((c) => (
        <div key={c.id} className="flex min-h-11 items-center gap-2">
          <input id={`${id}-${c.id}`} type="checkbox" className="h-5 w-5" checked={picked.includes(c.id)} onChange={(e) => { onChange(e.target.checked ? [...picked, c.id] : picked.filter((v) => v !== c.id)); }} />
          <label htmlFor={`${id}-${c.id}`}>{c.label}</label>
        </div>
      ))}
    </fieldset>
  );
}

const OUTCOMES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;

/**
 * «إيداع مبلغ التحقيق» for the party charged (or the party authorized): the sum of the order as the order states it, the last
 * day of its limit, and the three answers of the simulated gateway. The browser sends the answer alone, never an amount.
 */
export function InvestigationDepositPanel({
  caseFileId,
  dict,
  amountCents,
  kindLabel,
  partyName,
  lastDay,
  authorized,
}: {
  caseFileId: string;
  dict: Dict;
  amountCents: number;
  kindLabel: string;
  partyName: string;
  /** the last day of the limit, as shown; null when none runs (an authorized party, or the order not yet served) */
  lastDay: string | null;
  authorized: boolean;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const choose = async (outcome: (typeof OUTCOMES)[number]) => {
    setBusy(true);
    setError(null);
    const res = await apiPost<{ operationRef: string; amountCents: number }>(`/api/v1/cases/${caseFileId}/actions/case.investigation.deposit`, { outcome });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setReceipt(t('investigations.deposit.receipt', { amount: money(dict, res.data.amountCents), ref: res.data.operationRef }));
  };
  return (
    <section aria-labelledby="investigation-deposit-title" className="card mb-6 px-5 py-5" data-testid="investigation-deposit">
      <h3 id="investigation-deposit-title" className="text-lg">{t('investigations.deposit.title')}</h3>
      <p className="mt-1 text-sm text-text-muted">{t('investigations.deposit.intro')}</p>
      <p className="mt-3 text-sm text-text-muted">{t('investigations.deposit.simulated')}</p>
      <dl className="mt-3 space-y-1">
        <div><dd>{t('investigations.deposit.kindLine', { kind: kindLabel })}</dd></div>
        <div><dd>{t('investigations.deposit.party', { name: partyName })}</dd></div>
        <div><dd><strong>{t('investigations.deposit.amount', { amount: money(dict, amountCents) })}</strong></dd></div>
        {lastDay ? <div><dd>{t('investigations.deposit.limit', { day: lastDay })}</dd></div> : null}
        {authorized ? <div><dd>{t('investigations.deposit.authorized')}</dd></div> : null}
      </dl>
      {receipt ? (
        <div className="mt-4 space-y-3">
          <Notice tone="success" live><p data-testid="investigation-receipt">{receipt}</p></Notice>
          <Button variant="secondary" onClick={() => { navigate(window.location.pathname); }}>{t('investigations.deposit.reload')}</Button>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-3">
            {OUTCOMES.map((o) => (
              <Button key={o} variant={o === 'SUCCEEDED' ? 'primary' : 'secondary'} disabled={busy} onClick={() => void choose(o)}>
                {t(`investigations.deposit.outcome.${o}`)}
              </Button>
            ))}
          </div>
          <p aria-live="polite" className={error ? 'mt-3 text-elapsed' : 'sr-only'}>{error ?? ''}</p>
        </>
      )}
    </section>
  );
}
