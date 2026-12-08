import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { CourtFileGroups } from '@/components/court/CourtFileGroups';
import { PageHeader } from '@/components/ui/PageHeader';
import { runningFilesOf } from '@/server/assignment/court-screens';
import { subjectCourt } from '@/server/assignment/delegations';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.court-files');

// «الولوج إلى جميع الملفات الرائجة بالمحكمة» (the conception, president's
// interface, line 199): the court's running files, by panel and by rapporteur,
// the files waiting for their rapporteur apart; each opens on its case page.
// For the court's president.
export default async function CourtFilesPage() {
  const context = await requirePage('court.files', 'court.files.list', (subject) => subjectCourt(subject));
  const t = translator(context.locale);
  const court = context.resource;
  if (court?.kind !== 'court') return null;
  const groups = await runningFilesOf(court.courtId);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.court-files')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('courtFiles.intro')}</p>
      </PageHeader>
      <CourtFileGroups groups={groups} t={t} numberLabel={t('common.caseNumberLabel')} />
    </Frame>
  );
}
