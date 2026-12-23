'use client';

import {
  ADJOURNMENT_REASONS,
  REOPENING_GROUNDS,
  SECURITY_POLICY,
  type AdjournmentCall,
  type AdjournmentReason,
  type AttendanceEntry,
  type AttendanceState,
  type ProsecutionAttendance,
  type ReservationObstacle,
} from '@mahkama/core';
import { useRef, useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The acts of a file in its hearing (Phase 5, lot 5ب): «تأشير الحضور» of its clerk, and the decisions of its president, each
// shown only when the server listed it. The server checks everything again under the locks of the file and of the hearing.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const REASON_MAX = 2000;
const STATES: readonly AttendanceState[] = ['IN_PERSON', 'BY_COUNSEL', 'BY_AGENT', 'ABSENT'];
const PROSECUTION: readonly ProsecutionAttendance[] = ['PRESENT', 'PRESENT_CONCLUDED', 'ABSENT'];

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;

export interface AttendancePartyChoice {
  readonly partyId: string;
  readonly name: string;
  readonly sideLabel: string;
  readonly counsel: readonly { readonly userId: string; readonly fullName: string }[];
  readonly entry: AttendanceEntry | null;
}

export interface HearingOption {
  readonly id: string;
  readonly label: string;
  readonly room: string;
  /** the time to appear of who is summoned does not reach it */
  readonly early?: boolean;
}

interface Common {
  readonly caseFileId: string;
  readonly label: string;
  readonly lines: Lines;
  readonly dict: Dict;
}

/** The window of one act: its state, the request with its key, and the refusal read out. */
function useAct(caseFileId: string, code: string, dict: Dict) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const requestKey = useRef('');
  const show = () => {
    setError(null);
    setSecret('');
    requestKey.current = requestKeyFor(caseFileId, code);
    setOpen(true);
  };
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, body, { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, code) });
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
  return { open, setOpen, busy, error, setError, secret, setSecret, show, send };
}

