import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { MissionSession } from '@/server/expert/missions';
import { dateTime, longDay } from '@/components/case/format';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';

/** The meetings of an expertise, the latest first, each with how every party and counsel called was served (art. 127). */
export function Sessions({ t, sessions, heading: Heading = 'h3' }: { t: Translator; sessions: readonly MissionSession[]; heading?: 'h3' | 'h6' }) {
  return (
    <ul className="space-y-4">
      {sessions.map((s) => {
        const date = formatMoroccoDate(s.meetingAt);
        const time = formatMoroccoTime(s.meetingAt);
        return (
          <li key={s.id} className="rounded border border-line px-4 py-3" data-testid="expert-session">
            <Heading className="text-base font-semibold">{t('expert.sessions.heading', { date, time })}</Heading>
            <p>{t('expert.sessions.place', { place: s.place })}</p>
            <p className="text-sm text-text-muted">
              {s.superseded
                ? t('expert.sessions.superseded')
                : s.minutesFiledAt
                  ? t('expert.sessions.minuted', { date: formatMoroccoDate(s.minutesFiledAt) })
                  : t('expert.sessions.open')}
              {s.conciliation ? ` — ${t(`expert.conciliation.${s.conciliation}`)}` : ''}
              {s.shortNotice ? ` — ${t('expert.sessions.shortNotice')}` : ''}
            </p>
            {s.service.length > 0 ? (
              <div className="mt-2">
                {s.shortNotice ? null : (
                  <p className="mb-2 text-sm">
                    {s.lastServiceDay ? t('expert.sessions.lastDay', { day: longDay(s.lastServiceDay) }) : t('expert.sessions.noLastDay')}
                    {s.lastServiceDayUncertain ? <span className="ms-2 text-text-muted">{t('common.provisionalValue')}</span> : null}
                  </p>
                )}
                <TableFrame label={t('expert.sessions.serviceTitle')}>
                  <table className={TABLE.table}>
                    <caption className="sr-only">{t('expert.sessions.serviceTitle')}</caption>
                    <thead>
                      <tr className={TABLE.headRow}>
                        <th scope="col" className={TABLE.th}>{t('expert.service.addressee')}</th>
                        <th scope="col" className={TABLE.th}>{t('expert.service.state')}</th>
                        <th scope="col" className={TABLE.th}>{t('expert.service.servedAt')}</th>
                        <th scope="col" className={TABLE.th}>{t('expert.service.inTime')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.service.map((e) => (
                        <tr key={`${e.partyId}-${String(e.counsel)}`} className={TABLE.row}>
                          <th scope="row" className={TABLE.rowHeader}>{t(e.counsel ? 'expert.service.counsel' : 'expert.service.party', { party: e.party })}</th>
                          <td className={TABLE.td}>{t(`case.services.status.${e.status}`)}</td>
                          <td className={TABLE.td}>{e.servedAt ? dateTime(t, e.servedAt) : '—'}</td>
                          <td className={TABLE.td}>{t(e.inTime ? 'expert.service.yes' : 'expert.service.no')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
