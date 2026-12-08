import type { Translator } from '@/i18n/translate';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import type { CourtFileGroup } from '@/server/assignment/court-screens';

// The court's running files by panel, then by rapporteur (the conception, line
// 199): each opens on its case page, with its acts and documents.
export function CourtFileGroups({ groups, t, numberLabel }: { groups: readonly CourtFileGroup[]; t: Translator; numberLabel: string }) {
  if (groups.length === 0) return <EmptyState text={t('courtFiles.empty')} />;
  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.panelId ?? 'none'} aria-labelledby={`panel-${g.panelId ?? 'none'}`}>
          <h2 id={`panel-${g.panelId ?? 'none'}`} className="mb-3 text-2xl">
            {g.panelName ?? t('courtFiles.noPanel')}
          </h2>
          <div className="space-y-4">
            {g.rapporteurs.map((r) => (
              <article key={r.userId ?? 'none'} className="card px-5 py-4">
                <h3 className="text-lg">{r.name ?? t('courtFiles.waiting')}</h3>
                <p className="text-sm text-text-muted">{t('courtFiles.count', { count: r.files.length })}</p>
                <ul className="mt-3 space-y-1.5">
                  {r.files.map((f) => (
                    <li key={f.caseFileId}>
                      <a href={`/cases/${f.caseFileId}`}>
                        <CaseNumber value={f.number} labelTemplate={numberLabel} />
                      </a>
                      {' — '}
                      {f.caseType ? t(`case.type.${f.caseType}`) : t('case.type.unknown')}
                      {' — '}
                      {t(`states.${f.status}`)}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