function SecretField({ id, dict, value, onChange }: { id: string; dict: Dict; value: string; onChange: (value: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">{tr(dict, 'case.act.secret')}</label>
      <p className="mb-2 text-sm text-text-muted">{tr(dict, 'case.act.secretHint')}</p>
      <input id={id} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={value} onChange={(e) => { onChange(e.target.value); }} />
    </div>
  );
}

function Hearings({ id, legend, dict, hearings, value, onChange }: { id: string; legend: string; dict: Dict; hearings: readonly HearingOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 block font-medium">{legend}</legend>
      {hearings.length === 0 ? <p className="text-sm text-text-muted">{tr(dict, 'hearingDecision.noHearing')}</p> : null}
      <ul className="max-h-60 space-y-1 overflow-y-auto">
        {hearings.map((h) => (
          <li key={h.id} className="flex min-h-11 items-center gap-2">
            <input id={`${id}-${h.id}`} type="radio" name={id} className="h-5 w-5 shrink-0" checked={value === h.id} onChange={() => { onChange(h.id); }} />
            <label htmlFor={`${id}-${h.id}`}>
              {tr(dict, 'case.act.hearingOption', { label: h.label, room: h.room })}
              {h.early ? <span className="ms-2 text-sm font-semibold text-approaching">{tr(dict, 'hearingDecision.adjourn.early')}</span> : null}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function Opener({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" onClick={onClick}>
      {label}
    </Button>
  );
}

const lineProps = (lines: Lines, label: string, dict: Dict): ConfirmLines => ({ ...lines, title: label, confirm: tr(dict, 'common.confirm'), cancel: tr(dict, 'common.cancel') });

interface Marked {
  readonly state: AttendanceState | '';
  readonly counselUserId: string;
  readonly shortNotice: boolean;
}

export function AttendanceButton({ caseFileId, label, lines, dict, version, parties, prosecution }: Common & { version: number; parties: readonly AttendancePartyChoice[]; prosecution: { readonly marked: ProsecutionAttendance | null } | null }) {
  const t = (key: string) => tr(dict, key);
  const act = useAct(caseFileId, 'case.hearing.attendance', dict);
  const [marked, setMarked] = useState<Readonly<Record<string, Marked>>>({});
  const [kingsSide, setKingsSide] = useState<ProsecutionAttendance | ''>('');

  const start = () => {
    setMarked(Object.fromEntries(parties.map((p) => [p.partyId, { state: p.entry?.state ?? '', counselUserId: p.entry?.counselUserId ?? '', shortNotice: p.entry?.shortNotice ?? false }])));
    setKingsSide(prosecution?.marked ?? '');
    act.show();
  };
  const of = (id: string): Marked => marked[id] ?? { state: '', counselUserId: '', shortNotice: false };
  const set = (id: string, change: Partial<Marked>) => { setMarked((all) => ({ ...all, [id]: { ...of(id), ...change } })); };

  const confirm = () => {
    const values = parties.map((p) => ({ p, m: of(p.partyId) }));
    if (values.some(({ m }) => m.state === '')) {
      act.setError(t('hearingDecision.attendance.missingState'));
      return;
    }
    if (values.some(({ m }) => m.state === 'BY_COUNSEL' && m.counselUserId === '')) {
      act.setError(t('hearingDecision.attendance.missingCounsel'));
      return;
    }
    if (prosecution && kingsSide === '') {
      act.setError(t('hearingDecision.attendance.missingProsecution'));
      return;
    }
    void act.send({
      expectedVersion: version,
      parties: values.map(({ p, m }) => ({
        partyId: p.partyId,
        state: m.state,
        ...(m.state === 'BY_COUNSEL' ? { counselUserId: m.counselUserId } : {}),
        ...(m.state !== 'ABSENT' ? { shortNotice: m.shortNotice } : {}),
      })),
      ...(prosecution ? { prosecution: kingsSide } : {}),
    });
  };

  return (
    <>
      <Opener label={label} onClick={start} />
      <ConfirmDialog open={act.open} onOpenChange={act.setOpen} busy={act.busy} error={act.error} onConfirm={confirm} lines={lineProps(lines, label, dict)}>
        <div className="space-y-4">
          {parties.map((p) => {
            const m = of(p.partyId);
            const id = `attendance-${p.partyId}`;
            return (
              <fieldset key={p.partyId} data-party={p.name} className="space-y-2 border-b border-line pb-3">
                <legend className="mb-1.5 block font-medium">{tr(dict, 'exchange.party.label', { name: p.name, side: p.sideLabel })}</legend>
                <label htmlFor={`${id}-state`} className="block text-sm">{t('hearingDecision.attendance.state')}</label>
                <select
                  id={`${id}-state`}
                  className={CONTROL}
                  value={m.state}
                  onChange={(e) => {
                    const state = e.target.value as AttendanceState | '';
                    const [only] = p.counsel.length === 1 ? p.counsel : [];
                    set(p.partyId, { state, counselUserId: state === 'BY_COUNSEL' ? (only?.userId ?? '') : '', ...(state === 'ABSENT' ? { shortNotice: false } : {}) });
                  }}
                >
                  <option value="">{t('hearingDecision.attendance.choose')}</option>
                  {STATES.filter((s) => s !== 'BY_COUNSEL' || p.counsel.length > 0).map((s) => (
                    <option key={s} value={s}>{t(`attendance.state.${s}`)}</option>
                  ))}
                </select>
                {m.state === 'BY_COUNSEL' ? (
                  <div>
                    <label htmlFor={`${id}-counsel`} className="block text-sm">{t('hearingDecision.attendance.counsel')}</label>
                    <select id={`${id}-counsel`} className={CONTROL} value={m.counselUserId} onChange={(e) => { set(p.partyId, { counselUserId: e.target.value }); }}>
                      <option value="">{t('hearingDecision.attendance.choose')}</option>
                      {p.counsel.map((c) => (
                        <option key={c.userId} value={c.userId}>{c.fullName}</option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {m.state !== 'ABSENT' && m.state !== '' ? (
                  <div className="flex min-h-11 items-center gap-2">
                    <input id={`${id}-short`} type="checkbox" className="h-5 w-5 shrink-0" checked={m.shortNotice} onChange={(e) => { set(p.partyId, { shortNotice: e.target.checked }); }} />
                    <label htmlFor={`${id}-short`} className="text-sm">{t('hearingDecision.attendance.shortNotice')}</label>
                  </div>
                ) : null}
              </fieldset>
            );
          })}
          {prosecution ? (
            <fieldset>
              <legend className="mb-1.5 block font-medium">{t('hearingDecision.attendance.prosecution')}</legend>
              {PROSECUTION.map((value) => (
                <div key={value} className="flex min-h-11 items-center gap-2">
                  <input id={`attendance-prosecution-${value}`} type="radio" name="attendance-prosecution" className="h-5 w-5 shrink-0" checked={kingsSide === value} onChange={() => { setKingsSide(value); }} />
                  <label htmlFor={`attendance-prosecution-${value}`}>{t(`attendance.prosecution.${value}`)}</label>
                </div>
              ))}
            </fieldset>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
}

export function AdjournButton({ caseFileId, label, lines, dict, attendanceVersion, calls, names, hearings }: Common & { attendanceVersion: number; calls: readonly AdjournmentCall[]; names: Readonly<Record<string, string>>; hearings: readonly HearingOption[] }) {
  const t = (key: string, params?: Readonly<Record<string, string>>) => tr(dict, key, params);
  const act = useAct(caseFileId, 'case.hearing.adjourn', dict);
  const [reason, setReason] = useState<AdjournmentReason | ''>('');
  const [detail, setDetail] = useState('');
  const [hearingId, setHearingId] = useState('');

  const confirm = () => {
    const missing = reason === '' ? 'hearingDecision.adjourn.missingReason' : reason === 'OTHER' && detail.trim() === '' ? 'hearingDecision.adjourn.missingDetail' : hearingId === '' ? 'hearingDecision.missingHearing' : null;
    if (missing) {
      act.setError(t(missing));
      return;
    }
    void act.send({ attendanceVersion, hearingId, reason, ...(detail.trim() !== '' ? { detail: detail.trim() } : {}), secret: act.secret });
  };

  return (
    <>
      <Opener label={label} onClick={() => { setReason(''); setDetail(''); setHearingId(''); act.show(); }} />
      <ConfirmDialog open={act.open} onOpenChange={act.setOpen} busy={act.busy} error={act.error} onConfirm={confirm} lines={lineProps(lines, label, dict)}>
        <div className="space-y-4">
          <div>
            <label htmlFor="adjourn-reason" className="mb-1.5 block font-medium">{t('hearingDecision.adjourn.reason')}</label>
            <select id="adjourn-reason" className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value as AdjournmentReason | ''); }}>
              <option value="">{t('hearingDecision.attendance.choose')}</option>
              {ADJOURNMENT_REASONS.map((r) => (
                <option key={r} value={r}>{t(`hearingResults.reason.${r}`)}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="adjourn-detail" className="mb-1.5 block font-medium">{t('hearingDecision.adjourn.detail')}</label>
            <p className="mb-2 text-sm text-text-muted">{t('hearingDecision.adjourn.detailHint')}</p>
            <textarea id="adjourn-detail" rows={3} maxLength={REASON_MAX} className={CONTROL} value={detail} onChange={(e) => { setDetail(e.target.value); }} />
          </div>
          <Hearings id="adjourn-hearing" legend={t('hearingDecision.adjourn.hearing')} dict={dict} hearings={hearings} value={hearingId} onChange={setHearingId} />
          <div data-testid="adjourn-calls">
            <p className="mb-1.5 font-medium">{t('hearingDecision.adjourn.calls')}</p>
            <ul className="space-y-2">
              {calls.map((c) => (
                <li key={c.partyId}>
                  {t(`hearingDecision.adjourn.${c.how}`, { name: names[c.partyId] ?? '' })}
                  {c.warnings.map((w) => (
                    <span key={w} className="block text-sm text-text-muted">{t(`hearingResults.warning.${w}`)}</span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
          <SecretField id="adjourn-secret" dict={dict} value={act.secret} onChange={act.setSecret} />
        </div>
      </ConfirmDialog>
    </>
  );
}

export function ReturnButton({ caseFileId, label, lines, dict, attendanceVersion }: Common & { attendanceVersion: number }) {
  const t = (key: string) => tr(dict, key);
  const act = useAct(caseFileId, 'case.hearing.return-to-rapporteur', dict);
  const [reason, setReason] = useState('');
  const confirm = () => {
    if (reason.trim() === '') {
      act.setError(t('hearingDecision.missingReason'));
      return;
    }
    void act.send({ attendanceVersion, reason: reason.trim(), secret: act.secret });
  };
  return (
    <>
      <Opener label={label} onClick={() => { setReason(''); act.show(); }} />
      <ConfirmDialog open={act.open} onOpenChange={act.setOpen} busy={act.busy} error={act.error} onConfirm={confirm} lines={lineProps(lines, label, dict)}>
        <div className="space-y-4">
          <div>
            <label htmlFor="return-reason" className="mb-1.5 block font-medium">{t('hearingDecision.return.reason')}</label>
            <textarea id="return-reason" rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
          </div>
          <SecretField id="return-secret" dict={dict} value={act.secret} onChange={act.setSecret} />
        </div>
      </ConfirmDialog>
    </>
  );
}

export function ReserveButton({ caseFileId, label, lines, dict, attendanceVersion, obstacles, unwarned, names, hearings }: Common & { attendanceVersion: number; obstacles: readonly ReservationObstacle[]; unwarned: readonly string[]; names: Readonly<Record<string, string>>; hearings: readonly HearingOption[] }) {
  const t = (key: string, params?: Readonly<Record<string, string>>) => tr(dict, key, params);
  const act = useAct(caseFileId, 'case.hearing.reserve', dict);
  const [hearingId, setHearingId] = useState('');
  const namesOf = (ids: readonly string[]) => ids.map((id) => names[id] ?? '').join(t('filing.listSeparator'));
  const confirm = () => {
    if (hearingId === '') {
      act.setError(t('hearingDecision.missingHearing'));
      return;
    }
    void act.send({ attendanceVersion, hearingId, secret: act.secret });
  };
  return (
    <>
      <Opener label={label} onClick={() => { setHearingId(''); act.show(); }} />
      <ConfirmDialog open={act.open} onOpenChange={act.setOpen} busy={act.busy} error={act.error} onConfirm={confirm} confirmDisabled={obstacles.length > 0} lines={lineProps(lines, label, dict)}>
        <div className="space-y-4">
          {obstacles.length > 0 ? (
            <div data-testid="reserve-obstacles" className="rounded border border-s-4 border-s-elapsed px-4 py-3">
              <p className="font-semibold">{t('hearingDecision.reserve.obstacles')}</p>
              <ul className="mt-1 list-disc ps-5">
                {obstacles.map((o) => (
                  <li key={o.code}>{t(`hearingDecision.reserve.${o.code}`, { names: namesOf(o.partyIds) })}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {unwarned.length > 0 ? (
            <p data-testid="reserve-unwarned" className="rounded border border-s-4 border-s-approaching bg-approaching-bg px-4 py-3">
              {t('hearingDecision.reserve.unwarned', { names: namesOf(unwarned) })}
            </p>
          ) : null}
          <Hearings id="reserve-hearing" legend={t('hearingDecision.reserve.hearing')} dict={dict} hearings={hearings} value={hearingId} onChange={setHearingId} />
          <SecretField id="reserve-secret" dict={dict} value={act.secret} onChange={act.setSecret} />
        </div>
      </ConfirmDialog>
    </>
  );
}

export function ReopenButton({ caseFileId, label, lines, dict, attendanceVersion }: Common & { /** null once reserved: no presences of a sitting are seen */ attendanceVersion: number | null }) {
  const t = (key: string) => tr(dict, key);
  const act = useAct(caseFileId, 'case.hearing.reopen', dict);
  const [ground, setGround] = useState('');
  const [reason, setReason] = useState('');
  const confirm = () => {
    const missing = ground === '' ? 'hearingDecision.reopen.missingGround' : reason.trim() === '' ? 'hearingDecision.missingReason' : null;
    if (missing) {
      act.setError(t(missing));
      return;
    }
    void act.send({ ...(attendanceVersion !== null ? { attendanceVersion } : {}), ground, reason: reason.trim(), secret: act.secret });
  };
  return (
    <>
      <Opener label={label} onClick={() => { setGround(''); setReason(''); act.show(); }} />
      <ConfirmDialog open={act.open} onOpenChange={act.setOpen} busy={act.busy} error={act.error} onConfirm={confirm} lines={lineProps(lines, label, dict)}>
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-1.5 block font-medium">{t('hearingDecision.reopen.ground')}</legend>
            {REOPENING_GROUNDS.map((g) => (
              <div key={g} className="flex min-h-11 items-center gap-2">
                <input id={`reopen-${g}`} type="radio" name="reopen-ground" className="h-5 w-5 shrink-0" checked={ground === g} onChange={() => { setGround(g); }} />
                <label htmlFor={`reopen-${g}`}>{t(`hearingResults.reason.${g}`)}</label>
              </div>
            ))}
          </fieldset>
          <div>
            <label htmlFor="reopen-reason" className="mb-1.5 block font-medium">{t('hearingDecision.reopen.reason')}</label>
            <textarea id="reopen-reason" rows={4} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
          </div>
          <SecretField id="reopen-secret" dict={dict} value={act.secret} onChange={act.setSecret} />
        </div>
      </ConfirmDialog>
    </>
  );
}
