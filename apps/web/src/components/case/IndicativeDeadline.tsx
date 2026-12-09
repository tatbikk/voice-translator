import type { IndicativeDeadline as Value } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';

// The indicative deadline of a file (decision 109; Phase 3, lot 4b): what has elapsed of it and what
// remains, in its own colour, with the fixed line that it has no legal effect and, for presumed
// values, the mark «قيمة مؤقتة غير مؤكدة».
export function IndicativeDeadline({ t, value, compact = false, titled = true }: { t: Translator; value: Value; compact?: boolean; titled?: boolean }) {
  const line =
    value.overdue > 0
      ? t('case.indicative.overdue', { days: value.days, overdue: value.overdue })
      : value.remaining === 0
        ? t('case.indicative.reached', { days: value.days })
        : t('case.indicative.running', { days: value.days, elapsed: value.elapsed, remaining: value.remaining });
  return (
    <span className={`block ${value.overdue > 0 ? 'text-elapsed' : 'text-text-muted'}`}>
      {titled ? <span className="font-semibold">{t('case.indicative.title')} </span> : null}
      {line}
      {compact ? null : <span className="block text-xs text-text-muted">{t('case.indicative.note')}</span>}
      {value.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} block /> : null}
    </span>
  );
}
