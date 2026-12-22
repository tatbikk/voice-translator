import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { FeeNotice } from '@/components/expert/FeeNotice';
import { MissionList } from '@/components/expert/MissionList';
import { PageHeader } from '@/components/ui/PageHeader';
import { clock } from '@/server/clock';
import { expertMissions } from '@/server/expert/missions';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.expert');

// «فضاء الخبير» (conception, «واجهة الخبير»; Phase 4, lot 4هـ; arts. 119, 120 and 124): the missions given to the expert, his
// own alone, never the file.
export default async function ExpertPage() {
  const context = await requirePage('expert', 'expert.missions.list');
  const t = translator(context.locale);
  const now = clock.now();
  const missions = await expertMissions(context.subject, now);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.expert')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('expert.intro')}</p>
      </PageHeader>
      <FeeNotice t={t} />
      <MissionList t={t} missions={missions} now={now} />
    </Frame>
  );
}
