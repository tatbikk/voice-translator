import type { ReactNode } from 'react';
import { formatMoroccoDate, statusLabelKey } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { dateTime, longDay } from '@/components/case/format';
import { PrintButton } from '@/components/expert/PrintButton';
import type { DoneStep, HearingSheet, LeftStep } from '@/server/hearings/sheet';
import { CompositionFacts, depositLine, MARK, ServiceMark } from './hearing-parts';

// «ورقة الجلسة» (lot 5أ): the state of the file before its hearing, read by rules from its data. The presence of the
// prosecution and her written conclusions are two boxes: neither is taken from the other (art. 21).

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} data-testid={id} className="card break-inside-avoid px-5 py-5">
      <h2 id={`${id}-title`} className="text-xl">{title}</h2>
      {children}
    </section>
  );
}

function doneLine(t: Translator, step: DoneStep): string {
  const parts: string[] = [t(`hearingSheet.done.${step.code}`)];
  if (step.detail !== null) {
    if (step.code === 'BRIEF_FILED') parts.push(t(`briefs.kind.${step.detail}`));
    else if (step.code !== 'HEARING_DECIDED') parts.push(t(`investigations.kind.${step.detail}`));
  }
  if (step.partyName) parts.push(step.partyName);
  if (step.flag !== null) {
    if (step.code === 'BRIEF_FILED') parts.push(t(step.flag ? 'hearingSheet.done.served' : 'hearingSheet.done.notServed'));
    if (step.code === 'INCOMPETENCE_JUDGED') parts.push(t(step.flag ? 'hearingSheet.done.competent' : 'hearingSheet.done.notCompetent'));
  }
  if (step.afterReady) parts.push(t('hearingDay.afterReady'));
  return parts.join(' — ');
}

function leftLine(t: Translator, step: LeftStep): string {
  const parts: string[] = [t(`hearingSheet.left.${step.code}`)];
  if (step.partyName) parts.push(step.partyName);
  if (step.detail !== null) parts.push(t(`hearingDay.service.${step.detail}`));
  return parts.join(' — ');
}

export function HearingSheetView({ sheet, t }: { sheet: HearingSheet; t: Translator }) {
  const { hearing, prosecution } = sheet;
  const fileOf = (documentId: string) => `/api/v1/cases/${sheet.caseFileId}/documents/${documentId}/file`;
  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center gap-4">
        <PrintButton label={t('hearingSheet.print')} />
        <a href={`/cases/${sheet.caseFileId}`}>{t('hearingSheet.file')}</a>
      </div>
      <Section id="sheet-file" title={t('hearingSheet.file')}>
        <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-text-muted">{t('case.header.number')}</dt>
            <dd><bdi dir="ltr" className="ltr-run tabular-nums">{sheet.number}</bdi></dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{t('hearingSheet.status')}</dt>
            <dd>{t(statusLabelKey(sheet.status as Parameters<typeof statusLabelKey>[0]))}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{t('case.header.type')}</dt>
            <dd>{sheet.caseType ? t(`case.type.${sheet.caseType}`) : t('case.type.unknown')}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{t('case.header.rapporteur')}</dt>
            <dd>{sheet.rapporteurName ?? t('case.header.noRapporteur')}</dd>
          </div>
          {sheet.subject ? (
            <div className="sm:col-span-2">
              <dt className="text-sm text-text-muted">{t('hearingSheet.subject')}</dt>
              <dd>{sheet.subject}</dd>
            </div>
          ) : null}
        </dl>
      </Section>
      <Section id="sheet-hearing" title={t('hearingSheet.hearing')}>
        <p className="mt-3">
          {dateTime(t, hearing.startsAt)} — {hearing.room} — {hearing.panelName} — {t(`hearingMode.${hearing.mode}`)}
        </p>
        <CompositionFacts t={t} composition={hearing.composition} />
      </Section>
      <Section id="sheet-parties" title={t('hearingSheet.parties')}>
        <ul className="mt-3 space-y-3">
          {sheet.parties.map((p) => (
            <li key={p.partyId} className="border-t border-line pt-3">
              <p className="font-semibold">
                {p.name} ({t(`case.parties.side.${p.side}`)})
              </p>
              <p className="text-sm text-text-muted">{p.counsel.length > 0 ? `${t('hearingSheet.counsel')}: ${p.counsel.join(t('actions.basis.articleSeparator'))}` : t('hearingSheet.noCounsel')}</p>
              <p className="mt-1">
                <ServiceMark t={t} service={p.service} />
                {p.service.appearanceShort ? <span className={`${MARK} ms-2 border-elapsed text-elapsed`}>{t('hearingDay.appearanceShort')}</span> : null}
              </p>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="sheet-done" title={t('hearingSheet.done.title')}>
        {sheet.done.length === 0 ? (
          <p className="mt-3 text-text-muted">{t('hearingSheet.done.empty')}</p>
        ) : (
          <ol className="mt-3 space-y-1.5">
            {sheet.done.map((step, i) => (
              <li key={i}>
                <span className="text-text-muted">{formatMoroccoDate(step.at)}: </span>
                {doneLine(t, step)}
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section id="sheet-left" title={t('hearingSheet.left.title')}>
        {sheet.left.length === 0 ? (
          <p className="mt-3 text-text-muted">{t('hearingSheet.left.empty')}</p>
        ) : (
          <ul className="mt-3 list-disc space-y-1.5 ps-6">
            {sheet.left.map((step, i) => (
              <li key={i}>{leftLine(t, step)}</li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="sheet-deposits" title={t(sheet.previousHearingAt ? 'hearingDay.files.deposits' : 'hearingDay.files.depositsSinceRegistration')}>
        {sheet.deposits.length === 0 ? (
          <p className="mt-3 text-text-muted">{t('hearingDay.files.noDeposit')}</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {sheet.deposits.map((d, i) => (
              <li key={i}>{depositLine(t, d)}</li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="sheet-limits" title={t('hearingSheet.limits.title')}>
        {sheet.limits.length === 0 ? (
          <p className="mt-3 text-text-muted">{t('hearingSheet.limits.empty')}</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {sheet.limits.map((limit, i) => (
              <li key={i}>
                {t(`case.deadlines.rule.${limit.ruleCode}`)}
                {limit.partyName ? ` — ${limit.partyName}` : ''} — {t('hearingSheet.limits.until', { day: longDay(limit.lastDay) })}
              </li>
            ))}
          </ul>
        )}
      </Section>
      {prosecution ? (
        <div className="grid gap-6 sm:grid-cols-2">
          <Section id="sheet-attendance" title={t('hearingSheet.prosecution.attendance')}>
            <p className="mt-3 text-text-muted">{t(prosecution.attendance ? `attendance.prosecution.${prosecution.attendance}` : 'hearingSheet.prosecution.notRecorded')}</p>
          </Section>
          <Section id="sheet-conclusions" title={t('hearingSheet.prosecution.conclusions')}>
            {prosecution.conclusions.length === 0 ? (
              <p className="mt-3 text-text-muted">{t('hearingSheet.prosecution.noConclusions')}</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {prosecution.conclusions.map((c) => (
                  <li key={c.documentId}>
                    <a href={fileOf(c.documentId)}>{t('case.prosecution.conclusionsLink', { date: formatMoroccoDate(c.filedAt) })}</a>
                    {c.late ? <span className={`${MARK} ms-2 border-approaching text-approaching`}>{t('case.prosecution.late')}</span> : null}
                    {c.withheld ? <span className={`${MARK} ms-2 border-line-strong`}>{t('hearingSheet.prosecution.withheld')}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      ) : null}
    </div>
  );
}
