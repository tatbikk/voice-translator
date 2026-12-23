import type { Metadata } from 'next';
import { authorize, isLawyerAssistantRole, type ActionCode, type Resource } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { DelegateButton, EndDelegationButton, PrepareApplicationButton } from '@/components/office/OfficeActs';
import { confirmLines } from '@/components/shell/action-lines';
import { Frame } from '@/components/shell/Frames';
import { dateTime } from '@/components/case/format';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { officeAssistant, officeDelegation, officeView } from '@/server/office/service';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.office');

// «حساب المكتب» (art. 625; conception, line 173; study, «واجهة المحامي»; Phase 4, lot 4ي; س28 and س120): the office or the
// professional civil company, its lawyers, its assistants and the delegations. The core decides each act shown.
export default async function OfficePage() {
  const context = await requirePage('office', 'office.view');
  const t = translator(context.locale);
  const { subject } = context;
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled };
  const may = (action: ActionCode, resource?: Resource | null) => resource !== null && authorize(subject, action, resource, authContext).allowed;
  const view = await officeView(subject);
  const messages = dictionary(context.locale, ['errors.', 'office.']);
  // Each assistant with what the reader may do to him and to each delegation shown.
  const assistants = await Promise.all(
    view.assistants.map(async (a) => ({
      ...a,
      delegable: a.mine === null && may('office.assistant.delegate', await officeAssistant(a.roleAssignmentId)),
      endMine: a.mine !== null && may('office.delegation.end', await officeDelegation(a.mine.delegationId)),
      others: await Promise.all(a.others.map(async (o) => ({ ...o, endable: may('office.delegation.end', await officeDelegation(o.delegationId)) }))),
    })),
  );
  const assistantSide = isLawyerAssistantRole(subject.role);
  const counted = view.members.some((m) => m.files !== null);
  const fill = (key: string, params: Readonly<Record<string, string>>) => t(key, params);

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.office')} intro={t('office.intro')} />
      {view.firm === null ? (
        <EmptyState text={t('office.none')} />
      ) : (
        <>
          <section aria-labelledby="office-firm" className="card mb-8 max-w-3xl px-5 py-5">
            <h2 id="office-firm" className="text-xl">{view.firm.name}</h2>
            <p className="mt-1 text-text-muted">{t(`office.firmKinds.${view.firm.kind}`)}</p>
          </section>

          {view.members.length > 0 ? (
            <section aria-labelledby="office-members" className="mb-12">
              <h2 id="office-members" className="mb-3 text-xl">{t('office.members.title')}</h2>
              <TableFrame label={t('office.members.title')}>
                <table className={TABLE.table}>
                  <caption className="sr-only">{t('office.members.title')}</caption>
                  <thead>
                    <tr className={TABLE.headRow}>
                      <th scope="col" className={TABLE.th}>{t('office.members.name')}</th>
                      <th scope="col" className={TABLE.th}>{t('office.members.quality')}</th>
                      {counted ? <th scope="col" className={TABLE.th}>{t('office.members.files')}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {view.members.map((m, index) => (
                      <tr key={index} className={TABLE.row} data-testid="office-member">
                        <th scope="row" className={TABLE.rowHeader}>{m.name}</th>
                        <td className={TABLE.td}>
                          {[m.manager ? t('office.manager') : t('office.member'), m.practising ? null : t('office.notPractising')].filter(Boolean).join(t('filing.listSeparator'))}
                        </td>
                        {counted ? <td className={TABLE.td}>{m.files ?? '—'}</td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
            </section>
          ) : null}

          {assistantSide ? (
            <section aria-labelledby="office-lawyers" className="mb-12">
              <h2 id="office-lawyers" className="text-xl">{t('office.delegatedBy.title')}</h2>
              <p className="mt-2 mb-4 max-w-3xl text-text-muted">{t('office.delegatedBy.intro')}</p>
              {view.delegatedBy.length === 0 ? (
                <EmptyState text={t('office.delegatedBy.empty')} />
              ) : (
                <ul className="grid max-w-3xl gap-4">
                  {view.delegatedBy.map((l) => (
                    <li key={l.userId} className="card px-5 py-4" data-testid="office-lawyer">
                      <p className="mb-3 font-semibold">{l.name}</p>
                      {may('filing.draft.prepare') ? (
                        <PrepareApplicationButton lawyerUserId={l.userId} label={t('actions.filing.draft.prepare.label')} lines={confirmLines(t, 'filing.draft.prepare')} messages={messages} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section aria-labelledby="office-assistants" className="mb-12">
              <h2 id="office-assistants" className="text-xl">{t('office.assistants.title')}</h2>
              <p className="mt-2 mb-4 max-w-3xl text-text-muted">{t('office.assistants.intro')}</p>
              {assistants.length === 0 ? (
                <EmptyState text={t('office.assistants.empty')} />
              ) : (
                <ul className="grid max-w-3xl gap-4">
                  {assistants.map((a) => (
                    <li key={a.roleAssignmentId} className="card px-5 py-4" data-testid="office-assistant">
                      <h3 className="text-lg font-semibold">{a.name}</h3>
                      <p className="mt-1 mb-3 text-sm text-text-muted">{a.mine ? fill('office.assistants.delegated', { at: dateTime(t, a.mine.grantedAt) }) : t('office.assistants.notDelegated')}</p>
                      {a.delegable ? (
                        <DelegateButton roleAssignmentId={a.roleAssignmentId} label={t('actions.office.assistant.delegate.label')} lines={confirmLines(t, 'office.assistant.delegate')} messages={messages} />
                      ) : null}
                      {a.mine && a.endMine ? (
                        <EndDelegationButton delegationId={a.mine.delegationId} label={t('actions.office.delegation.end.label')} lines={confirmLines(t, 'office.delegation.end')} messages={messages} />
                      ) : null}
                      {a.others.length > 0 ? (
                        <ul className="mt-4 space-y-3 border-t border-line pt-3">
                          {a.others.map((o) => (
                            <li key={o.delegationId}>
                              <p className="mb-2 text-sm">{fill('office.assistants.other', { lawyer: o.lawyer })}</p>
                              {o.endable ? (
                                <EndDelegationButton delegationId={o.delegationId} label={fill('office.assistants.endOther', { lawyer: o.lawyer })} lines={confirmLines(t, 'office.delegation.end')} messages={messages} />
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </Frame>
  );
}
