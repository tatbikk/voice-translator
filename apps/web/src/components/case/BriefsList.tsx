import type { ReactNode } from 'react';
import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { BriefView } from '@/server/briefs/view';
import { cx } from '@/components/ui/cx';
import { dirhams } from './format';

// «المذكرات» of the documents tab (lot 4ب): each brief the viewer reads, with its party, its kind, its date, «لم تبلغ بعد» while the
// rapporteur has not served it (س74), «وردت ورقيا» for a paper brief, its numbered paragraphs (text, escaped by React, never
// HTML), its file or scan and its exhibits as links to the document route, which the core guards again document by document;
// what it claims and the court fee paid with it (lot 4ط).

const TAG = 'inline-block rounded border-2 px-2 text-sm font-semibold';

export function BriefsList({
  t,
  caseId,
  briefs,
  courtSide,
  serve,
}: {
  t: Translator;
  caseId: string;
  briefs: readonly BriefView[];
  courtSide: boolean;
  /** «تبليغ المذكرة» beside a brief waiting for it (lot 4ج), when the server listed the act */
  serve?: (brief: BriefView) => ReactNode;
}) {
  if (briefs.length === 0) return null;
  const file = (documentId: string) => `/api/v1/cases/${caseId}/documents/${documentId}/file`;
  return (
    <section aria-labelledby="briefs-title" className="mb-8">
      <h3 id="briefs-title" className="mb-3 text-lg">{t('case.briefs.title')}</h3>
      <ul className="space-y-4">
        {briefs.map((b) => (
          <li key={b.id} className="card px-5 py-4" data-testid="brief">
            <h4 className="text-base font-semibold">
              {t(`briefs.kind.${b.kind}`)}
              {!b.served && !b.afterReady ? <span className={cx(TAG, 'ms-2 border-approaching text-approaching')}>{t('case.briefs.notServed')}</span> : null}
              {b.afterReady ? <span className={cx(TAG, 'ms-2 border-approaching text-approaching')}>{t('exchange.timeline.afterReady')}</span> : null}
              {b.channel === 'PAPER' ? <span className={cx(TAG, 'ms-2 border-line-strong text-ink-800')}>{t('case.briefs.paper')}</span> : null}
            </h4>
            <p className="mt-1 text-sm text-text-muted">
              {t('case.briefs.party', { party: b.partyName })} — {t('case.briefs.filedAt', { date: t('common.dateTime', { date: formatMoroccoDate(b.filedAt), time: formatMoroccoTime(b.filedAt) }) })}
            </p>
            {serve && !b.served && !b.afterReady ? <div className="mt-3">{serve(b)}</div> : null}
            {b.paperOriginalLocation && courtSide ? <p className="mt-1 text-sm">{t('case.briefs.originalLocation', { place: b.paperOriginalLocation })}</p> : null}
            {b.paragraphs.length > 0 ? (
              <>
                <h5 className="mt-3 text-sm font-semibold">{t('case.briefs.paragraphs')}</h5>
                <ol className="mt-1 list-decimal space-y-1.5 ps-6">
                  {b.paragraphs.map((p, i) => (
                    <li key={i} className="whitespace-pre-line">{p}</li>
                  ))}
                </ol>
              </>
            ) : null}
            {b.claims.length > 0 ? (
              <>
                <h5 className="mt-3 text-sm font-semibold">{t('case.briefs.claims')}</h5>
                <ul className="mt-1 list-disc space-y-1 ps-6" data-testid="brief-claims">
                  {b.claims.map((c) => (
                    <li key={c.id}>
                      {c.amountCents === null
                        ? t('case.briefs.claimNoAmount', { nature: t(`case.claims.nature.${c.nature}`) })
                        : t('case.briefs.claim', { nature: t(`case.claims.nature.${c.nature}`), amount: dirhams(t, c.amountCents) })}
                      {c.description ? <span className="block text-sm text-text-muted">{c.description}</span> : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {b.feePaid ? (
              <p className="mt-2 text-sm" data-testid="brief-fee">
                {t('case.briefs.feePaid', { amount: dirhams(t, b.feePaid.amountCents) })} <bdi dir="ltr" className="ltr-run">{b.feePaid.operationRef}</bdi>
              </p>
            ) : null}
            {b.documentId ? (
              <p className="mt-3 text-sm">
                <a href={file(b.documentId)}>
                  {t(b.channel === 'PAPER' ? 'case.briefs.scan' : 'case.briefs.mainFile')} — {t('case.briefs.download')}
                </a>
              </p>
            ) : null}
            {b.exhibits.length > 0 ? (
              <>
                <h5 className="mt-3 text-sm font-semibold">{t('case.briefs.exhibits')}</h5>
                <ul className="mt-1 list-disc space-y-1 ps-6 text-sm">
                  {b.exhibits.map((e) => {
                    const title = e.title ?? t('case.docType.BRIEF_EXHIBIT');
                    return (
                      <li key={e.documentId}>
                        <a href={file(e.documentId)}>
                          {e.declaredNature ? t('case.briefs.exhibit', { title, nature: t(`case.nature.${e.declaredNature}`) }) : t('case.briefs.exhibitNoNature', { title })}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
