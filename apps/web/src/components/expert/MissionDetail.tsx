import { formatMoroccoDate, PROCEDURE_ACTIONS, lawArticles, SECURITY_POLICY } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { MissionDocument, MissionView } from '@/server/expert/missions';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { dirhams } from '@/components/case/format';
import { ButtonLink } from '@/components/ui/Button';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { ExpertActButton } from './ExpertActs';
import { DepositState, ReportLimit } from './MissionFacts';
import { specialtyText } from './MissionList';
import { ReportEditor } from './ReportEditor';
import { Reports } from './Reports';
import { Sessions } from './Sessions';

// One mission as its expert sees it (Phase 4, lot 4هـ; arts. 119, 120, 124 to 127, 625 and 631): the notice of his
// appointment, then, once the mission is open, its questions and documents, his meetings, his raise of fees and his report.
// Every act is shown only when the server listed it.

const MIB = 1024 * 1024;
const ORIGINS: readonly MissionDocument['origin'][] = ['FILE', 'ORDER', 'OWN'];

export function MissionDetail({ t, mission, dict, now }: { t: Translator; mission: MissionView; dict: Dict; now: Date }) {
  const has = (code: string) => mission.actions.includes(code);
  const linesOf = (code: string) => {
    const rule = PROCEDURE_ACTIONS.find((a) => a.code === code);
    return {
      effectLabel: t('actions.confirm.effect'),
      effect: t(`actions.${code}.effect`),
      notifiedLabel: t('actions.confirm.notified'),
      notified: t(`actions.${code}.notified`),
      basisLabel: t('actions.confirm.legalBasis'),
      basis: rule ? legalBasisText(t, lawArticles(...rule.articles)) : '',
    };
  };
  const common = (code: string) => ({ caseFileId: mission.caseFileId, dict, label: t(`actions.${code}.label`), lines: linesOf(code) });
  const docTitle = (d: MissionDocument) => d.title ?? t(`case.docType.${d.docType}`);
  const href = (id: string) => `/api/v1/expert/missions/${mission.caseFileId}/documents/${id}`;
  const openSession = mission.sessions.find((s) => !s.superseded && !s.minutesFiledAt);
  const canPrintForm = mission.open && mission.sessions.some((s) => !s.superseded);

  return (
    <div className="space-y-8">
      <section aria-labelledby="appointment-title">
        <h2 id="appointment-title" className="text-xl">{t('expert.appointment.title')}</h2>
        <p className="mt-1 text-sm text-text-muted">{t('expert.appointment.intro')}</p>
        <dl className="card mt-3 grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-[13rem_1fr]" data-testid="appointment">
          <dt className="font-semibold text-ink-800">{t('expert.field.court')}</dt>
          <dd>{mission.court}</dd>
          <dt className="font-semibold text-ink-800">{t('expert.field.number')}</dt>
          <dd>
            <bdi dir="ltr" className="ltr-run tabular-nums">{mission.fileNumber}</bdi>
          </dd>
          <dt className="font-semibold text-ink-800">{t('expert.field.specialty')}</dt>
          <dd>{specialtyText(t, mission)}</dd>
          <dt className="font-semibold text-ink-800">{t('expert.field.ordered')}</dt>
          <dd>{formatMoroccoDate(mission.orderedAt)}</dd>
          <dt className="font-semibold text-ink-800">{t('expert.field.state')}</dt>
          <dd data-testid="mission-state">{t(`expert.state.${mission.state}`)}</dd>
          <dt className="font-semibold text-ink-800">{t('expert.field.deposit')}</dt>
          <dd>
            <DepositState t={t} mission={mission} now={now} />
          </dd>
          {mission.amountCents !== null ? (
            <>
              <dt className="font-semibold text-ink-800">{t('expert.field.amount')}</dt>
              <dd>{dirhams(t, mission.amountCents)}</dd>
            </>
          ) : null}
          {mission.reportLimitEndsAt || mission.state === 'REPORTED' ? (
            <>
              <dt className="font-semibold text-ink-800">{t('expert.field.reportLimit')}</dt>
              <dd>
                <ReportLimit t={t} mission={mission} now={now} />
              </dd>
            </>
          ) : null}
        </dl>
        <h3 className="mt-5 mb-2 text-lg">{t('expert.parties.title')}</h3>
        <TableFrame label={t('expert.parties.title')}>
          <table className={TABLE.table}>
            <caption className="sr-only">{t('expert.parties.title')}</caption>
            <thead>
              <tr className={TABLE.headRow}>
                <th scope="col" className={TABLE.th}>{t('expert.parties.party')}</th>
                <th scope="col" className={TABLE.th}>{t('expert.parties.side')}</th>
                <th scope="col" className={TABLE.th}>{t('expert.parties.counsel')}</th>
              </tr>
            </thead>
            <tbody>
              {mission.parties.map((p) => (
                <tr key={p.id} className={TABLE.row}>
                  <th scope="row" className={TABLE.rowHeader}>{p.name}</th>
                  <td className={TABLE.td}>{t(`case.parties.side.${p.side}`)}</td>
                  <td className={TABLE.td}>{p.counsel.length > 0 ? p.counsel.join(t('expert.listSeparator')) : t('expert.parties.noCounsel')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>
      </section>

      {!mission.open && mission.state !== 'DECLINED' && mission.state !== 'ENDED' ? (
        <p className="card px-5 py-4" data-testid="mission-locked">{t(mission.legalAid ? 'expert.locked.legalAid' : 'expert.locked')}</p>
      ) : null}

      {has('case.expert.accept') || has('case.expert.decline') || has('case.expert.summon-parties') || has('case.expert.attendance-minutes') || has('case.expert.request-fee-raise') || canPrintForm ? (
        <section aria-labelledby="acts-title">
          <h2 id="acts-title" className="mb-3 text-xl">{t('expert.acts.title')}</h2>
          <div className="flex flex-wrap gap-3">
            {has('case.expert.accept') ? <ExpertActButton kind="accept" {...common('case.expert.accept')} /> : null}
            {has('case.expert.decline') ? <ExpertActButton kind="decline" {...common('case.expert.decline')} /> : null}
            {has('case.expert.summon-parties') ? <ExpertActButton kind="summon" supersedes={openSession !== undefined} {...common('case.expert.summon-parties')} /> : null}
            {has('case.expert.attendance-minutes') ? (
              <ExpertActButton
                kind="minutes"
                parties={mission.parties.map((p) => ({ id: p.id, name: p.name, hasCounsel: p.counsel.length > 0 }))}
                maxMb={SECURITY_POLICY.uploads.conclusionsMaxBytes / MIB}
                {...common('case.expert.attendance-minutes')}
              />
            ) : null}
            {has('case.expert.request-fee-raise') ? <ExpertActButton kind="feeRaise" amountCents={mission.amountCents} {...common('case.expert.request-fee-raise')} /> : null}
            {canPrintForm ? <ButtonLink href={`/expert/${mission.caseFileId}/minutes-form`}>{t('expert.minutes.form')}</ButtonLink> : null}
          </div>
        </section>
      ) : null}

      {mission.open ? (
        <>
          <section aria-labelledby="questions-title">
            <h2 id="questions-title" className="mb-3 text-xl">{t('expert.questions.title')}</h2>
            <ol className="card list-decimal space-y-2 px-10 py-4" data-testid="mission-points">
              {mission.points.map((p, i) => (
                <li key={i} className="whitespace-pre-line">{p}</li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="documents-title" data-testid="mission-documents">
            <h2 id="documents-title" className="mb-3 text-xl">{t('expert.documents.title')}</h2>
            {mission.documents.length === 0 ? <p className="text-text-muted">{t('expert.documents.empty')}</p> : null}
            {ORIGINS.map((origin) => {
              const rows = mission.documents.filter((d) => d.origin === origin);
              if (rows.length === 0) return null;
              return (
                <div key={origin} className="mb-4" data-testid={`documents-${origin}`}>
                  <h3 className="mb-2 text-lg">{t(`expert.documents.${origin}`)}</h3>
                  <ul className="card space-y-2 px-5 py-4">
                    {rows.map((d) => (
                      <li key={d.id}>
                        <a href={href(d.id)}>{t('expert.documents.download', { title: docTitle(d) })}</a>
                        <span className="block text-sm text-text-muted">
                          <bdi dir="ltr" className="ltr-run break-all">{d.sha256}</bdi>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>

          {mission.briefs.length > 0 ? (
            <section aria-labelledby="briefs-title">
              <h2 id="briefs-title" className="mb-3 text-xl">{t('expert.briefs.title')}</h2>
              <ul className="space-y-4">
                {mission.briefs.map((b) => (
                  <li key={b.id} className="card px-5 py-4">
                    <h3 className="text-base font-semibold">{t('expert.briefs.heading', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName, date: formatMoroccoDate(b.filedAt) })}</h3>
                    <ol className="mt-2 list-decimal space-y-1 ps-6">
                      {b.paragraphs.map((p, i) => (
                        <li key={i} className="whitespace-pre-line">{p}</li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="sessions-title">
            <h2 id="sessions-title" className="mb-3 text-xl">{t('expert.sessions.title')}</h2>
            {mission.sessions.length === 0 ? <p className="text-text-muted">{t('expert.sessions.empty')}</p> : <Sessions t={t} sessions={mission.sessions} />}
          </section>

          {mission.feeRaise ? (
            <section aria-labelledby="fee-title">
              <h2 id="fee-title" className="mb-3 text-xl">{t('expert.feeRaise.title')}</h2>
              <div className="card px-5 py-4">
                <p>{t('expert.feeRaise.asked', { date: formatMoroccoDate(mission.feeRaise.requestedAt), amount: dirhams(t, mission.feeRaise.amountCents) })}</p>
                <p className="whitespace-pre-line">{t('expert.feeRaise.reason', { reason: mission.feeRaise.reason })}</p>
              </div>
            </section>
          ) : null}

          {mission.state === 'OPEN' ? (
            <ReportEditor
              caseFileId={mission.caseFileId}
              initialDraft={mission.draft}
              canDeposit={has('case.expert.deposit-report')}
              label={t('actions.case.expert.deposit-report.label')}
              lines={linesOf('case.expert.deposit-report')}
              dict={dict}
            />
          ) : null}

          {mission.reports.length > 0 ? (
            <section aria-labelledby="reports-title">
              <h2 id="reports-title" className="mb-3 text-xl">{t('expert.reports.title')}</h2>
              <Reports t={t} reports={mission.reports} hrefFor={href} hashFor={(id) => mission.documents.find((d) => d.id === id)?.sha256 ?? null} />
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
