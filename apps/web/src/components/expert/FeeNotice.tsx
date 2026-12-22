import type { Translator } from '@/i18n/translate';
import { Notice } from '@/components/ui/Notice';

/** The notice of art. 120 at the top of the expert's pages (Phase 4, lot 4هـ): always shown, never dismissible. */
export function FeeNotice({ t }: { t: Translator }) {
  return (
    <div className="mb-6" data-testid="expert-fee-notice">
      <Notice tone="warning">{t('expert.feeNotice')}</Notice>
    </div>
  );
}
