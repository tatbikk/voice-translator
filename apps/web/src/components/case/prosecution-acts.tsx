import type { ReactNode } from 'react';
import { formatMoroccoDate, PROSECUTION_DAYS } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import type { ActionView } from '@/server/cases/actions-view';
import type { BriefView } from '@/server/briefs/view';
import type { IncompetenceTrack, PresentationView } from '@/server/prosecution/view';
import { SignedActWindow, type Field } from './SignedActWindow';

// The buttons of lot 4ز on the case page (arts. 20 and 27), each only for an act the server listed for the reader: those of
// the presentation of the file to the prosecution and her time, and those of the plea of incompetence. Nothing is chosen
// beforehand. The prosecution records her receipt and asks for time unsigned, from her session.

interface Input {
  readonly t: Translator;
  readonly dict: Dict;
  readonly caseFileId: string;
  readonly actions: readonly ActionView[];
  readonly linesOf: (action: ActionView) => Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly presentation: PresentationView | null;
  readonly track: IncompetenceTrack | null;
  readonly briefs: readonly BriefView[];
}

const REASON_MAX = 2000;
const OPERATIVE_MAX = 4000;

export function prosecutionActs({ t, dict, caseFileId, actions, linesOf, presentation, track, briefs }: Input) {
  const button = (code: string, props: { fields?: readonly Field[]; intro?: string; signed?: boolean } = {}): ReactNode => {
    const action = actions.find((a) => a.code === code);
    if (!action) return null;
    return <SignedActWindow key={code} caseFileId={caseFileId} code={code} label={action.label} lines={linesOf(action)} dict={dict} testId={code} {...props} />;
  };
  const daysField = (label: string): Field => ({
    kind: 'days',
    name: 'days',
    label,
    min: PROSECUTION_DAYS.min,
    max: PROSECUTION_DAYS.max,
    missing: t('case.prosecution.act.daysMissing', { min: PROSECUTION_DAYS.min, max: PROSECUTION_DAYS.max }),
  });
  const dateField = (name: string, label: string, missing: string, hint?: string): Field => ({ kind: 'date', name, label, missing, ...(hint ? { hint } : {}) });

  const asked = presentation?.receivedAt && presentation.requestedDays !== null ? { receivedAt: presentation.receivedAt, days: presentation.requestedDays } : null;
  const presentationButtons = [
    button('case.prosecution.present'),
    button('case.prosecution.receive', { signed: false }),
    button('case.prosecution.request-time', { signed: false, fields: [daysField(t('case.prosecution.act.days'))] }),
    button('case.prosecution.grant-time', {
      ...(asked ? { intro: t('case.prosecution.act.grantIntro', { days: asked.days, date: formatMoroccoDate(asked.receivedAt) }) } : {}),
      fields: [daysField(t('case.prosecution.act.grantDays'))],
    }),
  ].filter((b) => b !== null);

  // The brief the plea was made in: the stamp of the registry is asked of a paper one only; an electronic one is dated by its filing.
  const paperIds = briefs.filter((b) => b.channel === 'PAPER').map((b) => b.id);
  const briefChoices = briefs.map((b) => ({
    value: b.id,
    label: t(`case.incompetence.act.briefOption.${b.channel}`, { kind: t(`briefs.kind.${b.kind}`), party: b.partyName, date: formatMoroccoDate(b.filedAt) }),
    ...(b.channel === 'ELECTRONIC' ? { note: t('case.incompetence.act.raisedOnFiling', { date: formatMoroccoDate(b.filedAt) }) } : {}),
  }));
  const unserved = track?.brief ? !track.brief.served : false;
  const incompetenceButtons = [
    button('case.incompetence.confirm', {
      fields: [
        { kind: 'radio', name: 'briefId', label: t('case.incompetence.act.brief'), choices: briefChoices, missing: t('case.incompetence.act.briefMissing') },
        { ...dateField('stampedOn', t('case.incompetence.act.stampedOn'), t('case.incompetence.act.stampedOnMissing'), t('case.incompetence.act.stampedOnHint')), showWhen: { name: 'briefId', value: paperIds } },
      ],
    }),
    button('case.incompetence.raise', {
      fields: [
        dateField('raisedOn', t('case.incompetence.act.raisedOn'), t('case.incompetence.act.raisedOnMissing')),
        { kind: 'textarea', name: 'reason', label: t('case.incompetence.act.reason'), max: REASON_MAX, missing: t('case.incompetence.act.reasonMissing') },
      ],
    }),
    button('case.incompetence.record-judgment', {
      fields: [
        dateField('judgmentDate', t('case.incompetence.act.judgmentDate'), t('case.incompetence.act.judgmentDateMissing')),
        {
          kind: 'radio',
          name: 'competent',
          boolean: true,
          label: t('case.incompetence.act.competent'),
          choices: [{ value: 'true', label: t('case.incompetence.competent') }, { value: 'false', label: t('case.incompetence.incompetent') }],
          missing: t('case.incompetence.act.competentMissing'),
        },
        { kind: 'textarea', name: 'operative', label: t('case.incompetence.act.operative'), max: OPERATIVE_MAX, missing: t('case.incompetence.act.operativeMissing') },
        ...(unserved
          ? [{ kind: 'textarea' as const, name: 'unservedReason', label: t('case.incompetence.act.unservedReason'), hint: t('case.incompetence.act.unservedHint'), max: REASON_MAX, missing: t('case.incompetence.act.unservedReasonMissing') }]
          : []),
      ],
    }),
  ].filter((b) => b !== null);

  return { presentationButtons, incompetenceButtons };
}
