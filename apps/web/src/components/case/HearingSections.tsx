import { formatMoroccoDate } from '@mahkama/core';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import type { Dict } from '@/components/client/messages';
import type { Translator } from '@/i18n/translate';
import type { AttendanceForm, DecisionPreview, HearingChoice } from '@/server/hearings/decisions';
import type { HearingResult } from '@/server/hearings/results';
import { dateTime } from './format';
import { AdjournButton, AttendanceButton, ReopenButton, ReserveButton, ReturnButton, type HearingOption } from './HearingDecisionActs';

// What the case page shows of the hearings (Phase 5, lot 5ب): «أعمال الجلسة», the presences and the decisions, for whoever
// holds them; and «نتائج الجلسات» (art. 630), for every reader of the file. A written reason is plain text, never markup.

export const HEARING_ACT_CODES = ['case.hearing.attendance', 'case.hearing.adjourn', 'case.hearing.return-to-rapporteur', 'case.hearing.reserve', 'case.hearing.reopen'] as const;
type HearingAct = (typeof HEARING_ACT_CODES)[number];

export interface HearingActView {
  readonly label: string;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
}

export function HearingActsSection({
  t,
  dict,
  caseFileId,
  acts,
  form,
  preview,
}: {
  t: Translator;
  dict: Dict;
  caseFileId: string;
  /** the acts the core listed for this reader */
  acts: Partial<Record<HearingAct, HearingActView>>;
  form: AttendanceForm | null;
  preview: DecisionPreview | null;
}) {
  const reopen = acts['case.hearing.reopen'];
  if (!form && !preview && !reopen) return null;
  const sideOf = (side: string) => t(`case.parties.side.${side}`);
  const option = (h: HearingChoice & { readonly early?: boolean }): HearingOption => ({ id: h.id, label: dateTime(t, h.startsAt), room: h.room, ...(h.early ? { early: true } : {}) });
  const attendance = acts['case.hearing.attendance'];
  const adjourn = acts['case.hearing.adjourn'];
  const back = acts['case.hearing.return-to-rapporteur'];
  const reserve = acts['case.hearing.reserve'];
  const marked = form?.parties.filter((p) => p.entry !== null) ?? [];
  const common = { caseFileId, dict };
  return (
    <section id="hearing-acts" aria-labelledby="hearing-acts-title" data-testid="hearing-acts" className="card mb-8 px-5 py-5">
      <h2 id="hearing-acts-title" className="text-xl">{t('hearingDecision.section.title')}</h2>
      <p className="mt-2 text-sm text-text-muted">{t('hearingDecision.section.intro')}</p>
      {form ? (
        <div className="mt-3">
          <h3 className="text-base font-semibold">{t('hearingDecision.attendance.marked')}</h3>
          {marked.length === 0 ? (
            <p>{t('hearingDecision.attendance.none')}</p>
          ) : (
            <ul>
              {marked.map((p) => (
                <li key={p.partyId}>{p.entry ? t('hearingDay.files.presence', { name: p.name, state: t(`attendance.state.${p.entry.state}`) }) : null}</li>
              ))}
              {form.prosecution?.marked ? <li>{t(`attendance.prosecution.${form.prosecution.marked}`)}</li> : null}
            </ul>
          )}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        {form && attendance ? (
          <AttendanceButton
            {...common}
            {...attendance}
            version={form.version}
            prosecution={form.prosecution}
            parties={form.parties.map((p) => ({ partyId: p.partyId, name: p.name, sideLabel: sideOf(p.side), counsel: p.counsel, entry: p.entry }))}
          />
        ) : null}
        {preview && adjourn ? (
          <AdjournButton {...common} {...adjourn} attendanceVersion={preview.attendanceVersion} calls={preview.calls} names={preview.names} hearings={preview.adjournTo.map(option)} />
        ) : null}
        {preview && back ? <ReturnButton {...common} {...back} attendanceVersion={preview.attendanceVersion} /> : null}
        {preview && reserve ? (
          <ReserveButton {...common} {...reserve} attendanceVersion={preview.attendanceVersion} obstacles={preview.obstacles} unwarned={preview.unwarned} names={preview.names} hearings={preview.pronounceAt.map(option)} />
        ) : null}
        {reopen ? <ReopenButton {...common} {...reopen} attendanceVersion={preview?.attendanceVersion ?? null} /> : null}
      </div>
    </section>
  );
}

export function HearingResults({ t, results }: { t: Translator; results: readonly HearingResult[] }) {
  if (results.length === 0) return null;
  return (
    <section id="hearing-results" aria-labelledby="hearing-results-title" data-testid="hearing-results" className="card mb-8 px-5 py-5">
      <h2 id="hearing-results-title" className="text-xl">{t('hearingResults.title')}</h2>
      <ul className="mt-3 space-y-4">
        {results.map((r) => (
          <li key={r.id} data-outcome={r.outcome} className="border-t border-line pt-3">
            <p className="font-semibold">
              {r.hearingAt ? t('hearingResults.hearingAt', { date: formatMoroccoDate(r.hearingAt) }) : t('hearingResults.outsideHearing', { date: formatMoroccoDate(r.decidedAt) })}
            </p>
            <dl className="mt-2 grid gap-x-6 gap-y-1 break-words sm:grid-cols-[12rem_1fr]">
              <dt className="text-sm text-text-muted">{t('hearingResults.outcomeLabel')}</dt>
              <dd>{t(`hearingResults.outcome.${r.outcome}`)}</dd>
              {r.reasonCode || r.reason ? (
                <>
                  <dt className="text-sm text-text-muted">{t('hearingResults.reasonLabel')}</dt>
                  <dd>
                    {r.reasonCode ? <p>{t(`hearingResults.reason.${r.reasonCode}`)}</p> : null}
                    {r.reason ? <p className="whitespace-pre-line">{r.reason}</p> : null}
                  </dd>
                </>
              ) : null}
              {r.nextAt ? (
                <>
                  <dt className="text-sm text-text-muted">{t(r.outcome === 'RESERVED' ? 'hearingResults.pronouncement' : 'hearingResults.next')}</dt>
                  <dd>{r.nextRoom ? t('case.act.hearingOption', { label: dateTime(t, r.nextAt), room: r.nextRoom }) : dateTime(t, r.nextAt)}</dd>
                </>
              ) : null}
              {r.warned.length > 0 ? (
                <>
                  <dt className="text-sm text-text-muted">{t('hearingResults.warned')}</dt>
                  <dd>
                    <ul className="space-y-1">
                      {r.warned.map((w) => (
                        <li key={w.party}>
                          <span className="font-medium">{w.party}</span>
                          {w.warnings.map((code) => (
                            <span key={code} className="block">{t(`hearingResults.warning.${code}`)}</span>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
