import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { HearingRolls } from '@/components/court/HearingRolls';
import { PageHeader } from '@/components/ui/PageHeader';
import { subjectCourt } from '@/server/assignment/delegations';
import { courtRolls } from '@/server/cases/hearing-roll';
import { clock } from '@/server/clock';
import { hearingsFollowedBy } from '@/server/hearings/resource';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.court-hearing-roll');

// «جدول الجلسة» (art. 90; study, «جدول الجلسة»; Phase 3, lot 4هـ, memo row 43): each hearing of the
// subject's court from today on, with the latest version of its roll: the files listed in it by
// number, its panel, room and time, never a party. For the court's side of the court and its
// prosecution, to which each roll is told; never counsel nor a party, whose page «جدول الجلسات»
// stays the public one.
export default async function HearingRollPage() {
  const context = await requirePage('hearing-roll', 'court.hearing-roll.view', (subject) => subjectCourt(subject));
  const t = translator(context.locale);
  const court = context.resource;
  if (court?.kind !== 'court') return null;
  const now = clock.now();
  const { hearings, cut } = await courtRolls(court.courtId, now);
  // «فتح جدول الجلسة» only where the core lets the reader follow that hearing: a judge of its panel, or a hearing clerk.
  const openable = await hearingsFollowedBy(context.subject, hearings.map((h) => h.hearingId), now);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.court-hearing-roll')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('hearingRoll.intro')}</p>
      </PageHeader>
      <HearingRolls hearings={hearings} cut={cut} openable={openable} t={t} numberLabel={t('common.caseNumberLabel')} />
    </Frame>
  );
}
