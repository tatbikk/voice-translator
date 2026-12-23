import type { ReactNode } from 'react';
import { PREPARATION_ORDER_KINDS } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import { DeadlineCounter } from '@/components/ui/DeadlineCounter';
import { LimitCounter } from '@/components/expert/LimitCounter';
import type { PreparationOrderView, ProductionRequestView } from '@/server/orders/view';
import { dateTime, dirhams, longDay } from './format';

// «أوامر التجهيز» on the case page (arts. 105, 122, 619 and 631; lot 4ح). It shows only what the server gave the reader
// (server/orders/view): the requests, then the orders of each kind with their limit, their answer and what met them, each with
// the buttons that answer it. A panel with neither is not there.

const fileOf = (caseFileId: string, documentId: string) => `/api/v1/cases/${caseFileId}/documents/${documentId}/file`;
const MARK = 'ms-2 inline-block rounded border-2 border-approaching px-2 text-sm font-semibold text-approaching';

interface Props {
  readonly t: Translator;
  readonly caseFileId: string;
  readonly requests: readonly ProductionRequestView[];
  readonly orders: readonly PreparationOrderView[];
  readonly courtSide: boolean;
  readonly now: Date;
  readonly requestButtons: (request: ProductionRequestView) => readonly ReactNode[];
  readonly orderButtons: (order: PreparationOrderView) => readonly ReactNode[];
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Buttons({ buttons }: { buttons: readonly ReactNode[] }) {
  return buttons.length > 0 ? <div className="mt-3 flex flex-wrap gap-3">{buttons}</div> : null;
}

function Holder({ t, holder }: { t: Translator; holder: ProductionRequestView['holder'] }) {
  return (
    <>
      {holder.name}
      {holder.thirdParty ? <span className="block text-sm text-text-muted">{t('case.preparationOrders.thirdParty', { address: holder.address ?? '' })}</span> : null}
    </>
  );
}

function Limit({ t, order, now }: { t: Translator; order: PreparationOrderView; now: Date }) {
  const { limit } = order;
  if (!limit) return null;
  const until = t('expert.limit.lastDay', { day: longDay(limit.lastDay) });
  if (limit.state === 'MET') return <DeadlineCounter state="running" stateLabel={t('case.deadlines.state.met')} untilText={until} />;
  if (limit.state === 'LAPSED' && order.state === 'DONE') return <DeadlineCounter state="elapsed" stateLabel={t('case.deadlines.state.elapsed')} untilText={until} />;
  return <LimitCounter t={t} endsAt={limit.endsAt} lastDay={limit.lastDay} now={now} />;
}

function Order({ t, caseFileId, order, courtSide, now, buttons }: { t: Translator; caseFileId: string; order: PreparationOrderView; courtSide: boolean; now: Date; buttons: readonly ReactNode[] }) {
  const state = order.state === 'DONE' ? `DONE_${order.kind}` : order.state;
  const { answer } = order;
  return (
    <li data-testid={`order-${order.kind}`} className="border-t border-line pt-3">
      <p className="font-semibold">
        <span data-testid="order-state">{t(`case.preparationOrders.state.${state}`)}</span>
        {order.serviceFailed ? <span className={MARK}>{t('case.preparationOrders.serviceFailed')}</span> : null}
        {order.late ? <span className={MARK}>{t('case.preparationOrders.late')}</span> : null}
      </p>
      <dl className="mt-2 grid gap-x-8 gap-y-2 sm:grid-cols-2">
        <Fact label={t('case.preparationOrders.addressee')}>
          <Holder t={t} holder={order.addressee} />
        </Fact>
        <Fact label={t('case.preparationOrders.orderedOn')}>{dateTime(t, order.orderedAt)}</Fact>
        {order.requesterName ? <Fact label={t('case.preparationOrders.requester')}>{order.requesterName}</Fact> : null}
        {order.documentKind ? <Fact label={t('case.preparationOrders.documentKind')}>{order.documentKind}</Fact> : null}
        {order.amountCents !== null ? <Fact label={t('case.preparationOrders.amount')}>{dirhams(t, order.amountCents)}</Fact> : null}
        {order.reason ? <Fact label={t('case.preparationOrders.reason')}>{order.reason}</Fact> : null}
        <Fact label={t('case.preparationOrders.days')}>{t('case.preparationOrders.daysValue', { days: order.days })}</Fact>
        {order.thirdPartyServedOn ? <Fact label={t('case.preparationOrders.thirdServedOn')}>{longDay(order.thirdPartyServedOn)}</Fact> : null}
        {order.limit ? (
          <Fact label={t('case.preparationOrders.limit')}>
            <Limit t={t} order={order} now={now} />
          </Fact>
        ) : order.state === 'AWAITED' && (courtSide || order.own) ? (
          <Fact label={t('case.preparationOrders.limit')}>{t('case.preparationOrders.notStarted')}</Fact>
        ) : null}
        {order.completedOn ? <Fact label={t('case.preparationOrders.completedOn')}>{longDay(order.completedOn)}</Fact> : null}
        {order.receipt ? (
          <Fact label={t('case.preparationOrders.receipt')}>
            {dateTime(t, order.receipt.at)}
            {order.receipt.operationRef ? <span dir="ltr" className="block break-all text-sm">{order.receipt.operationRef}</span> : null}
            {order.receipt.sha256 ? <span dir="ltr" className="block break-all text-sm">{order.receipt.sha256}</span> : null}
          </Fact>
        ) : null}
        {order.originalLocation ? <Fact label={t('case.preparationOrders.location')}>{order.originalLocation}</Fact> : null}
      </dl>
      {order.documents.length > 0 ? (
        <>
          <p className="mt-2 text-sm text-text-muted">{t('case.preparationOrders.originalsOf')}</p>
          <ul className="list-disc ps-6">
            {order.documents.map((d) => (
              <li key={d.id}>
                <a href={fileOf(caseFileId, d.id)}>{d.title ?? t(`case.docType.${d.docType}`)}</a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {answer ? (
        <div data-testid="order-answer" className="mt-2">
          <p className="text-sm text-text-muted">{t(answer.mode === 'IMPEDIMENT' ? 'case.preparationOrders.impediment' : 'case.preparationOrders.answer')}</p>
          {answer.mode !== 'IMPEDIMENT' ? (
            <p>
              {t(`case.preparationOrders.mode.${answer.mode}`)}
              {answer.on ? ` — ${longDay(answer.on)}` : ''}
            </p>
          ) : null}
          {answer.text ? <p className="whitespace-pre-line">{answer.text}</p> : null}
        </div>
      ) : null}
      <p className="mt-2 flex flex-wrap gap-4 text-sm">
        {order.resultDocumentId ? <a href={fileOf(caseFileId, order.resultDocumentId)}>{t('case.preparationOrders.result')}</a> : null}
        {order.copyDocumentId ? <a href={fileOf(caseFileId, order.copyDocumentId)}>{t('case.preparationOrders.copy')}</a> : null}
      </p>
      <Buttons buttons={buttons} />
    </li>
  );
}

export function PreparationOrdersPanel({ t, caseFileId, requests, orders, courtSide, now, requestButtons, orderButtons }: Props) {
  if (requests.length === 0 && orders.length === 0) return null;
  return (
    <section aria-labelledby="preparation-orders-title" data-testid="preparation-orders" className="card mb-8 px-5 py-5">
      <h2 id="preparation-orders-title" className="text-xl">{t('case.preparationOrders.title')}</h2>
      {requests.length > 0 ? (
        <>
          <h3 className="mt-4 text-base font-semibold">{t('case.preparationOrders.requests')}</h3>
          <ul className="mt-2 space-y-4">
            {requests.map((r) => (
              <li key={r.id} data-testid="production-request" className="border-t border-line pt-3">
                <p className="font-semibold">{t(`case.preparationOrders.requestState.${r.state}`)}</p>
                <dl className="mt-2 grid gap-x-8 gap-y-2 sm:grid-cols-2">
                  <Fact label={t('case.preparationOrders.documentKind')}>{r.documentKind}</Fact>
                  <Fact label={t('case.preparationOrders.holder')}>
                    <Holder t={t} holder={r.holder} />
                  </Fact>
                  <Fact label={t('case.preparationOrders.requester')}>{r.requesterName}</Fact>
                  <Fact label={t('case.preparationOrders.requestedOn')}>{dateTime(t, r.requestedAt)}</Fact>
                  {r.reason ? <Fact label={t('case.preparationOrders.reason')}>{r.reason}</Fact> : null}
                  {r.refusalReason ? <Fact label={t('case.preparationOrders.refusalReason')}>{r.refusalReason}</Fact> : null}
                </dl>
                <Buttons buttons={requestButtons(r)} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {PREPARATION_ORDER_KINDS.map((kind) => {
        const ofKind = orders.filter((o) => o.kind === kind);
        return ofKind.length > 0 ? (
          <div key={kind}>
            <h3 className="mt-5 text-base font-semibold">{t(`case.preparationOrders.kind.${kind}`)}</h3>
            <ul className="mt-2 space-y-4">
              {ofKind.map((o) => (
                <Order key={o.id} t={t} caseFileId={caseFileId} order={o} courtSide={courtSide} now={now} buttons={orderButtons(o)} />
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </section>
  );
}
