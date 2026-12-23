import { lawArticles } from '@mahkama/core';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import type { Translator } from '@/i18n/translate';
import type { CalculatorResult as Result } from '@/server/calculator/service';
import { dirhams, longDay } from './format';
import { LimitExplanation } from './LimitExplanation';

// The answer of «الآلة الحاسبة» with every step of it (conception, line 355): an aid the judge verifies.

/** Basis points as a rate: 600 is «6», 350 is «3.5». */
export const rateText = (basisPoints: number): string => String(basisPoints / 100);

export function CalculatorResult({ t, result }: { t: Translator; result: Result }) {
  return (
    <section aria-labelledby="calculator-result-title" data-testid="calculator-result" className="card mt-8 max-w-3xl px-5 py-5">
      <h2 id="calculator-result-title" className="text-xl">{t('calculator.result.title')}</h2>
      {result.kind === 'limit' ? (
        <div className="mt-3 space-y-2">
          <p>
            {t('calculator.result.limitLine', {
              rule: result.rule
                ? t(`case.deadlines.rule.${result.rule}`)
                : t('calculator.result.custom', { length: `${String(result.amount)} ${t(`calculator.unit.${result.unit}`)}` }),
              day: longDay(result.from),
            })}
          </p>
          <p className="text-lg font-semibold">{t('calculator.result.lastDay', { day: longDay(result.lastDay) })}</p>
          <p className="text-sm text-text-muted">{t('calculator.result.basis', { basis: legalBasisText(t, lawArticles(...result.articles)) })}</p>
          <LimitExplanation t={t} explanation={result.explanation} open />
        </div>
      ) : null}
      {result.kind === 'interest' ? (
        <ol className="mt-3 list-decimal space-y-2 ps-6">
          <li>{t('calculator.result.days', { from: longDay(result.from), to: longDay(result.to), days: result.days })}</li>
          <li>
            {t('calculator.result.interestStep', { principal: dirhams(t, result.principalCents), rate: rateText(result.rateBasisPoints), days: result.days, interest: dirhams(t, result.cents) })}
          </li>
          <li className="font-semibold">
            {t('calculator.result.totalStep', { principal: dirhams(t, result.principalCents), interest: dirhams(t, result.cents), total: dirhams(t, result.totalCents) })}
          </li>
        </ol>
      ) : null}
      {result.kind === 'daily' ? (
        <ol className="mt-3 list-decimal space-y-2 ps-6">
          <li>{t('calculator.result.days', { from: longDay(result.from), to: longDay(result.to), days: result.days })}</li>
          <li className="font-semibold">{t('calculator.result.dailyStep', { daily: dirhams(t, result.dailyCents), days: result.days, total: dirhams(t, result.cents) })}</li>
        </ol>
      ) : null}
      {result.kind === 'total' ? (
        <div className="mt-3 space-y-2">
          <ul className="space-y-1">
            {result.lines.map((line, index) => (
              <li key={index}>{t('calculator.result.line', { index: index + 1, amount: dirhams(t, line) })}</li>
            ))}
          </ul>
          <p className="font-semibold">{t('calculator.result.total', { total: dirhams(t, result.cents) })}</p>
        </div>
      ) : null}
      <p className="mt-4 border-t border-line pt-3 text-sm">{t('calculator.result.aid')}</p>
    </section>
  );
}
