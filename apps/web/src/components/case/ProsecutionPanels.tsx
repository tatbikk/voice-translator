import type { ReactNode } from 'react';
import { formatMoroccoDate } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { DeadlineCounter } from '@/components/ui/DeadlineCounter';
import { LimitCounter } from '@/components/expert/LimitCounter';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import type { IncompetenceTrack, LimitView, PresentationView } from '@/server/prosecution/view';
import { dateTime, longDay } from './format';

// «عرض الملف على النيابة العامة» and «مسار الدفع بعدم الاختصاص النوعي» on the case page (arts. 20 and 27; lot 4ز). Each shows
// only what the server gave the reader (server/prosecution/view): nothing is computed from anything else, and nothing says
// that something is hidden. A panel with neither a view nor a button is not there.

const fileOf = (caseFileId: string, documentId: string) => `/api/v1/cases/${caseFileId}/documents/${documentId}/file`;

/** A limit of the file as its counters show one: met or closed written out, else its state by its end. */
function Limit({ t, limit, now }: { t: Translator; limit: LimitView; now: Date }) {
  if (limit.state === 'MET' || limit.state === 'CLOSED') {
    return <DeadlineCounter state="running" stateLabel={t(`case.deadlines.state.${limit.state === 'MET' ? 'met' : 'closed'}`)} untilText={t('expert.limit.lastDay', { day: longDay(limit.lastDay) })} />;
  }
  return <LimitCounter t={t} endsAt={limit.endsAt} lastDay={limit.lastDay} now={now} />;
}

function Panel({ id, title, buttons, children }: { id: string; title: string; buttons: readonly ReactNode[]; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} data-testid={id} className="card mb-8 px-5 py-5">
      <h2 id={`${id}-title`} className="text-xl">{title}</h2>
      {children}
      {buttons.length > 0 ? <div className="mt-4 flex flex-wrap gap-3 border-t border-line pt-4">{buttons}</div> : null}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function PresentationPanel({ t, caseFileId, presentation, now, buttons }: { t: Translator; caseFileId: string; presentation: PresentationView | null; now: Date; buttons: readonly ReactNode[] }) {
  if (!presentation && buttons.length === 0) return null;
  return (
    <Panel id="presentation-panel" title={t('case.prosecution.title')} buttons={buttons}>
      {presentation ? (
        <>
          <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
            <Fact label={t('case.prosecution.presentedOn')}>{dateTime(t, presentation.presentedAt)}</Fact>
            <Fact label={t('case.prosecution.receivedOn')}>{presentation.receivedAt ? dateTime(t, presentation.receivedAt) : t('case.prosecution.awaitingReceipt')}</Fact>
            {presentation.requestedAt && presentation.requestedDays !== null ? (
              <Fact label={t('case.prosecution.requested')}>{t('case.prosecution.requestedLine', { days: presentation.requestedDays, date: formatMoroccoDate(presentation.requestedAt) })}</Fact>
            ) : null}
            {presentation.grantedDays !== null ? (
              <Fact label={t('case.prosecution.granted')}>
                <span className="block">{t('case.prosecution.grantedLine', { days: presentation.grantedDays })}</span>
                {presentation.limit ? <Limit t={t} limit={presentation.limit} now={now} /> : null}
              </Fact>
            ) : null}
          </dl>
          {presentation.conclusions.length > 0 ? (
            <>
              <h3 className="mt-4 text-base font-semibold">{t('case.prosecution.conclusions')}</h3>
              <ul className="mt-1 space-y-1.5">
                {presentation.conclusions.map((c) => (
                  <li key={c.documentId} data-testid="conclusions">
                    <a href={fileOf(caseFileId, c.documentId)}>{t('case.prosecution.conclusionsLink', { date: formatMoroccoDate(c.filedAt) })}</a>
                    {c.late ? <span className="ms-2 inline-block rounded border-2 border-approaching px-2 text-sm font-semibold text-approaching">{t('case.prosecution.late')}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <p className="mt-3 text-text-muted">{t('case.prosecution.notPresented')}</p>
      )}
    </Panel>
  );
}

const STEP = 'border-s-4 ps-4';

function Step({ title, done, children }: { title: string; done: boolean; children?: ReactNode }) {
  return (
    <li className={`${STEP} ${done ? 'border-ink-600' : 'border-line'}`}>
      <p className="font-semibold">{title}</p>
      {children}
    </li>
  );
}

export function IncompetencePanel({ t, caseFileId, track, now, buttons }: { t: Translator; caseFileId: string; track: IncompetenceTrack | null; now: Date; buttons: readonly ReactNode[] }) {
  if (!track && buttons.length === 0) return null;
  return (
    <Panel id="incompetence-panel" title={t('case.incompetence.title')} buttons={buttons}>
      {track ? (
        <>
          <ol className="mt-3 space-y-4">
            <Step title={t('case.incompetence.step.raised')} done>
              <p>
                {track.mode === 'EX_OFFICIO'
                  ? t('case.incompetence.raisedByCourt')
                  : track.brief
                    ? t('case.incompetence.raisedByParty', { party: track.brief.partyName })
                    : t('case.incompetence.raisedInBrief')}
              </p>
              <p className="text-sm text-text-muted">{t('case.incompetence.raisedOnDay', { date: longDay(track.raisedOn) })}</p>
            </Step>
            <Step title={t('case.incompetence.step.presented')} done>
              <p className="text-sm text-text-muted">{t('case.incompetence.presentedOnDay', { date: formatMoroccoDate(track.confirmedAt) })}</p>
            </Step>
            <Step title={t('case.incompetence.step.eightDays')} done={track.judgment !== null}>
              <p>
                {t('case.incompetence.eightDaysRule')}
                <ProvisionalMark text={t('common.provisionalValue')} />
              </p>
              {track.limit ? <Limit t={t} limit={track.limit} now={now} /> : null}
              {track.limit?.state === 'LAPSED' ? <p className="mt-1 text-sm">{t('case.incompetence.lapsed')}</p> : null}
            </Step>
            <Step title={t('case.incompetence.step.judgment')} done={track.judgment !== null}>
              {track.judgment ? (
                <div data-testid="incompetence-judgment">
                  <p>{t('case.incompetence.entered', { date: longDay(track.judgment.date) })}</p>
                  <p className="font-semibold">{t(track.judgment.competent ? 'case.incompetence.competent' : 'case.incompetence.incompetent')}</p>
                  <p className="whitespace-pre-line">{t('case.incompetence.operativeLine', { text: track.judgment.operative })}</p>
                  {track.judgment.copyDocumentId ? <p className="text-sm"><a href={fileOf(caseFileId, track.judgment.copyDocumentId)}>{t('case.incompetence.copy')}</a></p> : null}
                </div>
              ) : (
                <p className="text-sm text-text-muted">{t('case.incompetence.awaitingJudgment')}</p>
              )}
            </Step>
          </ol>
          <h3 className="mt-5 text-base font-semibold">{t('case.incompetence.later.title')}</h3>
          <ul className="mt-1 list-disc space-y-1 ps-6 text-sm text-text-muted">
            <li>{t('case.incompetence.later.appeal')}</li>
            <li>{t('case.incompetence.later.transmission')}</li>
            <li>{t('case.incompetence.later.ruling')}</li>
          </ul>
        </>
      ) : (
        <p className="mt-3 text-text-muted">{t('case.incompetence.none')}</p>
      )}
    </Panel>
  );
}
