import type { Translator } from '@/i18n/translate';
import type { CertificateOfFormerHearing } from '@/server/cases/certificates-to-assess';
import { dateTime } from './format';

// The certificates of summonses to a hearing the file left (F4-02; lot 5أ): no effect is drawn from them, and the rapporteur,
// who alone summons again, reads why. What is listed was read for him alone (certificatesOfFormerHearing).

export function FormerHearingCertificates({ rows, caseFileId, t }: { rows: readonly CertificateOfFormerHearing[]; caseFileId: string; t: Translator }) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="former-hearing-title" data-testid="former-hearing" className="card mb-8 px-5 py-5">
      <h2 id="former-hearing-title" className="text-xl">
        {t('case.formerHearing.title')}
      </h2>
      <p className="mt-2 max-w-3xl text-text-muted">{t('case.formerHearing.intro')}</p>
      <ul className="mt-4 space-y-4">
        {rows.map((c) => (
          <li key={c.envelopeId} data-envelope={c.envelopeId} className="border-t border-line pt-4">
            <h3 className="text-lg font-semibold">{t('case.formerHearing.of', { party: c.party })}</h3>
            {c.filedAt ? <p className="mt-1 text-sm text-text-muted">{t('case.formerHearing.filedAt', { at: dateTime(t, c.filedAt) })}</p> : null}
            <p className="mt-1 text-sm">{t('case.formerHearing.hearing', { at: dateTime(t, c.hearingAt) })}</p>
            {c.passed ? <p className="mt-1 max-w-3xl text-sm">{t('case.formerHearing.passed')}</p> : null}
            {c.documentId ? (
              <p className="mt-2">
                <a href={`/api/v1/cases/${caseFileId}/documents/${c.documentId}/file`} target="_blank" rel="noopener noreferrer">
                  {t('case.formerHearing.open')}
                </a>
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
