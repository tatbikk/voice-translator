import type { Translator } from '@/i18n/translate';
import type { MissionReport } from '@/server/expert/missions';
import { dateTime } from '@/components/case/format';

/** A report deposited, with its receipt: date and hour, hashes, late mark, its paragraphs and documents (arts. 124 and 631). */
export function Reports({
  t,
  reports,
  hrefFor,
  hashFor,
  heading: Heading = 'h3',
}: {
  t: Translator;
  reports: readonly (MissionReport & { readonly minutesDocumentIds?: readonly string[] })[];
  hrefFor: (documentId: string) => string;
  /** the hash of a document, when the page knows it */
  hashFor?: (documentId: string) => string | null;
  heading?: 'h3' | 'h6';
}) {
  const sha = (value: string) => (
    <span className="block text-sm text-text-muted">
      {t('expert.receipt.sha')}: <bdi dir="ltr" className="ltr-run break-all">{value}</bdi>
    </span>
  );
  return (
    <ul className="space-y-4">
      {reports.map((r) => (
        <li key={r.id} className="rounded border border-line px-4 py-3" data-testid="expert-report">
          <Heading className="text-base font-semibold">
            {t('expert.reports.heading', { date: dateTime(t, r.filedAt) })}
            {r.late ? <span className="ms-2 rounded border-2 border-elapsed px-2 text-sm text-elapsed">{t('expert.reports.late')}</span> : null}
          </Heading>
          {r.textSha256 ? (
            <p className="text-sm">
              <span className="font-semibold">{t('expert.receipt.textSha')}</span>: <bdi dir="ltr" className="ltr-run break-all">{r.textSha256}</bdi>
            </p>
          ) : null}
          {r.paragraphs.length > 0 ? (
            <ol className="mt-2 list-decimal space-y-1 ps-6" aria-label={t('expert.reports.text')}>
              {r.paragraphs.map((p, i) => (
                <li key={i} className="whitespace-pre-line">{p}</li>
              ))}
            </ol>
          ) : null}
          <ul className="mt-3 space-y-2">
            {r.documentId ? (
              <li>
                <a href={hrefFor(r.documentId)}>{t('expert.reports.pdf')}</a>
                {hashFor?.(r.documentId) ? sha(hashFor(r.documentId) ?? '') : null}
              </li>
            ) : null}
            {r.annexes.map((a) => (
              <li key={a.id}>
                <a href={hrefFor(a.id)}>{t('expert.reports.annex', { title: a.title ?? '' })}</a>
                {sha(a.sha256)}
              </li>
            ))}
            {(r.minutesDocumentIds ?? []).map((id, i) => (
              <li key={id}>
                <a href={hrefFor(id)}>{t('expert.reports.minutes', { n: i + 1 })}</a>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
