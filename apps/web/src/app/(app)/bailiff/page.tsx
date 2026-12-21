import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { dictionary } from '@/i18n/dictionary';
import { Frame } from '@/components/shell/Frames';
import { BailiffBox } from '@/components/bailiff/BailiffBox';
import { PageHeader } from '@/components/ui/PageHeader';
import { clock } from '@/server/clock';
import { bailiffBox, envelopeAttachments } from '@/server/envelopes/box';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.bailiff');

// «صندوق الطيات المسندة» (conception, «واجهة المفوض القضائي»; Phase 3, lot 6أ, decision 140): the envelopes dispatched
// to the bailiff or in progress, by the last day of service and the hearing. His own, and nothing of the file.
export default async function BailiffPage() {
  const context = await requirePage('bailiff', 'bailiff.envelopes.view');
  const t = translator(context.locale);
  const now = clock.now();
  const envelopes = await bailiffBox(context.subject, now);
  // F4-08: the brief served and its exhibits, each with its hash recorded in the order, for the envelopes of a brief alone.
  const attachments: Record<string, readonly { id: string; sha256: string; title: string | null }[]> = {};
  for (const e of envelopes) if (e.purpose === 'BRIEF') attachments[e.id] = await envelopeAttachments(e.id);
  const dict = dictionary(context.locale, ['errors.', 'bailiff.', 'case.act.secret']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.bailiff')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('bailiff.intro')}</p>
      </PageHeader>
      <BailiffBox envelopes={envelopes} attachments={attachments} now={now.toISOString()} t={t} dict={dict} />
    </Frame>
  );
}
