'use client';

import { SECURITY_POLICY } from '@mahkama/core';
import { useId, useRef, useState } from 'react';
import { apiPost, apiPostBytes, navigate } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The window of an act whose body is a few fields (Phase 4, lot 4و): the fields are described by the page, which words them;
// nothing is chosen beforehand; the signing secret, when the act is signed, never stays in the browser. A button is shown
// only for an act the server listed, and the server checks everything again under the file's lock.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';
const SUM_PATTERN = /^(\d{1,8})(?:[.,](\d{1,2}))?$/;

export interface Choice {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  /** shown only while another field holds this value */
  readonly group?: string;
  /** said under the field while this choice is held */
  readonly note?: string;
}

interface FieldBase {
  /** the name of the value in the body */
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  /** what is said when the field is left empty */
  readonly missing: string;
  /** asked only while another field holds this value, or one of these */
  readonly showWhen?: { readonly name: string; readonly value: string | readonly string[] };
  /** left empty, the value is not sent: always, or only while another field holds one of these */
  readonly optional?: boolean | { readonly name: string; readonly value: readonly string[] };
}

export type Field = FieldBase &
  (
    | { readonly kind: 'textarea'; readonly max: number }
    | { readonly kind: 'text'; readonly max: number; /** written in Arabic, not a reference read left to right */ readonly arabic?: boolean }
    | { readonly kind: 'date'; readonly min?: string; readonly max?: string }
    | { readonly kind: 'days'; readonly min: number; readonly max: number }
    /** typed in dirhams, sent in cents */
    | { readonly kind: 'amount' }
    | { readonly kind: 'select'; readonly choices: readonly Choice[]; readonly placeholder: string; /** chooses among the choices of this field alone, never sent */ readonly local?: boolean }
    | { readonly kind: 'radio'; readonly choices: readonly Choice[]; /** the choices of the group that field holds */ readonly groupBy?: string; readonly empty?: string; readonly local?: boolean; /** the choices are 'true' and 'false', sent as a boolean */ readonly boolean?: boolean }
    | { readonly kind: 'ticks'; readonly choices: readonly Choice[]; /** the choices of the group that field holds */ readonly groupBy?: string }
    /** a PDF sent as the body of the upload, the other values and the secret in its header (never in the address) */
    | { readonly kind: 'file' }
  );

/** Dirhams as typed («1500,50») to cents, or null. */
function centsOf(text: string): number | null {
  const match = SUM_PATTERN.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents >= 1 ? cents : null;
}

/** Base64url of the UTF-8 bytes of a JSON text, without padding (the header «X-Certificate»). */
function base64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** What is said of the choice held, when the field has something to say of any: mounted empty first, so that it is announced. */
function Note({ choices, held }: { choices: readonly Choice[]; held: string | undefined }) {
  if (!choices.some((c) => c.note)) return null;
  return <p role="status" aria-live="polite" className="mt-2 text-sm">{choices.find((c) => c.value === held)?.note ?? ''}</p>;
}

