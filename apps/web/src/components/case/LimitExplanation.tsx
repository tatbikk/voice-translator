import type { TimeLimitStep } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { LimitExplanation as Explanation } from '@/server/deadlines/explain';
import { longDay } from './format';

// «كيف احتسب هذا الأجل» (conception, line 177; arts. 602, 603 and 639; lot 4ك): the steps stored with the limit, in words, each with
// its date and its article, then what its date relied on that is not settled. Nothing is computed here.

function stepText(t: Translator, step: TimeLimitStep): string {
  switch (step.kind) {
    case 'ELECTRONIC_LONGER_READING':
      return t('limitExplanation.step.ELECTRONIC_LONGER_READING', { continuous: longDay(step.continuous), paper: longDay(step.paper) });
    case 'HOLIDAY_EXTENSION':
    case 'OUTAGE_EXTENSION':
      return t(`limitExplanation.step.${step.kind}`, { from: longDay(step.from), to: longDay(step.to) });
    case 'HOURS':
      return t(step.workingOnly ? 'limitExplanation.step.HOURS_WORKING' : 'limitExplanation.step.HOURS', { hours: step.hours });
    default:
      return t(`limitExplanation.step.${step.kind}`, { day: longDay(step.day) });
  }
}

export function LimitExplanation({ t, explanation, open = false }: { t: Translator; explanation: Explanation; open?: boolean }) {
  return (
    <details className="mt-2 text-sm font-normal" {...(open ? { open: true } : {})} data-testid="limit-explanation">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{t('limitExplanation.title')}</summary>
      <ol className="list-decimal space-y-1.5 ps-6">
        {explanation.steps.map((step, index) => {
          const key = `limitExplanation.basis.${step.kind}`;
          const basis = t(key);
          return (
            <li key={index}>
              {stepText(t, step)}
              {basis === key ? null : <span className="text-text-muted"> {t('limitExplanation.basisSuffix', { basis })}</span>}
            </li>
          );
        })}
      </ol>
      {explanation.complete ? null : <p className="mt-2 text-approaching">{t('limitExplanation.incomplete')}</p>}
      {explanation.uncertainties.length > 0 ? (
        <div className="mt-2 text-approaching">
          <p className="font-semibold">{t('limitExplanation.uncertain')}</p>
          <ul className="list-disc ps-6">
            {explanation.uncertainties.map((kind) => (
              <li key={kind}>{t(`limitExplanation.uncertainty.${kind}`)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </details>
  );
}
