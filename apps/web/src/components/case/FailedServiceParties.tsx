import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { FailedServiceParty } from '@/server/cases/failed-service-parties';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { FailedServiceActs, type FailureActCode } from './FailedServiceActs';

// «الأطراف الذين تعذر تبليغهم» (Phase 3, lot 6ج; art. 86): beside each party of the file whose service failed, the state of
// its procedures (the look-up and what it found, «مصدر محاكى»; the minutes) and the acts the subject may take for it. What
// is listed was read for him alone (failedServiceParties).

export function FailedServiceParties({
  rows,
  caseFileId,
  lines,
  t,
  dict,
}: {
  rows: readonly FailedServiceParty[];
  caseFileId: string;
  lines: Readonly<Partial<Record<FailureActCode, ConfirmLines>>>;
  t: Translator;
  dict: Dict;
}) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="failed-service-title" className="card mb-8 px-5 py-5">
      <h2 id="failed-service-title" className="text-xl">
        {t('case.serviceFailure.title')}
      </h2>
      <p className="mt-2 max-w-3xl text-text-muted">{t('case.serviceFailure.intro')}</p>
      <ul className="mt-4 space-y-6">
        {rows.map((p) => (
          <li key={p.partyId} aria-labelledby={`failed-${p.partyId}`} data-party={p.partyId} className="border-t border-line pt-4">
            <h3 id={`failed-${p.partyId}`} className="text-lg font-semibold">
              {p.name}
            </h3>
            <ul className="mt-1 space-y-1 text-sm">
              <li>{t(p.lookup === 'FOUND' ? 'case.serviceFailure.lookup.found' : p.lookup === 'NOT_FOUND' ? 'case.serviceFailure.lookup.notFound' : p.lookup === 'NO_CARD' ? 'case.serviceFailure.lookup.noCard' : 'case.serviceFailure.lookup.not')}</li>
              <li>{p.minuted ? t('case.serviceFailure.minutes.done') : t('case.serviceFailure.minutes.not')}</li>
            </ul>
            {p.acts.length > 0 ? <FailedServiceActs partyId={p.partyId} caseFileId={caseFileId} acts={p.acts} lines={lines} dict={dict} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
