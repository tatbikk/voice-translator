import type { Translator } from '@/i18n/translate';
import type { AssessedCertificateNote } from '@/server/cases/certificates-to-assess';
import { dateTime } from './format';

// «ملاحظات المفوض القضائي في الشهادات» (Phase 3, lot 7; F3-34): what the bailiff wrote in the certificates whose effect the
// rapporteur drew, read by the court's side of the file so that the panel reads it at the hearing. What is listed was read
// for that side alone (assessedCertificateNotes); nothing is shown when there is nothing to read.

const OUTCOME_KEY: Readonly<Record<string, string>> = {
  SERVED: 'case.certificate.outcome.served',
  REFUSED: 'case.certificate.outcome.refused',
  FAILED_UNKNOWN: 'case.certificate.outcome.failed',
  FAILED_MOVED: 'case.certificate.outcome.failed',
};

export function CertificateNotes({ rows, t }: { rows: readonly AssessedCertificateNote[]; t: Translator }) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="certificate-notes-title" className="card mb-8 px-5 py-5" data-testid="certificate-notes">
      <h2 id="certificate-notes-title" className="text-xl">
        {t('case.certificateNotes.title')}
      </h2>
      <p className="mt-2 max-w-3xl text-text-muted">{t('case.certificateNotes.intro')}</p>
      <ul className="mt-4 space-y-5">
        {rows.map((n) => (
          <li key={n.envelopeId} aria-labelledby={`certificate-note-${n.envelopeId}`} className="border-t border-line pt-4">
            <h3 id={`certificate-note-${n.envelopeId}`} className="text-lg font-semibold">
              {t('case.certificates.of', { party: n.party, kind: t(`case.services.purpose.${n.purpose}`) })}
            </h3>
            <p className="mt-1 text-sm">
              <span className="text-text-muted">{t('case.certificateNotes.outcome')}: </span>
              {t(OUTCOME_KEY[n.outcome] ?? 'case.certificate.outcome.failed')}
            </p>
            {n.actAt ? <p className="text-sm">{t('case.certificates.actAt', { at: dateTime(t, n.actAt) })}</p> : null}
            <p className="mt-2 font-semibold">{t('case.certificateNotes.note')}</p>
            <p className="whitespace-pre-line">{n.note}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
