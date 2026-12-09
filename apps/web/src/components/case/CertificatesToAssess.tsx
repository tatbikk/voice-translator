import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { CertificateToAssess } from '@/server/cases/certificates-to-assess';
import { dateTime } from './format';
import { CertificateAssess, type AssessOutcome } from './CertificateAssess';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';

// «شهادات تنتظر ترتيب أثرها» (Phase 3, lot 6ب-2; decision 142): on the file of the rapporteur, each certificate filed by the
// bailiff or by the notification office, with its scan to open and, from the bailiff, the date of his act and his note,
// then the three acts that draw its effect. What is listed was read for him alone (certificatesToAssess).

export function CertificatesToAssess({
  rows,
  caseFileId,
  lines,
  t,
  dict,
}: {
  rows: readonly CertificateToAssess[];
  caseFileId: string;
  lines: Readonly<Record<AssessOutcome, ConfirmLines>>;
  t: Translator;
  dict: Dict;
}) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="certificates-title" className="card mb-8 px-5 py-5">
      <h2 id="certificates-title" className="text-xl">
        {t('case.certificates.title')}
      </h2>
      <p className="mt-2 max-w-3xl text-text-muted">{t('case.certificates.intro')}</p>
      <ul className="mt-4 space-y-6">
        {rows.map((c) => (
          <li key={c.envelopeId} aria-labelledby={`certificate-${c.envelopeId}`} data-envelope={c.envelopeId} className="border-t border-line pt-4">
            <h3 id={`certificate-${c.envelopeId}`} className="text-lg font-semibold">
              {t('case.certificates.of', { party: c.party, kind: t(`case.services.purpose.${c.purpose}`) })}
            </h3>
            <p className="mt-1 text-sm text-text-muted">
              {c.source === 'BAILIFF' ? t('case.certificates.filedBy.BAILIFF', { name: c.bailiffName ?? '' }) : t('case.certificates.filedBy.PAPER')}
              {c.filedAt ? ` — ${t('case.certificates.filedAt', { at: dateTime(t, c.filedAt) })}` : ''}
            </p>
            <div className="mt-3 space-y-1.5 text-sm">
              {c.dispatchedAt ? <p>{t('case.certificates.dispatchedAt', { at: dateTime(t, c.dispatchedAt) })}</p> : null}
              {c.actAt ? <p>{t('case.certificates.actAt', { at: dateTime(t, c.actAt) })}</p> : null}
              {c.note ? (
                <div>
                  <p className="font-semibold">{t('case.certificates.note')}</p>
                  <p className="whitespace-pre-line">{c.note}</p>
                </div>
              ) : (
                <p className="text-text-muted">{t('case.certificates.noNote')}</p>
              )}
            </div>
            {c.documentId ? (
              <p className="mt-3">
                <a href={`/api/v1/cases/${caseFileId}/documents/${c.documentId}/file`} target="_blank" rel="noopener noreferrer">
                  {t('case.certificates.open')}
                </a>
              </p>
            ) : null}
            <CertificateAssess envelopeId={c.envelopeId} caseFileId={caseFileId} lines={lines} dict={dict} />
          </li>
        ))}
      </ul>
    </section>
  );
}
