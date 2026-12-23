import type { Translator } from '@/i18n/translate';
import { dateTime } from '@/components/case/format';
import type { MeasurementReport } from '@/server/ai/measurement';

const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((100 * part) / whole));

/** The totals of one report, in the settings and on its own page (Phase 8, lot 8ب). */
export function MeasurementSummary({ t, report }: { t: Translator; report: MeasurementReport }) {
  const { totals } = report;
  const judged = (key: string, count: number) => t(key, { count, percent: percent(count, totals.valid) });
  const lines = [
    t('admin.ai.measure.started', { when: dateTime(t, report.startedAt) }),
    ...(report.completedAt ? [t('admin.ai.measure.completed', { when: dateTime(t, report.completedAt) })] : []),
    t('admin.ai.measure.versions', { instructions: report.instructionsVersion, set: report.setVersion }),
    t('admin.ai.measure.ran', { items: totals.items, size: report.setSize }),
    t('admin.ai.measure.valid', { valid: totals.valid }),
    t('admin.ai.measure.points', { found: totals.found, expected: totals.expected }),
    t('admin.ai.measure.traps', { count: totals.trapped }),
    judged('admin.ai.measure.accepted', totals.accepted),
    judged('admin.ai.measure.edited', totals.edited),
    judged('admin.ai.measure.rejected', totals.rejected),
    t('admin.ai.measure.average', { seconds: (totals.averageMs / 1000).toFixed(1) }),
  ];
  return (
    <>
      <p className="font-semibold">
        {t(totals.complete ? 'admin.ai.measure.whole' : 'admin.ai.measure.partial')}
        {report.old ? ` (${t('admin.ai.measure.old')})` : ''}
      </p>
      {totals.complete && !totals.stands ? <p className="font-semibold text-elapsed">{t('admin.ai.measure.nothingValid')}</p> : null}
      <p>
        {t(`ai.provider.${report.provider}`)}{' '}
        <bdi dir="ltr" className="break-all font-mono text-sm">
          {report.model}
        </bdi>
      </p>
      <ul className="mt-1 text-sm text-text-muted">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}
