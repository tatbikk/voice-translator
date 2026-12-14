import { ACTIONS, resolveLegalBasis, type ActionCode } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { legalBasisText } from './legal-basis-text';

/** The three lines of the confirmation window of an action, in the user's language: what follows, who is told, the article. */
export function confirmLines(t: Translator, code: ActionCode): ConfirmLines {
  const rule = ACTIONS[code];
  if (!rule) throw new Error(`no such action: ${code}`);
  return {
    title: t(rule.labelKey),
    effectLabel: t('actions.confirm.effect'),
    effect: t(rule.effectKey),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(rule.notifiedKey),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
}
