import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { dictionary } from '@/i18n/dictionary';
import { Frame } from '@/components/shell/Frames';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { ReadyEnvelopes, TrackingBoard } from '@/components/offices/ServiceOffice';
import { PageHeader } from '@/components/ui/PageHeader';
import { subjectCourt } from '@/server/assignment/delegations';
import { clock } from '@/server/clock';
import { pageHref, pagesFrom } from '@/server/lists/paging';
import { readyFiles, trackedEnvelopes } from '@/server/offices/service';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.service-office');

// «مكتب التبليغ» (study, «واجهة كتابة الضبط»: «ويتلقى مكتب التبليغ في خانة «طيات جاهزة» ما أمر القاضي بتبليغه،
// وينفذه بزر «تنفيذ» الذي يوزع الطيات على قنوات التبليغ. وتبين لوحة التتبع موقع كل طي…»; Phase 3, شطر 5أ). For the
// notification office of the subject's own court: «طيات جاهزة» (?ready=N) with «تنفيذ» on each file, then
// «لوحة التتبع» (?tracking=N). «طيات مرجوعة بتعذر» and the paper certificate come with شطر 5هـ.
export default async function ServiceOfficePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('service-office', 'court.service-office.view', (subject) => subjectCourt(subject));
  const court = context.resource;
  if (court?.kind !== 'court') return null;
  const t = translator(context.locale);
  const now = clock.now();
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now };
  const asked = pagesFrom(await searchParams, ['ready', 'tracking']);
  const [ready, tracking] = await Promise.all([
    readyFiles(context.subject, court.courtId, authContext, asked.ready),
    trackedEnvelopes(context.subject, court.courtId, authContext, asked.tracking),
  ]);
  const pages = { ready: ready.page, tracking: tracking.page };
  const readyCut = listCutLines(t, ready, { list: t('serviceOffice.ready'), summaryKey: 'lists.cut.summaryOldestFirst', hrefFor: (n) => pageHref('/service-office', pages, 'ready', n) });
  const trackingCut = listCutLines(t, tracking, { list: t('serviceOffice.tracking'), summaryKey: 'lists.cut.summaryOldestFirst', hrefFor: (n) => pageHref('/service-office', pages, 'tracking', n) });
  const dict = dictionary(context.locale, ['errors.', 'common.', 'case.act.']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.service-office')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('serviceOffice.intro')}</p>
      </PageHeader>
      <ReadyEnvelopes readyFiles={ready.rows} cut={readyCut} t={t} dict={dict} />
      <TrackingBoard trackedEnvelopes={tracking.rows} cut={trackingCut} t={t} />
    </Frame>
  );
}
