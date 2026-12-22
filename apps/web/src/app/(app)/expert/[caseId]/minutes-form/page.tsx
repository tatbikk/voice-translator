import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { PrintButton } from '@/components/expert/PrintButton';
import { ButtonLink } from '@/components/ui/Button';
import { clock } from '@/server/clock';
import { expertMission } from '@/server/expert/missions';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.expert-:caseId-minutes-form');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The model of «محضر الخبرة» (art. 127, para. 3; Phase 4, lot 4هـ), printed by the browser: the parties and their counsel
// each with a line to sign, the statements, the attempt at conciliation, who cannot or refuses to sign, and the expert's
// signature. No frame: only the sheet is printed.
export default async function MinutesFormPage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('expert.minutes-form', 'expert.missions.list');
  const { caseId } = await params;
  const now = clock.now();
  const mission = UUID.test(caseId) ? await expertMission(context.subject, caseId, now) : null;
  // The meeting to minute: the one without minutes, else the latest not superseded.
  const sessions = mission?.open ? mission.sessions.filter((s) => !s.superseded) : [];
  const session = sessions.find((s) => !s.minutesFiledAt) ?? sessions[0];
  if (!mission || !session) notFound();
  const t = translator(context.locale);
  const line = <span className="mt-8 block border-b border-line-strong" aria-hidden="true" />;
  const box = (label: string, height: string) => (
    <section className="mt-6">
      <h2 className="text-lg">{label}</h2>
      <div className={`mt-2 rounded border border-line-strong ${height}`} />
    </section>
  );
  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-4 py-8">
      <div className="no-print mb-6 flex flex-wrap gap-3">
        <PrintButton label={t('expert.form.print')} />
        <ButtonLink href={`/expert/${mission.caseFileId}`}>{t('expert.form.back')}</ButtonLink>
      </div>
      <h1 className="text-2xl">{t('screens.expert-:caseId-minutes-form')}</h1>
      <p className="mt-3 font-semibold">{mission.court}</p>
      <p>{t('expert.list.file', { number: mission.fileNumber })}</p>
      <p>{t('expert.form.expert', { name: context.session.user.fullName })}</p>
      <p>{t('expert.form.meeting', { date: formatMoroccoDate(session.meetingAt), time: formatMoroccoTime(session.meetingAt), place: session.place })}</p>

      <section className="mt-6">
        <h2 className="text-lg">{t('expert.form.presence')}</h2>
        <ul className="mt-2 space-y-4">
          {mission.parties.map((p) => (
            <li key={p.id}>
              <p className="font-medium">
                {p.name} — {t(`case.parties.side.${p.side}`)}
              </p>
              <p className="text-sm">{t('expert.form.signature')}</p>
              {line}
              {p.counsel.map((c) => (
                <div key={c} className="ps-6">
                  <p className="mt-2 text-sm">
                    {t('expert.service.counsel', { party: p.name })}: {c}
                  </p>
                  {line}
                </div>
              ))}
            </li>
          ))}
        </ul>
      </section>
      {box(t('expert.form.statements'), 'h-64')}
      {box(t('expert.form.conciliation'), 'h-28')}
      {box(t('expert.form.cannotSign'), 'h-20')}
      <section className="mt-8">
        <h2 className="text-lg">{t('expert.form.expertSignature')}</h2>
        {line}
      </section>
    </main>
  );
}
