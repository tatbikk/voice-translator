import type { ReactNode } from 'react';
import { formatMoroccoDate, ORIGINAL_ANSWER_MODES, PREPARATION_ORDER_DAYS } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import type { ActionView } from '@/server/cases/actions-view';
import type { BriefView } from '@/server/briefs/view';
import type { PreparationOrderView, ProductionRequestView } from '@/server/orders/view';
import { dirhams } from './format';
import { SignedActWindow, type Choice, type Field } from './SignedActWindow';

// The buttons of lot 4ح on the case page (arts. 105, 122, 619 and 631), each only for an act the server listed for the reader.
// The acts that open something are offered in the action bar (they need no order to stand beside); those that answer a request
// or an order stand beside it, and send its identifier. Nothing is chosen beforehand, and the secret is asked only where the
// table of the core declares a signature.

export interface OriginalChoice {
  readonly id: string;
  readonly partyId: string;
  readonly docType: string;
  readonly title: string | null;
  readonly depositedAt: Date;
}

interface Input {
  readonly t: Translator;
  readonly dict: Dict;
  readonly caseFileId: string;
  readonly actions: readonly ActionView[];
  readonly linesOf: (action: ActionView) => Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
  readonly parties: readonly { readonly id: string; readonly name: string }[];
  /** the parties the reader stands for */
  readonly clientPartyIds: readonly string[];
  readonly briefs: readonly BriefView[];
  readonly originals: readonly OriginalChoice[];
}

/** The codes of the lot: none has a button of the generic bar. */
export const PREPARATION_ACTS: readonly string[] = [
  'case.production.request',
  'case.order.produce-document',
  'case.production.refuse',
  'case.production.record-third-service',
  'case.production.file',
  'case.production.impediment',
  'case.production.record-paper',
  'case.order.produce-original',
  'case.original.answer',
  'case.original.receive',
  'case.order.complete-fee',
  'case.preparation-order.serve-again',
  'case.fee.complete',
  'case.fee.record-completion',
];

const REASON_MAX = 2000;
const NATURES = ['ORIGINAL', 'CERTIFIED_COPY', 'PHOTOCOPY'] as const;
const OUTCOMES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;

