import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { BriefView } from '@/server/briefs/view';
import { cx } from '@/components/ui/cx';

// «الخط الزمني للتبادل» (Phase 4, lot 4ج; art. 106): each brief the reader may read with its kind, its filer, its filing date and
// whether it was served (and when), the mark of one filed after the case was ready, and, for the court's side, how each party
// ticked was served; then the reply limits and the month counter (art. 104). A lapsed month counter is marked, with no other
// effect.

const TAG = 'inline-block rounded border-2 px-2 text-sm font-semibold';

export interface ExchangeLimit {
  readonly id: string;
  readonly party: string | null;
  readonly untilText: string;
  readonly stateText: string;
  readonly elapsed: boolean;
}

export interface ExchangeMonth {
  readonly day: string;
  readonly lapsed: boolean;
}

export function ExchangeTimeline({
  t,
  briefs,
  courtSide,
  limits,
  month,
}: {
  t: Translator;
  briefs: readonly BriefView[];
  courtSide: boolean;
  limits: readonly ExchangeLimit[];
  month: ExchangeMonth | null;
}) {
  const stamp = (d: Date) => t('common.dateTime', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });
  return (
    <section aria-labelledby="exchange-title" className="mb-8" data-testid="exchange-timeline">
      <h3 id="exchange-title" className="mb-1 text-lg">{t('exchange.timeline.title')}</h3>
      <p className="mb-3 text-sm text-text-muted">{t('exchange.timeline.intro')}</p>
      <h4 className="mb-2 text-base font-semibold">{t('exchange.timeline.briefs')}</h4>
      {briefs.length === 0 ? (
        <p className="mb-4 text-text-muted">{t('exchange.timeline.noBriefs')}</p>
      ) : (
        <ol className="mb-4 space-y-3 border-s-2 border-line ps-4">
          {briefs.map((b) => (
            <li key={b.id} data-testid="exchange-brief">
              <p className="font-semibold">{t('exchange.timeline.brief', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName })}</p>
              <p className="text-sm text-text-muted">{t('exchange.timeline.filed', { date: stamp(b.filedAt) })}</p>
              <p className="mt-1">
                {b.afterReady ? (
                  <span className={cx(TAG, 'border-approaching text-approaching')}>{t('exchange.timeline.afterReady')}</span>
                ) : b.servedAt ? (
                  <span className={cx(TAG, 'border-success text-success')}>{t('exchange.timeline.served', { date: stamp(b.servedAt) })}</span>
                ) : (
                  <span className={cx(TAG, 'border-approaching text-approaching')}>{t('case.briefs.notServed')}</span>
                )}
              </p>
              {b.afterReady ? <p className="mt-1 text-sm text-text-muted">{t('exchange.timeline.afterReadyNote')}</p> : null}
              {b.textSha256 ? (
                <p className="mt-1 text-sm text-text-muted">
                  {t('exchange.timeline.hash')}: <bdi dir="ltr" className="ltr-run break-all">{b.textSha256}</bdi>
                </p>
              ) : null}
              {courtSide && b.service.length > 0 ? (
                <ul className="mt-1 list-disc space-y-0.5 ps-6 text-sm">
                  {b.service.map((s) => {
                    const state = t(`case.services.status.${s.status}`);
                    return (
                      <li key={s.partyId}>
                        {t('exchange.timeline.serviceLine', {
                          party: s.partyName,
                          channel: t(`case.services.channel.${s.channel}`),
                          state: s.servedAt ? t('exchange.timeline.serviceAt', { state, date: stamp(s.servedAt) }) : state,
                        })}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <h4 className="mb-2 text-base font-semibold">{t('exchange.timeline.limits')}</h4>
      {limits.length === 0 ? (
        <p className="mb-4 text-text-muted">{t('exchange.timeline.noLimits')}</p>
      ) : (
        <ul className="mb-4 space-y-1 text-sm" data-testid="exchange-limits">
          {limits.map((l) => (
            <li key={l.id}>
              {t('exchange.timeline.limit', { party: l.party ?? '', until: l.untilText })} — <span className={cx(l.elapsed && 'font-semibold text-elapsed')}>{t('exchange.timeline.limitState', { state: l.stateText })}</span>
            </li>
          ))}
        </ul>
      )}
      <h4 className="mb-2 text-base font-semibold">{t('exchange.timeline.month')}</h4>
      <p className="text-sm" data-testid="exchange-month">
        {month === null ? (
          <span className="text-text-muted">{t('exchange.timeline.monthNone')}</span>
        ) : month.lapsed ? (
          <>
            <span className={cx(TAG, 'me-2 border-elapsed text-elapsed')}>{t('exchange.timeline.monthLapsedTag')}</span>
            {t('exchange.timeline.monthLapsed', { day: month.day })}
          </>
        ) : (
          t('exchange.timeline.monthRunning', { day: month.day })
        )}
      </p>
    </section>
  );
}
