import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { deadlineState } from '@/components/case/deadline-state';
import { dateTime, longDay } from '@/components/case/format';
import { LimitExplanation } from '@/components/case/LimitExplanation';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { DeadlineCounter } from '@/components/ui/DeadlineCounter';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListCut } from '@/components/ui/ListCut';
import { PageHeader } from '@/components/ui/PageHeader';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { clock } from '@/server/clock';
import { deadlineCalendar, type CalendarRow } from '@/server/deadlines/calendar';
import { pageFrom, pageHref } from '@/server/lists/paging';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.deadlines');

// «تقويم الآجال» (conception, line 177; arts. 602 and 639; lot 4ك): the running limits of the lawyer's files, grouped by their last
// day, the nearest first, a page at a time.
export default async function DeadlinesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('deadlines', 'deadlines.calendar.view');
  const t = translator(context.locale);
  const now = clock.now();
  const page = await deadlineCalendar(context.subject, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now }, pageFrom((await searchParams).page));
  const cut = listCutLines(t, page, { list: t('screens.deadlines'), hrefFor: (n) => pageHref('/deadlines', { page: page.page }, 'page', n) });
  const numberLabel = t('common.caseNumberLabel');
  const days = new Map<string, CalendarRow[]>();
  for (const row of page.rows) days.set(row.lastDay, [...(days.get(row.lastDay) ?? []), row]);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.deadlines')} />
      <p className="mb-6 max-w-3xl text-text-muted">{t('deadlineCalendar.intro')}</p>
      {page.rows.length === 0 ? <EmptyState text={t('deadlineCalendar.empty')} /> : null}
      <div className="max-w-3xl space-y-8">
        {[...days].map(([day, rows]) => (
          <section key={day} aria-labelledby={`day-${day}`}>
            <h2 id={`day-${day}`} className="text-xl">{t('deadlineCalendar.lastDay', { day: longDay(day) })}</h2>
            <ul className="mt-3 space-y-4">
              {rows.map((row) => {
                const { state, key } = deadlineState(row.status, row.endsAt, now);
                return (
                  <li key={row.id} data-testid="calendar-limit" className="card px-5 py-4">
                    <h3 className="text-lg">{t(`case.deadlines.rule.${row.ruleCode}`)}</h3>
                    <p className="mt-1">
                      {t('deadlineCalendar.file')}{' '}
                      <a href={`/cases/${row.caseFileId}`}>
                        <CaseNumber value={row.number} labelTemplate={numberLabel} />
                      </a>
                    </p>
                    <p className="mt-1 text-sm">{t('deadlineCalendar.party', { party: row.party ?? t('case.deadlines.file') })}</p>
                    <p className="mt-1 text-sm">
                      {row.startsFrom
                        ? t('deadlineCalendar.startsAt', { event: t(`case.deadlines.start.${row.startsFrom}`), date: dateTime(t, row.startsAt) })
                        : t('deadlineCalendar.startsAtPlain', { date: dateTime(t, row.startsAt) })}
                    </p>
                    <div className="mt-2">
                      <DeadlineCounter state={state} stateLabel={t(`case.deadlines.state.${key}`)} untilText={t('case.deadlines.until', { date: longDay(row.lastDay) })} />
                    </div>
                    {row.uncertain ? <p className="mt-2 text-sm text-approaching">{t('case.deadlines.uncertain')}</p> : null}
                    <LimitExplanation t={t} explanation={row.explanation} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <ListCut lines={cut} />
    </Frame>
  );
}
