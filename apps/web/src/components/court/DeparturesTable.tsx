import type { Translator } from '@/i18n/translate';
import { dateTime } from '@/components/case/format';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import type { Departure } from '@/server/assignment/court-screens';

// The log of the cases where the proposal was departed from, and of the changes
// of the rapporteur, each with its reason (study, «شاشة قواعد التوزيع»; decision
// 113): the departure is lawful when it is reasoned and visible. Newest first.
export function DeparturesTable({ departures, t, numberLabel }: { departures: readonly Departure[]; t: Translator; numberLabel: string }) {
  if (departures.length === 0) return <EmptyState text={t('distribution.departures.empty')} />;
  return (
    <TableFrame label={t('distribution.departures')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('distribution.departures')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.header.number')}</th>
            <th scope="col" className={TABLE.th}>{t('distribution.departures.act')}</th>
            <th scope="col" className={TABLE.th}>{t('distribution.departures.judges')}</th>
            <th scope="col" className={TABLE.th}>{t('distribution.departures.reason')}</th>
            <th scope="col" className={TABLE.th}>{t('distribution.departures.by')}</th>
          </tr>
        </thead>
        <tbody>
          {departures.map((d) => (
            <tr key={d.id} className={TABLE.row}>
              <th scope="row" className={TABLE.rowHeader}>
                <a href={`/cases/${d.caseFileId}`}>
                  <CaseNumber value={d.number} labelTemplate={numberLabel} />
                </a>
              </th>
              <td className={TABLE.td}>
                {t(`distribution.departures.kind.${d.kind}`)}
                <span className="block text-sm text-text-muted">{dateTime(t, d.at)}</span>
              </td>
              <td className={TABLE.td}>
                {d.kind === 'OTHER'
                  ? t('distribution.departures.other', { proposed: d.proposedName ?? t('distribution.departures.none'), assigned: d.assignedName })
                  : t('distribution.departures.change', { previous: d.previousName ?? '—', assigned: d.assignedName })}
              </td>
              <td className={`${TABLE.td} whitespace-pre-line`}>{d.reason}</td>
              <td className={TABLE.td}>
                {d.actorName}
                {d.delegationId ? <span className="block text-sm text-text-muted">{t('distribution.departures.asDeputy')}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}
