import type { Metadata } from 'next';
import { translator, type Translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { CalculatorResult, rateText } from '@/components/case/CalculatorResult';
import { longDay, dirhams } from '@/components/case/format';
import { Button } from '@/components/ui/Button';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { CALCULATOR_TOOLS, calculate, calculatorData, type CalculatorData, type CalculatorState } from '@/server/calculator/service';
import { caseResource } from '@/server/cases/resources';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.cases-:caseId-calculator');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

/** A sum in cents as it is typed: «486000» or «486000.50». */
const typed = (cents: number): string => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

// «الآلة الحاسبة» of a file (conception, line 355; arts. 602 and 603; lot 4ك): a page of forms read from their address. It sends no
// request of its own, runs no script and records nothing.
export default async function CalculatorPage({ params, searchParams }: { params: Promise<{ caseId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('case.calculator', 'case.calculator.use', async () => {
    const { caseId } = await params;
    return UUID.test(caseId) ? caseResource(caseId, clock.now()) : null;
  });
  const t = translator(context.locale);
  const resource = context.resource;
  if (resource?.kind !== 'case') return null;
  const view = await caseView(resource.snapshot.caseFileId, context.subject, resource.snapshot);
  if (!view) return null;
  const state = await calculate(await searchParams, clock.now());
  const data = await calculatorData(view, clock.now());
  const path = `/cases/${view.header.id}/calculator`;
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.cases-:caseId-calculator')}>
        <p className="mt-3">
          <a href={`/cases/${view.header.id}`}>
            {t('calculator.back')} <CaseNumber value={view.header.number} labelTemplate={t('common.caseNumberLabel')} />
          </a>
        </p>
      </PageHeader>
      <p className="mb-4 max-w-3xl text-text-muted">{t('calculator.intro')}</p>
      <nav aria-label={t('calculator.tools')} className="mb-6 flex flex-wrap gap-3">
        {CALCULATOR_TOOLS.map((tool) => (
          <a
            key={tool}
            href={`${path}?tool=${tool}`}
            aria-current={state.tool === tool ? 'page' : undefined}
            className={`inline-flex min-h-11 items-center rounded border px-4 no-underline ${state.tool === tool ? 'border-ink-800 bg-ink-50 font-semibold' : 'border-line-strong'}`}
          >
            {t(`calculator.tool.${tool}`)}
          </a>
        ))}
      </nav>
      <FileData t={t} data={data} />
      <Form t={t} path={path} state={state} data={data} />
      {state.invalid ? (
        <div className="mt-6 max-w-3xl">
          <Notice tone="error">{t('calculator.invalid')}</Notice>
        </div>
      ) : null}
      {state.result !== null ? <CalculatorResult t={t} result={state.result} /> : null}
    </Frame>
  );
}

function dayLabel(t: Translator, d: CalculatorData['days'][number]): string {
  const rule = d.ruleCode ? ` — ${t(`case.deadlines.rule.${d.ruleCode}`)}` : '';
  const party = d.party ? ` — ${d.party}` : '';
  return `${t(`calculator.data.kind.${d.kind}`)}${rule}${party}`;
}

function FileData({ t, data }: { t: Translator; data: CalculatorData }) {
  return (
    <section aria-labelledby="calculator-data-title" className="card mb-6 max-w-3xl px-5 py-4">
      <h2 id="calculator-data-title" className="text-lg">{t('calculator.data.title')}</h2>
      {data.days.length === 0 && data.amounts.length === 0 ? <p className="mt-2 text-sm text-text-muted">{t('calculator.data.none')}</p> : null}
      {data.days.length > 0 ? (
        <>
          <h3 className="mt-3 text-base font-semibold">{t('calculator.data.days')}</h3>
          <ul className="mt-1 list-disc ps-6 text-sm">
            {data.days.map((d, i) => (
              <li key={i}>{t('calculator.data.dayLine', { label: dayLabel(t, d), day: longDay(d.day) })}</li>
            ))}
          </ul>
        </>
      ) : null}
      {data.amounts.length > 0 ? (
        <>
          <h3 className="mt-3 text-base font-semibold">{t('calculator.data.amounts')}</h3>
          <ul className="mt-1 list-disc ps-6 text-sm">
            {data.amounts.map((a, i) => (
              <li key={i}>{t('calculator.data.dayLine', { label: t(`case.claims.nature.${a.nature}`), day: dirhams(t, a.cents) })}</li>
            ))}
          </ul>
        </>
      ) : null}
      <datalist id="file-days">
        {data.days.map((d, i) => (
          <option key={i} value={d.day}>{dayLabel(t, d)}</option>
        ))}
        <option value={data.today} />
      </datalist>
      <datalist id="file-amounts">
        {data.amounts.map((a, i) => (
          <option key={i} value={typed(a.cents)}>{t(`case.claims.nature.${a.nature}`)}</option>
        ))}
      </datalist>
      <datalist id="file-rate">{data.rate ? <option value={rateText(data.rate.basisPoints)} /> : null}</datalist>
    </section>
  );
}

function Form({ t, path, state, data }: { t: Translator; path: string; state: CalculatorState; data: CalculatorData }) {
  const { tool, values } = state;
  const field = (name: string, label: string, input: React.ReactNode, hint?: string) => (
    <div>
      <label htmlFor={`calc-${name}`} className="mb-1.5 block font-medium">{label}</label>
      {hint ? <p id={`calc-${name}-hint`} className="mb-2 text-sm text-text-muted">{hint}</p> : null}
      {input}
    </div>
  );
  const date = (name: 'from' | 'to', label: string) =>
    field(name, label, <input id={`calc-${name}`} name={name} type="date" list="file-days" required defaultValue={values[name] ?? ''} className={CONTROL} />);
  const text = (name: 'principal' | 'rate' | 'daily', label: string, list: string | undefined, fallback: string, hint?: string) =>
    field(
      name,
      label,
      <input id={`calc-${name}`} name={name} type="text" inputMode="decimal" dir="ltr" required {...(list ? { list } : {})} defaultValue={values[name] ?? fallback} className={CONTROL} />,
      hint,
    );
  return (
    <form method="get" action={path} className="max-w-xl space-y-4">
      <input type="hidden" name="tool" value={tool} />
      {tool === 'limit' ? (
        <>
          {field(
            'rule',
            t('calculator.field.rule'),
            <select id="calc-rule" name="rule" defaultValue={values.rule ?? ''} className={CONTROL}>
              <option value="">{t('calculator.field.ruleNone')}</option>
              {data.rules.map((r) => (
                <option key={r.code} value={r.code}>
                  {t('calculator.field.ruleOption', { rule: t(`case.deadlines.rule.${r.code}`), length: `${String(r.amount)} ${t(`calculator.unit.${r.unit}`)}` })}
                </option>
              ))}
            </select>,
          )}
          {field('amount', t('calculator.field.amount'), <input id="calc-amount" name="amount" type="number" min={1} dir="ltr" defaultValue={values.amount ?? ''} aria-describedby="calc-amount-hint" className={CONTROL} />, t('calculator.field.amountHint'))}
          {field(
            'unit',
            t('calculator.field.unit'),
            <select id="calc-unit" name="unit" defaultValue={values.unit ?? 'DAYS'} className={CONTROL}>
              {(['DAYS', 'MONTHS', 'YEARS'] as const).map((u) => (
                <option key={u} value={u}>{t(`calculator.unit.${u}`)}</option>
              ))}
            </select>,
          )}
          {date('from', t('calculator.field.from'))}
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="electronic" defaultChecked={values.electronic === 'on'} className="h-5 w-5 shrink-0" />
            <span>{t('calculator.field.electronic')}</span>
          </label>
        </>
      ) : null}
      {tool === 'interest' ? (
        <>
          {text('principal', t('calculator.field.principal'), 'file-amounts', data.amounts[0] ? typed(data.amounts[0].cents) : '')}
          {text('rate', t('calculator.field.rate'), 'file-rate', data.rate ? rateText(data.rate.basisPoints) : '', data.rate ? t('calculator.field.rateInForce', { rate: rateText(data.rate.basisPoints) }) : undefined)}
          {data.rate?.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
          {date('from', t('calculator.field.from'))}
          {date('to', t('calculator.field.to'))}
        </>
      ) : null}
      {tool === 'daily' ? (
        <>
          {text('daily', t('calculator.field.daily'), undefined, '')}
          {date('from', t('calculator.field.from'))}
          {date('to', t('calculator.field.to'))}
        </>
      ) : null}
      {tool === 'total'
        ? field(
            'amounts',
            t('calculator.field.amounts'),
            <textarea id="calc-amounts" name="amounts" rows={6} dir="ltr" required aria-describedby="calc-amounts-hint" defaultValue={values.amounts ?? data.amounts.map((a) => typed(a.cents)).join('\n')} className={CONTROL} />,
            t('calculator.field.amountsHint'),
          )
        : null}
      <Button type="submit">{t('calculator.submit')}</Button>
    </form>
  );
}
