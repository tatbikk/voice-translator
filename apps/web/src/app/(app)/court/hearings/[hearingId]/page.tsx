import type { Metadata } from 'next';
import { ACTIONS, formatMoroccoDate, judgesHearing, MEMBERS_OF_PANEL, resolveLegalBasis } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { MinutesSection } from '@/components/case/MinutesSection';
import { HearingDay } from '@/components/court/HearingDay';
import { HearingRegisterCard } from '@/components/court/HearingRegister';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { PageHeader } from '@/components/ui/PageHeader';
import { clock } from '@/server/clock';
import { compositionChoices, modeChoice, sessionAct } from '@/server/hearings/acts';
import { minutesAwaiting } from '@/server/hearings/minutes';
import { hearingResource } from '@/server/hearings/resource';
import { maySignRegister, minutesPending, registerOf, registerPreview } from '@/server/hearings/register';
import { hearingRollOf } from '@/server/hearings/roll';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.court-hearings-:hearingId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// «جدول الجلسة» of one hearing (Phase 5, lot 5أ; arts. 90 and 108 to 110): for the judges of its panel and the hearing clerks of
// its court. A hearing that is not theirs answers as one that does not exist.
export default async function HearingDayPage({ params }: { params: Promise<{ hearingId: string }> }) {
  const context = await requirePage('hearing-day', 'hearing.roll.view', async () => {
    const { hearingId } = await params;
    return UUID.test(hearingId) ? hearingResource(hearingId) : null;
  });
  if (context.resource?.kind !== 'hearing') return null;
  const { snapshot } = context.resource;
  const now = clock.now();
  const [day, choices] = await Promise.all([hearingRollOf(context.subject, snapshot, now), compositionChoices(context.subject, snapshot, now)]);
  const t = translator(context.locale);
  const dict = dictionary(context.locale, ['errors.', 'common.', 'hearingDay.', 'case.act.secret']);
  const session = sessionAct(context.subject, snapshot, now);
  // Lot 5ج: the register, once the hearing is closed; its button to whoever signs it next, the minutes of every file signed.
  const raised = day.heldAt !== null;
  const [pending, register] = raised ? await Promise.all([minutesPending(day.hearingId), registerOf(context.subject, snapshot)]) : [0, null];
  const signsRegister = raised && pending === 0 && maySignRegister(context.subject, snapshot, now);
  const preview = signsRegister && register === null ? await registerPreview(snapshot) : null;
  // The minutes of a file another panel has since, which wait for the president of this hearing: here, for its page is no longer his.
  const awaiting = await minutesAwaiting(context.subject, snapshot, now);
  const minutesDict = awaiting.length === 0 ? {} : dictionary(context.locale, ['errors.', 'common.', 'case.act.secret', 'hearingMinutes.']);
  const minutesAct = (code: 'case.minutes.sign' | 'case.minutes.return') => {
    const rule = ACTIONS[code];
    if (!rule) throw new Error(`no action ${code}`);
    const lines = { effectLabel: t('actions.confirm.effect'), effect: t(rule.effectKey), notifiedLabel: t('actions.confirm.notified'), notified: t(rule.notifiedKey), basisLabel: t('actions.confirm.legalBasis'), basis: legalBasisText(t, resolveLegalBasis(rule, undefined)) };
    return { label: t(rule.labelKey), lines };
  };
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.court-hearings-:hearingId')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('hearingDay.intro', { date: formatMoroccoDate(day.startsAt) })}</p>
      </PageHeader>
      <HearingDay day={day} choices={choices} modes={modeChoice(context.subject, snapshot, now)} members={MEMBERS_OF_PANEL[snapshot.panelKind]} readsSheet={judgesHearing(context.subject, snapshot)} session={session} viewerId={context.subject.userId} t={t} dict={dict} />
      <div className="mt-8 empty:hidden">
        {awaiting.map((file) => (
          <MinutesSection key={file.caseFileId} t={t} dict={minutesDict} caseFileId={file.caseFileId} views={file.views} acts={{ 'case.minutes.sign': minutesAct('case.minutes.sign'), 'case.minutes.return': minutesAct('case.minutes.return') }} elsewhere={file.number} />
        ))}
      </div>
      <HearingRegisterCard t={t} dict={dict} hearingId={day.hearingId} raised={raised} pending={pending} register={register} preview={preview} signs={signsRegister} />
    </Frame>
  );
}
