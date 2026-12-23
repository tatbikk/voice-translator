import { buttonClass } from '@/components/ui/Button';
import { litigantStageKeys } from '@/components/shell/litigant-texts';
import type { Translator } from '@/i18n/translate';
import type { LegalAid } from '@/server/cases/legal-aid';
import { longDay } from './format';

// The panels of the spaces on the case page (lot 4ك): the litigant's fixed text of where his case stands (conception, lines 139
// and 401), the legal aid of the subject's own parties (art. 119), and the download of the whole file (art. 102).

export function LitigantStagePanel({ t, status }: { t: Translator; status: string }) {
  const keys = litigantStageKeys(status);
  return (
    <section aria-labelledby="litigant-stage-title" data-testid="litigant-stage" className="card mb-8 px-5 py-5">
      <h2 id="litigant-stage-title" className="text-xl">{t('litigant.stage.title')}</h2>
      <dl className="mt-3 space-y-3">
        <div>
          <dt className="font-semibold">{t('litigant.stage.nowLabel')}</dt>
          <dd>{t(keys.now)}</dd>
        </div>
        <div>
          <dt className="font-semibold">{t('litigant.stage.nextLabel')}</dt>
          <dd>{t(keys.next)}</dd>
        </div>
      </dl>
      <p className="mt-3">{t('litigant.help')}</p>
      <p className="mt-2 text-sm text-text-muted">{t('litigant.provisional')}</p>
    </section>
  );
}

export function LegalAidPanel({ t, grants }: { t: Translator; grants: readonly LegalAid[] }) {
  if (grants.length === 0) return null;
  return (
    <section aria-labelledby="legal-aid-title" data-testid="legal-aid" className="card mb-8 px-5 py-5">
      <h2 id="legal-aid-title" className="text-xl">{t('legalAid.title')}</h2>
      <ul className="mt-3 space-y-3">
        {grants.map((g) => (
          <li key={`${g.partyId}-${g.reference}`}>
            <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-3">
              <div>
                <dt className="text-sm text-text-muted">{t('legalAid.beneficiary')}</dt>
                <dd>{g.partyName}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">{t('legalAid.reference')}</dt>
                <dd><bdi dir="ltr" className="ltr-run">{g.reference}</bdi></dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">{t('legalAid.grantedOn')}</dt>
                <dd>{longDay(g.grantedOn)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <p className="mt-3">{t('legalAid.effect')}</p>
    </section>
  );
}

export function FileDownloadCard({ t, caseFileId }: { t: Translator; caseFileId: string }) {
  return (
    <section aria-labelledby="file-download-title" data-testid="file-download" className="card mt-8 px-5 py-5">
      <h2 id="file-download-title" className="text-xl">{t('fileDownload.title')}</h2>
      <p className="mt-2 text-sm">{t('fileDownload.text')}</p>
      <p className="mt-3">
        <a href={`/api/v1/cases/${caseFileId}/archive`} download className={buttonClass('secondary', 'no-underline')}>{t('fileDownload.link')}</a>
      </p>
    </section>
  );
}
