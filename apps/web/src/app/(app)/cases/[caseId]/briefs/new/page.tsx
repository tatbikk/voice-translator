import { briefActOf, formatCaseNumber } from '@mahkama/core';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { BriefEditor } from '@/components/briefs/BriefEditor';
import { Frame } from '@/components/shell/Frames';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { openBriefDrafts } from '@/server/briefs/drafts';
import { clock } from '@/server/clock';
import { actionViews } from '@/server/cases/actions-view';
import { caseResource } from '@/server/cases/resources';
import { caseView } from '@/server/cases/view';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.cases-:caseId-briefs-new');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// «إيداع مذكرة» (counsel, for the parties he represents) and «إيداع ورقي» (the registration clerk, for any party of his court's
// file): the editor of the draft, then the signed filing and its receipt (lot 4ب). The core decides the draft may be made (a
// subject who may file no brief here finds the page as a file he may not open); the act itself is decided again on the file.
export default async function NewBriefPage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('case.brief.new', 'brief.draft.create', async () => {
    const { caseId } = await params;
    return UUID.test(caseId) ? caseResource(caseId, clock.now()) : null;
  });
  const t = translator(context.locale);
  const resource = context.resource;
  if (resource?.kind !== 'case') return null;
  const { subject } = context;
  const code = briefActOf(subject.role);
  const act = code ? actionViews(t, subject, resource, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() }).find((a) => a.code === code) : undefined;
  if (!code || !act) notFound();
  const paper = code === 'case.brief.file-paper';
  const caseFileId = resource.snapshot.caseFileId;
  const view = await caseView(caseFileId, subject, resource.snapshot);
  if (!view) return null;
  // Counsel drafts only for a party he represents; the registration clerk for any party of the file.
  const represented = new Set(resource.snapshot.parties.filter((p) => p.counselUserIds.includes(subject.userId)).map((p) => p.partyId));
  const parties = view.parties.filter((p) => paper || represented.has(p.id)).map((p) => ({ id: p.id, name: p.displayName }));
  const drafts = (await openBriefDrafts(subject, caseFileId)).filter((d) => d.channel === (paper ? 'PAPER' : 'ELECTRONIC'));
  const numberText = formatCaseNumber(view.header.number);
  const dict = dictionary(context.locale, ['errors.', 'common.', 'briefs.', 'case.nature.', 'case.docType.BRIEF', 'filing.choose', 'filing.documents.add', 'filing.documents.remove', 'terms.documentNature', 'case.act.secret', 'exchange.receipt.']);
  return (
    <Frame context={context}>
      <PageHeader title={t(paper ? 'briefs.title.paper' : 'briefs.title.electronic')} intro={t(paper ? 'briefs.intro.paper' : 'briefs.intro.electronic')}>
        <p className="mt-3">
          <bdi dir="ltr" className="ltr-run tabular-nums font-semibold">{numberText}</bdi> — <a href={`/cases/${caseFileId}`}>{t('briefs.back')}</a>
        </p>
      </PageHeader>
      {parties.length === 0 ? (
        <Notice tone="info">{t('briefs.noParties')}</Notice>
      ) : (
        <BriefEditor
          caseFileId={caseFileId}
          numberText={numberText}
          channel={paper ? 'PAPER' : 'ELECTRONIC'}
          parties={parties}
          initialDraft={drafts.at(-1) ?? null}
          lines={{ effectLabel: t('actions.confirm.effect'), effect: act.effect, notifiedLabel: t('actions.confirm.notified'), notified: act.notified, basisLabel: t('actions.confirm.legalBasis'), basis: act.legalBasis }}
          title={act.label}
          dict={dict}
        />
      )}
    </Frame>
  );
}
