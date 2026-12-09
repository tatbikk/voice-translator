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

const PAPER_CODES = {
  served: 'case.certificate.record-paper.served',
  refused: 'case.certificate.record-paper.refused',
  failed: 'case.certificate.record-paper.failed',
} as const;

/** The confirmation window of each outcome of «تسجيل شهادة تسليم ورقية»: its effect, who is told, its article. */
function paperProps(t: Translator, dict: Record<string, string>): PaperCertificateProps {
  const lineOf = (outcome: keyof typeof PAPER_CODES) => {
    const rule = ACTIONS[PAPER_CODES[outcome]];
    if (!rule) throw new Error(`no rule for ${PAPER_CODES[outcome]}`);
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
  };
  const pick = (prefix: string, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, t(`${prefix}.${k}`)]));
  return {
    lines: { served: lineOf('served'), refused: lineOf('refused'), failed: lineOf('failed') },
    messages: dict,
    labels: {
      record: t('serviceOffice.paper.record'),
      close: t('serviceOffice.paper.close'),
      title: t('serviceOffice.paper.title'),
      outcome: t('serviceOffice.paper.outcome'),
      outcomes: { served: t('serviceOffice.paper.outcomes.served'), refused: t('serviceOffice.paper.outcomes.refused'), failed: t('serviceOffice.paper.outcomes.failed') },
      occurredAt: t('serviceOffice.paper.occurredAt'),
      occurredAtHint: t('serviceOffice.paper.occurredAtHint'),
      agentSigned: t('serviceOffice.paper.agentSigned'),
      recipientName: t('serviceOffice.paper.recipientName'),
      recipientNameRefused: t('serviceOffice.paper.recipientNameRefused'),
      recipientIdNumber: t('serviceOffice.paper.recipientIdNumber'),
      recipientIdNumberRefused: t('serviceOffice.paper.recipientIdNumberRefused'),
      recipientIdNumberOptional: t('serviceOffice.paper.recipientIdNumberOptional'),
      identityRefused: t('serviceOffice.paper.identityRefused'),
      identityRefusedHint: t('serviceOffice.paper.identityRefusedHint'),
      capacity: t('serviceOffice.paper.capacity'),
      capacityHint: t('serviceOffice.paper.capacityHint'),
      capacities: pick('serviceOffice.paper.capacities', ['SELF', 'COHABITANT', 'LEGAL_REPRESENTATIVE', 'SUBSTITUTE', 'REGISTRY_OFFICE']),
      signature: t('serviceOffice.paper.signature'),
      signatureHint: t('serviceOffice.paper.signatureHint'),
      signatures: pick('serviceOffice.paper.signatures', ['SIGNED', 'UNABLE', 'REFUSED']),
      ground: t('serviceOffice.paper.ground'),
      groundHint: t('serviceOffice.paper.groundHint'),
      grounds: pick('serviceOffice.paper.grounds', ['UNKNOWN_AT_ADDRESS', 'MOVED']),
      file: t('serviceOffice.paper.file'),
      fileHint: t('serviceOffice.paper.fileHint', { size: SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024) }),
      choose: t('serviceOffice.paper.choose'),
      secret: t('serviceOffice.paper.secret'),
      secretHint: t('serviceOffice.paper.secretHint'),
      visa: t('serviceOffice.paper.visa'),
      visaHint: t('serviceOffice.paper.visaHint'),
      visas: pick('certificate.visa', ['COUNCIL_PRESIDENT', 'DIRECTOR_GENERAL', 'SERVICES_DIRECTOR', 'REGISTRY_OFFICE']),
      missing: {
        occurredAt: t('serviceOffice.paper.missing.occurredAt'),
        agentSigned: t('serviceOffice.paper.missing.agentSigned'),
        recipient: t('serviceOffice.paper.missing.recipient'),
        refusal: t('serviceOffice.paper.missing.refusal'),
        ground: t('serviceOffice.paper.missing.ground'),
        file: t('serviceOffice.paper.missing.file'),
        secret: t('serviceOffice.paper.missing.secret'),
        visa: t('serviceOffice.paper.missing.visa'),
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
