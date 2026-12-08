import { statusLabelKey } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import type { CaseReview } from '@/server/cases/review';

// «الفحص الأولي» on the case page (Phase 3, lot 4c): the checklist for the rapporteur, the related files
// for him and the president, the alert of art. 605 for him and the registry office. Warnings that decide
// nothing: the warning to cure is the judge's.
export function PreliminaryReview({ t, review, numberLabel, partyName }: { t: Translator; review: CaseReview; numberLabel: string; partyName: (id: string) => string | null }) {
  const agent = review.judicialAgent ?? [];
  if (review.checks === null && review.related === null && agent.length === 0) return null;
  const article = (n: number | null) => (n === null ? null : <span className="text-text-muted"> — {t('review.article', { article: n })}</span>);
  return (
    <section aria-labelledby="review-title" className="card mb-8 px-5 py-5">
      <h2 id="review-title" className="text-xl">{t('review.title')}</h2>
      {review.checks !== null ? (
        <div className="mt-4">
          <h3 className="text-lg font-semibold">{t('review.checklist')}</h3>
          <p className="mt-1 text-sm text-text-muted">{t('review.checklistNote')}</p>
          {review.checks.length === 0 ? (
            <p className="mt-2">{t('review.checklistClear')}</p>
          ) : (
            <ul className="mt-2 list-disc space-y-1 ps-6 text-sm">
              {review.checks.map((c, i) => {
                const name = c.partyKey ? partyName(c.partyKey) : null;
                return (
                  <li key={`${c.code}:${c.partyKey ?? ''}:${String(i)}`}>
                    {name ? <span className="font-semibold">{name}: </span> : null}
                    {t(`filing.check.${c.code}`)}
                    {article(c.article)}
                    {c.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      {agent.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-lg font-semibold">{t('review.judicialAgent')}</h3>
          <ul className="mt-2 list-disc space-y-1 ps-6 text-sm text-approaching">
            {agent.map((c) => (
              <li key={c.code}>
                {t(`filing.check.${c.code}`)}
                {article(c.article)}
                {c.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {review.related !== null ? (
        <div className="mt-4">
          <h3 className="text-lg font-semibold">{t('review.related')}</h3>
          <p className="mt-1 text-sm text-text-muted">{t('review.relatedNote')}</p>
          {review.related.length === 0 ? (
            <p className="mt-2">{t('review.relatedNone')}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {review.related.map((r) => (
                <li key={`${r.courtName}:${String(r.number.year)}:${String(r.number.number)}`}>
                  {r.caseFileId ? (
                    <a href={`/cases/${r.caseFileId}`}>
                      <CaseNumber value={r.number} labelTemplate={numberLabel} />
                    </a>
                  ) : (
                    <CaseNumber value={r.number} labelTemplate={numberLabel} />
                  )}
                  <span className="text-text-muted"> — {r.courtName} — {t(statusLabelKey(r.status as Parameters<typeof statusLabelKey>[0]))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
