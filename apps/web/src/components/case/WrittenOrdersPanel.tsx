import type { ReactNode } from 'react';
import { roleLabelKey } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { WrittenOrderView } from '@/server/orders/written';
import { dateTime, longDay } from './format';

// «أوامر بصيغة القاضي» on the case page (art. 105; lot 4ك): what the server gave the reader, the judge's button in the header and
// the office's beside each order it awaits.

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function WrittenOrdersPanel({ t, caseFileId, courtDegree, orders, giveButton, recordButton }: {
  t: Translator;
  caseFileId: string;
  courtDegree: 'FIRST_INSTANCE' | 'APPEAL';
  orders: readonly WrittenOrderView[];
  giveButton: ReactNode;
  recordButton: (order: WrittenOrderView) => ReactNode;
}) {
  if (orders.length === 0 && !giveButton) return null;
  return (
    <section aria-labelledby="written-orders-title" data-testid="written-orders" className="card mb-8 px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="written-orders-title" className="text-xl">{t('writtenOrders.title')}</h2>
        {giveButton}
      </div>
      {orders.length === 0 ? <p className="mt-3 text-sm text-text-muted">{t('writtenOrders.empty')}</p> : null}
      <ul className="mt-3 space-y-4">
        {orders.map((o) => (
          <li key={o.id} data-testid="written-order" className="border-t border-line pt-3">
            <p className="font-semibold" data-testid="written-order-state">{t(`writtenOrders.state.${o.state}`)}</p>
            <p className="mt-2 whitespace-pre-line">{o.text}</p>
            <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
              <Fact label={t('writtenOrders.day')}>{dateTime(t, o.orderedAt)}</Fact>
              <Fact label={t('writtenOrders.office')}>{t(roleLabelKey(o.office, courtDegree))}</Fact>
              {o.partyName ? <Fact label={t('writtenOrders.party')}>{o.partyName}</Fact> : null}
              <Fact label={t('writtenOrders.visibility')}>{t(o.openToParties ? 'writtenOrders.open' : 'writtenOrders.closed')}</Fact>
              {o.executedOn ? <Fact label={t('writtenOrders.executedOn')}>{longDay(o.executedOn)}</Fact> : null}
              {o.executionNote ? <Fact label={t('writtenOrders.note')}>{o.executionNote}</Fact> : null}
            </dl>
            {o.copyDocumentId ? (
              <p className="mt-2 text-sm">
                <a href={`/api/v1/cases/${caseFileId}/documents/${o.copyDocumentId}/file`}>{t('writtenOrders.copy')}</a>
              </p>
            ) : null}
            {o.awaitsSubject ? <div className="mt-3">{recordButton(o)}</div> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
