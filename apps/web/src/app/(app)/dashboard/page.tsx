import { ROLES, authorize, formatMoroccoDate, formatMoroccoTime, roleLabelKey, type SpaceCode } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { NewFilingButton } from '@/components/filing/NewFilingButton';
import { prosecutionReferrals, type ReferredFile } from '@/server/offices/prosecution';
import type { Translator } from '@/i18n/translate';
import { translator } from '@/i18n/translate';
import { Box } from '@/components/ui/Box';
import { NotificationItem } from '@/components/ui/NotificationItem';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Frame } from '@/components/shell/Frames';
import { notificationText } from '@/components/shell/notification-text';
import { dashboardFor } from '@/server/dashboard/service';
import { newFilesOf } from '@/server/assignment/new-files';
import { IndicativeDeadline } from '@/components/case/IndicativeDeadline';
import { OpenFileButton } from '@/components/case/OpenFileButton';
import { requirePage } from '@/server/permissions/guard';
import { clock } from '@/server/clock';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { longDay } from '@/components/case/format';
import type { Metadata } from 'next';
import { buttonClass } from '@/components/ui/Button';
import { ListCut, type ListCutLines } from '@/components/ui/ListCut';
import { emptyKeyOf, listCutLines } from '@/components/shell/list-cut-lines';
import { screenMetadata } from '@/server/page-metadata';
import { recentOutages } from '@/server/outages/notice';
import { lapsedMonthCounters } from '@/server/briefs/month-counter';
import { expertMissions } from '@/server/expert/missions';
import { pageHref, pagesFrom, type Page } from '@/server/lists/paging';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.dashboard');

/** The spaces told of an outage on the start page: the judges, the clerks and the lawyers (conception, line 291). */
const OUTAGE_NOTICE_SPACES: readonly SpaceCode[] = ['judge_rapporteur', 'panel', 'enforcement_judge', 'court_president', 'clerk', 'lawyer'];

/** The lists of the start page, each with its page in the address (independent review IR-11). */
const LISTS = ['newFiles', 'awaiting', 'deadlines', 'principal', 'communication'] as const;

