import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { translator } from '@/i18n/translate';
import { HearingSheetView } from '@/components/court/HearingSheetView';
import { Frame } from '@/components/shell/Frames';
import { PageHeader } from '@/components/ui/PageHeader';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { hearingSheetOf } from '@/server/hearings/sheet';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.cases-:caseId-hearing-sheet');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// «ورقة الجلسة» (conception, lines 73 and 369; ت-048 and ت-268; Phase 5, lot 5أ): the judges of the file alone, once it is listed.
export default async function HearingSheetPage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('hearing-sheet', 'case.hearing-sheet.view', async () => {
    const { caseId } = await params;
    return UUID.test(caseId) ? caseResource(caseId, clock.now()) : null;
  });
  if (context.resource?.kind !== 'case') return null;
  const sheet = await hearingSheetOf(context.subject, context.resource.snapshot, clock.now());
  if (!sheet) notFound();
  const t = translator(context.locale);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.cases-:caseId-hearing-sheet')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('hearingSheet.intro')}</p>
      </PageHeader>
      <HearingSheetView sheet={sheet} t={t} />
    </Frame>
  );
}
