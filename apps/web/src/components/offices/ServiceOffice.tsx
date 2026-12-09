import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import { CaseActionButton } from '@/components/case/CaseActionButton';
import { dateTime } from '@/components/case/format';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListCut, type ListCutLines } from '@/components/ui/ListCut';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import type { ReadyFile, TrackedEnvelope } from '@/server/offices/service';

// «مكتب التبليغ» (study, «واجهة كتابة الضبط»; Phase 3, شطر 5أ): «طيات جاهزة», a card per file with its ready
// envelopes and «تنفيذ», then «لوحة التتبع», a table of the envelopes on their way. Everything shown was read
// for the clerk's own court and decided by the core on each file.

const envelopeLabel = (t: Translator, e: { party: string; purpose: string; channel: string }) =>
  t('serviceOffice.envelopeLabel', { party: e.party, purpose: t(`case.services.purpose.${e.purpose}`), channel: t(`case.services.channel.${e.channel}`) });

export function ReadyEnvelopes({ readyFiles, cut, t, dict }: { readyFiles: readonly ReadyFile[]; cut: ListCutLines | null; t: Translator; dict: Dict }) {
  const numberLabel = t('common.caseNumberLabel');
  return (
    <section aria-labelledby="ready-title" className="mb-12">
      <h2 id="ready-title" className="mb-4 text-2xl">
        {t('serviceOffice.ready')}
      </h2>
      {readyFiles.length === 0 ? <EmptyState text={t('serviceOffice.readyEmpty')} /> : null}
      <ul className="space-y-6">
        {readyFiles.map((f) => (
          <li key={f.caseFileId} aria-labelledby={`ready-${f.caseFileId}`} className="card px-5 py-5">
            <h3 id={`ready-${f.caseFileId}`} className="text-xl">
              <a href={`/cases/${f.caseFileId}`}>
                <CaseNumber value={f.number} labelTemplate={numberLabel} />
              </a>
            </h3>
            <p className="mt-1 text-sm text-text-muted">{t('serviceOffice.envelopesOf', { count: f.envelopes.length })}</p>
            <ul className="mt-3 list-disc space-y-1 ps-5">
              {f.envelopes.map((e) => (
                <li key={e.id}>
                  {envelopeLabel(t, e)}
                  {e.hearingStartsAt ? <span className="block text-sm text-text-muted">{t('serviceOffice.hearing', { at: dateTime(t, e.hearingStartsAt) })}</span> : null}
                </li>
              ))}
            </ul>
            <div className="mt-5">
              <CaseActionButton
                caseFileId={f.caseFileId}
                code="case.envelopes.dispatch"
                kind="dispatch"
                label={t(f.dispatch.labelKey)}
                dict={dict}
                after="/service-office"
                dispatchEnvelopes={f.envelopes.map((e) => ({ id: e.id, label: envelopeLabel(t, e) }))}
                lines={{
                  effectLabel: t('actions.confirm.effect'),
                  effect: t(f.dispatch.effectKey),
                  notifiedLabel: t('actions.confirm.notified'),
                  notified: t(f.dispatch.notifiedKey),
                  basisLabel: t('actions.confirm.legalBasis'),
                  basis: legalBasisText(t, f.dispatch.basis),
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      <ListCut lines={cut} />
    </section>
  );
}

export function TrackingBoard({ trackedEnvelopes, cut, t }: { trackedEnvelopes: readonly TrackedEnvelope[]; cut: ListCutLines | null; t: Translator }) {
  const numberLabel = t('common.caseNumberLabel');
  const label = t('serviceOffice.trackingTable');
  return (
    <section aria-labelledby="tracking-title">
      <h2 id="tracking-title" className="mb-2 text-2xl">
        {t('serviceOffice.tracking')}
      </h2>
      <p className="mb-4 max-w-3xl text-text-muted">{t('serviceOffice.trackingIntro')}</p>
      {trackedEnvelopes.length === 0 ? (
        <EmptyState text={t('serviceOffice.trackingEmpty')} />
      ) : (
        <TableFrame label={label}>
          <table className={TABLE.table}>
            <caption className="sr-only">{label}</caption>
            <thead>
              <tr className={TABLE.headRow}>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.file')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.party')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.purpose')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.channel')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.agent')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.status')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.dispatched')}</th>
                <th scope="col" className={TABLE.th}>{t('serviceOffice.columns.days')}</th>
              </tr>
            </thead>
            <tbody>
              {trackedEnvelopes.map((e) => (
                <tr key={e.id} className={TABLE.row}>
                  <th scope="row" className={TABLE.rowHeader}>
                    <a href={`/cases/${e.caseFileId}`}>
                      <CaseNumber value={e.number} labelTemplate={numberLabel} />
                    </a>
                  </th>
                  <td className={TABLE.td}>{e.party}</td>
                  <td className={TABLE.td}>{t(`case.services.purpose.${e.purpose}`)}</td>
                  <td className={TABLE.td}>{t(`case.services.channel.${e.channel}`)}</td>
                  <td className={TABLE.td}>{e.agent ?? (e.channel === 'BAILIFF' ? t('serviceOffice.noAgent') : t('serviceOffice.notAgent'))}</td>
                  <td className={TABLE.td}>{t(`case.services.status.${e.status}`)}</td>
                  <td className={TABLE.td}>{dateTime(t, e.dispatchedAt)}</td>
                  <td className={TABLE.td}>{e.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      )}
      <ListCut lines={cut} />
    </section>
  );
}
