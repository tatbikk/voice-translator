import { ACTIONS, formatMoroccoDate, formatMoroccoTime, resolveLegalBasis, statusLabelKey, type ActionCode, type HearingMode, type MinutesStage } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { dateTime } from '@/components/case/format';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { EmptyState } from '@/components/ui/EmptyState';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import type { CompositionChoices } from '@/server/hearings/acts';
import { HEARING_FILES_SHOWN, type HearingDayView, type HearingRollFile } from '@/server/hearings/roll';
import { CompositionButton, ModeButton, SessionButton } from './HearingActs';
import { CompositionFacts, depositLine, MARK, ServiceMark } from './hearing-parts';

// «جدول الجلسة» with its indicators (lot 5أ): the facts of the hearing, its composition and the two acts of its president, then
// its files in the order of the roll. Every file and every deposit was read for this reader by the server.

export function HearingDay({
  day,
  choices,
  modes,
  members,
  readsSheet,
  session,
  viewerId,
  t,
  dict,
}: {
  day: HearingDayView;
  choices: CompositionChoices | null;
  modes: readonly HearingMode[];
  /** how many judges sit beside the president of this panel */
  members: number;
  readsSheet: boolean;
  /** «عقد الجلسة» or «رفع الجلسة», when the server offers one */
  session: 'hearing.session.open' | 'hearing.session.raise' | null;
  /** who reads: its clerk and its president reach the acts of a file from its row */
  viewerId: string;
  t: Translator;
  dict: Record<string, string>;
}) {
  const linesOf = (code: ActionCode) => {
    const rule = ACTIONS[code];
    return {
      effectLabel: t('actions.confirm.effect'),
      effect: rule ? t(rule.effectKey) : '',
      notifiedLabel: t('actions.confirm.notified'),
      notified: rule ? t(rule.notifiedKey) : '',
      basisLabel: t('actions.confirm.legalBasis'),
      basis: rule ? legalBasisText(t, resolveLegalBasis(rule, undefined)) : '',
    };
  };
  const composition = day.composition;
  const sitting = day.openedAt !== null && day.heldAt === null;
  // The link to the acts of a file in the sitting: the clerk marks, the president decides.
  const rowAct = composition?.clerk.userId === viewerId ? 'hearingDay.files.markAttendance' : composition?.president.userId === viewerId ? 'hearingDay.files.decide' : null;
  // The link to the minutes for whoever has something there (core, minutesKnown): everyone once signed, its clerk before, its president once it waits.
  const linksMinutes = (stage: MinutesStage) => stage === 'SIGNED' || composition?.clerk.userId === viewerId || (stage === 'SUBMITTED' && composition?.president.userId === viewerId);
  const state = day.heldAt
    ? t('hearingDay.facts.raisedAt', { time: formatMoroccoTime(day.heldAt) })
    : day.openedAt
      ? t('hearingDay.facts.openedAt', { time: formatMoroccoTime(day.openedAt) })
      : t('hearingDay.facts.notHeld');
  const facts: readonly (readonly [string, string])[] = [
    ['hearingDay.facts.date', dateTime(t, day.startsAt)],
    ['hearingDay.facts.room', day.room],
    ['hearingDay.facts.court', day.courtName],
    ['hearingDay.facts.panel', day.panelName],
    ['hearingDay.facts.mode', t(`hearingMode.${day.mode}`)],
    ['hearingDay.facts.state', state],
  ];
  return (
    <div className="space-y-8">
      <section aria-labelledby="hearing-facts" data-testid="hearing-facts" className="card px-5 py-5">
        <h2 id="hearing-facts" className="text-xl">{t('hearingDay.facts.title')}</h2>
        <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-text-muted">{t(label)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {session ? (
          <div className="mt-4">
            <SessionButton hearingId={day.hearingId} act={session === 'hearing.session.open' ? 'open' : 'raise'} label={t(`actions.${session}.label`)} lines={linesOf(session)} dict={dict} />
          </div>
        ) : null}
        {modes.length > 0 ? (
          <div className="mt-4">
            <ModeButton hearingId={day.hearingId} lines={linesOf('hearing.mode.decide')} dict={dict} current={day.mode} modes={modes.map((value) => ({ value, label: t(`hearingMode.${value}`) }))} />
          </div>
        ) : null}
      </section>
      <section aria-labelledby="composition-title" data-testid="composition" className="card px-5 py-5">
        <h2 id="composition-title" className="text-xl">{t('hearingDay.composition.title')}</h2>
        <CompositionFacts t={t} composition={composition} />
        {choices ? (
          <div className="mt-4">
            <CompositionButton
              hearingId={day.hearingId}
              lines={linesOf('hearing.composition.fix')}
              dict={dict}
              judges={choices.judges}
              clerks={choices.clerks}
              members={members}
              current={composition ? { version: composition.version, memberUserIds: composition.members.map((m) => m.userId), clerkUserId: composition.clerk.userId } : null}
            />
          </div>
        ) : null}
      </section>
      <section aria-labelledby="files-title">
        <h2 id="files-title" className="mb-3 text-xl">{t('hearingDay.files.title')}</h2>
        {day.files.length === 0 ? (
          <EmptyState text={t('hearingDay.files.empty')} />
        ) : (
          <TableFrame label={t('hearingDay.files.title')}>
            <table className={TABLE.table}>
              <caption className="sr-only">{t('hearingDay.files.title')}</caption>
              <thead>
                <tr className={TABLE.headRow}>
                  <th scope="col" className={TABLE.th}>{t('case.header.number')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.header.status')}</th>
                  <th scope="col" className={TABLE.th}>{t('hearingDay.files.rapporteur')}</th>
                  <th scope="col" className={TABLE.th}>{t('hearingDay.files.parties')}</th>
                  <th scope="col" className={TABLE.th}>{t('hearingDay.files.deposits')}</th>
                  <th scope="col" className={TABLE.th}>{t('hearingDay.files.attendanceResult')}</th>
                </tr>
              </thead>
              <tbody>
                {day.files.map((f) => (
                  <tr key={f.caseFileId} className={TABLE.row} data-case={f.number}>
                    <th scope="row" className={TABLE.rowHeader}>
                      <a href={`/cases/${f.caseFileId}`}>
                        <bdi dir="ltr" className="ltr-run tabular-nums">{f.number}</bdi>
                      </a>
                      {rowAct && sitting && !f.result ? (
                        <p className="mt-2 text-sm font-normal">
                          <a href={`/cases/${f.caseFileId}#hearing-acts`}>{t(rowAct)}</a>
                        </p>
                      ) : null}
                      {readsSheet ? (
                        <p className="mt-2 text-sm font-normal">
                          <a href={`/cases/${f.caseFileId}/hearing-sheet`}>{t('hearingDay.files.sheet')}</a>
                        </p>
                      ) : null}
                    </th>
                    <td className={TABLE.td}>{t(statusLabelKey(f.status as Parameters<typeof statusLabelKey>[0]))}</td>
                    <td className={TABLE.td}>
                      {f.rapporteurName ?? t('hearingDay.files.noRapporteur')}
                      {f.rapporteurSits === false ? (
                        <p className="mt-1">
                          <span className={`${MARK} border-elapsed text-elapsed`}>{t('hearingDay.files.rapporteurAway')}</span>
                        </p>
                      ) : null}
                    </td>
                    <td className={TABLE.td}>
                      <ul className="space-y-2">
                        {f.parties.map((p) => (
                          <li key={p.partyId}>
                            <span className="block">
                              {p.name} ({t(`case.parties.side.${p.side}`)})
                            </span>
                            <ServiceMark t={t} service={p.service} />
                            {p.appearanceShort ? <span className={`${MARK} ms-2 border-elapsed text-elapsed`}>{t('hearingDay.appearanceShort')}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className={TABLE.td}>
                      {f.deposits.length === 0 ? (
                        <span className="text-text-muted">{t('hearingDay.files.noDeposit')}</span>
                      ) : (
                        <>
                          <p className="text-sm text-text-muted">{t(f.previousHearingAt ? 'hearingDay.files.deposits' : 'hearingDay.files.depositsSinceRegistration')}</p>
                          <ul className="mt-1 space-y-1">
                            {f.deposits.map((d, i) => (
                              <li key={i}>{depositLine(t, d)}</li>
                            ))}
                          </ul>
                        </>
                      )}
                    </td>
                    <td className={TABLE.td} data-testid="row-hearing">
                      <FileSitting t={t} file={f} />
                      {f.minutes ? <MinutesStageLine t={t} caseFileId={f.caseFileId} stage={f.minutes} links={linksMinutes(f.minutes)} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
        {day.cut ? <p className="mt-3 text-sm text-text-muted">{t('hearingDay.files.more', { count: HEARING_FILES_SHOWN })}</p> : null}
      </section>
    </div>
  );
}

/** Where the minutes of the file in this hearing stand. */
function MinutesStageLine({ t, caseFileId, stage, links }: { t: Translator; caseFileId: string; stage: MinutesStage; links: boolean }) {
  return (
    <p className="mt-2" data-testid="row-minutes">
      {links ? <a href={`/cases/${caseFileId}#hearing-minutes`}>{t('hearingMinutes.row')}</a> : t('hearingMinutes.row')}: {t(`hearingMinutes.stage.${stage}`)}
    </p>
  );
}

/** The presences as marked and what was decided, of one file in this hearing. */
function FileSitting({ t, file }: { t: Translator; file: HearingRollFile }) {
  const { attendance, result } = file;
  return (
    <>
      {attendance ? (
        <ul className="space-y-1">
          {file.parties.map((p) => {
            const entry = attendance.parties.find((a) => a.partyId === p.partyId);
            return entry ? <li key={p.partyId}>{t('hearingDay.files.presence', { name: p.name, state: t(`attendance.state.${entry.state}`) })}</li> : null;
          })}
          {attendance.prosecution ? <li>{t(`attendance.prosecution.${attendance.prosecution}`)}</li> : null}
        </ul>
      ) : (
        <p className="text-text-muted">{t('hearingDay.files.noAttendance')}</p>
      )}
      {result ? (
        <p className="mt-2 font-semibold">
          {t(`hearingResults.outcome.${result.outcome}`)}
          {result.nextAt ? (
            <span className="block font-normal">{t(result.outcome === 'RESERVED' ? 'hearingDay.files.pronouncement' : 'hearingDay.files.next', { date: formatMoroccoDate(result.nextAt) })}</span>
          ) : null}
        </p>
      ) : (
        <p className="mt-2">{t('hearingDay.files.noResult')}</p>
      )}
    </>
  );
}
