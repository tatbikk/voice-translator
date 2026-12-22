import type { ReactNode } from 'react';
import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { InvestigationRow, RegisterFees } from '@/server/investigations/view';
import { dirhams, longDay } from '@/components/case/format';
import { LimitCounter } from '@/components/expert/LimitCounter';

// What happened to a measure after its order (Phase 4, lot 4و; arts. 118 to 120, 123 to 128 and 195 to 197), as the register
// reads it: the challenges and their rulings, the returns of the report, the extension asked, the fees and their payment.
// What the reader may not read is already empty in the row.

export function Fact({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-4" {...(testId ? { 'data-testid': testId } : {})}>
      <dt className="font-semibold text-ink-800">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function IncidentFacts({ t, row }: { t: Translator; row: InvestigationRow }) {
  const reason = (text: string) => <span className="whitespace-pre-line">{text}</span>;
  return (
    <>
      {row.byAgreement ? <Fact label={t('investigations.field.byAgreement')}>{t('investigations.byAgreement')}</Fact> : null}
      {row.replacementGround ? <Fact label={t('investigations.field.replacement')} testId="investigation-replacement">{t(`expert.replacementGround.${row.replacementGround}`)}</Fact> : null}
      {row.recusal ? (
        <Fact label={t('investigations.field.recusal')}>
          {t('investigations.recusal.line', { date: formatMoroccoDate(row.recusal.at) })}
          {row.recusal.grounds.map((g) => <span key={g} className="block">{t(`expert.ground.${g}`)}</span>)}
          {row.recusal.reason ? <span className="block">{reason(row.recusal.reason)}</span> : null}
        </Fact>
      ) : null}
      {row.extension ? (
        <Fact label={t('investigations.field.extension')}>
          {reason(t('investigations.extension.line', { date: formatMoroccoDate(row.extension.requestedAt), days: row.extension.days, reason: row.extension.reason }))}
          <span className="block text-text-muted">{t(row.extension.granted === null ? 'investigations.extension.waiting' : row.extension.granted ? 'investigations.extension.granted' : 'investigations.extension.refused')}</span>
        </Fact>
      ) : null}
      {row.returns.length > 0 ? (
        <Fact label={t('investigations.field.returns')} testId="investigation-returns">
          {row.returns.map((r, i) => (
            <span key={i} className="block">
              {reason(t('investigations.return.line', { date: formatMoroccoDate(r.returnedAt), days: r.days, reason: r.reason }))}
              <span className="block text-text-muted">{r.supplementedAt ? t('investigations.return.done', { date: formatMoroccoDate(r.supplementedAt) }) : t('investigations.return.waiting')}</span>
            </span>
          ))}
        </Fact>
      ) : null}
      {row.exhaustedPartyNames.length > 0 ? <Fact label={t('investigations.field.exhausted')}>{row.exhaustedPartyNames.join(t('expert.listSeparator'))}</Fact> : null}
      {row.feeRaiseDecision ? (
        <Fact label={t('investigations.field.feeRaiseDecision')}>
          {row.feeRaiseDecision.grantedCents === null
            ? t('investigations.feeRaise.refused', { date: formatMoroccoDate(row.feeRaiseDecision.at) })
            : t('investigations.feeRaise.granted', { amount: dirhams(t, row.feeRaiseDecision.grantedCents), date: formatMoroccoDate(row.feeRaiseDecision.at) })}
        </Fact>
      ) : null}
      {row.feeStatement ? (
        <Fact label={t('investigations.field.feeStatement')}>
          {reason(t('investigations.feeStatement.line', { date: formatMoroccoDate(row.feeStatement.at), amount: dirhams(t, row.feeStatement.amountCents), detail: row.feeStatement.detail }))}
        </Fact>
      ) : null}
    </>
  );
}

/** The challenges of the expert, each with its ruling or the five days the court has for it, and the rapporteur's buttons. */
export function Challenges({ t, row, now, acts }: { t: Translator; row: InvestigationRow; now: Date; acts?: (challengeId: string) => ReactNode }) {
  if (row.challenges.length === 0) return null;
  return (
    <div className="mt-4" data-testid="investigation-challenges">
      <h5 className="mb-2 font-semibold text-ink-800">{t('investigations.field.challenges')}</h5>
      <ul className="space-y-3">
        {row.challenges.map((c) => (
          <li key={c.id} className="rounded border border-line px-4 py-3" data-testid="challenge" data-outcome={c.outcome ?? 'PENDING'}>
            <h6 className="font-semibold">{t('investigations.challenge.heading', { party: c.partyName, date: formatMoroccoDate(c.filedAt) })}</h6>
            <ul className="mt-1 list-disc ps-6 text-sm">
              {c.grounds.map((g) => <li key={g}>{t(`expert.ground.${g}`)}</li>)}
            </ul>
            <p className="mt-1 whitespace-pre-line text-sm">{t('investigations.challenge.statement', { text: c.statement })}</p>
            <p className="mt-1">
              {c.outcome && c.rulingDate ? t(c.outcome === 'UPHELD' ? 'investigations.challenge.upheld' : 'investigations.challenge.dismissed', { date: longDay(c.rulingDate) }) : t('investigations.challenge.pending')}
            </p>
            {c.operative ? <p className="mt-1 whitespace-pre-line text-sm">{t('investigations.challenge.operative', { text: c.operative })}</p> : null}
            {!c.outcome && c.rulingLimitEndsAt && c.rulingLimitLastDay ? (
              <>
                <LimitCounter t={t} endsAt={c.rulingLimitEndsAt} lastDay={c.rulingLimitLastDay} now={now} />
                <p className="text-sm text-text-muted">{t('investigations.challenge.limit')}</p>
              </>
            ) : null}
            {acts && !c.outcome ? <div className="mt-2 flex flex-wrap gap-3">{acts(c.id)}</div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The order that fixed the fees, each one's ten days, the objections, the leave to pay and the payment (arts. 120 and 195 to 197). */
export function FeeFacts({ t, fees, now }: { t: Translator; fees: RegisterFees; now: Date }) {
  return (
    <div className="mt-4 space-y-2 rounded border border-line px-4 py-3" data-testid="investigation-fees">
      <h5 className="font-semibold text-ink-800">{t('investigations.fees.title')}</h5>
      <p>{t('investigations.fees.ordered', { amount: dirhams(t, fees.amountCents), date: formatMoroccoDate(fees.orderedAt) })}</p>
      <p className="whitespace-pre-line text-sm">{t('investigations.fees.reason', { reason: fees.reason })}</p>
      {fees.finalCents !== fees.amountCents ? <p>{t('investigations.fees.final', { amount: dirhams(t, fees.finalCents) })}</p> : null}
      {fees.outstandingCents > 0 ? <p className="font-medium">{t('investigations.fees.outstanding', { amount: dirhams(t, fees.outstandingCents) })}</p> : null}
      {fees.limits.map((l, i) => (
        <div key={i}>
          <p className="text-sm font-semibold">{l.partyId === null ? t('investigations.fees.expertLimit') : t('investigations.fees.limit', { party: l.partyName ?? '' })}</p>
          {l.lastDay ? <LimitCounter t={t} endsAt={l.endsAt} lastDay={l.lastDay} now={now} /> : null}
        </div>
      ))}
      {fees.objections.map((o, i) => (
        <p key={i} className="whitespace-pre-line text-sm" data-testid="fee-objection">
          {o.partyId === null
            ? t('investigations.fees.expertObjection', { date: formatMoroccoDate(o.filedAt), reason: o.reason })
            : t('investigations.fees.objection', { party: o.partyName ?? '', date: formatMoroccoDate(o.filedAt), reason: o.reason })}
          <span className="block text-text-muted">{o.ruledAt ? t('investigations.fees.objectionRuled', { date: formatMoroccoDate(o.ruledAt) }) : t('investigations.fees.objectionPending')}</span>
        </p>
      ))}
      {fees.authorizedAt ? <p>{t('investigations.fees.authorized', { date: formatMoroccoDate(fees.authorizedAt) })}</p> : null}
      {fees.paidAt && fees.paidCents !== null ? <p data-testid="fees-paid">{t('investigations.fees.paid', { date: formatMoroccoDate(fees.paidAt), amount: dirhams(t, fees.paidCents) })}</p> : null}
      {fees.remainderCents !== null && fees.remainderCents > 0 ? <p>{t('investigations.fees.remainder', { amount: dirhams(t, fees.remainderCents) })}</p> : null}
    </div>
  );
}