export function preparationActs({ t, dict, caseFileId, actions, linesOf, parties, clientPartyIds, briefs, originals }: Input) {
  const button = (
    code: string,
    { label, key = code, ...props }: { fields?: readonly Field[]; fixed?: Readonly<Record<string, unknown>>; intro?: string; label?: string; key?: string } = {},
  ): ReactNode => {
    const action = actions.find((a) => a.code === code);
    if (!action) return null;
    return (
      <SignedActWindow
        key={key}
        caseFileId={caseFileId}
        code={code}
        label={label ?? action.label}
        lines={linesOf(action)}
        dict={dict}
        testId={key}
        target={key}
        signed={action.signature}
        secretHint={t('case.preparationOrders.act.secretHint')}
        {...props}
      />
    );
  };
  const present = (buttons: readonly ReactNode[]) => buttons.filter((b) => b !== null);

  const missing = (key: string) => t(`case.preparationOrders.act.missing.${key}`);
  const label = (key: string) => t(`case.preparationOrders.act.field.${key}`);
  const days: Field = {
    kind: 'days',
    name: 'days',
    label: label('days'),
    min: PREPARATION_ORDER_DAYS.min,
    max: PREPARATION_ORDER_DAYS.max,
    missing: t('case.preparationOrders.act.missing.days', { min: PREPARATION_ORDER_DAYS.min, max: PREPARATION_ORDER_DAYS.max }),
  };
  const textarea = (name: string, key: string, max: number, optional: Field['optional'] = false): Field => ({ kind: 'textarea', name, label: label(key), max, missing: missing(key), optional });
  const date = (name: string, key: string): Field => ({ kind: 'date', name, label: label(key), missing: missing(key) });
  const documentKind: Field = { kind: 'text', arabic: true, name: 'documentKind', label: label('documentKind'), max: 200, missing: missing('documentKind') };
  const partyChoices: readonly Choice[] = parties.map((p) => ({ value: p.id, label: p.name }));
  const partyField = (name: string, key: string): Field => ({ kind: 'radio', name, label: label(key), choices: partyChoices, missing: missing(key) });
  // The holder: a party of the file other than the one who asks, or another by his name and address.
  const holderFields = (askerField: string | null, askers: readonly { readonly value: string; readonly partyId: string }[]): Field[] => {
    const others = (partyId: string) => parties.filter((p) => p.id !== partyId);
    return [
      {
        kind: 'radio',
        name: 'holderKind',
        local: true,
        label: label('holderKind'),
        choices: [{ value: 'party', label: t('case.preparationOrders.act.holderParty') }, { value: 'third', label: t('case.preparationOrders.act.holderThird') }],
        missing: missing('holderKind'),
      },
      {
        kind: 'radio',
        name: 'holderPartyId',
        label: label('holderParty'),
        ...(askerField ? { groupBy: askerField, empty: t('case.preparationOrders.act.chooseFirst') } : {}),
        choices: askerField
          ? askers.flatMap((a) => others(a.partyId).map((p) => ({ value: p.id, label: p.name, group: a.value })))
          : others(askers[0]?.partyId ?? '').map((p) => ({ value: p.id, label: p.name })),
        missing: missing('holderParty'),
        showWhen: { name: 'holderKind', value: 'party' },
      },
      { kind: 'text', arabic: true, name: 'thirdPartyName', label: label('thirdPartyName'), max: 200, missing: missing('thirdPartyName'), showWhen: { name: 'holderKind', value: 'third' } },
      { kind: 'textarea', name: 'thirdPartyAddress', label: label('thirdPartyAddress'), max: 500, missing: missing('thirdPartyAddress'), showWhen: { name: 'holderKind', value: 'third' } },
    ];
  };

  const clients = parties.filter((p) => clientPartyIds.includes(p.id));
  const several = clients.length > 1;
  const onlyClient = clients[0];
  const served = briefs.filter((b) => b.served);
  const originalParties = parties.filter((p) => originals.some((d) => d.partyId === p.id));

  const bar = present([
    onlyClient
      ? button('case.production.request', {
          ...(several ? {} : { fixed: { partyId: onlyClient.id } }),
          fields: [
            ...(several ? [{ kind: 'radio' as const, name: 'partyId', label: label('asker'), choices: clients.map((p) => ({ value: p.id, label: p.name })), missing: missing('asker') }] : []),
            ...holderFields(several ? 'partyId' : null, clients.map((p) => ({ value: p.id, partyId: p.id }))),
            documentKind,
            textarea('reason', 'reasonOptional', REASON_MAX, true),
          ],
        })
      : null,
    served.length > 0
      ? button('case.order.produce-document', {
          key: 'case.order.produce-document:brief',
          label: t('case.preparationOrders.act.fromBrief'),
          fields: [
            {
              kind: 'radio',
              name: 'briefId',
              label: label('brief'),
              choices: served.map((b) => ({ value: b.id, label: t('case.preparationOrders.act.briefOption', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName, date: formatMoroccoDate(b.filedAt) }) })),
              missing: missing('brief'),
            },
            ...holderFields('briefId', served.map((b) => ({ value: b.id, partyId: b.partyId }))),
            documentKind,
            days,
          ],
        })
      : null,
    button('case.order.produce-document', {
      key: 'case.order.produce-document:own',
      label: t('case.preparationOrders.act.ownMotion'),
      intro: t('case.preparationOrders.act.ownMotionIntro'),
      fields: [partyField('holderPartyId', 'orderedParty'), documentKind, textarea('reason', 'reasonOptional', REASON_MAX, true), days],
    }),
    originalParties.length > 0
      ? button('case.order.produce-original', {
          fields: [
            { kind: 'radio', name: 'partyId', local: true, label: label('originalParty'), choices: originalParties.map((p) => ({ value: p.id, label: p.name })), missing: missing('originalParty') },
            {
              kind: 'ticks',
              name: 'documentIds',
              label: label('documents'),
              groupBy: 'partyId',
              choices: originals.map((d) => ({ value: d.id, group: d.partyId, label: `${d.title ?? t(`case.docType.${d.docType}`)} (${formatMoroccoDate(d.depositedAt)})` })),
              missing: missing('documents'),
            },
            textarea('reason', 'reasonOptional', REASON_MAX, true),
            days,
          ],
        })
      : null,
    button('case.order.complete-fee', {
      fields: [
        partyField('partyId', 'feeParty'),
        { kind: 'amount', name: 'amountCents', label: label('amount'), hint: t('case.preparationOrders.act.amountHint'), missing: missing('amount') },
        textarea('reason', 'feeReason', REASON_MAX),
        days,
      ],
    }),
  ]);

  const ofRequest = (request: ProductionRequestView): ReactNode[] => {
    if (request.state !== 'PENDING') return [];
    const fixed = { requestId: request.id };
    return present([
      button('case.order.produce-document', { key: `case.order.produce-document:${request.id}`, fixed, fields: [days] }),
      button('case.production.refuse', { key: `case.production.refuse:${request.id}`, fixed, fields: [textarea('reason', 'refusalReason', REASON_MAX)] }),
    ]);
  };

  const ofOrder = (order: PreparationOrderView): ReactNode[] => {
    if (order.state === 'DONE' || order.state === 'SUPERSEDED') return [];
    const fixed = { orderId: order.id };
    const act = (code: string, props: { fields?: readonly Field[]; intro?: string }) => button(code, { key: `${code}:${order.id}`, fixed, ...props });
    const again = order.serviceFailed ? act('case.preparation-order.serve-again', {}) : null;
    const file: Field = { kind: 'file', name: 'file', label: label('file'), missing: missing('file') };
    const nature: Field = { kind: 'radio', name: 'nature', label: label('nature'), choices: NATURES.map((n) => ({ value: n, label: t(`case.nature.${n}`) })), missing: missing('nature') };
    const location: Field = { kind: 'text', arabic: true, name: 'location', label: label('location'), max: 300, missing: missing('location') };
    if (order.kind === 'DOCUMENT') {
      return present([
        again,
        order.state === 'TO_SERVE' ? act('case.production.record-third-service', { fields: [date('servedOn', 'servedOn')] }) : null,
        order.own ? act('case.production.file', { fields: [file, nature] }) : null,
        order.own && !order.answer ? act('case.production.impediment', { fields: [textarea('reason', 'impediment', REASON_MAX)] }) : null,
        act('case.production.record-paper', { fields: [file, nature, location] }),
      ]);
    }
    if (order.kind === 'ORIGINAL') {
      const brought = ORIGINAL_ANSWER_MODES.filter((m) => m !== 'UNAVAILABLE');
      return present([
        again,
        order.own && !order.answer
          ? act('case.original.answer', {
              fields: [
                { kind: 'radio', name: 'mode', label: label('mode'), choices: ORIGINAL_ANSWER_MODES.map((m) => ({ value: m, label: t(`case.preparationOrders.mode.${m}`) })), missing: missing('mode') },
                { ...date('on', 'on'), showWhen: { name: 'mode', value: brought } },
                textarea('note', 'note', REASON_MAX, { name: 'mode', value: brought }),
              ],
            })
          : null,
        act('case.original.receive', { fields: [location] }),
      ]);
    }
    const intro = t('case.preparationOrders.act.sum', { amount: dirhams(t, order.amountCents ?? 0) });
    return present([
      again,
      order.own
        ? act('case.fee.complete', {
            intro: `${intro} ${t('investigations.deposit.simulated')}`,
            fields: [{ kind: 'radio', name: 'outcome', label: label('outcome'), choices: OUTCOMES.map((o) => ({ value: o, label: t(`investigations.deposit.outcome.${o}`) })), missing: missing('outcome') }],
          })
        : null,
      act('case.fee.record-completion', {
        intro,
        fields: [{ kind: 'text', name: 'receiptReference', label: label('receipt'), max: 40, missing: missing('receipt') }, date('paidOn', 'paidOn')],
      }),
    ]);
  };

  return { bar, ofRequest, ofOrder };
}
