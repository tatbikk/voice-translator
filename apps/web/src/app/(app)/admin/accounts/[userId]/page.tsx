import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import {
  ACTIONS,
  BAR_STANDINGS,
  LAW_FIRM_KINDS,
  LIFECYCLE_REASONS,
  authorize,
  resolveLegalBasis,
  roleLabelKey,
  type AuthorizationContext,
  type Resource,
  type UserSubject,
} from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator, type Translator } from '@/i18n/translate';
import { AccountLifecycleAction, type Option } from '@/components/forms/AccountLifecycleAction';
import { LawyerFirmAction } from '@/components/forms/LawyerFirmAction';
import { lawFirms } from '@/server/office/service';
import { PageHeader } from '@/components/ui/PageHeader';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { accountDetail, type AccountDetail } from '@/server/accounts/lifecycle';
import { clock } from '@/server/clock';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.admin-accounts-:userId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The confirmation window of an act, its third line the act's legal basis on this resource. */
type LifecycleCode = 'admin.accounts.disable' | 'admin.accounts.enable' | 'admin.roles.revoke' | 'admin.lawyers.standing' | 'admin.lawyers.firm';

function linesOf(t: Translator, code: LifecycleCode, resource: Resource) {
  const rule = ACTIONS[code];
  return {
    title: t('actions.confirm.title'),
    effectLabel: t('actions.confirm.effect'),
    effect: t(rule.effectKey),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(rule.notifiedKey),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule, resource)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
}

const options = (t: Translator, prefix: string, codes: readonly string[]): Option[] => codes.map((code) => ({ code, label: t(`${prefix}.${code}`) }));

