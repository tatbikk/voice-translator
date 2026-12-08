import type { Translator } from '@/i18n/translate';
import { longDay } from '@/components/case/format';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import type { RuleStatement } from '@/server/assignment/court-screens';

// The distribution rule in force in the court, in plain language (study, «شاشة
// قواعد التوزيع»): what it rests on, whom it proposes, how it counts a judge's
// load, and the panels it specializes. Its values are provisional (s53).
export function RuleStatementView({ rule, t }: { rule: RuleStatement; t: Translator }) {
  return (
    <div className="space-y-3">
      <p>
        {t('distribution.rule.version', { version: rule.version, from: longDay(rule.validFrom) })}
        {rule.validTo ? ` ${t('distribution.rule.until', { to: longDay(rule.validTo) })}` : ''}
        {rule.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
      </p>
      <ol className="list-decimal space-y-2 ps-6">
        <li>{t('distribution.rule.candidates', { roles: rule.candidateRoles.map((r) => t(`roles.${r}`)).join(t('filing.listSeparator')) })}</li>
        <li>{t('distribution.rule.rotation')}</li>
        <li>{t('distribution.rule.load', { pending: rule.weights.pending, previous: rule.weights.previous, gap: rule.maxGap })}</li>
        <li>{t('distribution.rule.impediment')}</li>
        <li>
          {rule.panels.length === 0
            ? t('distribution.rule.noPanels')
            : t('distribution.rule.panels', { panels: rule.panels.map((p) => t('distribution.rule.panel', { panel: p.panelName, types: p.caseTypes.join(t('filing.listSeparator')) })).join(t('filing.listSeparator')) })}
        </li>
        <li>{t('distribution.rule.human')}</li>
      </ol>
      <p className="text-sm text-text-muted">{rule.source}</p>
    </div>
  );
}
