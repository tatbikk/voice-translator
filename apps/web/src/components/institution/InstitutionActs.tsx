'use client';

import { useId, useState, type SyntheticEvent } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { navigate } from '@/components/client/api';
import { formText } from '@/components/client/form-data';
import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/useApiForm';

// The acts of the space of public-law persons (art. 626; Phase 3, lot 7): allocate a file, create a unit, attach a staff
// member to a unit, record a contact and confirm its code. The core decides who sees each of them (the page asks it);
// the server decides each act again. These only send, and say what the server answered.

type Messages = Readonly<Record<string, string>>;
export interface UnitOption {
  readonly id: string;
  readonly name: string;
}

const fill = (template: string | undefined, values: Readonly<Record<string, string>>) => (template ?? '').replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
const refresh = () => { navigate(window.location.pathname + window.location.search); };

function ReauthNotice({ m }: { m: Messages }) {
  return (
    <Notice tone="warning">
      {m['litigantSpace.reauthNeeded']} <a href={`/reauth?next=${encodeURIComponent('/institution')}`}>{m['litigantSpace.reauthLink']}</a>
    </Notice>
  );
}

/** «توزيع الملف على مصلحة»: the unit chosen for one row of the unified list, or none to take the file back. */
export function AllocateFile({ caseFileId, number, unitId, units, lines, messages }: { caseFileId: string; number: string; unitId: string | null; units: readonly UnitOption[]; lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const [choice, setChoice] = useState(unitId ?? '');
  const id = useId().replace(/:/g, '');
  const send = async (): Promise<boolean> => {
    const r = await form.submit('/api/v1/organization/allocations', { caseFileId, unitId: choice === '' ? null : choice });
    if (r.ok) refresh();
    return true;
  };
  return (
    <form noValidate className="relative grid gap-2" onSubmit={(event) => { event.preventDefault(); }}>
      <FormError text={form.error} />
      <label htmlFor={`unit-${id}`} className="sr-only">
        {fill(messages['institution.allocate.unit'], { number })}
      </label>
      <SelectInput id={`unit-${id}`} name="unitId" aria-describedby={undefined} value={choice} onChange={(event) => { setChoice(event.target.value); }}>
        <option value="">{messages['institution.allocate.none']}</option>
        {units.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </SelectInput>
      <ActionButton label={fill(messages['institution.allocate.button'], { number })} lines={lines} onConfirm={send} disabled={form.busy || choice === (unitId ?? '')} variant="secondary" />
    </form>
  );
}

/** «إنشاء حساب فرعي»: a legal service or a regional directorate. */
export function CreateUnit({ lines, messages }: { lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('LEGAL_SERVICE');
  const id = useId().replace(/:/g, '');
  const send = async (): Promise<boolean> => {
    const r = await form.submit('/api/v1/organization/units', { name, kind });
    if (r.ok) refresh();
    return true;
  };
  return (
    <form noValidate className="mt-4 max-w-xl" onSubmit={(event) => { event.preventDefault(); }}>
      <FormError text={form.error} />
      <Field id={`unit-name-${id}`} label={messages['institution.units.name'] ?? ''} error={form.fields.name}>
        <TextInput id={`unit-name-${id}`} name="name" required minLength={2} maxLength={120} autoComplete="off" value={name} onChange={(event) => { setName(event.target.value); }} />
      </Field>
      <Field id={`unit-kind-${id}`} label={messages['institution.units.kind'] ?? ''} error={form.fields.kind}>
        <SelectInput id={`unit-kind-${id}`} name="kind" value={kind} onChange={(event) => { setKind(event.target.value); }}>
          <option value="LEGAL_SERVICE">{messages['institution.unit.kind.LEGAL_SERVICE']}</option>
          <option value="REGIONAL_DIRECTORATE">{messages['institution.unit.kind.REGIONAL_DIRECTORATE']}</option>
        </SelectInput>
      </Field>
      <ActionButton label={messages['institution.units.create'] ?? ''} lines={lines} onConfirm={send} disabled={form.busy || name.trim().length < 2} />
    </form>
  );
}

/** «إلحاق الموظف بمصلحة»: his unit, and whether he is the deputy for service. */
export function StaffAttachment({
  roleAssignmentId,
  fullName,
  unitId,
  serviceDeputy,
  units,
  lines,
  messages,
}: {
  roleAssignmentId: string;
  fullName: string;
  unitId: string | null;
  serviceDeputy: boolean;
  units: readonly UnitOption[];
  lines: ConfirmLines;
  messages: Messages;
}) {
  const form = useApiForm(messages);
  const [unit, setUnit] = useState(unitId ?? '');
  const [deputy, setDeputy] = useState(serviceDeputy);
  const id = useId().replace(/:/g, '');
  const send = async (): Promise<boolean> => {
    const r = await form.submit(`/api/v1/organization/staff/${roleAssignmentId}`, { unitId: unit === '' ? null : unit, serviceDeputy: deputy });
    if (r.ok) refresh();
    return true;
  };
  return (
    <form noValidate className="relative grid gap-3" onSubmit={(event) => { event.preventDefault(); }}>
      <FormError text={form.error} />
      <div>
        <label htmlFor={`staff-unit-${id}`} className="sr-only">
          {fill(messages['institution.staff.unit'], { name: fullName })}
        </label>
        <SelectInput id={`staff-unit-${id}`} name="unitId" aria-describedby={undefined} value={unit} onChange={(event) => { setUnit(event.target.value); }}>
          <option value="">{messages['institution.staff.none']}</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </SelectInput>
      </div>
      <div className="flex items-start gap-3">
        <input id={`staff-deputy-${id}`} name="serviceDeputy" type="checkbox" className="mt-1 size-5 shrink-0" checked={deputy} onChange={(event) => { setDeputy(event.target.checked); }} />
        <label htmlFor={`staff-deputy-${id}`}>{fill(messages['institution.staff.deputy'], { name: fullName })}</label>
      </div>
      <div>
        <ActionButton
          label={fill(messages['institution.staff.save'], { name: fullName })}
          lines={lines}
          onConfirm={send}
          disabled={form.busy || (unit === (unitId ?? '') && deputy === serviceDeputy)}
          variant="secondary"
        />
      </div>
    </form>
  );
}

/** «العناوين الإلكترونية وأرقام الهاتف»: the form that records one, and the field of the code of a pending one. */
export function AddContact({ lines, messages }: { lines: ConfirmLines; messages: Messages }) {
  const form = useApiForm(messages);
  const [channel, setChannel] = useState<'EMAIL' | 'PHONE'>('EMAIL');
  const [value, setValue] = useState('');
  const [reauth, setReauth] = useState(false);
  const id = useId().replace(/:/g, '');
  const send = async (): Promise<boolean> => {
    setReauth(false);
    const r = await form.submit('/api/v1/organization/contacts', { channel, value });
    if (r.ok) refresh();
    else if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return true;
  };
  return (
    <form noValidate className="mt-4 max-w-xl" onSubmit={(event) => { event.preventDefault(); }}>
      {reauth ? <ReauthNotice m={messages} /> : null}
      <FormError text={reauth ? null : form.error} />
      <Field id={`contact-channel-${id}`} label={messages['institution.contacts.channel'] ?? ''}>
        <SelectInput id={`contact-channel-${id}`} name="channel" value={channel} onChange={(event) => { setChannel(event.target.value === 'PHONE' ? 'PHONE' : 'EMAIL'); }}>
          <option value="EMAIL">{messages['litigantSpace.channel.EMAIL']}</option>
          <option value="PHONE">{messages['litigantSpace.channel.PHONE']}</option>
        </SelectInput>
      </Field>
      <Field id={`contact-value-${id}`} label={messages[`institution.contacts.value.${channel}`] ?? ''} error={form.fields.value}>
        <TextInput id={`contact-value-${id}`} name="value" dir="ltr" type={channel === 'EMAIL' ? 'email' : 'tel'} required maxLength={120} autoComplete="off" value={value} onChange={(event) => { setValue(event.target.value); }} />
      </Field>
      <ActionButton label={messages['institution.contacts.add'] ?? ''} lines={lines} onConfirm={send} disabled={form.busy || value.trim() === ''} />
    </form>
  );
}

export function ConfirmContact({ contactId, value, messages }: { contactId: string; value: string; messages: Messages }) {
  const form = useApiForm(messages);
  const id = useId().replace(/:/g, '');
  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), 'code');
    const r = await form.submit(`/api/v1/organization/contacts/${contactId}/confirm`, { code });
    if (r.ok) refresh();
  };
  return (
    <form noValidate className="mt-2" onSubmit={(event) => { void submit(event); }}>
      <FormError text={form.error} />
      <Field id={`contact-code-${id}`} label={fill(messages['institution.contacts.code'], { value })} hint={messages['litigantSpace.codeHint']} error={form.fields.code}>
        <TextInput id={`contact-code-${id}`} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required describedBy={`contact-code-${id}-hint contact-code-${id}-error`} />
      </Field>
      <Button type="submit" variant="secondary" disabled={form.busy}>
        {messages['institution.contacts.confirm']}
      </Button>
    </form>
  );
}
