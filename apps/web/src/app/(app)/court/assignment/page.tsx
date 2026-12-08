import type { Metadata } from 'next';
import { statusLabelKey } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { CaseActionButton, type ActKind } from '@/components/case/CaseActionButton';
import { dateTime } from '@/components/case/format';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListCut } from '@/components/ui/ListCut';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { subjectCourt } from '@/server/assignment/delegations';
import { waitingFiles } from '@/server/assignment/screen';
import { clock } from '@/server/clock';
import { pageHref, pagesFrom } from '@/server/lists/paging';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.court-assignment');

const KINDS: Readonly<Record<string, ActKind>> = {
  'case.rapporteur.confirm': 'confirm-assignment',
  'case.rapporteur.assign-other': 'named-judge',
};

// «تعيين القاضي المقرر» (the conception, president's interface: «تعيين» and
// «تغيير»; study, «شاشة التعيين»; decision 113): each new file of the court
// waiting for its rapporteur, with its type and subject, the judge the
// distribution rule proposes and why, and the load of each judge. Two buttons
// and no third: «تعيين» of the proposal, «تغيير» to another judge with a reason;
// the system never assigns by itself. Open to the court's president and to the
// judge he delegated while the delegation is in force; the oldest file first.
export default async function AssignmentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('assignment', 'court.assignment.list', (subject) => subjectCourt(subject));
  const t = translator(context.locale);
  const now = clock.now();
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now };
  const asked = pagesFrom(await searchParams, ['page']);
  const page = await waitingFiles(context.subject, authContext, asked.page);
  const cut = listCutLines(t, page, {
    list: t('assignment.list'),
    summaryKey: 'lists.cut.summaryOldestFirst',
    hrefFor: (n) => pageHref('/court/assignment', { page: page.page }, 'page', n),
  });
  const dict = dictionary(context.locale, ['errors.', 'common.', 'filing.choose', 'case.act.']);
  const numberLabel = t('common.caseNumberLabel');
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.court-assignment')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('assignment.intro')}</p>
      </PageHeader>
      <section aria-labelledby="waiting-title">
        <h2 id="waiting-title" className="mb-4 text-2xl">
          {t('assignment.list')}
        </h2>
        {page.rows.length === 0 ? <EmptyState text={t('assignment.empty')} /> : null}
        <div className="space-y-6">
          {page.rows.map((f) => (
            <article key={f.caseFileId} aria-labelledby={`file-${f.caseFileId}`} className="card px-5 py-5">
              <h3 id={`file-${f.caseFileId}`} className="text-xl">
                <a href={`/cases/${f.caseFileId}`}>
                  <CaseNumber value={f.number} labelTemplate={numberLabel} />
                </a>
              </h3>
              <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-text-muted">{t('assignment.caseType')}</dt>
                  <dd>{f.caseType ? t(`case.type.${f.caseType}`) : t('case.type.unknown')}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('assignment.registeredAt')}</dt>
                  <dd>{f.registeredAt ? dateTime(t, f.registeredAt) : '—'}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-text-muted">{t('assignment.subject')}</dt>
                  <dd className="whitespace-pre-line">{f.subject ?? '—'}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-text-muted">{t('assignment.proposed')}</dt>
                  <dd>
                    {f.proposal.userId ? (
                      <>
                        <span className="font-semibold">{f.proposal.name}</span> — {t(`assignment.reason.${f.proposal.reason}`)}
                      </>
                    ) : (
                      t('assignment.noProposal')
                    )}
                    <span className="block text-text-muted">
                      {t('assignment.ruleVersion', { version: f.proposal.version })}
                      {f.proposal.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                    </span>
                  </dd>
                </div>
              </dl>
              {f.related.length > 0 ? (
                // The related files (decision 64, lot 4c): their number, court and status, a link where it may be followed.
                <div className="mt-3 text-sm">
                  <p className="font-semibold text-approaching">{t('review.related')}</p>
                  <ul className="mt-1 space-y-1">
                    {f.related.map((r) => (
                      <li key={`${r.courtName}:${String(r.number.year)}:${String(r.number.number)}`}>
                        {r.caseFileId ? (
                          <a href={`/cases/${r.caseFileId}`}>
                            <CaseNumber value={r.number} labelTemplate={numberLabel} />
                          </a>
                        ) : (
                          <CaseNumber value={r.number} labelTemplate={numberLabel} />
                        )}
                        <span className="text-text-muted"> — {r.courtName} — {t(statusLabelKey(r.status as Parameters<typeof statusLabelKey>[0]))}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {f.considered.length > 0 ? (
                <TableFrame label={t('assignment.loads')}>
                  <table className={`${TABLE.table} mt-4`}>
                    <caption className="sr-only">{t('assignment.loads')}</caption>
                    <thead>
                      <tr className={TABLE.headRow}>
                        <th scope="col" className={TABLE.th}>{t('assignment.judge')}</th>
                        <th scope="col" className={TABLE.th}>{t('assignment.load')}</th>
                        <th scope="col" className={TABLE.th}>{t('assignment.standing')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {f.considered.map((c) => (
                        <tr key={c.id} className={TABLE.row}>
                          <th scope="row" className={TABLE.rowHeader}>{c.name}</th>
                          <td className={TABLE.td}>{c.load}</td>
                          <td className={TABLE.td}>{c.id === f.proposal.userId ? t('assignment.isProposed') : t(`assignment.excluded.${c.excludedFor ?? 'none'}`)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
              ) : null}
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
                      after="/court/assignment"
                      {...(a.code === 'case.rapporteur.confirm' && f.proposal.userId ? { proposedUserId: f.proposal.userId, ...(f.proposal.name ? { proposedName: f.proposal.name } : {}) } : {})}
                      {...(a.code === 'case.rapporteur.assign-other' ? { judges: f.others } : {})}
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
            </article>
          ))}
        </div>
        <ListCut lines={cut} />
      </section>
    </Frame>
  );
}
