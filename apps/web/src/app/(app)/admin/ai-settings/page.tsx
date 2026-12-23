import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ACTIONS, SECURITY_POLICY, formatMoroccoDate, formatMoroccoTime, resolveLegalBasis } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator, type Translator } from '@/i18n/translate';
import { ActivateForm, AssignmentForm, DeactivateAct, TrialRun, type TrialLabels } from '@/components/ai/FunctionForms';
import { AddKeyForm, KeyActs, UserCapForm, type KeyLabels } from '@/components/ai/KeyForms';
import { MeasureStart } from '@/components/ai/MeasurementActs';
import { MeasurementSummary } from '@/components/ai/MeasurementSummary';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';
import { TRIAL_DOCUMENT } from '@/server/ai/settings';
import { aiSettingsView, type AiCount, type AiFunctionView } from '@/server/ai/view';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.admin-ai-settings');

type AiActCode = Extract<Parameters<typeof resolveLegalBasis>[0]['code'], `admin.ai.${string}`>;

/** The confirmation window of an act of the settings: its effect, who is told, and its article. */
function linesOf(t: Translator, code: AiActCode) {
  const rule = ACTIONS[code];
  return {
    title: t(rule.labelKey),
    effectLabel: t('actions.confirm.effect'),
    effect: t(rule.effectKey),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(rule.notifiedKey),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
}

// «إعدادات الذكاء الاصطناعي» (system administrator; Phase 8, lot 8أ; art. 624; decision 302): the providers' keys, the models
// of each function with its trial, and the activation of the functions in the courts. Every change, test and trial asks for a
// fresh identity check. A key is never shown beyond its last four characters; written for a phone first.
export default async function AiSettingsPage() {
  const context = await requirePage('admin.ai-settings', 'admin.ai.view');
  const t = translator(context.locale);
  const view = await aiSettingsView();
  const messages = dictionary(context.locale, ['errors.', 'ai.result.', 'ai.provider.']);
  const reauth = { reauthNeeded: t('admin.account.reauthNeeded'), reauthLink: t('admin.form.reauthLink') };
  const action = (code: AiActCode) => t(ACTIONS[code].labelKey);

  const providerName = (code: string) => t(`ai.provider.${code}`);
  const functionName = (code: string) => t(`ai.function.${code}`);
  const usable = view.providers.filter((p) => p.usable).map((p) => ({ code: p.code, name: providerName(p.code) }));
  const assignable = view.functions.filter((f) => f.assignable);
  const later = view.functions.filter((f) => !f.assignable);
  // The functions not built yet and active nowhere are said once, together.
  const unbuilt = view.functions.filter((f) => f.activationRefusal === 'AI_FUNCTION_NOT_READY' && f.courts.length === 0);
  const activation = view.functions.filter((f) => !unbuilt.includes(f));

  const keyLabels: KeyLabels = {
    ...reauth,
    newKey: t('admin.ai.keys.newKey'),
    dailyCap: t('admin.ai.keys.dailyCap'),
    disable: t('admin.ai.keys.disable'),
    manage: t('admin.ai.keys.manage'),
    models: t('admin.ai.keys.models'),
    noModels: t('admin.ai.keys.noModels'),
  };
  const trialLabels: TrialLabels = {
    ...reauth,
    suggestion: t('ai.suggestionLabel'),
    document: t('admin.ai.trial.document'),
    output: t('admin.ai.trial.output'),
    parties: t('admin.ai.trial.parties'),
    amount: t('admin.ai.trial.amount'),
    noAmount: t('admin.ai.trial.noAmount'),
    summary: t('admin.ai.trial.summary'),
    paragraph: t('admin.ai.trial.paragraph'),
    meta: t('admin.ai.trial.meta'),
  };
  const dateTime = (d: Date) => t('common.dateTime', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.admin-ai-settings')} intro={t('admin.ai.intro')} />

      <section aria-labelledby="ai-keys" className="mb-10 max-w-3xl">
        <h2 id="ai-keys" className="mb-4 text-xl font-semibold">
          {t('admin.ai.keys.title')}
        </h2>
        <div className="card mb-5 px-5 py-5">
          <h3 className="text-lg font-semibold">{t('admin.ai.keys.add')}</h3>
          {usable.length === 0 ? (
            <p className="mt-3">{t('admin.ai.keys.noProvider')}</p>
          ) : (
            <AddKeyForm
              providers={usable}
              action={action('admin.ai.key.add')}
              lines={linesOf(t, 'admin.ai.key.add')}
              labels={{
                ...reauth,
                provider: t('admin.ai.keys.provider'),
                label: t('admin.ai.keys.label'),
                labelHint: t('admin.ai.keys.labelHint'),
                key: t('admin.ai.keys.key'),
                keyHint: t('admin.ai.keys.keyHint'),
                dailyCap: t('admin.ai.keys.dailyCap'),
              }}
              messages={messages}
            />
          )}
        </div>
        {view.keys.length === 0 ? (
          <EmptyState text={t('admin.ai.keys.empty')} />
        ) : (
          <ul className="mb-5 grid gap-4">
            {view.keys.map((key) => (
              <li key={key.id} className="card px-5 py-4" data-testid="ai-key">
                <h3 className="text-lg font-semibold">
                  <bdi>{key.label}</bdi>
                </h3>
                <p className="text-text-muted">{providerName(key.provider)}</p>
                {key.last4 !== null ? <p>{t('admin.ai.keys.endsWith', { last4: key.last4 })}</p> : <p>{t('ai.result.KEY_MISSING')}</p>}
                <p>{t('admin.ai.keys.used', { used: key.used, cap: key.dailyCap })}</p>
                <p className={key.disabled ? 'font-semibold text-elapsed' : 'font-semibold'}>{t(key.disabled ? 'admin.ai.keys.state.disabled' : 'admin.ai.keys.state.active')}</p>
                <p className="text-sm text-text-muted">
                  {key.lastTestAt && key.lastTestResult
                    ? t('admin.ai.keys.lastTest', { when: dateTime(key.lastTestAt), result: t(`ai.result.${key.lastTestResult}`) })
                    : t('admin.ai.keys.neverTested')}
                </p>
                <KeyActs
                  keyId={key.id}
                  dailyCap={key.dailyCap}
                  disabled={key.disabled}
                  lines={{
                    test: linesOf(t, 'admin.ai.key.test'),
                    replace: linesOf(t, 'admin.ai.key.replace'),
                    settings: linesOf(t, 'admin.ai.key.settings'),
                    delete: linesOf(t, 'admin.ai.key.delete'),
                  }}
                  actions={{
                    test: action('admin.ai.key.test'),
                    replace: action('admin.ai.key.replace'),
                    settings: action('admin.ai.key.settings'),
                    delete: action('admin.ai.key.delete'),
                  }}
                  labels={keyLabels}
                  messages={messages}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="card px-5 py-5">
          <h3 className="text-lg font-semibold">{t('admin.ai.userCap.title')}</h3>
          <UserCapForm
            cap={view.userDailyCap}
            label={t('admin.ai.userCap.label')}
            action={action('admin.ai.user-cap.set')}
            lines={linesOf(t, 'admin.ai.user-cap.set')}
            labels={reauth}
            messages={messages}
          />
        </div>
      </section>

      <section aria-labelledby="ai-assign" className="mb-10">
        <h2 id="ai-assign" className="mb-2 text-xl font-semibold">
          {t('admin.ai.assign.title')}
        </h2>
        <p className="mb-4 max-w-3xl text-text-muted">{t('admin.ai.assign.intro')}</p>
        <div className="card mb-5 max-w-3xl px-5 py-5">
          {view.keys.length === 0 ? (
            <p>{t('admin.ai.assign.noKeys')}</p>
          ) : (
            <AssignmentForm
              functions={assignable.map((f) => ({ code: f.code, name: functionName(f.code) }))}
              textFunctions={assignable.filter((f) => f.capability === 'TEXT').map((f) => f.code)}
              keys={view.keys.map((k) => ({ id: k.id, name: `${k.label} (${providerName(k.provider)})` }))}
              action={action('admin.ai.assignment.set')}
              lines={linesOf(t, 'admin.ai.assignment.set')}
              labels={{
                ...reauth,
                function: t('admin.ai.assign.function'),
                allText: t('admin.ai.assign.allText'),
                none: t('admin.ai.assign.none'),
                ranks: Array.from({ length: SECURITY_POLICY.ai.maxChain }, (_, i) => {
                  const rank = t(`admin.ai.assign.rank.${String(i)}`);
                  return { key: t('admin.ai.assign.key', { rank }), model: t('admin.ai.assign.model', { rank }) };
                }),
              }}
              messages={messages}
            />
          )}
        </div>
        <h3 className="mb-2 text-lg font-semibold">{t('admin.ai.assign.functions')}</h3>
        <p className="mb-4 max-w-3xl text-text-muted">{t('admin.ai.trial.note')}</p>
        <ul className="grid gap-3">
          {assignable.map((f) => (
            <li key={f.code} className="card px-5 py-4" data-testid={`ai-function-${f.code}`}>
              <h4 className="font-semibold">{functionName(f.code)}</h4>
              <p className="text-sm text-text-muted">{t(`ai.capability.${f.capability}`)}</p>
              {f.chain.length === 0 ? (
                <p className="mt-1">{t('ai.functionDisabled')}</p>
              ) : (
                <>
                  <ol className="mt-2 list-decimal ps-6">
                    {f.chain.map((entry, i) => (
                      <li key={i}>
                        <bdi>{entry.label}</bdi> ({providerName(entry.provider)}){' '}
                        <bdi dir="ltr" className="break-all font-mono text-sm">
                          {entry.model}
                        </bdi>
                      </li>
                    ))}
                  </ol>
                  <TrialRun
                    code={f.code}
                    document={TRIAL_DOCUMENT}
                    action={action('admin.ai.trial.run')}
                    lines={linesOf(t, 'admin.ai.trial.run')}
                    labels={trialLabels}
                    messages={messages}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
        {later.length > 0 ? (
          <div className="card mt-4 px-5 py-4">
            <h4 className="font-semibold">{t('admin.ai.assign.later')}</h4>
            <ul className="mt-2 list-disc ps-6">
              {later.map((f) => (
                <li key={f.code}>
                  {functionName(f.code)}: {t(`ai.capability.${f.capability}`)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="ai-activation" className="max-w-3xl">
        <h2 id="ai-activation" className="mb-4 text-xl font-semibold">
          {t('admin.ai.activation.title')}
        </h2>
        {unbuilt.length > 0 ? <p className="card mb-4 px-5 py-4">{t('admin.ai.activation.notBuilt', { count: unbuilt.length })}</p> : null}
        <ul className="grid gap-3">
          {activation.map((f) => (
            <li key={f.code} className="card px-5 py-4" data-testid={`ai-activation-${f.code}`}>
              <h3 className="font-semibold">{functionName(f.code)}</h3>
              {f.courts.length === 0 ? <p>{t('admin.ai.activation.nowhere')}</p> : null}
              {f.courts.map((c) => (
                <div key={c.courtId} className="mt-2">
                  <p>{t('admin.ai.activation.activeIn', { court: c.name, date: dateTime(c.enabledAt) })}</p>
                  <DeactivateAct
                    code={f.code}
                    courtId={c.courtId}
                    action={action('admin.ai.function.deactivate')}
                    lines={linesOf(t, 'admin.ai.function.deactivate')}
                    labels={reauth}
                    messages={messages}
                  />
                </div>
              ))}
              {f.measurable ? (
                <Measurement t={t} fn={f}>
                  {(rank) => (
                    <MeasureStart
                      code={f.code}
                      rank={rank}
                      action={action('admin.ai.measurement.run')}
                      lines={linesOf(t, 'admin.ai.measurement.run')}
                      labels={reauth}
                      messages={messages}
                    />
                  )}
                </Measurement>
              ) : null}
              {f.activationRefusal !== null ? (
                <p className="mt-2 text-text-muted">{t(`errors.${f.activationRefusal}`)}</p>
              ) : (
                <ActivateForm
                  code={f.code}
                  courts={view.courts}
                  courtLabel={t('admin.ai.activation.court')}
                  action={action('admin.ai.function.activate')}
                  lines={linesOf(t, 'admin.ai.function.activate')}
                  labels={reauth}
                  messages={messages}
                />
              )}
            </li>
          ))}
        </ul>
      </section>

      <Counts t={t} counts={view.counts} />
    </Frame>
  );
}

/** The measurement of a function, before the form that activates it (lot 8ب, decision 303). */
function Measurement({ t, fn, children }: { t: Translator; fn: AiFunctionView; children: (rank: number) => ReactNode }) {
  const { state, reports } = fn.measurement;
  return (
    <section className="mt-3 border-t border-line pt-3" data-testid={`ai-measure-${fn.code}`}>
      <h4 className="font-semibold">{t('admin.ai.measure.title')}</h4>
      <p>
        <span className={state === 'STALE' ? 'inline-block rounded border border-approaching bg-approaching-bg px-2 py-0.5 font-semibold' : 'font-semibold'}>
          {t(`admin.ai.measure.state.${state}`)}
        </span>
      </p>
      {state === 'STALE' ? <p className="text-sm">{t('admin.ai.measure.staleNote')}</p> : null}
      <p className="mt-1 text-sm text-text-muted">{t('admin.ai.measure.caution')}</p>
      {fn.chain.length === 0 ? <p className="mt-2">{t('admin.ai.measure.noModel')}</p> : null}
      <ul className="mt-2 space-y-3">
        {fn.chain.map((entry, rank) => (
          <li key={rank} data-testid={`measure-rank-${String(rank)}`}>
            <p>
              <bdi>{entry.label}</bdi>{' '}
              <bdi dir="ltr" className="break-all font-mono text-sm">
                {entry.model}
              </bdi>
            </p>
            {children(rank)}
          </li>
        ))}
      </ul>
      <h5 className="mt-3 font-semibold">{t('admin.ai.measure.reports')}</h5>
      {reports.length === 0 ? <p className="text-text-muted">{t('admin.ai.measure.noReports')}</p> : null}
      <ul className="mt-1 space-y-3">
        {reports.map((report) => (
          <li key={report.id} className="rounded-md border border-line px-3 py-2" data-testid="measure-report">
            <MeasurementSummary t={t} report={report} />
            <p className="mt-2">
              <a href={`/admin/ai-measurements/${report.id}`}>{t('admin.ai.measure.open')}</a>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const COUNT_COLUMNS = ['function', 'model', 'court', 'open', 'accepted', 'edited', 'rejected'] as const;

function Counts({ t, counts }: { t: Translator; counts: readonly AiCount[] }) {
  return (
    <section aria-labelledby="ai-counts" className="mt-10">
      <h2 id="ai-counts" className="mb-4 text-xl font-semibold">
        {t('admin.ai.counts.title')}
      </h2>
      {counts.length === 0 ? (
        <p className="max-w-3xl text-text-muted">{t('admin.ai.counts.empty')}</p>
      ) : (
        <TableFrame label={t('admin.ai.counts.title')}>
          <table className={TABLE.table}>
            <thead>
              <tr className={TABLE.headRow}>
                {COUNT_COLUMNS.map((c) => (
                  <th key={c} scope="col" className={TABLE.th}>
                    {t(`admin.ai.counts.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={`${c.functionCode}-${c.provider}-${c.model}-${c.court}`} className={TABLE.row}>
                  <th scope="row" className={TABLE.rowHeader}>
                    {t(`ai.function.${c.functionCode}`)}
                  </th>
                  <td className={TABLE.td}>
                    {t(`ai.provider.${c.provider}`)} <bdi dir="ltr">{c.model}</bdi>
                  </td>
                  <td className={TABLE.td}>{c.court}</td>
                  <td className={TABLE.td}>{c.open}</td>
                  <td className={TABLE.td}>{c.accepted}</td>
                  <td className={TABLE.td}>{c.edited}</td>
                  <td className={TABLE.td}>{c.rejected}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      )}
    </section>
  );
}
