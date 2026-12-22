import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { translator } from '@/i18n/translate';
import { dictionary } from '@/i18n/dictionary';
import { Frame } from '@/components/shell/Frames';
import { FeeNotice } from '@/components/expert/FeeNotice';
import { MissionDetail } from '@/components/expert/MissionDetail';
import { PageHeader } from '@/components/ui/PageHeader';
import { clock } from '@/server/clock';
import { expertMission } from '@/server/expert/missions';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.expert-:caseId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// One mission of the expert (Phase 4, lot 4هـ; arts. 119, 120, 124 to 127, 625 and 631): a mission that is not his answers
// 404, as a file that does not exist.
export default async function ExpertMissionPage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('expert.mission', 'expert.missions.list');
  const { caseId } = await params;
  const now = clock.now();
  const mission = UUID.test(caseId) ? await expertMission(context.subject, caseId, now) : null;
  if (!mission) notFound();
  const t = translator(context.locale);
  const dict = dictionary(context.locale, ['errors.', 'common.', 'expert.', 'case.act.secret', 'case.amount']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.expert-:caseId')}>
        <p className="mt-2 text-text-muted">
          {t('expert.list.file', { number: mission.fileNumber })} — {mission.court}
        </p>
      </PageHeader>
      <FeeNotice t={t} />
      <MissionDetail t={t} mission={mission} dict={dict} now={now} />
    </Frame>
  );
}
