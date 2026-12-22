import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { MissionView } from '@/server/expert/missions';
import { dirhams } from '@/components/case/format';
import { LimitCounter } from './LimitCounter';

// What followed the expert's appointment (Phase 4, lot 4و; arts. 119, 120, 124, 126, 128 and 195 to 197), as he reads it: the
// challenges against him, what his returned report lacks, the extension he asked for, and his fees. No act here records a
// payment (art. 120).

export function MissionNews({ t, mission }: { t: Translator; mission: MissionView }) {
  return (
    <>
      {mission.suspended ? <p className="card border-s-4 border-s-elapsed px-5 py-4" data-testid="mission-suspended">{t('expert.suspended')}</p> : null}
      {mission.challenges.length > 0 ? (
        <section aria-labelledby="challenges-title">
          <h2 id="challenges-title" className="mb-3 text-xl">{t('expert.challenges.title')}</h2>
          <ul className="space-y-3">
            {mission.challenges.map((c, i) => (
              <li key={i} className="card px-5 py-4" data-testid="mission-challenge">
                <h3 className="text-base font-semibold">{t('expert.challenges.heading', { party: c.partyName, date: formatMoroccoDate(c.filedAt) })}</h3>
                <ul className="mt-1 list-disc ps-6">
                  {c.grounds.map((g) => <li key={g}>{t(`expert.ground.${g}`)}</li>)}
                </ul>
                <p className="mt-1 whitespace-pre-line">{t('expert.challenges.statement', { text: c.statement })}</p>
                <p className="mt-1 font-medium">{t(c.outcome ? `expert.challenges.${c.outcome}` : 'expert.challenges.pending')}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {mission.returned ? (
        <section aria-labelledby="returned-title" className="card px-5 py-4" data-testid="mission-returned">
          <h2 id="returned-title" className="text-xl">{t('expert.returned.title')}</h2>
          <p className="mt-2">{t('expert.returned.line', { date: formatMoroccoDate(mission.returned.returnedAt), days: mission.returned.days })}</p>
          <p className="mt-1 whitespace-pre-line">{mission.returned.reason}</p>
        </section>
      ) : null}
      {mission.extension ? (
        <section aria-labelledby="extension-title" className="card px-5 py-4" data-testid="mission-extension">
          <h2 id="extension-title" className="text-xl">{t('expert.extension.title')}</h2>
          <p className="mt-2">{t('expert.extension.line', { date: formatMoroccoDate(mission.extension.requestedAt), days: mission.extension.days })}</p>
          <p>{t(mission.extension.granted === null ? 'expert.extension.waiting' : mission.extension.granted ? 'expert.extension.granted' : 'expert.extension.refused')}</p>
        </section>
      ) : null}
    </>
  );
}

export function MissionFees({ t, mission, now }: { t: Translator; mission: MissionView; now: Date }) {
  const fees = mission.fees;
  if (!fees) return null;
  return (
    <section aria-labelledby="fees-title" data-testid="mission-fees">
      <h2 id="fees-title" className="mb-3 text-xl">{t('expert.fees.title')}</h2>
      <div className="card space-y-2 px-5 py-4">
        {fees.raiseDecided ? (
          <p>{fees.raiseDecided.grantedCents === null ? t('expert.fees.raiseRefused') : t('expert.fees.raiseGranted', { amount: dirhams(t, fees.raiseDecided.grantedCents) })}</p>
        ) : null}
        {fees.statement ? (
          <>
            <p>{t('expert.fees.statement', { date: formatMoroccoDate(fees.statement.filedAt), amount: dirhams(t, fees.statement.amountCents) })}</p>
            <p className="whitespace-pre-line text-sm">{t('expert.fees.detail', { detail: fees.statement.detail })}</p>
          </>
        ) : null}
        {fees.orderedAt && fees.amountCents !== null ? (
          <>
            <p>{t('expert.fees.ordered', { amount: dirhams(t, fees.amountCents), date: formatMoroccoDate(fees.orderedAt) })}</p>
            {fees.reason ? <p className="whitespace-pre-line text-sm">{t('expert.fees.reason', { reason: fees.reason })}</p> : null}
            {fees.finalCents !== null && fees.finalCents !== fees.amountCents ? <p>{t('expert.fees.final', { amount: dirhams(t, fees.finalCents) })}</p> : null}
            {fees.outstandingCents !== null && fees.outstandingCents > 0 ? <p className="font-medium">{t('expert.fees.outstanding', { amount: dirhams(t, fees.outstandingCents) })}</p> : null}
            {fees.objectionLimitEndsAt && fees.objectionLimitLastDay && !fees.authorizedAt ? (
              <div>
                <p className="text-sm font-semibold">{t('expert.fees.limit')}</p>
                <LimitCounter t={t} endsAt={fees.objectionLimitEndsAt} lastDay={fees.objectionLimitLastDay} now={now} />
              </div>
            ) : null}
            {fees.objected ? <p>{t('expert.fees.objected')}</p> : null}
            {fees.authorizedAt ? <p>{t('expert.fees.authorized', { date: formatMoroccoDate(fees.authorizedAt) })}</p> : null}
            {fees.paidCents !== null ? <p>{t('expert.fees.paid', { amount: dirhams(t, fees.paidCents) })}</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
