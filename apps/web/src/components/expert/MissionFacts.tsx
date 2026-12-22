import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { MissionSummary } from '@/server/expert/missions';
import { LimitCounter } from './LimitCounter';

/** The state of the deposit of a mission (art. 119), and its limit while it runs. */
export function DepositState({ t, mission, now }: { t: Translator; mission: MissionSummary; now: Date }) {
  if (mission.legalAid) return <>{t('expert.deposit.legalAid')}</>;
  if (mission.depositedAt) return <>{t('expert.deposit.done', { date: formatMoroccoDate(mission.depositedAt) })}</>;
  if (mission.depositLimitEndsAt && mission.depositLimitLastDay) return <LimitCounter t={t} endsAt={mission.depositLimitEndsAt} lastDay={mission.depositLimitLastDay} now={now} />;
  return <>{t('expert.deposit.notRunning')}</>;
}

/** The limit of the report (art. 124): the counter while it runs, what ended it once the report is deposited; nothing before. */
export function ReportLimit({ t, mission, now }: { t: Translator; mission: MissionSummary; now: Date }) {
  if (mission.state === 'REPORTED') return <>{t('expert.limit.met')}</>;
  if (!mission.reportLimitEndsAt || !mission.reportLimitLastDay) return null;
  return <LimitCounter t={t} endsAt={mission.reportLimitEndsAt} lastDay={mission.reportLimitLastDay} now={now} />;
}
