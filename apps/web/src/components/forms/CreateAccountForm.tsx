'use client';

import { useRef, useState } from 'react';
import { ActionButton } from '@/components/ui/ActionButton';
import { CourtOptions, type CourtOptionGroup } from '@/components/ui/CourtOptions';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { FormError } from './FormError';
import { useApiForm } from './useApiForm';
import { formText } from '@/components/client/form-data';

export interface RoleOption {
  readonly code: string;
  readonly label: string;
  readonly requiresCourt: boolean;
  readonly requiresOrganization: boolean;
  /** an existing law firm may be chosen instead of a new name (lot 4ي) */
  readonly choosesFirm: boolean;
  /** third line of the confirmation window for this role */
  readonly basis: string;
}

export function CreateAccountForm({
  labels,
  roles,
  courts,
  firms,
  messages,
  confirm,
}: {
  labels: {
    fullName: string;
    email: string;
    phone: string;
    role: string;
    court: string;
    courtNone: string;
    organization: string;
    firm: string;
    firmNew: string;
    nationalIdNumber: string;
    nationalIdNumberHint: string;
    requestReference: string;
    requestReferenceHint: string;
    submit: string;
    created: string;
    roleAdded: string;
    reauthNeeded: string;
    reauthLink: string;
  };
  roles: readonly RoleOption[];
  /** the courts by category (decision 134) */
  courts: readonly CourtOptionGroup[];
  /** the law firms recorded */
  firms: readonly { readonly id: string; readonly name: string }[];
  messages: Record<string, string>;
  /** templates of the confirmation window; {role} is replaced by the chosen role */
  confirm: Omit<ConfirmLines, 'basis'> & { effectTemplate: string };
}) {
  const form = useApiForm(messages);
  const formRef = useRef<HTMLFormElement>(null);
  const [roleCode, setRoleCode] = useState(roles[0]?.code ?? '');
  const [result, setResult] = useState<'created' | 'added' | 'reauth' | null>(null);
  const role = roles.find((r) => r.code === roleCode) ?? roles[0];
  const [firmId, setFirmId] = useState('');
  const existing = role?.choosesFirm ? firmId : '';

  const lines: ConfirmLines = {
    ...confirm,
    effect: confirm.effectTemplate.replace('{role}', role?.label ?? ''),
    basis: role?.basis ?? '',
  };

  const send = async (): Promise<boolean> => {
    const el = formRef.current;
    if (!el) return true;
    const data = new FormData(el);
    const body: Record<string, string> = {
      fullName: formText(data, 'fullName'),
      email: formText(data, 'email'),
      phone: formText(data, 'phone'),
      role: roleCode,
      requestReference: formText(data, 'requestReference'),
    };
    const courtId = formText(data, 'courtId');
    if (courtId) body.courtId = courtId;
    // One or the other, never both.
    const organizationName = formText(data, 'organizationName');
    if (existing) body.organizationId = existing;
    else if (organizationName) body.organizationName = organizationName;
    const nationalIdNumber = formText(data, 'nationalIdNumber');
    if (roleCode === 'LITIGANT' && nationalIdNumber) body.nationalIdNumber = nationalIdNumber;
    const r = await form.submit<{ activationSent: boolean }>('/api/v1/admin/accounts', body);
    if (r.ok) {
      setResult(r.data.activationSent ? 'created' : 'added');
      el.reset();
      setFirmId('');
    } else if (r.error.code === 'REAUTH_REQUIRED') {
      setResult('reauth');
    }
    return true;
  };

  return (
    <form ref={formRef} noValidate onSubmit={(event) => { event.preventDefault(); }}>
      {result === 'created' ? <Notice tone="success" live>{labels.created}</Notice> : null}
      {result === 'added' ? <Notice tone="success" live>{labels.roleAdded}</Notice> : null}
      {result === 'reauth' ? (
        <Notice tone="warning">
          {labels.reauthNeeded} <a href="/reauth?next=/admin/accounts/new">{labels.reauthLink}</a>
        </Notice>
      ) : null}
      <div className="mt-5">
        <FormError text={result === 'reauth' ? null : form.error} />
      </div>
      <Field id="fullName" label={labels.fullName} error={form.fields.fullName}>
        <TextInput id="fullName" autoComplete="off" required maxLength={120} />
      </Field>
      <Field id="email" label={labels.email} error={form.fields.email}>
        <TextInput id="email" type="email" dir="ltr" autoComplete="off" required maxLength={254} />
      </Field>
      <Field id="phone" label={labels.phone} error={form.fields.phone}>
        <TextInput id="phone" type="tel" dir="ltr" autoComplete="off" required maxLength={32} />
      </Field>
      <Field id="role" label={labels.role} error={form.fields.role}>
        <SelectInput id="role" value={roleCode} onChange={(event) => { setRoleCode(event.target.value); }}>
          {roles.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </SelectInput>
      </Field>
      {role?.requiresCourt ? (
        <Field id="courtId" label={labels.court} error={form.fields.courtId}>
          <SelectInput id="courtId" defaultValue="">
            <option value="">{labels.courtNone}</option>
            <CourtOptions groups={courts} />
          </SelectInput>
        </Field>
      ) : null}
      {role?.choosesFirm && firms.length > 0 ? (
        <Field id="organizationId" label={labels.firm} error={form.fields.organizationId}>
          <SelectInput id="organizationId" value={firmId} onChange={(event) => { setFirmId(event.target.value); }}>
            <option value="">{labels.firmNew}</option>
            {firms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </SelectInput>
        </Field>
      ) : null}
      {role?.requiresOrganization && !existing ? (
        <Field id="organizationName" label={labels.organization} error={form.fields.organizationName}>
          <TextInput id="organizationName" autoComplete="off" maxLength={120} />
        </Field>
      ) : null}
      {/* A litigant files for himself bound by the national identity number of his account (decision 120). */}
      {roleCode === 'LITIGANT' ? (
        <Field id="nationalIdNumber" label={labels.nationalIdNumber} hint={labels.nationalIdNumberHint} error={form.fields.nationalIdNumber}>
          <TextInput id="nationalIdNumber" dir="ltr" autoComplete="off" required maxLength={20} describedBy="nationalIdNumber-hint nationalIdNumber-error" />
        </Field>
      ) : null}
      <Field id="requestReference" label={labels.requestReference} hint={labels.requestReferenceHint} error={form.fields.requestReference}>
        <TextInput id="requestReference" autoComplete="off" required minLength={8} maxLength={64} describedBy="requestReference-hint requestReference-error" />
      </Field>
      <ActionButton label={labels.submit} lines={lines} onConfirm={send} disabled={form.busy} />
      {result === 'created' || result === 'added' ? (
        <p className="mt-6">
          <a href="/admin/accounts">
            {messages['screens.admin-accounts'] ?? ''}
          </a>
        </p>
      ) : null}
    </form>
  );
}
