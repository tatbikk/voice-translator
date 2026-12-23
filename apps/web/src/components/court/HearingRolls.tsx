import type { Translator } from '@/i18n/translate';
import { dateTime } from '@/components/case/format';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import type { HearingRollView } from '@/server/cases/hearing-roll';
import { ROLL_HEARINGS_SHOWN } from '@/server/cases/hearing-roll';

// «جدول الجلسة» (art. 90): one card per hearing, its time, room and panel, then the files of the
// latest version of its roll in their order, by number alone, and the version with its fingerprint.
export function HearingRolls({
  hearings,
  cut,
  openable,
  t,
  numberLabel,
}: {
  hearings: readonly HearingRollView[];
  cut: boolean;
  /** the hearings whose roll the reader may open, as the core said */
  openable: ReadonlySet<string>;
  t: Translator;
  numberLabel: string;
}) {
  if (hearings.length === 0) return <EmptyState text={t('hearingRoll.empty')} />;
  return (
    <div className="space-y-6">
      {hearings.map((h) => (
        <section key={h.hearingId} aria-labelledby={`hearing-${h.hearingId}`} className="card px-5 py-4">
          <h2 id={`hearing-${h.hearingId}`} className="text-xl">
            {dateTime(t, h.startsAt)}
          </h2>
          <dl className="mt-2 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
            <div>
              <dt className="inline font-semibold">{t('hearingRoll.panel')}: </dt>
              <dd className="inline">{h.panelName}</dd>
            </div>
            <div>
              <dt className="inline font-semibold">{t('hearingRoll.room')}: </dt>
              <dd className="inline">{h.room}</dd>
            </div>
            <div>
              <dt className="inline font-semibold">{t('hearingRoll.mode')}: </dt>
              <dd className="inline">{t(`hearingMode.${h.mode}`)}</dd>
            </div>
          </dl>
          {openable.has(h.hearingId) ? (
            <p className="mt-3">
              <a href={`/court/hearings/${h.hearingId}`}>{t('hearingRoll.open')}</a>
            </p>
          ) : null}
          {h.files.length === 0 ? (
            <p className="mt-3 text-text-muted">{t('hearingRoll.noFile')}</p>
          ) : (
            <>
              <p className="mt-3 text-sm text-text-muted">{t('hearingRoll.files', { count: h.files.length })}</p>
              <ol className="mt-2 list-decimal space-y-1 ps-6">
                {h.files.map((f) => (
                  <li key={f.caseFileId}>
                    <CaseNumber value={f.number} labelTemplate={numberLabel} />
                  </li>
                ))}
              </ol>
            </>
          )}
          {h.version !== null && h.recordedAt !== null ? (
            <p className="mt-3 text-sm text-text-muted">
              {t('hearingRoll.version', { version: h.version, at: dateTime(t, h.recordedAt) })}
              {h.sha256 ? (
                <>
                  {' — '}
                  {t('hearingRoll.hash')}:{' '}
                  <bdi className="ltr-run break-all" dir="ltr">
                    {h.sha256}
                  </bdi>
                </>
              ) : null}
            </p>
          ) : null}
        </section>
      ))}
      {cut ? <p className="text-sm text-text-muted">{t('hearingRoll.cut', { count: ROLL_HEARINGS_SHOWN })}</p> : null}
    </div>
  );
}
