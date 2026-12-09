import type { Metadata } from 'next';
import { ACTIONS, formatMoroccoDate, formatMoroccoTime, resolveLegalBasis } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator, type Translator } from '@/i18n/translate';
import { OutageAct, type OutageActKind, type OutageActLabels } from '@/components/outages/OutageAct';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';
import { registerRows } from '@/server/outages/notice';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.admin-outages');

type OutageCode = 'admin.outages.record' | 'admin.outages.end' | 'admin.outages.bulletin';

/** The confirmation window of an act of the register: its effect, who is told, and its article. */
function linesOf(t: Translator, code: OutageCode) {
  const rule = ACTIONS[code];
  return {
    title: t(rule.labelKey),
    effectLabel: t('actions.confirm.effect'),
    effect: t(rule.effectKey),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(rule.notifiedKey),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
}

// «سجل الأعطال» (system administrator; Phase 3, lot «سجل الأعطال والشهادة الورقية»; decisions 110, 111 and 137;
// art. 639): the register newest first, with how many limits each outage extended (a count, never a file), the form
// «تسجيل عطب», and on each row «إنهاء العطب» while it is ongoing and «تسجيل مرجع البلاغ» once it has ended without one.
// Each act asks for a fresh identity check, as the acts on an account do.
export default async function OutagesPage() {
  const context = await requirePage('admin.outages', 'admin.outages.list');
  const t = translator(context.locale);
  const rows = await registerRows();
  const messages = dictionary(context.locale, ['errors.']);
  const labels: OutageActLabels = {
    startedAt: t('admin.outages.startedAt'),
    endedAtOptional: t('admin.outages.endedAtOptional'),
    endedAt: t('admin.outages.endedAt'),
    endedAtHint: t('admin.outages.endedAtHint'),
    reference: t('admin.outages.reference'),
    referenceHint: t('admin.outages.referenceHint'),
    zone: t('admin.outages.zone'),
    reauthNeeded: t('admin.account.reauthNeeded'),
    reauthLink: t('admin.form.reauthLink'),
    reauthNext: '/admin/outages',
  };
  const act = (kind: OutageActKind, code: OutageCode, path: string, variant: 'primary' | 'secondary') => (
    <OutageAct
      kind={kind}
      path={path}
      label={t(ACTIONS[code].labelKey)}
      lines={linesOf(t, code)}
      labels={labels}
      messages={messages}
      variant={variant}
    />
  );
  const dateTime = (d: Date) => t('common.dateTime', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.admin-outages')} intro={t('admin.outages.intro')} />
      <section aria-labelledby="outage-new" className="card mb-8 max-w-3xl px-5 py-5">
        <h2 id="outage-new" className="text-lg font-semibold">
          {t('admin.outages.new')}
        </h2>
        {act('record', 'admin.outages.record', '/api/v1/admin/outages', 'primary')}
      </section>
      {rows.length === 0 ? (
        <EmptyState text={t('admin.outages.empty')} />
      ) : (
        <TableFrame label={t('admin.outages.table')}>
          <table className={`${TABLE.table} min-w-[52rem]`}>
            <caption className="sr-only">{t('admin.outages.table')}</caption>
            <thead>
              <tr className={TABLE.headRow}>
                <th scope="col" className={TABLE.th}>{t('admin.outages.columns.start')}</th>
                <th scope="col" className={TABLE.th}>{t('admin.outages.columns.end')}</th>
                <th scope="col" className={TABLE.th}>{t('admin.outages.columns.bulletin')}</th>
                <th scope="col" className={TABLE.th}>{t('admin.outages.columns.limits')}</th>
                <th scope="col" className={TABLE.th}>{t('admin.outages.columns.acts')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={TABLE.row} data-testid="outage-row">
                  <td className={TABLE.td}>{dateTime(r.startedAt)}</td>
                  <td className={TABLE.td}>{r.endedAt ? dateTime(r.endedAt) : t('admin.outages.ongoing')}</td>
                  <td className={TABLE.td}>
                    {r.bulletinReference !== null ? <bdi dir="auto">{r.bulletinReference}</bdi> : t('admin.outages.noBulletin')}
                  </td>
                  <td className={TABLE.td}>
                    <span className="tabular-nums">{r.limits}</span>
                  </td>
                  <td className={TABLE.td}>
                    {r.endedAt === null ? act('end', 'admin.outages.end', `/api/v1/admin/outages/${r.id}/end`, 'secondary') : null}
                    {r.endedAt !== null && r.bulletinReference === null
                      ? act('bulletin', 'admin.outages.bulletin', `/api/v1/admin/outages/${r.id}/bulletin`, 'secondary')
                      : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      )}
    </Frame>
  );
}
