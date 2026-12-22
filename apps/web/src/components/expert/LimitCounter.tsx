import type { Translator } from '@/i18n/translate';
import { longDay } from '@/components/case/format';
import { DeadlineCounter, type DeadlineState } from '@/components/ui/DeadlineCounter';

const APPROACHING_MS = 3 * 86_400_000;

/** A limit of the expert's mission as the other counters show one: its state written out, and its last day. */
export function LimitCounter({ t, endsAt, lastDay, now }: { t: Translator; endsAt: Date; lastDay: string; now: Date }) {
  const left = endsAt.getTime() - now.getTime();
  const state: DeadlineState = left <= 0 ? 'elapsed' : left <= APPROACHING_MS ? 'approaching' : 'running';
  return <DeadlineCounter state={state} stateLabel={t(`case.deadlines.state.${state}`)} untilText={t('expert.limit.lastDay', { day: longDay(lastDay) })} />;
}
