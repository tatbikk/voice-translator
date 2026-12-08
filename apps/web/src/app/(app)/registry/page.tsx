import { authorize } from '@mahkama/core';
import type { Metadata } from 'next';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { CaseActionButton, type ActKind } from '@/components/case/CaseActionButton';
import { dateTime, dirhams } from '@/components/case/format';
import { NewFilingButton } from '@/components/filing/NewFilingButton';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { ListCut } from '@/components/ui/ListCut';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { clock } from '@/server/clock';
import { pageHref, pagesFrom } from '@/server/lists/paging';
import { caseTypesOfCourt, incomingFiles, receivedDeposits } from '@/server/offices/registry';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.registry');

const KINDS: Readonly<Record<string, ActKind>> = {
  'case.registration.stamp': 'plain',
  'case.registration.reclassify': 'reclassify',
  'case.registration.note-to-judge': 'note',
};

// «مكتب التقييد» (study, «واجهة كتابة الضبط»): «الملفات الواردة», each with its
// «بطاقة الدعوى» and three buttons — «تأشير» «تصحيح التصنيف» «ملاحظة إلى
// القاضي» — and no button to reject the application (study, «الأصل القبول»).
// «إيداع ورقي» records an application deposited at the office. The files come
// the one registered longest ago first, a page at a time (?page=N), and the
// list says how many it shows of how many (independent review IR-11).
// «الإيداعات الواردة» (the conception, line 275) follows: every file registered
// at the court in the order of its receipt, with its state, and no button —
// the office changes neither the order nor a number (?received=N).
export default async function RegistryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('registry', 'registry.incoming.list');
  const t = translator(context.locale);
  const now = clock.now();
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now };
  const asked = pagesFrom(await searchParams, ['page', 'received']);
  const [page, received, types] = await Promise.all([
    incomingFiles(context.subject, authContext, asked.page),
    receivedDeposits(context.subject, authContext, asked.received),
    caseTypesOfCourt(context.subject.courtId ?? null, now),
  ]);
  const files = page.rows;
  const pages = { page: page.page, received: received.page };
  const cut = listCutLines(t, page, {
    list: t('registry.incoming'),
    summaryKey: 'lists.cut.summaryOldestFirst',
    hrefFor: (n) => pageHref('/registry', pages, 'page', n),
  });
  const receivedCut = listCutLines(t, received, {
    list: t('registry.received'),
    summaryKey: 'lists.cut.summaryOldestFirst',
    hrefFor: (n) => pageHref('/registry', pages, 'received', n),
  });
  const canFilePaper = authorize(context.subject, 'filing.paper', { kind: 'new-filing' }, authContext).allowed;
  const dict = dictionary(context.locale, ['errors.', 'common.', 'filing.choose', 'filing.court.caseTypeOption', 'registry.']);
  const caseTypes = types.map((c) => ({ code: c.code, name: t(`case.type.${c.code}`) }));
  const numberLabel = t('common.caseNumberLabel');
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.registry')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('registry.intro')}</p>
      </PageHeader>
      {canFilePaper ? (
        <div className="mb-8">
          <NewFilingButton path="/api/v1/filings/paper" label={t('registry.paperFiling')} dict={dict} variant="secondary" />
        </div>
      ) : null}
      <section aria-labelledby="incoming-title">
        <h2 id="incoming-title" className="mb-4 text-2xl">
          {t('registry.incoming')}
        </h2>
        {files.length === 0 ? <EmptyState text={t('registry.empty')} /> : null}
        <div className="space-y-6">
          {files.map((f) => (
            <article key={f.caseFileId} aria-labelledby={`file-${f.caseFileId}`} className="card px-5 py-5">
              <h3 id={`file-${f.caseFileId}`} className="text-xl">
                <CaseNumber value={f.number} labelTemplate={numberLabel} />
              </h3>
              <p className="mt-1 text-sm text-text-muted">
                {f.caseType ? t(`case.type.${f.caseType}`) : t('case.type.unknown')} — {t(`case.channel.${f.channel ?? 'ELECTRONIC'}`)}
                {f.registeredAt ? ` — ${dateTime(t, f.registeredAt)}` : ''}
              </p>
              <h4 className="mt-4 font-semibold">{t('filing.caseCard')}</h4>
              <dl className="mt-2 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <dt className="text-text-muted">{t('filing.card.summary')}</dt>
                  <dd className="whitespace-pre-line">{f.subject ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('registry.card.plaintiffs')}</dt>
                  <dd>{f.parties.filter((p) => p.side === 'PLAINTIFF').map((p) => p.name).join(t('filing.listSeparator')) || '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('registry.card.defendants')}</dt>
                  <dd>{f.parties.filter((p) => p.side !== 'PLAINTIFF').map((p) => p.name).join(t('filing.listSeparator')) || '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('registry.card.claims')}</dt>
                  <dd>
                    {f.claims.map((c) => (c.amountCents === null ? t(`case.claims.nature.${c.nature}`) : `${t(`case.claims.nature.${c.nature}`)} (${dirhams(t, c.amountCents)})`)).join(t('filing.listSeparator')) || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('registry.card.fee')}</dt>
                  <dd>
                    {dirhams(t, f.feePaidCents)}
                    {f.feePaidUncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                    {f.feeAssessedCents !== null && f.feeAssessedCents !== f.feePaidCents ? (
                      <span className="block">
                        {t('registry.card.feeMismatch', { amount: dirhams(t, f.feeAssessedCents) })}
                        {f.feeAssessedUncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                      </span>
                    ) : null}
                  </dd>
                </div>
              </dl>
              <div className="mt-5 flex flex-wrap gap-3">
                {f.actions
                  .filter((a) => KINDS[a.code] !== undefined)
                  .map((a) => (
                    <CaseActionButton
                      key={a.code}
                      caseFileId={f.caseFileId}
                      code={a.code}
                      kind={KINDS[a.code] ?? 'plain'}
                      label={t(a.labelKey)}
                      dict={dict}
                      caseTypes={caseTypes}
                      currentCaseType={f.caseType}
                      after="/registry"
                      lines={{
                        effectLabel: t('actions.confirm.effect'),
                        effect: t(a.effectKey),
                        notifiedLabel: t('actions.confirm.notified'),
                        notified: t(a.notifiedKey),
                        basisLabel: t('actions.confirm.legalBasis'),
                        basis: legalBasisText(t, a.basis),
                      }}
                    />
                  ))}
              </div>
              <p className="mt-4 text-sm">
                <a href={`/cases/${f.caseFileId}`}>{t('registry.openCase')}</a>
              </p>
            </article>
          ))}
        </div>
        <ListCut lines={cut} />
      </section>
      <section aria-labelledby="received-title" className="mt-12">
        <h2 id="received-title" className="mb-2 text-2xl">
          {t('registry.received')}
        </h2>
        <p className="mb-4 max-w-3xl text-text-muted">{t('registry.received.intro')}</p>
        {received.rows.length === 0 ? (
          <EmptyState text={t('registry.received.empty')} />
        ) : (
          <TableFrame label={t('registry.received')}>
            <table className={TABLE.table}>
              <caption className="sr-only">{t('registry.received')}</caption>
              <thead>
                <tr className={TABLE.headRow}>
                  <th scope="col" className={TABLE.th}>{t('case.header.number')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.header.type')}</th>
                  <th scope="col" className={TABLE.th}>{t('registry.received.channel')}</th>
                  <th scope="col" className={TABLE.th}>{t('registry.received.registeredAt')}</th>
                  <th scope="col" className={TABLE.th}>{t('registry.received.state')}</th>
                </tr>
              </thead>
              <tbody>
                {received.rows.map((r) => (
                  <tr key={r.caseFileId} className={TABLE.row}>
                    <th scope="row" className={TABLE.rowHeader}>
                      <a href={`/cases/${r.caseFileId}`}>
                        <CaseNumber value={r.number} labelTemplate={numberLabel} />
                      </a>
                    </th>
                    <td className={TABLE.td}>{r.caseType ? t(`case.type.${r.caseType}`) : t('case.type.unknown')}</td>
                    <td className={TABLE.td}>{t(`case.channel.${r.channel ?? 'ELECTRONIC'}`)}</td>
                    <td className={TABLE.td}>{dateTime(t, r.registeredAt)}</td>
                    <td className={TABLE.td}>{r.state ? t(`registry.received.states.${r.state}`) : t(`states.${r.status}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
        <ListCut lines={receivedCut} />
      </section>
    </Frame>
  );
}
