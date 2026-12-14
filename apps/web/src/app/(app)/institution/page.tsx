import type { Metadata } from 'next';
import { authorize, organisationReach, type ActionCode } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { confirmLines } from '@/components/shell/action-lines';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { dateTime } from '@/components/case/format';
import { AddContact, AllocateFile, ConfirmContact, CreateUnit, StaffAttachment } from '@/components/institution/InstitutionActs';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListCut } from '@/components/ui/ListCut';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { pageHref, PAGE_SIZE, pagesFrom, type Page } from '@/server/lists/paging';
import { organizationOfSubject, openingLog, organizationUnits, spaceSettings, unifiedList } from '@/server/organizations/space';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.institution');

// «فضاء الإدارات والمؤسسات والجماعات الترابية» (art. 626; conception, line 405; Phase 3, lot 7): the unified list of the
// organisation's running files, each within the reader's scope; for whoever may allocate, the unit of each file; for its
// supervisor alone, its sub-accounts and its electronic addresses and phones; and «سجل الاطلاع» for whoever reaches
// every file. The core decides each part; the server decides each act again.
export default async function InstitutionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('institution', 'organization.space.view', (subject) => organizationOfSubject(subject));
  const t = translator(context.locale);
  const { subject } = context;
  const organization = context.resource;
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled };
  const may = (action: ActionCode) => authorize(subject, action, organization, authContext).allowed;
  const canAllocate = may('organization.case.allocate');
  const canUnits = may('organization.units.manage');
  const canContacts = may('organization.contacts.manage');
  const canLog = organisationReach(subject).kind === 'ALL';
  const messages = dictionary(context.locale, ['institution.', 'litigantSpace.channel.', 'litigantSpace.codeHint', 'litigantSpace.reauth', 'errors.']);
  const pages = pagesFrom(await searchParams, ['page', 'log']);

  // The unified list: a page of it, the last when the page asked lies beyond.
  let list = await unifiedList(subject, pages.page, PAGE_SIZE.institution);
  const last = Math.max(1, Math.ceil(list.total / PAGE_SIZE.institution));
  const pageNumber = Math.min(pages.page, last);
  if (pageNumber !== pages.page) list = await unifiedList(subject, pageNumber, PAGE_SIZE.institution);
  const start = (pageNumber - 1) * PAGE_SIZE.institution;
  const listPage: Page<unknown> = { rows: list.rows, page: pageNumber, pageSize: PAGE_SIZE.institution, total: list.total, from: list.rows.length > 0 ? start + 1 : 0, to: start + list.rows.length };
  const listCut = listCutLines(t, listPage, { list: t('institution.list.title'), hrefFor: (n) => pageHref('/institution', { ...pages, page: pageNumber }, 'page', n) });

  const units = canAllocate && organization?.kind === 'organization' ? await organizationUnits(organization.organizationId) : [];
  const settings = canUnits && organization?.kind === 'organization' ? await spaceSettings(organization.organizationId) : null;
  const log = canLog ? await openingLog(subject, pages.log) : null;
  const logCut = log ? listCutLines(t, log, { list: t('institution.log.title'), hrefFor: (n) => pageHref('/institution', { ...pages, log: log.page }, 'log', n) }) : null;

  const numberLabel = t('common.caseNumberLabel');
  const allocateLines = confirmLines(t, 'organization.case.allocate');
  const unitOptions = units.map((u) => ({ id: u.id, name: u.name }));
  const kindOf = (kind: string) => t(`institution.unit.kind.${kind}`);

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.institution')} intro={t('institution.intro')} />

      <section aria-labelledby="institution-list" className="mb-12">
        <h2 id="institution-list" className="text-xl">
          {t('institution.list.title')}
        </h2>
        <p className="mt-2 mb-4 max-w-3xl text-text-muted">{t('institution.list.intro')}</p>
        {list.cut ? <Notice tone="warning">{t('institution.list.cut')}</Notice> : null}
        {list.rows.length === 0 ? (
          <EmptyState text={t(list.total > 0 ? 'institution.list.changed' : 'institution.list.empty')} />
        ) : (
          <TableFrame label={t('institution.list.title')}>
            <table className={`${TABLE.table} min-w-[56rem]`}>
              <caption className="sr-only">{t('institution.list.title')}</caption>
              <thead>
                <tr className={TABLE.headRow}>
                  <th scope="col" className={TABLE.th}>{t('institution.list.columns.number')}</th>
                  <th scope="col" className={TABLE.th}>{t('institution.list.columns.position')}</th>
                  <th scope="col" className={TABLE.th}>{t('institution.list.columns.unit')}</th>
                  <th scope="col" className={TABLE.th}>{t('institution.list.columns.limit')}</th>
                  <th scope="col" className={TABLE.th}>{t('institution.list.columns.hearing')}</th>
                  {canAllocate ? <th scope="col" className={TABLE.th}>{t('institution.list.columns.allocate')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.caseFileId} className={TABLE.row} data-testid="institution-file" data-case-number={r.number}>
                    <th scope="row" className={TABLE.rowHeader}>
                      <a href={`/cases/${r.caseFileId}`}>
                        <CaseNumber value={{ number: r.number, code: r.code, year: r.year }} labelTemplate={numberLabel} />
                      </a>
                      <span className="block text-sm font-normal text-text-muted">{r.courtName}</span>
                    </th>
                    <td className={TABLE.td}>{t(`institution.position.${r.position}`)}</td>
                    <td className={TABLE.td}>{r.unitName ?? t('institution.list.noUnit')}</td>
                    <td className={TABLE.td}>
                      {r.nextDeadline
                        ? t('institution.list.limitUntil', { rule: t(`case.deadlines.rule.${r.nextDeadline.code}`), at: dateTime(t, new Date(r.nextDeadline.endsAt)) })
                        : t('institution.list.noLimit')}
                    </td>
                    <td className={TABLE.td}>{r.nextHearingAt ? dateTime(t, new Date(r.nextHearingAt)) : t('case.header.noHearing')}</td>
                    {canAllocate ? (
                      <td className={TABLE.td}>
                        <AllocateFile caseFileId={r.caseFileId} number={`${String(r.number)}/${String(r.code)}/${String(r.year)}`} unitId={r.unitId} units={unitOptions} lines={allocateLines} messages={messages} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
        <ListCut lines={listCut} />
      </section>

      {settings ? (
        <section aria-labelledby="institution-units" className="mb-12">
          <h2 id="institution-units" className="text-xl">
            {t('institution.units.title')}
          </h2>
          <p className="mt-2 max-w-3xl text-text-muted">{t('institution.units.intro')}</p>
          <CreateUnit lines={confirmLines(t, 'organization.units.manage')} messages={messages} />
          <h3 className="mt-8 text-lg font-semibold">{t('institution.units.list')}</h3>
          {settings.units.length === 0 ? (
            <EmptyState text={t('institution.units.empty')} />
          ) : (
            <ul className="mt-2 divide-y divide-line" data-testid="institution-units">
              {settings.units.map((u) => (
                <li key={u.id} className="py-2">
                  <span className="font-semibold">{u.name}</span> <span className="text-text-muted">— {kindOf(u.kind)}</span>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-8 text-lg font-semibold">{t('institution.staff.title')}</h3>
          {settings.staff.length === 0 ? (
            <EmptyState text={t('institution.staff.empty')} />
          ) : (
            <>
              <p className="mt-1 mb-3 text-sm text-text-muted">{t('institution.staff.deputyHint')}</p>
              <TableFrame label={t('institution.staff.title')}>
                <table className={`${TABLE.table} min-w-[40rem]`}>
                  <caption className="sr-only">{t('institution.staff.title')}</caption>
                  <thead>
                    <tr className={TABLE.headRow}>
                      <th scope="col" className={TABLE.th}>{t('institution.staff.columns.name')}</th>
                      <th scope="col" className={TABLE.th}>{t('institution.staff.columns.unit')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settings.staff.map((s) => (
                      <tr key={s.roleAssignmentId} className={TABLE.row} data-testid="institution-staff">
                        <th scope="row" className={TABLE.rowHeader}>{s.fullName}</th>
                        <td className={TABLE.td}>
                          <StaffAttachment
                            roleAssignmentId={s.roleAssignmentId}
                            fullName={s.fullName}
                            unitId={s.unitId}
                            serviceDeputy={s.serviceDeputy}
                            units={settings.units.map((u) => ({ id: u.id, name: u.name }))}
                            lines={confirmLines(t, 'organization.staff.manage')}
                            messages={messages}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
            </>
          )}
        </section>
      ) : null}

      {settings && canContacts ? (
        <section aria-labelledby="institution-contacts" className="mb-12">
          <h2 id="institution-contacts" className="text-xl">
            {t('institution.contacts.title')}
          </h2>
          <p className="mt-2 max-w-3xl text-text-muted">{t('institution.contacts.intro')}</p>
          <AddContact lines={confirmLines(t, 'organization.contacts.manage')} messages={messages} />
          <h3 className="mt-8 text-lg font-semibold">{t('institution.contacts.list')}</h3>
          {settings.contacts.length === 0 ? (
            <EmptyState text={t('institution.contacts.empty')} />
          ) : (
            <ul className="mt-2 divide-y divide-line" data-testid="institution-contacts">
              {settings.contacts.map((c) => (
                <li key={c.id} className="py-3">
                  <p>
                    <span className="text-text-muted">{t(`litigantSpace.channel.${c.channel}`)}: </span>
                    <bdi dir="ltr" className="font-semibold">{c.value}</bdi>
                  </p>
                  {c.verifiedAt ? (
                    <p className="text-sm text-success">{t('institution.contacts.verified', { at: dateTime(t, new Date(c.verifiedAt)) })}</p>
                  ) : (
                    <>
                      <p className="text-sm text-text-muted">{t('institution.contacts.pending')}</p>
                      <ConfirmContact contactId={c.id} value={c.value} messages={messages} />
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {log ? (
        <section aria-labelledby="institution-log" className="mb-12">
          <h2 id="institution-log" className="text-xl">
            {t('institution.log.title')}
          </h2>
          <p className="mt-2 mb-4 max-w-3xl text-text-muted">{t('institution.log.intro')}</p>
          {log.rows.length === 0 ? (
            <EmptyState text={t(log.total > 0 ? 'institution.log.changed' : 'institution.log.empty')} />
          ) : (
            <TableFrame label={t('institution.log.title')}>
              <table className={`${TABLE.table} min-w-[56rem]`}>
                <caption className="sr-only">{t('institution.log.title')}</caption>
                <thead>
                  <tr className={TABLE.headRow}>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.document')}</th>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.case')}</th>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.party')}</th>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.deposited')}</th>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.reader')}</th>
                    <th scope="col" className={TABLE.th}>{t('institution.log.columns.openedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {log.rows.map((r) => (
                    <tr key={r.documentId} className={TABLE.row} data-testid="opening-log-row">
                      <th scope="row" className={TABLE.rowHeader}>{r.title ?? t('institution.log.untitled')}</th>
                      <td className={TABLE.td}>
                        <a href={`/cases/${r.caseFileId}`}>
                          <CaseNumber value={{ number: r.number, code: r.code, year: r.year }} labelTemplate={numberLabel} />
                        </a>
                      </td>
                      <td className={TABLE.td}>{r.partyName}</td>
                      <td className={TABLE.td}>{dateTime(t, r.depositedAt)}</td>
                      <td className={TABLE.td}>{r.firstOpenedBy ?? t('institution.log.notOpened')}</td>
                      <td className={TABLE.td}>{r.firstOpenedAt ? dateTime(t, r.firstOpenedAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
          <ListCut lines={logCut} />
        </section>
      ) : null}
    </Frame>
  );
}