export function SignedActWindow({
  caseFileId,
  code,
  label,
  lines,
  dict,
  fields = [],
  fixed = {},
  signed = true,
  intro,
  secretHint,
  target,
  testId,
}: {
  caseFileId: string;
  code: string;
  label: string;
  lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  /** errors., common. and case.act. */
  dict: Dict;
  fields?: readonly Field[];
  /** what the act is about, sent with the fields; a value null of the fields is sent as it is */
  fixed?: Readonly<Record<string, unknown>>;
  signed?: boolean;
  intro?: string;
  /** what is said of the signature, when not an order */
  secretHint?: string;
  /** tells the request of one row from another's */
  target?: string;
  testId?: string;
}) {
  const t = (key: string) => tr(dict, key);
  const id = useId().replace(/:/g, '');
  const keyName = target ? `${code}:${target}` : code;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [ticks, setTicks] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [file, setFile] = useState<File | null>(null);
  const requestKey = useRef('');

  const shown = (field: Field) => {
    if (!field.showWhen) return true;
    const { name, value } = field.showWhen;
    const held = values[name];
    return typeof value === 'string' ? held === value : held !== undefined && value.includes(held);
  };
  const set = (name: string, value: string) => { setValues((v) => ({ ...v, [name]: value })); };

  const read = (field: Field): unknown => {
    if (field.kind === 'file') return file;
    if (field.kind === 'ticks') {
      // Only what is offered now: a tick of a group left is not sent.
      const offered = new Set(choicesOf(field).map((c) => c.value));
      const picked = (ticks[field.name] ?? []).filter((v) => offered.has(v));
      return picked.length > 0 ? picked : null;
    }
    const raw = (values[field.name] ?? '').trim();
    if (raw === '') return null;
    if (field.kind === 'amount') return centsOf(raw);
    if (field.kind === 'days') {
      const days = Number(raw);
      return Number.isInteger(days) && days >= field.min && days <= field.max ? days : null;
    }
    // Nor a choice left behind by the group it was of (R4H-7).
    if (field.kind === 'radio' && !choicesOf(field).some((c) => c.value === raw)) return null;
    if (field.kind === 'radio' && field.boolean) return raw === 'true';
    return raw;
  };

  const mayBeEmpty = (field: Field) => {
    const { optional } = field;
    return typeof optional === 'object' ? optional.value.includes(values[optional.name] ?? '') : optional === true;
  };

  const act = async () => {
    let upload: File | null = null;
    const body: Record<string, unknown> = { ...fixed };
    for (const field of fields) {
      if (!shown(field)) continue;
      const value = read(field);
      if (value === null) {
        if (mayBeEmpty(field)) continue;
        setError(field.missing);
        return;
      }
      if (field.kind === 'file') upload = value as File;
      else if (!((field.kind === 'select' || field.kind === 'radio') && field.local)) body[field.name] = value;
    }
    if (signed && secret === '') {
      setError(t('case.act.secretMissing'));
      return;
    }
    setBusy(true);
    setError(null);
    const sent = signed ? { ...body, secret } : body;
    const key = { 'Idempotency-Key': requestKey.current || requestKeyFor(caseFileId, keyName) };
    const res = upload
      ? await apiPostBytes(`/api/v1/cases/${caseFileId}/uploads/${code}`, { name: upload.name }, upload, { ...key, 'X-Certificate': base64Url(JSON.stringify(sent)) })
      : await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, sent, key);
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(caseFileId, keyName);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };

  /** The choices offered now: of the group held, when the field is grouped by another. */
  function choicesOf(field: Field & { readonly kind: 'radio' | 'ticks' }): readonly Choice[] {
    const { groupBy, choices } = field;
    return groupBy ? choices.filter((c) => c.group === values[groupBy]) : choices;
  }

  const control = (field: Field) => {
    const fieldId = `${id}-${field.name}`;
    const hint = field.hint ? <p id={`${fieldId}-hint`} className="mb-2 text-sm text-text-muted">{field.hint}</p> : null;
    const described = field.hint ? { 'aria-describedby': `${fieldId}-hint` } : {};
    if (field.kind === 'ticks' || field.kind === 'radio') {
      const choices = choicesOf(field);
      return (
        <fieldset key={field.name}>
          <legend className="mb-1.5 block font-medium">{field.label}</legend>
          {hint}
          {field.kind === 'radio' && choices.length === 0 && field.empty ? <p className="text-sm text-text-muted">{field.empty}</p> : null}
          {choices.map((c) => {
            const picked = ticks[field.name] ?? [];
            return (
              <div key={c.value} className="flex min-h-11 items-center gap-2">
                <input
                  id={`${fieldId}-${c.value}`}
                  type={field.kind === 'ticks' ? 'checkbox' : 'radio'}
                  name={fieldId}
                  className="h-5 w-5 shrink-0"
                  disabled={c.disabled}
                  checked={field.kind === 'ticks' ? picked.includes(c.value) : values[field.name] === c.value}
                  onChange={(e) => {
                    if (field.kind === 'radio') set(field.name, c.value);
                    else setTicks((all) => ({ ...all, [field.name]: e.target.checked ? [...picked, c.value] : picked.filter((v) => v !== c.value) }));
                  }}
                />
                <label htmlFor={`${fieldId}-${c.value}`} className={c.disabled ? 'text-text-muted' : ''}>{c.label}</label>
              </div>
            );
          })}
          {field.kind === 'radio' ? <Note choices={choices} held={values[field.name]} /> : null}
        </fieldset>
      );
    }
    const common = {
      id: fieldId,
      className: CONTROL,
      value: values[field.name] ?? '',
      ...described,
      onChange: (e: { target: { value: string } }) => { set(field.name, e.target.value); },
    };
    return (
      <div key={field.name}>
        <label htmlFor={fieldId} className="mb-1.5 block font-medium">{field.label}</label>
        {hint}
        {field.kind === 'textarea' ? <textarea rows={4} maxLength={field.max} {...common} /> : null}
        {field.kind === 'text' ? <input type="text" {...(field.arabic ? {} : { dir: 'ltr' })} maxLength={field.max} {...common} /> : null}
        {field.kind === 'file' ? <input id={fieldId} type="file" accept=".pdf" {...described} onChange={(e) => { setFile(e.target.files?.[0] ?? null); }} /> : null}
        {field.kind === 'date' ? <input type="date" {...(field.min ? { min: field.min } : {})} {...(field.max ? { max: field.max } : {})} {...common} /> : null}
        {field.kind === 'days' ? <input type="number" min={field.min} max={field.max} dir="ltr" {...common} /> : null}
        {field.kind === 'amount' ? <input type="text" inputMode="decimal" dir="ltr" {...common} /> : null}
        {field.kind === 'select' ? (
          <>
            <select {...common}>
              <option value="">{field.placeholder}</option>
              {field.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <Note choices={field.choices} held={values[field.name]} />
          </>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Button
        variant="secondary"
        {...(testId ? { 'data-testid': testId } : {})}
        onClick={() => {
          setError(null);
          setSecret('');
          setValues({});
          setTicks({});
          setFile(null);
          requestKey.current = requestKeyFor(caseFileId, keyName);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} busy={busy} error={error} onConfirm={() => void act()} lines={{ ...lines, title: label, confirm: t('common.confirm'), cancel: t('common.cancel') }}>
        <div className="space-y-4">
          {intro ? <p className="text-sm text-text-muted">{intro}</p> : null}
          {fields.filter(shown).map(control)}
          {signed ? (
            <div>
              <label htmlFor={`${id}-secret`} className="mb-1.5 block font-medium">{t('case.act.secret')}</label>
              <p className="mb-2 text-sm text-text-muted">{secretHint ?? t('case.act.secretHint')}</p>
              <input id={`${id}-secret`} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={secret} onChange={(e) => { setSecret(e.target.value); }} />
            </div>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
}
