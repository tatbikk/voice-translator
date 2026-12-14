import type { Metadata } from 'next';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { dateTime } from '@/components/case/format';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { ListCut } from '@/components/ui/ListCut';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { clock } from '@/server/clock';
import { receiptsOf } from '@/server/filings/receipts';
import { pageFrom, pageHref } from '@/server/lists/paging';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.receipts');

// «سجل الوصولات» (conception, line 191; arts. 628 and 629; Phase 3, lot 8): the receipts of deposit and of payment and
// the receipt notices of the files the user may open, by file then by date, a page at a time (?page=N); each opens the
// document through the route the file's page uses.
export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('receipts', 'receipts.list');
  const t = translator(context.locale);
  const page = await receiptsOf(context.subject, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() }, pageFrom((await searchParams).page));
  const rows = page.rows;
  const cut = listCutLines(t, page, { list: t('screens.receipts'), hrefFor: (n) => pageHref('/receipts', { page: page.page }, 'page', n) });
  const numberLabel = t('common.caseNumberLabel');
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.receipts')} />
      <p className="mb-4 max-w-3xl text-text-muted">{t('receipts.intro')}</p>
      {rows.length === 0 ? (
        <EmptyState text={t('receipts.empty')} />
      ) : (
        <TableFrame label={t('screens.receipts')}>
          <table className={TABLE.table}>
            <caption className="sr-only">{t('screens.receipts')}</caption>
            <thead>
              <tr className={TABLE.headRow}>
                <th scope="col" className={TABLE.th}>{t('receipts.columns.number')}</th>
                <th scope="col" className={TABLE.th}>{t('receipts.columns.kind')}</th>
                <th scope="col" className={TABLE.th}>{t('receipts.columns.issuedAt')}</th>
                <th scope="col" className={TABLE.th}>{t('receipts.columns.document')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.documentId} className={TABLE.row}>
                  <th scope="row" className={TABLE.rowHeader}>
                    <a href={`/cases/${r.caseFileId}`}>
                      <CaseNumber value={r.number} labelTemplate={numberLabel} />
                    </a>
                  </th>
                  <td className={TABLE.td}>{t(`receipts.kind.${r.docType}`)}</td>
                  <td className={TABLE.td}>{dateTime(t, r.issuedAt)}</td>
                  <td className={TABLE.td}>
                    <a href={`/api/v1/cases/${r.caseFileId}/documents/${r.documentId}/file`} target="_blank" rel="noopener noreferrer">
                      {t('receipts.open')}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      )}
      <ListCut lines={cut} />
    </Frame>
  );
}