// «لوحة البداية»: what is expected of the user before the list of files, in
// three boxes common to every role (study, «العناصر المشتركة»). The first two
// boxes and the prosecution's referrals are read a page at a time, and say how
// many they show of how many (independent review IR-11).
export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('dashboard', 'dashboard.view');
  const t = translator(context.locale);
  const { subject, session } = context;
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() };
  const asked = pagesFrom(await searchParams, LISTS);
  const [data, referrals, newFiles, outages, lapsedMonths, missions] = await Promise.all([
    dashboardFor(subject, session.session.previousLoginAt, authContext, asked),
    prosecutionReferrals(subject, authContext, asked),
    newFilesOf(subject, authContext, asked.newFiles),
    // The platform's outage, told to the judges, the clerks and the lawyers (conception, line 291).
    OUTAGE_NOTICE_SPACES.includes(ROLES[subject.role].space) ? recentOutages(authContext.now) : Promise.resolve([]),
    // «ملفات انصرم فيها أجل الشهر» (art. 104; lot 4ج): the court's president reads those of his court.
    ROLES[subject.role].space === 'court_president' && subject.courtId ? lapsedMonthCounters(subject.courtId, authContext.now) : Promise.resolve(null),
    // «مهامكم» (study, «واجهة الخبير»; lot 4هـ): the expert's missions that await him or are open.
    ROLES[subject.role].space === 'expert' ? expertMissions(subject, authContext.now) : Promise.resolve(null),
  ]);
  // The pages shown, so that a link to another page of one list keeps the others where they are.
  const shown: Record<(typeof LISTS)[number], number> = {
    newFiles: newFiles?.page ?? 1,
    awaiting: data.waiting.page,
    deadlines: data.deadlines.page,
    principal: referrals?.principalParty.page ?? 1,
    communication: referrals?.communication.page ?? 1,
  };
  const cutOfList = (key: (typeof LISTS)[number], page: Page<unknown>, list: string, summaryKey: string) =>
    listCutLines(t, page, { list, summaryKey, hrefFor: (n) => pageHref('/dashboard', shown, key, n) });
  const canFile = authorize(subject, 'filing.new', { kind: 'new-filing' }, authContext).allowed;
  const numberLabel = t('common.caseNumberLabel');
  const roleText = t(roleLabelKey(subject.role, session.courtDegree));
  const dateTime = (d: Date) => t('common.dateTime', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });
  return (
    <Frame context={context}>
      <PageHeader
        title={t('screens.dashboard')}
        kicker={t('dashboard.roleLine', { role: roleText })}
      >
        <p className="mt-2 text-sm text-text-muted">
          {data.previousLoginAt
            ? t('dashboard.previousLogin', { date: formatMoroccoDate(data.previousLoginAt), time: formatMoroccoTime(data.previousLoginAt) })
            : t('dashboard.firstLogin')}
        </p>
      </PageHeader>
      {canFile ? (
        <div className="mb-6">
          <NewFilingButton path="/api/v1/filings" label={t('filing.newCase')} dict={dictionary(context.locale, ['errors.'])} />
        </div>
      ) : null}
      {outages.length > 0 ? (
        <div className="mb-6 space-y-3" data-testid="outage-notice">
          {outages.map((o) => (
            <Notice key={o.id} tone="warning">
              {o.endedAt
                ? t('outages.notice.ended', { from: dateTime(o.startedAt), to: dateTime(o.endedAt) })
                : t('outages.notice.ongoing', { from: dateTime(o.startedAt) })}
            </Notice>
          ))}
        </div>
      ) : null}
      {data.chainStatus === 'BROKEN' ? (
        <div className="mb-6">
          <Notice tone="error">{t('dashboard.chain.broken')}</Notice>
        </div>
      ) : null}
      {newFiles ? (
        // «ملفات جديدة» (the conception, line 345; lot 4b): the rapporteur's, before the three common boxes.
        <div className="mb-6">
          <Box
            id="new-files"
            title={t('dashboard.boxes.newFiles')}
            count={newFiles.rows.length}
            headingLabel={t('dashboard.box.headingLabel', { title: t('dashboard.boxes.newFiles'), count: newFiles.rows.length })}
            emptyText={t(emptyKeyOf(newFiles, { empty: 'dashboard.empty.newFiles', changed: 'lists.changedOnPage' }))}
            footer={<ListCut lines={cutOfList('newFiles', newFiles, t('dashboard.boxes.newFiles'), 'dashboard.newFiles.cutSummary')} />}
          >
            <ul className="space-y-4">
              {newFiles.rows.map((f) => (
                <li key={f.caseFileId} className="text-sm">
                  <span className="font-semibold">
                    <CaseNumber value={{ number: f.number, code: f.code, year: f.year }} labelTemplate={numberLabel} />
                  </span>
                  <span className="block text-approaching">{t('dashboard.newFiles.notOpened')}</span>
                  <span className="block text-text-muted">{t('dashboard.newFiles.assignedAt', { date: dateTime(f.assignedAt) })}</span>
                  {f.indicative ? <IndicativeDeadline t={t} value={f.indicative} compact /> : null}
                  <div className="mt-2">
                    <OpenFileButton caseFileId={f.caseFileId} label={t('actions.case.file.open.label')} dict={dictionary(context.locale, ['errors.'])} />
                  </div>
                </li>
              ))}
            </ul>
          </Box>
        </div>
      ) : null}
      {missions ? <MissionBox t={t} missions={missions.filter((m) => m.state === 'APPOINTED' || m.state === 'OPEN' || m.state === 'RETURNED')} /> : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <Box
          id="awaiting"
          title={t('dashboard.boxes.awaitingAction')}
          count={data.waiting.rows.length}
          headingLabel={t('dashboard.box.headingLabel', { title: t('dashboard.boxes.awaitingAction'), count: data.waiting.rows.length })}
          emptyText={t(emptyKeyOf(data.waiting, { empty: 'dashboard.empty.awaitingAction', changed: 'dashboard.awaiting.changedOnPage' }))}
          footer={<ListCut lines={cutOfList('awaiting', data.waiting, t('dashboard.boxes.awaitingAction'), 'dashboard.awaiting.cutSummary')} />}
        >
          <ul className="space-y-3">
            {data.waiting.rows.map((w) => (
              <li key={`${w.caseFileId}:${w.labelKey}`} className="text-sm">
                <a href={`/cases/${w.caseFileId}`} className="font-semibold">
                  {t(w.labelKey)}
                </a>
                <span className="block text-text-muted">
                  <CaseNumber value={{ number: w.number, code: w.code, year: w.year }} labelTemplate={numberLabel} />
                </span>
              </li>
            ))}
          </ul>
        </Box>
        <Box
          id="deadlines"
          title={t('dashboard.boxes.approachingDeadlines')}
          count={data.deadlines.rows.length}
          headingLabel={t('dashboard.box.headingLabel', { title: t('dashboard.boxes.approachingDeadlines'), count: data.deadlines.rows.length })}
          emptyText={t(emptyKeyOf(data.deadlines, { empty: 'dashboard.empty.approachingDeadlines', changed: 'lists.changedOnPage' }))}
          footer={<ListCut lines={cutOfList('deadlines', data.deadlines, t('dashboard.boxes.approachingDeadlines'), 'dashboard.deadlines.cutSummary')} />}
        >
          <ul className="space-y-3">
            {data.deadlines.rows.map((d) => (
              <li key={`${d.caseFileId}:${d.ruleCode}:${d.endsAt.toISOString()}`} className="text-sm">
                <a href={`/cases/${d.caseFileId}`} className="font-semibold">
                  {t(`case.deadlines.rule.${d.ruleCode}`)}
                </a>
                <span className="block text-text-muted">
                  {t('dashboard.deadline.lastDay', { day: longDay(d.lastDay) })}
                  {d.party ? ` — ${d.party}` : ''}
                </span>
                <span className="block text-text-muted">
                  <CaseNumber value={{ number: d.number, code: d.code, year: d.year }} labelTemplate={numberLabel} />
                </span>
              </li>
            ))}
          </ul>
        </Box>
        <Box
          id="new"
          title={t('dashboard.boxes.newSinceLastLogin')}
          count={data.newSinceLastLogin.length}
          headingLabel={t('dashboard.box.headingLabel', { title: t('dashboard.boxes.newSinceLastLogin'), count: data.newSinceLastLogin.length })}
          emptyText={t('dashboard.empty.newSinceLastLogin')}
        >
          <ul className="space-y-3">
            {data.newSinceLastLogin.map((n) => (
              <li key={n.id}>
                <NotificationItem
                  kind={n.kind}
                  kindLabel={t(`notificationKinds.${n.kind}`)}
                  text={notificationText(t, n.templateKey, n.params)}
                  when={<time dateTime={n.createdAt.toISOString()}>{dateTime(n.createdAt)}</time>}
                  read={n.read}
                  surface="canvas"
                  action={n.targetPath ? <a href={n.targetPath}>{t('notifications.open')}</a> : undefined}
                />
              </li>
            ))}
          </ul>
        </Box>
      </div>
      {lapsedMonths ? (
        <div className="mt-10" data-testid="lapsed-month">
          <p className="mb-4 max-w-3xl text-sm text-text-muted">{t('dashboard.lapsedMonth.intro')}</p>
          <Box
            id="lapsed-month"
            title={t('dashboard.lapsedMonth.title')}
            count={lapsedMonths.length}
            headingLabel={t('dashboard.box.headingLabel', { title: t('dashboard.lapsedMonth.title'), count: lapsedMonths.length })}
            emptyText={t('dashboard.lapsedMonth.empty')}
          >
            <ul className="space-y-3">
              {lapsedMonths.map((m) => (
                <li key={m.caseFileId} className="text-sm">
                  <a href={`/cases/${m.caseFileId}`} className="font-semibold">{m.number}</a>
                  <span className="block text-text-muted">{t('dashboard.lapsedMonth.lastDay', { day: longDay(m.lastDay) })}</span>
                </li>
              ))}
            </ul>
          </Box>
        </div>
      ) : null}
      {referrals ? (
        <section aria-labelledby="referrals-title" className="mt-10">
          <h2 id="referrals-title" className="mb-4 text-2xl">
            {t('prosecution.referrals')}
          </h2>
          <p className="mb-4 max-w-3xl text-sm text-text-muted">{t('prosecution.order')}</p>
          <div className="grid gap-6 lg:grid-cols-2">
            <ReferralList
              t={t}
              title={t('prosecution.principalParty')}
              page={referrals.principalParty}
              cut={cutOfList('principal', referrals.principalParty, t('prosecution.principalParty'), 'prosecution.cutSummary')}
            />
            <ReferralList
              t={t}
              title={t('prosecution.communication')}
              page={referrals.communication}
              cut={cutOfList('communication', referrals.communication, t('prosecution.communication'), 'prosecution.cutSummary')}
            />
          </div>
        </section>
      ) : null}
    </Frame>
  );
}

