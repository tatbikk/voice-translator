'use client';

import { useId, useState, type SyntheticEvent } from 'react';
import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { formText } from '@/components/client/form-data';
import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/useApiForm';

type Channel = 'EMAIL' | 'PHONE';
const CHANNELS: readonly Channel[] = ['EMAIL', 'PHONE'];

type Messages = Readonly<Record<string, string>>;

const fill = (template: string, values: Readonly<Record<string, string>>) => template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
const at = (m: Messages, instant: Date) => fill(m['common.dateTime'] ?? '', { date: formatMoroccoDate(instant), time: formatMoroccoTime(instant) });

/** What the page tells the component of the account: the date and hour of each fact, already written, or null. */
export interface LitigantState {
  readonly emailVerified: string | null;
  readonly phoneVerified: string | null;
  readonly accepted: string | null;
}

/** The note a refusal for lack of a recent identity check gives: the link to it, and back to the account. */
function ReauthNotice({ m }: { m: Messages }) {
  return (
    <Notice tone="warning">
      {m['litigantSpace.reauthNeeded']} <a href={`/reauth?next=${encodeURIComponent('/account')}`}>{m['litigantSpace.reauthLink']}</a>
    </Notice>
  );
}

/** One of the two channels to verify: a button that sends the code, and the field of its six digits. */
function ChannelVerify({ channel, verifiedAt, onVerified, m, messages }: { channel: Channel; verifiedAt: string | null; onVerified: () => void; m: Messages; messages: Messages }) {
  const form = useApiForm(messages);
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const id = `verify-${channel}-${useId().replace(/:/g, '')}`;

  const send = async () => {
    const r = await form.submit('/api/v1/account/contact/verify', { channel });
    if (r.ok) setSent(true);
  };
  const confirm = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), 'code');
    const r = await form.submit('/api/v1/account/contact/verify/confirm', { channel, code });
    if (r.ok) {
      setDone(true);
      onVerified();
    }
  };

  const verified = verifiedAt !== null || done;
  return (
    <section aria-labelledby={`${id}-title`} className="border-t border-line py-4 first:border-t-0" data-channel={channel}>
      <h3 id={`${id}-title`} className="font-semibold">
        {m[`litigantSpace.channel.${channel}`]}
      </h3>
      <p className="mt-1 text-sm text-text-muted" role="status">
        {verifiedAt !== null ? fill(m['litigantSpace.verify.verified'] ?? '', { at: verifiedAt }) : done ? m['litigantSpace.verify.done'] : m['litigantSpace.verify.notVerified']}
      </p>
      {verified ? null : (
        <div className="mt-3">
          <FormError text={form.error} />
          <Button variant="secondary" disabled={form.busy} onClick={() => { void send(); }}>
            {m[`litigantSpace.verify.send.${channel}`]}
          </Button>
          {sent ? (
            <form noValidate className="mt-4" onSubmit={(event) => { void confirm(event); }}>
              <p className="mb-3 text-sm" role="status">
                {m['litigantSpace.codeSent']}
              </p>
              <Field id={`${id}-code`} label={m[`litigantSpace.verify.code.${channel}`] ?? ''} hint={m['litigantSpace.codeHint']} error={form.fields.code}>
                <TextInput id={`${id}-code`} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required describedBy={`${id}-code-hint ${id}-code-error`} />
              </Field>
              <Button type="submit" disabled={form.busy}>
                {m[`litigantSpace.verify.confirm.${channel}`]}
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </section>
  );
}

function Accept({ state, bothVerified, lines, m, messages }: { state: LitigantState; bothVerified: boolean; lines: ConfirmLines; m: Messages; messages: Messages }) {
  const form = useApiForm(messages);
  const [ticked, setTicked] = useState(false);
  const [acceptedAt, setAcceptedAt] = useState<string | null>(state.accepted);
  const [reauth, setReauth] = useState(false);
  const id = useId().replace(/:/g, '');

  const send = async (): Promise<boolean> => {
    setReauth(false);
    const r = await form.submit<{ acceptedAt: string }>('/api/v1/account/e-service', { accept: ticked });
    if (r.ok) setAcceptedAt(at(m, new Date(r.data.acceptedAt)));
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return true;
  };

  return (
    <section aria-labelledby={`accept-${id}`} className="card max-w-3xl px-5 py-5">
      <h2 id={`accept-${id}`} className="text-xl">
        {m['litigantSpace.accept.title']}
      </h2>
      <p className="mt-2 text-text-muted">{m['litigantSpace.accept.intro']}</p>
      {acceptedAt !== null ? (
        <p className="mt-4 font-semibold" role="status" data-testid="e-service-accepted">
          {fill(m['litigantSpace.accept.accepted'] ?? '', { at: acceptedAt })}
        </p>
      ) : (
        <form noValidate className="mt-4" onSubmit={(event) => { event.preventDefault(); }}>
          {reauth ? <ReauthNotice m={m} /> : null}
          <FormError text={reauth ? null : form.error} />
          <p className="max-w-3xl">{m['litigantSpace.accept.declaration']}</p>
          <p className="mt-3 max-w-3xl text-sm text-text-muted">{m['litigantSpace.accept.effects']}</p>
          <div className="mt-4 flex items-start gap-3">
            <input
              id={`declaration-${id}`}
              name="declaration"
              type="checkbox"
              className="mt-1 size-5 shrink-0"
              checked={ticked}
              onChange={(event) => { setTicked(event.target.checked); }}
            />
            <label htmlFor={`declaration-${id}`} className="font-medium text-ink-900">
              {m['litigantSpace.accept.checkbox']}
            </label>
          </div>
          {bothVerified ? null : <p className="mt-3 text-sm text-text-muted">{m['litigantSpace.accept.needVerification']}</p>}
          <div className="mt-4">
            <ActionButton label={m['litigantSpace.accept.button'] ?? ''} lines={lines} onConfirm={send} disabled={form.busy || !bothVerified} />
          </div>
        </form>
      )}
    </section>
  );
}

function ChangeContact({ lines, m, messages }: { lines: ConfirmLines; m: Messages; messages: Messages }) {
  const form = useApiForm(messages);
  const [channel, setChannel] = useState<Channel>('EMAIL');
  const [sent, setSent] = useState(false);
  const [receipt, setReceipt] = useState<{ channel: Channel; at: string } | null>(null);
  const [reauth, setReauth] = useState(false);
  const [code, setCode] = useState('');
  const id = useId().replace(/:/g, '');

  const send = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setReauth(false);
    const value = formText(new FormData(event.currentTarget), 'value');
    const r = await form.submit('/api/v1/account/contact/change', { channel, value });
    if (r.ok) setSent(true);
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
  };
  const confirm = async (): Promise<boolean> => {
    setReauth(false);
    const r = await form.submit<{ receipt: { changedAt: string } }>('/api/v1/account/contact/change/confirm', { channel, code });
    if (r.ok) setReceipt({ channel, at: at(m, new Date(r.data.receipt.changedAt)) });
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return true;
  };

  return (
    <section aria-labelledby={`change-${id}`} className="card max-w-3xl px-5 py-5">
      <h2 id={`change-${id}`} className="text-xl">
        {m['litigantSpace.change.title']}
      </h2>
      <p className="mt-2 max-w-3xl text-text-muted">{m['litigantSpace.change.intro']}</p>
      {reauth ? <ReauthNotice m={m} /> : null}
      <FormError text={reauth ? null : form.error} />
      {receipt ? (
        <p className="mt-4 font-semibold" role="status" data-testid="contact-change-receipt">
          {fill(m['litigantSpace.change.receipt'] ?? '', { channel: m[`litigantSpace.change.receipt${receipt.channel}`] ?? '', at: receipt.at })}
        </p>
      ) : sent ? (
        <form noValidate className="mt-4" onSubmit={(event) => { event.preventDefault(); }}>
          <p className="mb-3 text-sm" role="status">
            {m['litigantSpace.codeSent']}
          </p>
          <Field id={`change-code-${id}`} label={m['litigantSpace.change.code'] ?? ''} hint={m['litigantSpace.codeHint']} error={form.fields.code}>
            <TextInput id={`change-code-${id}`} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(event) => { setCode(event.target.value); }} describedBy={`change-code-${id}-hint change-code-${id}-error`} />
          </Field>
          <ActionButton label={m['litigantSpace.change.confirm'] ?? ''} lines={lines} onConfirm={confirm} disabled={form.busy} />
        </form>
      ) : (
        <form noValidate className="mt-4" onSubmit={(event) => { void send(event); }}>
          <Field id={`change-channel-${id}`} label={m['litigantSpace.change.channel'] ?? ''}>
            <SelectInput
              id={`change-channel-${id}`}
              name="channel"
              value={channel}
              onChange={(event) => { setChannel(event.target.value === 'PHONE' ? 'PHONE' : 'EMAIL'); }}
            >
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {m[`litigantSpace.channel.${c}`]}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field id={`change-value-${id}`} label={m[`litigantSpace.change.value.${channel}`] ?? ''} error={form.fields.value}>
            <TextInput
              id={`change-value-${id}`}
              name="value"
              type={channel === 'EMAIL' ? 'email' : 'tel'}
              dir="ltr"
              autoComplete="off"
              required
              maxLength={120}
            />
          </Field>
          <Button type="submit" disabled={form.busy}>
            {m['litigantSpace.change.send']}
          </Button>
        </form>
      )}
    </section>
  );
}

/**
 * The litigant's own space of the account (art. 627; Phase 3, lot 7): «التحقق من البريد الإلكتروني والهاتف»,
 * «قبول التبليغ الإلكتروني» and «تغيير العنوان أو الهاتف». The server decides each act; this only asks and tells.
 */
export function LitigantSpace({ state, lines, messages }: { state: LitigantState; lines: { accept: ConfirmLines; change: ConfirmLines }; messages: Messages }) {
  const [verified, setVerified] = useState<Record<Channel, boolean>>({ EMAIL: state.emailVerified !== null, PHONE: state.phoneVerified !== null });
  const initial: Record<Channel, string | null> = { EMAIL: state.emailVerified, PHONE: state.phoneVerified };
  const heading = useId().replace(/:/g, '');
  return (
    <div className="mt-10 grid gap-8" data-testid="litigant-space">
      <p className="max-w-3xl text-text-muted">{messages['litigantSpace.intro']}</p>
      <section aria-labelledby={`verify-${heading}`} className="card max-w-3xl px-5 py-5">
        <h2 id={`verify-${heading}`} className="text-xl">
          {messages['litigantSpace.verify.title']}
        </h2>
        <p className="mt-2 text-text-muted">{messages['litigantSpace.verify.intro']}</p>
        <div className="mt-3">
          {CHANNELS.map((channel) => (
            <ChannelVerify
              key={channel}
              channel={channel}
              verifiedAt={initial[channel]}
              onVerified={() => { setVerified((v) => ({ ...v, [channel]: true })); }}
              m={messages}
              messages={messages}
            />
          ))}
        </div>
      </section>
      <Accept state={state} bothVerified={verified.EMAIL && verified.PHONE} lines={lines.accept} m={messages} messages={messages} />
      <ChangeContact lines={lines.change} m={messages} messages={messages} />
    </div>
  );
}
