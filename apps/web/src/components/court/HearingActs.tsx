'use client';

import { useState } from 'react';
import { SECURITY_POLICY, type HearingMode } from '@mahkama/core';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The acts of the president of a hearing (lots 5أ and 5ب): «تثبيت تشكيلة الهيئة», «نمط انعقاد الجلسة», «عقد الجلسة» and «رفع
// الجلسة», each shown only when the server gave what it offers. The server asks the core again on the hearing as it stands then.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const REASON_MAX = 2000;
const MEMBER_LABELS = ['hearingDay.composition.first', 'hearingDay.composition.second'] as const;

type Lines = Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
interface Person {
  readonly userId: string;
  readonly fullName: string;
}

export function CompositionButton({
  hearingId,
  lines,
  dict,
  judges,
  clerks,
  members,
  current,
}: {
  hearingId: string;
  lines: Lines;
  dict: Dict;
  judges: readonly Person[];
  clerks: readonly Person[];
  /** how many judges sit beside the president */
  members: number;
  /** the composition now, to start from and to say which version the window showed */
  current: { readonly version: number; readonly memberUserIds: readonly string[]; readonly clerkUserId: string } | null;
}) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [clerk, setClerk] = useState('');
  const [reason, setReason] = useState('');
  const labels = MEMBER_LABELS.slice(0, members);

  const reset = () => {
    setError(null);
    setPicked(current?.memberUserIds ?? []);
    setClerk(current?.clerkUserId ?? '');
    setReason('');
  };

  const act = async () => {
    const chosen = labels.map((_, i) => picked[i] ?? '');
    const missing =
      chosen.includes('') || new Set(chosen).size !== chosen.length
        ? 'hearingDay.composition.missingMember'
        : clerk === ''
          ? 'hearingDay.composition.missingClerk'
          : current && reason.trim() === ''
            ? 'hearingDay.composition.missingReason'
            : null;
    if (missing) {
      setError(t(missing));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/court/hearings/${hearingId}/composition`, {
      expectedVersion: current?.version ?? 0,
      memberUserIds: chosen,
      clerkUserId: clerk,
      ...(current ? { reason: reason.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        {t('hearingDay.composition.button')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        busy={busy}
        error={error}
        onConfirm={() => void act()}
        lines={{ ...lines, title: t('hearingDay.composition.button'), confirm: t('common.confirm'), cancel: t('common.cancel') }}
      >
        <div className="space-y-4">
          {labels.map((key, i) => (
            <div key={key}>
              <label htmlFor={`composition-member-${String(i)}`} className="mb-1.5 block font-medium">
                {t(key)}
              </label>
              <select
                id={`composition-member-${String(i)}`}
                className={CONTROL}
                value={picked[i] ?? ''}
                onChange={(e) => {
                  const value = e.target.value;
                  setPicked((list) => labels.map((_, j) => (j === i ? value : (list[j] ?? ''))));
                }}
              >
                <option value="">{t('hearingDay.composition.choose')}</option>
                {judges.map((j) => (
                  <option key={j.userId} value={j.userId}>
                    {j.fullName}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div>
            <label htmlFor="composition-clerk" className="mb-1.5 block font-medium">
              {t('hearingDay.composition.clerk')}
            </label>
            <select id="composition-clerk" className={CONTROL} value={clerk} onChange={(e) => { setClerk(e.target.value); }}>
              <option value="">{t('hearingDay.composition.choose')}</option>
              {clerks.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.fullName}
                </option>
              ))}
            </select>
          </div>
          {current ? (
            <div>
              <label htmlFor="composition-reason" className="mb-1.5 block font-medium">
                {t('hearingDay.composition.reasonField')}
              </label>
              <textarea id="composition-reason" rows={3} maxLength={REASON_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
            </div>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
}

export function ModeButton({
  hearingId,
  lines,
  dict,
  modes,
  current,
}: {
  hearingId: string;
  lines: Lines;
  dict: Dict;
  modes: readonly { readonly value: HearingMode; readonly label: string }[];
  current: HearingMode;
}) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<HearingMode>(current);

  const act = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/court/hearings/${hearingId}/mode`, { mode });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setMode(current);
          setOpen(true);
        }}
      >
        {t('hearingDay.mode.button')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        busy={busy}
        error={error}
        onConfirm={() => void act()}
        lines={{ ...lines, title: t('hearingDay.mode.button'), confirm: t('common.confirm'), cancel: t('common.cancel') }}
      >
        <div className="space-y-3">
          <fieldset>
            <legend className="mb-1.5 block font-medium">{t('hearingDay.mode.choose')}</legend>
            {modes.map((m) => (
              <div key={m.value} className="flex min-h-11 items-center gap-2">
                <input id={`mode-${m.value}`} type="radio" name="hearing-mode" className="h-5 w-5" checked={mode === m.value} onChange={() => { setMode(m.value); }} />
                <label htmlFor={`mode-${m.value}`}>{m.label}</label>
              </div>
            ))}
          </fieldset>
          <p className="text-sm text-text-muted">{t('hearingDay.mode.consent')}</p>
        </div>
      </ConfirmDialog>
    </>
  );
}

export function SessionButton({ hearingId, act, label, lines, dict }: { hearingId: string; act: 'open' | 'raise'; label: string; lines: Lines; dict: Dict }) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/court/hearings/${hearingId}/${act}`, {});
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void run()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }} />
    </>
  );
}

/** «توقيع سجل الجلسة» (lot 5ج), with the signing secret, which never stays in the browser. */
export function RegisterSignButton({ hearingId, sha256, label, lines, dict }: { hearingId: string; /** of the text shown */ sha256: string; label: string; lines: Lines; dict: Dict }) {
  const t = (key: string) => tr(dict, key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/court/hearings/${hearingId}/register`, { sha256, secret });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setOpen(false);
    navigate(window.location.pathname);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setSecret('');
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void run()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div>
          <label htmlFor="register-secret" className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
          <p className="mb-2 text-sm text-text-muted">{t('case.act.secretHint.text')}</p>
          <input id="register-secret" type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
        </div>
      </ConfirmDialog>
    </>
  );
}
