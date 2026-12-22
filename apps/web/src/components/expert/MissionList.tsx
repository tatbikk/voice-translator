import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { MissionSummary } from '@/server/expert/missions';
import { EmptyState } from '@/components/ui/EmptyState';
import { DepositState, ReportLimit } from './MissionFacts';

// «فضاء الخبير» (Phase 4, lot 4هـ; arts. 119, 120 and 124): the missions given to the expert, those that await him first. A
// mission declined or ended has no page to open.

export const HAS_PAGE: readonly MissionSummary['state'][] = ['APPOINTED', 'ACCEPTED', 'OPEN', 'REPORTED', 'RETURNED', 'SUSPENDED'];

export function specialtyText(t: Translator, mission: MissionSummary): string {
  return mission.specialty ? t(`investigations.specialty.${mission.specialty}`) : t('expert.specialty.none');
}

export function MissionList({ t, missions, now }: { t: Translator; missions: readonly MissionSummary[]; now: Date }) {
  if (missions.length === 0) return <EmptyState text={t('expert.list.empty')} />;
  return (
    <ul className="space-y-4">
      {missions.map((m) => (
        <li key={m.investigationId} className="card px-5 py-4" data-testid="expert-mission" data-state={m.state}>
          <h2 className="text-lg">
            {HAS_PAGE.includes(m.state) ? (
              <a href={`/expert/${m.caseFileId}`}>{t('expert.list.file', { number: m.fileNumber })}</a>
            ) : (
              t('expert.list.file', { number: m.fileNumber })
            )}
          </h2>
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_1fr]">
            <dt className="font-semibold text-ink-800">{t('expert.field.court')}</dt>
            <dd>{m.court}</dd>
            <dt className="font-semibold text-ink-800">{t('expert.field.specialty')}</dt>
            <dd>{specialtyText(t, m)}</dd>
            <dt className="font-semibold text-ink-800">{t('expert.field.ordered')}</dt>
            <dd>{formatMoroccoDate(m.orderedAt)}</dd>
            <dt className="font-semibold text-ink-800">{t('expert.field.state')}</dt>
            <dd>{t(`expert.state.${m.state}`)}</dd>
            <dt className="font-semibold text-ink-800">{t('expert.field.deposit')}</dt>
            <dd>
              <DepositState t={t} mission={m} now={now} />
            </dd>
            {m.reportLimitEndsAt || m.state === 'REPORTED' ? (
              <>
                <dt className="font-semibold text-ink-800">{t('expert.field.reportLimit')}</dt>
                <dd>
                  <ReportLimit t={t} mission={m} now={now} />
                </dd>
              </>
            ) : null}
          </dl>
        </li>
      ))}
    </ul>
  );
}
