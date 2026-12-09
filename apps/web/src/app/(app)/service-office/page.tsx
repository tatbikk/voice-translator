import type { Metadata } from 'next';
import { ACTIONS, resolveLegalBasis, SECURITY_POLICY } from '@mahkama/core';
import { translator, type Translator } from '@/i18n/translate';
import { dictionary } from '@/i18n/dictionary';
import { Frame } from '@/components/shell/Frames';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { AwaitingCertificates, FailedReturns, ReadyEnvelopes, TrackingBoard, type PaperCertificateProps } from '@/components/offices/ServiceOffice';
import { PageHeader } from '@/components/ui/PageHeader';
import { subjectCourt } from '@/server/assignment/delegations';
import { clock } from '@/server/clock';
import { pageHref, pagesFrom } from '@/server/lists/paging';
import { awaitingCertificates, failedReturns, readyFiles, trackedEnvelopes } from '@/server/offices/service';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';
import { legalBasisText } from '@/components/shell/legal-basis-text';

const PAPER_CODE = 'case.certificate.record-paper';

/** The confirmation window of «إيداع شهادة تسليم ورقية»: its effect, who is told, its article. */
function paperProps(t: Translator, dict: Record<string, string>): PaperCertificateProps {
  const rule = ACTIONS[PAPER_CODE];
  if (!rule) throw new Error(`no rule for ${PAPER_CODE}`);
  return {
    lines: {
      title: t(rule.labelKey),
      effectLabel: t('actions.confirm.effect'),
      effect: t(rule.effectKey),
      notifiedLabel: t('actions.confirm.notified'),
      notified: t(rule.notifiedKey),
      basisLabel: t('actions.confirm.legalBasis'),
      basis: legalBasisText(t, resolveLegalBasis(rule)),
      confirm: t('common.confirm'),
      cancel: t('common.cancel'),
    },
    messages: dict,
    labels: {
      record: t('serviceOffice.paper.record'),
      close: t('serviceOffice.paper.close'),
      title: t('serviceOffice.paper.title'),
      intro: t('serviceOffice.paper.intro'),
      file: t('serviceOffice.paper.file'),
      fileHint: t('serviceOffice.paper.fileHint', { size: SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024) }),
      secret: t('serviceOffice.paper.secret'),
      secretHint: t('serviceOffice.paper.secretHint'),
      missing: {
        file: t('serviceOffice.paper.missing.file'),
        secret: t('serviceOffice.paper.missing.secret'),
      },
    },
  };
}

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
  const asked = pagesFrom(await searchParams, ['ready', 'tracking', 'awaiting', 'failed']);
  const [ready, tracking, awaiting, failed] = await Promise.all([
    readyFiles(context.subject, court.courtId, authContext, asked.ready),
    trackedEnvelopes(context.subject, court.courtId, authContext, asked.tracking),
    awaitingCertificates(context.subject, court.courtId, authContext, asked.awaiting),
    failedReturns(context.subject, court.courtId, authContext, asked.failed),
  ]);
  const pages = { ready: ready.page, tracking: tracking.page, awaiting: awaiting.page, failed: failed.page };
  const readyCut = listCutLines(t, ready, { list: t('serviceOffice.ready'), summaryKey: 'lists.cut.summaryOldestFirst', hrefFor: (n) => pageHref('/service-office', pages, 'ready', n) });
  const trackingCut = listCutLines(t, tracking, { list: t('serviceOffice.tracking'), summaryKey: 'lists.cut.summaryOldestFirst', hrefFor: (n) => pageHref('/service-office', pages, 'tracking', n) });
  const awaitingCut = listCutLines(t, awaiting, { list: t('serviceOffice.awaiting'), summaryKey: 'lists.cut.summaryOldestFirst', hrefFor: (n) => pageHref('/service-office', pages, 'awaiting', n) });
  const failedCut = listCutLines(t, failed, { list: t('serviceOffice.failed'), hrefFor: (n) => pageHref('/service-office', pages, 'failed', n) });
  const dict = dictionary(context.locale, ['errors.', 'common.', 'case.act.']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.service-office')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('serviceOffice.intro')}</p>
      </PageHeader>
      <ReadyEnvelopes readyFiles={ready.rows} cut={readyCut} t={t} dict={dict} />
      <TrackingBoard trackedEnvelopes={tracking.rows} cut={trackingCut} t={t} />
      <AwaitingCertificates rows={awaiting.rows} cut={awaitingCut} t={t} paper={paperProps(t, dict)} />
      <FailedReturns rows={failed.rows} cut={failedCut} t={t} />
    </Frame>
  );
}
