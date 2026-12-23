import { formatMoroccoDate, type HearingServiceState } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Deposit } from '@/server/hearings/deposits';
import type { CompositionView } from '@/server/hearings/roll';
import type { PartyService } from '@/server/hearings/service-state';

// What «جدول الجلسة» and «ورقة الجلسة» both show (lot 5أ): the composition of the hearing, the service of a party as a mark that
// always carries its words (never a colour alone), and one deposit in a line.

const TONE: Readonly<Record<HearingServiceState, string>> = {
  SERVED: 'border-success text-success',
  DEEMED_SERVED: 'border-success text-success',
  EXHAUSTED: 'border-line-strong text-text',
  CERTIFICATE_FILED: 'border-approaching text-approaching',
  ON_ITS_WAY: 'border-approaching text-approaching',
  REFUSED: 'border-elapsed text-elapsed',
  FAILED: 'border-elapsed text-elapsed',
  INFORMED: 'border-success text-success',
  SERVED_EARLIER: 'border-success text-success',
  NOT_CALLED: 'border-elapsed text-elapsed',
};

export const MARK = 'inline-block rounded border-2 px-2 text-sm font-semibold';

export function ServiceMark({ t, service }: { t: Translator; service: Pick<PartyService, 'state' | 'at'> }) {
  return (
    <>
      <span data-service={service.state} className={`${MARK} ${TONE[service.state]}`}>
        {t(`hearingDay.service.${service.state}`)}
      </span>
      {service.at ? <span className="ms-2 text-sm text-text-muted">{t('hearingDay.serviceAt', { date: formatMoroccoDate(service.at) })}</span> : null}
    </>
  );
}

export function depositLine(t: Translator, d: Deposit): string {
  const date = formatMoroccoDate(d.at);
  const line =
    d.kind === 'BRIEF'
      ? t('hearingDay.deposit.brief', { kind: t(`briefs.kind.${d.code}`), date, state: t(d.served ? 'hearingDay.served' : 'hearingDay.notServed') })
      : t('hearingDay.deposit.document', { kind: t(`case.docType.${d.code}`), date });
  return [line, ...(d.partyName ? [t('hearingDay.deposit.from', { party: d.partyName })] : []), ...(d.afterReady ? [t('hearingDay.afterReady')] : [])].join(' — ');
}

export function CompositionFacts({ t, composition }: { t: Translator; composition: CompositionView | null }) {
  if (!composition) return <p className="mt-3 rounded border border-s-4 border-approaching-bg border-s-approaching bg-approaching-bg px-4 py-3">{t('hearingDay.composition.none')}</p>;
  const single = composition.members.length === 0;
  return (
    <>
      <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-text-muted">{t(single ? 'hearingDay.composition.judge' : 'hearingDay.composition.president')}</dt>
          <dd>{composition.president.fullName}</dd>
        </div>
        {single ? null : (
          <div>
            <dt className="text-sm text-text-muted">{t('hearingDay.composition.members')}</dt>
            <dd>
              <ol className="list-decimal ps-5">
                {composition.members.map((m) => (
                  <li key={m.userId}>{m.fullName}</li>
                ))}
              </ol>
            </dd>
          </div>
        )}
        <div>
          <dt className="text-sm text-text-muted">{t('hearingDay.composition.clerk')}</dt>
          <dd>{composition.clerk.fullName}</dd>
        </div>
        {composition.reason ? (
          <div>
            <dt className="text-sm text-text-muted">{t('hearingDay.composition.reason')}</dt>
            <dd className="whitespace-pre-line">{composition.reason}</dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-2 text-sm text-text-muted">{t('hearingDay.composition.version', { version: composition.version, date: formatMoroccoDate(composition.fixedAt) })}</p>
    </>
  );
}
