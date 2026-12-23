import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ACTIONS, MEASURE_VERDICTS, SUMMARY_SECTIONS, resolveLegalBasis } from '@mahkama/core';
import { AssessActs, MeasurementRun } from '@/components/ai/MeasurementActs';
import { MeasurementSummary } from '@/components/ai/MeasurementSummary';
import { SummaryBlocks, type SourceBlock, type SummaryLabels } from '@/components/ai/SummaryBlocks';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { PageHeader } from '@/components/ui/PageHeader';
import { dictionary } from '@/i18n/dictionary';
import { translator, type Translator } from '@/i18n/translate';
import { measurementView, type MeasuredItemView } from '@/server/ai/measurement';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.admin-ai-measurements-:measurementId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function linesOf(t: Translator, code: 'admin.ai.measurement.run' | 'admin.ai.measurement.assess') {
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

const titleOf = (t: Translator, source: MeasuredItemView['sources'][number]) =>
  t('admin.ai.measure.heading', { kind: t(source.what === 'APPLICATION' ? 'case.docType.APPLICATION' : `briefs.kind.${source.what}`), side: t(`case.parties.side.${source.side}`) });

// «تقرير القياس» (system administrator; Phase 8, lot 8ب; conception, line 27; decision 303): the fictitious documents of a locked set
// beside what one model answered on each, what a rule counted in it, and the administrator's verdict. No file is read here.
export default async function AiMeasurementPage({ params }: { params: Promise<{ measurementId: string }> }) {
  const context = await requirePage('admin.ai-measurement', 'admin.ai.view');
  const t = translator(context.locale);
  const { measurementId } = await params;
  const view = UUID.test(measurementId) ? await measurementView(measurementId) : null;
  if (!view) notFound();
  const { report, items } = view;
  const messages = dictionary(context.locale, ['errors.', 'ai.result.']);
  const reauth = { reauthNeeded: t('admin.account.reauthNeeded'), reauthLink: t('admin.form.reauthLink') };
  const labels: SummaryLabels = {
    sections: Object.fromEntries(SUMMARY_SECTIONS.map((s) => [s, t(`synthesis.section.${s}`)])) as SummaryLabels['sections'],
    paragraph: t('synthesis.paragraph'),
  };
  const left = items.filter((i) => i.run === null).length;
  const choices = MEASURE_VERDICTS.map((verdict) => ({ verdict, label: t(`admin.ai.measure.verdict.${verdict}`) }));

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.admin-ai-measurements-:measurementId')}>
        <p className="mt-3">
          <a href="/admin/ai-settings">{t('admin.ai.measure.back')}</a>
        </p>
      </PageHeader>
      <p className="mb-4 max-w-3xl text-text-muted">{t('admin.ai.measure.caution')}</p>
      <section aria-labelledby="measure-totals" className="card mb-6 max-w-3xl px-5 py-4" data-testid="measure-totals">
        <h2 id="measure-totals" className="mb-2 text-lg font-semibold">
          {t('admin.ai.measure.totals')}
        </h2>
        <MeasurementSummary t={t} report={report} />
      </section>
      {report.completedAt === null && !report.old ? (
        <div className="mb-6 max-w-3xl">
          <MeasurementRun
            id={report.id}
            left={left}
            lines={linesOf(t, 'admin.ai.measurement.run')}
            labels={{
              ...reauth,
              run: t('admin.ai.measure.runAll'),
              running: t('admin.ai.measure.running'),
              finished: t('admin.ai.measure.finished'),
              stopped: t('admin.ai.measure.stopped'),
            }}
            messages={messages}
          />
        </div>
      ) : null}
      <ul className="grid gap-6">
        {items.map((item) => {
          const { run } = item;
          const output = run?.output ?? null;
          const blocks: readonly SourceBlock[] =
            output === null
              ? []
              : item.sources.map((s, i) => ({ key: `${item.code}-${String(i)}`, title: titleOf(t, s), paragraphs: s.paragraphs, block: output.sources[i] ?? { facts: [], grounds: [], exhibits: [], requests: [] } }));
          return (
            <li key={item.code} className="card px-4 py-4 sm:px-5" data-testid="measure-item">
              <h3 className="mb-2 text-lg font-semibold">
                {t('admin.ai.measure.item', { code: `\u2066${item.code}\u2069` })}
              </h3>
              {run === null ? <p className="mb-3 text-text-muted">{t('admin.ai.measure.notRun')}</p> : null}
              {run ? (
                <ul className="mb-3 text-sm">
                  <li>{run.result === 'OK' ? t('admin.ai.measure.checkPassed') : t(`ai.result.${run.result}`)}</li>
                  <li>{t('admin.ai.measure.score', { found: run.found, expected: run.expected, trapped: run.trapped })}</li>
                  <li>{t('admin.ai.measure.duration', { seconds: (run.durationMs / 1000).toFixed(1) })}</li>
                </ul>
              ) : null}
              <div className="grid gap-4 lg:grid-cols-2">
                {blocks.length > 0 ? (
                  <section aria-label={t('admin.ai.measure.output')} className="min-w-0">
                    <p className="mb-3 border-s-4 border-approaching bg-approaching-bg px-3 py-2 font-semibold">{t('ai.suggestionLabel')}</p>
                    <SummaryBlocks blocks={blocks} labels={labels} beside={false} />
                  </section>
                ) : null}
                <section aria-label={t('admin.ai.measure.documents')} className="min-w-0 space-y-4">
                  {item.sources.map((source, i) => (
                    <div key={i} className="rounded-md border border-line px-4 py-3">
                      <h4 className="mb-2 font-semibold">{titleOf(t, source)}</h4>
                      <ol className="list-decimal ps-6 text-sm">
                        {source.paragraphs.map((p) => (
                          <li key={p.number} value={p.number} className="mb-2 break-words">
                            <bdi>{p.text}</bdi>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </section>
              </div>
              {run?.verdict ? <p className="mt-4 font-semibold">{t('admin.ai.measure.verdictRecorded', { verdict: t(`admin.ai.measure.verdict.${run.verdict}`) })}</p> : null}
              {run?.result === 'OK' && run.verdict === null && !report.old ? (
                <AssessActs id={report.id} itemCode={item.code} choices={choices} lines={linesOf(t, 'admin.ai.measurement.assess')} labels={reauth} messages={messages} />
              ) : null}
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}
