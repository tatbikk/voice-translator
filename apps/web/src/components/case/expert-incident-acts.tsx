import type { ReactNode } from 'react';
import { CHALLENGE_GROUNDS, REPLACEMENT_GROUNDS, REPORT_DAYS, standsFor, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { partyMeets } from '@/server/cases/service-failure';
import type { ActionView } from '@/server/cases/actions-view';
import type { InvestigationRow, RollEntry } from '@/server/investigations/view';
import { dirhams, longDay } from './format';
import { SignedActWindow, type Field } from './SignedActWindow';

// The buttons of lot 4و on the case page (arts. 86, 118 to 120, 123 to 128 and 195 to 197), each only for an act the server
// listed for the reader: those on the measure under way, those on the fees of the measure they belong to, and those beside
// each challenge that waits. What each window offers to choose is read from the file, never chosen beforehand.

interface Input {
  readonly t: Translator;
  readonly dict: Dict;
  readonly caseFileId: string;
  readonly actions: readonly ActionView[];
  readonly linesOf: (action: ActionView) => Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly rows: readonly InvestigationRow[];
  readonly parties: readonly { readonly id: string; readonly name: string }[];
  readonly roll: readonly RollEntry[];
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly now: Date;
}

const REASON_MAX = 2000;
const TEXT_MAX = 4000;
const SPECIALTIES = ['ACCOUNTING', 'BUILDING', 'HANDWRITING', 'TOPOGRAPHY', 'AUTOMOTIVE'] as const;

export function expertIncidentActs({ t, dict, caseFileId, actions, linesOf, rows, parties, roll, snapshot, subject, now }: Input) {
  const latest = rows[0];
  const nameOf = (id: string) => parties.find((p) => p.id === id)?.name ?? '';
  const stands = (partyId: string) => standsFor(subject, snapshot, partyId);
  const choicesOf = (ids: readonly string[]) => ids.map((id) => ({ value: id, label: nameOf(id) }));
  const partyField = (ids: readonly string[], label = t('investigations.act.party')): Field => ({
    kind: 'select',
    name: 'partyId',
    label,
    placeholder: t('investigations.act.choose'),
    choices: choicesOf(ids),
    missing: t('investigations.act.partyMissing'),
  });
  const reasonField = (max = REASON_MAX, label = t('investigations.act.reason'), missing = t('investigations.act.reasonMissing')): Field => ({ kind: 'textarea', name: 'reason', label, max, missing });
  const amountField = (label = t('investigations.act.amount'), name = 'amountCents'): Field => ({ kind: 'amount', name, label, missing: t('investigations.act.amountMissing') });
  const daysField = (name: string, label: string): Field => ({ kind: 'days', name, label, min: REPORT_DAYS.min, max: REPORT_DAYS.max, missing: t('investigations.act.daysMissing', { min: REPORT_DAYS.min, max: REPORT_DAYS.max }) });

  /** One button, when the act is listed. */
  const button = (
    code: string,
    props: { fields?: readonly Field[]; fixed?: Readonly<Record<string, unknown>>; intro?: string; target?: string; signed?: boolean },
  ): ReactNode => {
    const action = actions.find((a) => a.code === code);
    if (!action) return null;
    return (
      <SignedActWindow
        key={`${code}:${props.target ?? ''}`}
        caseFileId={caseFileId}
        code={code}
        label={action.label}
        lines={linesOf(action)}
        dict={dict}
        secretHint={t('investigations.act.secretHint')}
        testId={code}
        {...props}
      />
    );
  };

  // «طلب تجريح الخبير»: among the parties the reader stands for, those whose own limit is open and who have not challenged.
  const challengers = snapshot.parties
    .filter((p) => stands(p.partyId) && !p.facts.includes('EXPERT_CHALLENGED'))
    .filter((p) => snapshot.deadlines.some((d) => d.code === 'EXPERT_CHALLENGE' && d.partyId === p.partyId && (d.status ?? 'RUNNING') === 'RUNNING' && d.endsAt.getTime() > now.getTime()))
    .map((p) => p.partyId);
  // The roll by specialty, without any expert this expertise has already named.
  const named = rows.filter((r) => latest && r.chainId === latest.chainId).flatMap((r) => (r.expert ? [`${r.expert.specialty}:${r.expert.fullName}`] : []));
  const experts = roll.filter((e) => !named.includes(`${e.specialty}:${e.fullName}`));
  const depositors = snapshot.parties.filter((p) => p.facts.includes('DEPOSIT_DUE') || p.facts.includes('DEPOSIT_AWAITED') || p.facts.includes('DEPOSIT_AUTHORIZED')).map((p) => p.partyId);
  const meeting = (code: string) => snapshot.parties.filter((p) => partyMeets(code, snapshot, p.partyId, now)).map((p) => p.partyId);

  const header: ReactNode[] = [
    button('case.expert.challenge', {
      intro: t('investigations.challenge.intro'),
      fields: [
        partyField(challengers, t('investigations.challenge.party')),
        { kind: 'ticks', name: 'grounds', label: t('investigations.challenge.grounds'), choices: CHALLENGE_GROUNDS.map((g) => ({ value: g, label: t(`expert.ground.${g}`) })), missing: t('investigations.challenge.groundsMissing') },
        { kind: 'textarea', name: 'statement', label: t('investigations.act.reason'), max: TEXT_MAX, missing: t('investigations.act.reasonMissing') },
      ],
    }),
    button('case.expert.replace', {
      intro: t('investigations.replace.intro'),
      fields: [
        { kind: 'select', name: 'ground', label: t('investigations.replace.ground'), placeholder: t('investigations.act.choose'), choices: REPLACEMENT_GROUNDS.map((g) => ({ value: g, label: t(`expert.replacementGround.${g}`) })), missing: t('investigations.replace.groundMissing') },
        { kind: 'select', name: 'specialty', local: true, label: t('investigations.replace.specialty'), placeholder: t('investigations.act.choose'), choices: SPECIALTIES.map((s) => ({ value: s, label: t(`investigations.specialty.${s}`) })), missing: t('investigations.replace.specialtyMissing') },
        {
          kind: 'radio',
          name: 'expertEntryId',
          groupBy: 'specialty',
          empty: t('investigations.order.noExperts'),
          label: t('investigations.replace.expert'),
          choices: experts.map((e) => ({ value: e.id, group: e.specialty, disabled: !e.hasAccount, label: e.hasAccount ? e.fullName : `${e.fullName} (${t('investigations.order.noAccount')})` })),
          missing: t('investigations.replace.expertMissing'),
        },
        reasonField(),
      ],
    }),
    button('case.expert.extend-deadline', { fields: [daysField('days', t('investigations.act.days')), reasonField()] }),
    button('case.expert.refuse-extension', { fields: [reasonField()] }),
    button('case.expert.return-report', {
      intro: t('investigations.return.intro'),
      fields: [reasonField(TEXT_MAX, t('investigations.return.reason'), t('investigations.return.reasonMissing')), daysField('reportDays', t('investigations.return.days'))],
    }),
    button('case.investigation.record-deposit', {
      intro: t('investigations.record.intro'),
      fields: [
        partyField(depositors),
        { kind: 'text', name: 'receiptReference', label: t('investigations.record.reference'), hint: t('investigations.record.referenceHint'), max: 40, missing: t('investigations.record.referenceMissing') },
        { kind: 'date', name: 'paidOn', label: t('investigations.record.paidOn'), missing: t('investigations.record.paidOnMissing') },
      ],
    }),
    button('case.investigation.serve-again', { signed: false, intro: t('investigations.serve.partyIntro'), fields: [partyField(meeting('case.investigation.serve-again'))] }),
    button('case.expert.service-exhausted', { intro: t('investigations.exhausted.intro'), fields: [partyField(meeting('case.expert.service-exhausted')), reasonField()] }),
  ].filter((b) => b !== null);

  const rowActs = (row: InvestigationRow): ReactNode[] => {
    const acts: ReactNode[] = [];
    const fees = row.fees;
    if (!fees) {
      if (row.feeRaise && !row.feeRaiseDecision) {
        acts.push(
          button('case.expert.decide-fee-raise', {
            target: row.id,
            fixed: { investigationId: row.id, grantedCents: null },
            intro: t('investigations.feeRaise.line', { date: longDay(row.feeRaise.requestedAt.toISOString().slice(0, 10)), amount: dirhams(t, row.feeRaise.amountCents), reason: row.feeRaise.reason }),
            fields: [
              { kind: 'radio', name: 'decision', local: true, label: t('investigations.raise.decision'), choices: [{ value: 'GRANT', label: t('investigations.raise.grant') }, { value: 'REFUSE', label: t('investigations.raise.refuse') }], missing: t('investigations.raise.decisionMissing') },
              { ...amountField(t('investigations.raise.amount'), 'grantedCents'), showWhen: { name: 'decision', value: 'GRANT' } },
              reasonField(),
            ],
          }),
        );
      }
      if (row.state === 'REPORTED' && !(row.feeRaise && !row.feeRaiseDecision)) {
        acts.push(button('case.expert.fix-fees', { target: row.id, fixed: { investigationId: row.id }, intro: t('investigations.fix.intro'), fields: [amountField(), reasonField()] }));
      }
      return acts.filter((a) => a !== null);
    }
    const open = fees.limits.filter((l) => l.status === 'RUNNING' && l.endsAt.getTime() > now.getTime());
    const pending = fees.objections.some((o) => o.ruledAt === null);
    if (fees.authorizedAt === null) {
      const mine = open.flatMap((l) => (l.partyId !== null && stands(l.partyId) && !fees.objections.some((o) => o.partyId === l.partyId) ? [l.partyId] : []));
      if (mine.length > 0) {
        acts.push(button('case.expert.object-fees', { target: row.id, fixed: { feeOrderId: fees.orderId }, intro: t('investigations.object.intro'), fields: [partyField(mine), reasonField(TEXT_MAX)] }));
      }
      if (pending) {
        acts.push(button('case.expert.rule-fee-objection', { target: row.id, fixed: { feeOrderId: fees.orderId }, fields: [amountField(t('investigations.objectionRuling.amount')), reasonField(TEXT_MAX)] }));
      }
      if (!pending && open.length === 0) {
        acts.push(button('case.expert.authorize-payment', { target: row.id, fixed: { feeOrderId: fees.orderId }, intro: t('investigations.authorize.payment') }));
      }
    } else if (fees.paidAt === null) {
      acts.push(button('case.expert.pay-fees', { target: row.id, fixed: { feeOrderId: fees.orderId }, intro: t('investigations.pay.intro') }));
    }
    return acts.filter((a) => a !== null);
  };

  const challengeActs = (challengeId: string): ReactNode =>
    (['case.expert.challenge.dismiss', 'case.expert.challenge.uphold'] as const).map((code) =>
      button(code, {
        target: challengeId,
        fixed: { challengeId },
        intro: t('investigations.ruling.intro'),
        fields: [
          { kind: 'date', name: 'rulingDate', label: t('investigations.ruling.date'), missing: t('investigations.ruling.dateMissing') },
          { kind: 'textarea', name: 'operative', label: t('investigations.ruling.operative'), max: TEXT_MAX, missing: t('investigations.ruling.operativeMissing') },
        ],
      }),
    );

  return { header, rowActs, challengeActs };
}