function ReferralList({ t, title, page, cut }: { t: Translator; title: string; page: Page<ReferredFile>; cut: ListCutLines | null }) {
  const numberLabel = t('common.caseNumberLabel');
  const rows = page.rows;
  return (
    <div className="card px-5 py-5">
      <h3 className="text-lg font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-text-muted">{t(emptyKeyOf(page, { empty: 'prosecution.none', changed: 'lists.changedOnPage' }))}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map((r) => (
            <li key={`${r.caseFileId}:${String(r.article)}`} className="text-sm">
              <a href={`/cases/${r.caseFileId}`} className="font-semibold">
                <CaseNumber value={r.number} labelTemplate={numberLabel} />
              </a>
              <span className="block text-text-muted">
                {t(`prosecution.reason.${r.reasonCode}`)} — {t(r.item ? 'prosecution.basisItem' : 'prosecution.basis', { article: r.article, item: r.item ?? '' })}
              </span>
              {r.presentation ? <span className="block" data-testid="referral-presentation">{presentationLine(t, r.presentation)}</span> : null}
              {/* The study's button: «الاطلاع على الملف» (audit G083), where the table offers it, as the conclusions. */}
              {r.conclusionsOpen ? (
                <a href={`/cases/${r.caseFileId}`} className={buttonClass('secondary', 'mt-2')}>
                  {t('actions.case.prosecution.view.label')}
                </a>
              ) : (
                <span className="block text-text-muted">{t('prosecution.conclusionsNotOpen')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ListCut lines={cut} />
    </div>
  );
}

/** Where the presentation of the file to her stands, in one line (lot 4ز). */
function presentationLine(t: Translator, p: NonNullable<ReferredFile['presentation']>): string {
  if (p.concludedAt) return t(p.late ? 'prosecution.row.concludedLate' : 'prosecution.row.concluded');
  if (!p.receivedAt) return t('prosecution.row.awaitingReceipt');
  return p.limit ? t('prosecution.row.lastDay', { day: longDay(p.limit.lastDay) }) : t('prosecution.row.received');
}

/** «مهامكم»: the expert's missions to answer or to work on, each linked to its page. */
function MissionBox({ t, missions }: { t: Translator; missions: readonly { caseFileId: string; investigationId: string; fileNumber: string; state: string }[] }) {
  return (
    <div className="mb-6" data-testid="expert-missions-box">
      <Box
        id="missions"
        title={t('expert.dashboard.title')}
        count={missions.length}
        headingLabel={t('dashboard.box.headingLabel', { title: t('expert.dashboard.title'), count: missions.length })}
        emptyText={t('expert.dashboard.empty')}
        footer={<p className="mt-3 text-sm"><a href="/expert">{t('expert.dashboard.cut')}</a></p>}
      >
        <ul className="space-y-3">
          {missions.map((m) => (
            <li key={m.investigationId} className="text-sm">
              <a href={`/expert/${m.caseFileId}`} className="font-semibold">{t('expert.list.file', { number: m.fileNumber })}</a>
              <span className="block text-text-muted">{t(`expert.state.${m.state}`)}</span>
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
}
