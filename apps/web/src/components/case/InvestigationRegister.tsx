import type { ReactNode } from 'react';
import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { InvestigationRow } from '@/server/investigations/view';
import { cx } from '@/components/ui/cx';
import { dirhams, longDay } from '@/components/case/format';

// «سجل إجراءات التحقيق» (Phase 4, lot 4د; ت-311; arts. 105, 116 to 119 and 123): each measure of the file the reader may open,
// the latest first: its kind and its date, its source (marked «حكم تمهيدي» when it is the operative part of the panel's
// judgment, art. 117), its numbered points (technical questions for an expertise), its expert, its sum in dirhams or the
// mark of legal aid, the party charged, the state of the deposit with the last day of its limit, the reference of the
// operation, the other party authorized, and how it ended. Everything is read from the measure; the page only words it.

const TAG = 'inline-block rounded border-2 px-2 text-sm font-semibold';

/** The state of the deposit, in a sentence. */
function depositText(t: Translator, row: InvestigationRow, now: Date): string {
  if (row.legalAid) return t('investigations.deposit.legalAid');
  if (row.depositedAt) return t('investigations.deposit.done', { date: formatMoroccoDate(row.depositedAt) });
  if (row.state !== 'ONGOING') return t('investigations.deposit.never');
  if (!row.depositLimitLastDay || !row.depositLimitEndsAt) return t('investigations.deposit.notServed');
  const day = longDay(row.depositLimitLastDay);
  return t(row.depositLimitEndsAt.getTime() <= now.getTime() ? 'investigations.deposit.lapsed' : 'investigations.deposit.running', { day });
}

function stateText(t: Translator, row: InvestigationRow): string {
  const date = row.endedAt ? formatMoroccoDate(row.endedAt) : '';
  if (row.state === 'HELD') return t('investigations.state.HELD', { date: row.heldOn ? longDay(row.heldOn) : date });
  if (row.state === 'ABANDONED' || row.state === 'WITHDRAWN') return t(`investigations.state.${row.state}`, { date });
  return t(`investigations.state.${row.state}`);
}

function Fact({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-4" {...(testId ? { 'data-testid': testId } : {})}>
      <dt className="font-semibold text-ink-800">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function InvestigationRegister({ t, caseId, rows, now, children }: { t: Translator; caseId: string; rows: readonly InvestigationRow[]; now: Date; children?: ReactNode }) {
  return (
    <section aria-labelledby="investigations-title" className="mb-8" data-testid="investigation-register">
      <h3 id="investigations-title" className="mb-1 text-lg">{t('investigations.register.title')}</h3>
      <p className="mb-3 text-sm text-text-muted">{t('investigations.register.intro')}</p>
      {children ? <div className="mb-4 flex flex-wrap gap-3">{children}</div> : null}
      {rows.length === 0 ? <p className="text-text-muted">{t('investigations.register.empty')}</p> : null}
      <ul className="space-y-4">
        {rows.map((r) => (
          <li key={r.id} className="card px-5 py-4" data-testid="investigation" data-state={r.state}>
            <h4 className="text-base font-semibold">
              {t('investigations.register.heading', { kind: t(`investigations.kind.${r.kind}`), date: formatMoroccoDate(r.orderedAt) })}
              {r.source === 'PRELIMINARY_JUDGMENT' ? <span className={cx(TAG, 'ms-2 border-ink-700 text-ink-800')}>{t('investigations.source.mark')}</span> : null}
            </h4>
            <dl className="mt-3 space-y-2">
              <Fact label={t('investigations.field.source')}>
                {t(`investigations.source.${r.source}`)}
                {r.judgmentDate ? <span className="ms-2 text-text-muted">{t('investigations.field.judgmentDate')}: {longDay(r.judgmentDate)}</span> : null}
              </Fact>
              <Fact label={t('investigations.field.requestedBy')}>{r.requestedByName ?? t('investigations.requestedBy.court')}</Fact>
              <Fact label={t(r.kind === 'EXPERTISE' ? 'investigations.field.questions' : 'investigations.field.points')}>
                <ol className="list-decimal space-y-1 ps-6">
                  {r.points.length === 0 ? <li className="list-none text-text-muted">—</li> : r.points.map((p, i) => <li key={i} className="whitespace-pre-line">{p}</li>)}
                </ol>
              </Fact>
              {r.kind === 'EXPERTISE' ? (
                <Fact label={t('investigations.field.expert')}>
                  {r.expert ? t('investigations.expert.line', { name: r.expert.fullName, specialty: t(`investigations.specialty.${r.expert.specialty}`) }) : t('investigations.expert.none')}
                </Fact>
              ) : null}
              <Fact label={t('investigations.field.sum')} testId="investigation-sum">
                {r.legalAid ? t('investigations.sum.legalAid') : r.amountCents === null ? t('investigations.sum.none') : dirhams(t, r.amountCents)}
              </Fact>
              <Fact label={t('investigations.field.depositParty')}>{r.depositPartyName ?? '—'}</Fact>
              <Fact label={t('investigations.field.deposit')} testId="investigation-deposit-state">{depositText(t, r, now)}</Fact>
              {r.operationRef ? (
                <Fact label={t('investigations.field.operation')} testId="investigation-operation">
                  <bdi className="ltr-run" dir="ltr">{r.operationRef}</bdi>
                </Fact>
              ) : null}
              {r.otherDepositPartyName ? <Fact label={t('investigations.field.other')}>{r.otherDepositPartyName}</Fact> : null}
              <Fact label={t('investigations.field.state')}>{stateText(t, r)}</Fact>
            </dl>
            {r.orderDocumentId ? <p className="mt-3 text-sm"><a href={`/api/v1/cases/${caseId}/documents/${r.orderDocumentId}/file`}>{t('investigations.register.orderFile')}</a></p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
