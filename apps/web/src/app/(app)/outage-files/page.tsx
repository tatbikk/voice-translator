import type { Metadata } from 'next';
import { ACTIONS, formatMoroccoDate, formatMoroccoTime, resolveLegalBasis } from '@mahkama/core';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { ConfirmExtensionButton } from '@/components/outages/ConfirmExtensionButton';
import { longDay } from '@/components/case/format';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { clock } from '@/server/clock';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';
import { affectedFiles } from '@/server/outages/affected';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.outage-files');

// «ملفات صادف يومها الأخير عطبا» (the conception, line 291: «ليتحقق منها القاضي وفق المادة 639»; Phase 3, lot «سجل
// الأعطال والشهادة الورقية»): the judge's own files, by relation, each limit an outage extended with its original
// and extended last day and its state, «قيمة مؤقتة غير مؤكدة» or «مؤكد», and «تأكيد التمديد» on the provisional ones.
export default async function OutageFilesPage() {
  const context = await requirePage('outage-files', 'court.outage-files.list');
  const t = translator(context.locale);
  const now = clock.now();
  const files = await affectedFiles(context.subject.userId, now);
  const dict = dictionary(context.locale, ['errors.']);
  const numberLabel = t('common.caseNumberLabel');
  const confirm = ACTIONS['court.outage-files.list'];
  const lines = {
    title: t('actions.case.time-limit.confirm-extension.label'),
    effectLabel: t('actions.confirm.effect'),
    effect: t('actions.case.time-limit.confirm-extension.effect'),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t('actions.case.time-limit.confirm-extension.notified'),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(confirm)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.outage-files')} intro={t('outageFiles.intro')} />
      {files.length === 0 ? (
        <EmptyState text={t('outageFiles.empty')} />
      ) : (
        <ul className="grid gap-5">
          {files.map((f) => (
            <li key={f.caseFileId} aria-labelledby={`outage-file-${f.caseFileId}`} className="card px-5 py-5" data-testid="outage-file">
              <h2 id={`outage-file-${f.caseFileId}`} className="text-xl">
                <a href={`/cases/${f.caseFileId}`}>
                  <CaseNumber value={{ number: f.number, code: f.code, year: f.year }} labelTemplate={numberLabel} />
                </a>
              </h2>
              <ul className="mt-3 divide-y divide-line" aria-label={t('outageFiles.limitsOf')}>
                {f.limits.map((l) => (
                  <li key={l.timeLimitId} className="py-3" data-testid="outage-limit">
                    <p className="font-semibold">{t(`case.deadlines.rule.${l.ruleCode}`)}</p>
                    <p className="text-sm text-text-muted">{t('outageFiles.originalLastDay', { day: longDay(l.baseLastDay) })}</p>
                    <p className="text-sm">{t('outageFiles.extendedLastDay', { day: longDay(l.lastDay) })}</p>
                    <p className="text-sm text-text-muted">{t(`outageFiles.status.${l.status}`)}</p>
                    {l.provisional ? (
                      <ProvisionalMark text={t('common.provisionalValue')} block />
                    ) : (
                      <p className="text-sm text-success">
                        {t('outageFiles.confirmed')}
                        {l.confirmedAt
                          ? ` — ${t('outageFiles.confirmedAt', { at: t('common.dateTime', { date: formatMoroccoDate(l.confirmedAt), time: formatMoroccoTime(l.confirmedAt) }) })}`
                          : ''}
                      </p>
                    )}
                    {l.provisional ? (
                      <div className="mt-2">
                        <ConfirmExtensionButton
                          caseFileId={f.caseFileId}
                          timeLimitId={l.timeLimitId}
                          label={t('actions.case.time-limit.confirm-extension.label')}
                          lines={lines}
                          secretLabel={t('case.act.secret')}
                          secretHint={t('outageFiles.secretHint')}
                          dict={dict}
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}