// «الحساب» (system administrator; Phase 3, شطر 5ب, decision 130): the account, its capacities and the lawyer's
// standing, with the acts the core allows on each — «تعطيل الحساب» or «إعادة تفعيل الحساب», «سحب الصفة»,
// «تغيير وضعية المحامي», «إلحاق المحامي بمكتب أو شركة» — and of the files, counts alone (study: «يرى الأعداد والأحداث التقنية»).
export default async function AccountPage({ params }: { params: Promise<{ userId: string }> }) {
  const context = await requirePage('admin.account', 'admin.accounts.list');
  const { userId } = await params;
  const account = UUID.test(userId) ? await accountDetail(userId) : null;
  if (!account) notFound();
  const t = translator(context.locale);
  const subject: UserSubject = context.subject;
  const auth: AuthorizationContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() };
  const messages = dictionary(context.locale, ['errors.']);
  const accountResource: Resource = {
    kind: 'account',
    userId: account.id,
    isDemo: account.isDemo,
    activated: account.activated,
    disabled: account.disabled,
    role: account.roles.find((r) => !r.revoked)?.role ?? null,
    lifecycleDemo: account.lifecycleDemo,
  };
  const allowed = (code: LifecycleCode, resource: Resource) => authorize(subject, code, resource, auth).allowed;
  const self = `/admin/accounts/${account.id}`;
  const firms = account.roles.some((r) => !r.revoked) ? await lawFirms() : [];
  const labels = {
    reason: t('admin.account.reason'),
    standing: t('admin.account.newStanding'),
    requestReference: t('admin.accounts.requestReference'),
    requestReferenceHint: t('admin.account.requestReferenceHint'),
    reauthNeeded: t('admin.account.reauthNeeded'),
    reauthLink: t('admin.form.reauthLink'),
    reauthNext: self,
  };
  return (
    <Frame context={context}>
      <PageHeader title={account.fullName} kicker={t('screens.admin-accounts-:userId')} intro={t('admin.account.intro')} />
      <section aria-labelledby="account-status" className="card mb-6 max-w-3xl px-5 py-5">
        <h2 id="account-status" className="text-lg font-semibold">{t('admin.account.status')}</h2>
        <p className="mt-2">
          <bdi dir="ltr">{account.email}</bdi>
          {account.isDemo ? <span className="ms-2 text-sm text-text-muted">{t('admin.accounts.demo')}</span> : null}
        </p>
        <p className="mt-2" data-testid="account-state">{stateText(t, account)}</p>
        <p className="mt-2 text-sm text-text-muted">{t('admin.account.files', { rapporteur: account.rapporteurFiles, represented: account.representedFiles })}</p>
        {allowed('admin.accounts.disable', accountResource) ? (
          <AccountLifecycleAction
            path={`/api/v1/admin/accounts/${account.id}/disable`}
            label={t(ACTIONS['admin.accounts.disable'].labelKey)}
            lines={linesOf(t, 'admin.accounts.disable', accountResource)}
            reasons={options(t, 'admin.reasons', LIFECYCLE_REASONS.disable)}
            labels={labels}
            messages={messages}
          />
        ) : null}
        {allowed('admin.accounts.enable', accountResource) ? (
          <AccountLifecycleAction
            path={`/api/v1/admin/accounts/${account.id}/enable`}
            label={t(ACTIONS['admin.accounts.enable'].labelKey)}
            lines={linesOf(t, 'admin.accounts.enable', accountResource)}
            reasons={options(t, 'admin.reasons', LIFECYCLE_REASONS.enable)}
            labels={labels}
            messages={messages}
          />
        ) : null}
      </section>
      <section aria-labelledby="account-roles" className="max-w-3xl">
        <h2 id="account-roles" className="mb-3 text-lg font-semibold">{t('admin.accounts.columns.roles')}</h2>
        <ul className="grid gap-4">
          {account.roles.map((r) => {
            const resource: Resource = { kind: 'role-assignment', roleAssignmentId: r.id, userId: account.id, role: r.role, revoked: r.revoked, barStanding: r.barStanding, isDemo: account.isDemo, lifecycleDemo: account.lifecycleDemo };
            const name = r.courtName ? t('admin.accounts.roleWithCourt', { role: t(roleLabelKey(r.role, r.courtDegree)), court: r.courtName }) : t(roleLabelKey(r.role, r.courtDegree));
            const canStanding = allowed('admin.lawyers.standing', resource);
            const canFirm = allowed('admin.lawyers.firm', resource);
            return (
              <li key={r.id} className="card px-5 py-4" aria-label={name}>
                <p className="font-semibold">{name}</p>
                <p className="mt-1 text-sm">
                  {r.revoked
                    ? t('admin.account.roleRevoked', { reason: r.revokedReason ? t(`admin.reasons.${r.revokedReason}`) : '' })
                    : t('admin.account.roleHeld')}
                </p>
                {canStanding || r.barStanding !== 'PRACTISING' ? (
                  <p className="mt-1 text-sm">{t('admin.account.standing', { standing: t(`admin.standings.${r.barStanding}`) })}</p>
                ) : null}
                {canFirm || r.firmName ? (
                  <p className="mt-1 text-sm" data-testid="account-firm">
                    {r.firmName ? t('admin.account.firm.current', { name: r.firmName }) : t('admin.account.firm.none')}
                    {r.firmManager ? ` — ${t('admin.account.firm.manager')}` : ''}
                  </p>
                ) : null}
                {canFirm ? (
                  <LawyerFirmAction
                    path={`/api/v1/admin/roles/${r.id}/firm`}
                    label={t(ACTIONS['admin.lawyers.firm'].labelKey)}
                    lines={linesOf(t, 'admin.lawyers.firm', resource)}
                    firms={firms}
                    kinds={options(t, 'office.firmKinds', LAW_FIRM_KINDS)}
                    current={{ firmId: r.firmId, manager: r.firmManager }}
                    labels={{
                      ...labels,
                      choose: t('admin.account.firm.choose'),
                      none: t('admin.account.firm.none'),
                      newFirm: t('admin.account.firm.new'),
                      name: t('admin.account.firm.name'),
                      kind: t('admin.account.firm.kind'),
                      manager: t('admin.account.firm.manager'),
                    }}
                    messages={messages}
                  />
                ) : null}
                {canStanding ? (
                  <AccountLifecycleAction
                    path={`/api/v1/admin/roles/${r.id}/standing`}
                    label={t(ACTIONS['admin.lawyers.standing'].labelKey)}
                    lines={linesOf(t, 'admin.lawyers.standing', resource)}
                    reasons={options(t, 'admin.reasons', LIFECYCLE_REASONS.standing)}
                    standings={options(t, 'admin.standings', BAR_STANDINGS.filter((s) => s !== r.barStanding))}
                    labels={labels}
                    messages={messages}
                  />
                ) : null}
                {allowed('admin.roles.revoke', resource) ? (
                  <AccountLifecycleAction
                    path={`/api/v1/admin/roles/${r.id}/revoke`}
                    label={t(ACTIONS['admin.roles.revoke'].labelKey)}
                    lines={linesOf(t, 'admin.roles.revoke', resource)}
                    reasons={options(t, 'admin.reasons', LIFECYCLE_REASONS.revoke)}
                    labels={labels}
                    messages={messages}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      <p className="mt-8">
        <a href="/admin/accounts">{t('screens.admin-accounts')}</a>
      </p>
    </Frame>
  );
}

function stateText(t: Translator, account: AccountDetail): string {
  if (account.disabled) return t('admin.account.disabled', { reason: account.disabledReason ? t(`admin.reasons.${account.disabledReason}`) : '' });
  return account.activated ? t('admin.accounts.status.active') : t('admin.accounts.status.pending');
}
