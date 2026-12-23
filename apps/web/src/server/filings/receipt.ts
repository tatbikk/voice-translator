import 'server-only';
import { getDb } from '../db';
import { paidAmountUncertain } from '../payments/uncertainty';

// What «وصل الإيداع» and «أداء (محاكاة)» show (study, «المرحلة الأولى»;
// prompt, «الأداء»), read for a draft or an intent the page has authorized.

export interface ReceiptView {
  readonly draftId: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly nationalRef: string;
  readonly courtName: string;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly registeredAt: Date | null;
  readonly documents: readonly { readonly id: string; readonly docType: string; readonly title: string | null; readonly declaredNature: string | null; readonly sha256: string; readonly generated: boolean }[];
  /** the fee paid; `uncertain` when it rests on something the fee table marked uncertain (the assessment stored with the payment) */
  readonly payment: { readonly operationRef: string; readonly amountCents: bigint; readonly paidAt: Date; readonly uncertain: boolean } | null;
  /** the generated receipt, once the worker has printed it */
  readonly receiptDocumentId: string | null;
  readonly bailiffName: string | null;
}

export async function receiptView(draftId: string): Promise<ReceiptView | null> {
  const db = getDb();
  const draft = await db.filingDraft.findUnique({
    where: { id: draftId },
    select: { id: true, channel: true, caseFileId: true, documents: { where: { removedAt: null, documentId: { not: null } }, select: { documentId: true } } },
  });
  if (!draft?.caseFileId) return null;
  // The receipt shows what was filed with the draft, as it was filed (review P2-S-06): never a
  // document the file received later, which the draft's author may not be entitled to see.
  const filed = new Set(draft.documents.map((d) => d.documentId));
  const file = await db.caseFile.findUnique({
    where: { id: draft.caseFileId },
    select: {
      id: true,
      number: true,
      code: true,
      year: true,
      nationalRef: true,
      registeredAt: true,
      designatedBailiffUserId: true,
      court: { select: { name: true } },
      documents: { orderBy: { depositedAt: 'asc' }, select: { id: true, docType: true, title: true, declaredNature: true, sha256: true, generated: true } },
      payments: {
        where: { status: 'SUCCEEDED', briefId: null },
        orderBy: { paidAt: 'asc' },
        take: 1,
        select: { operationRef: true, amountCents: true, paidAt: true, purpose: true, intent: { select: { breakdown: true } } },
      },
      fees: { select: { totalCents: true, breakdown: true } },
    },
  });
  if (!file) return null;
  const payment = file.payments[0] ?? null;
  const bailiff = file.designatedBailiffUserId ? await db.user.findUnique({ where: { id: file.designatedBailiffUserId }, select: { fullName: true } }) : null;
  return {
    draftId: draft.id,
    caseFileId: file.id,
    number: { number: file.number, code: file.code, year: file.year },
    nationalRef: file.nationalRef,
    courtName: file.court.name,
    channel: draft.channel,
    registeredAt: file.registeredAt,
    documents: file.documents.filter((d) => filed.has(d.id)),
    payment: payment
      ? { operationRef: payment.operationRef, amountCents: payment.amountCents, paidAt: payment.paidAt, uncertain: paidAmountUncertain(payment, file.fees) }
      : null,
    receiptDocumentId: file.documents.find((d) => d.docType === 'FILING_RECEIPT')?.id ?? null,
    bailiffName: bailiff?.fullName ?? null,
  };
}

export interface IntentView {
  readonly id: string;
  readonly draftId: string;
  readonly status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  readonly amountCents: bigint;
  /** the amount rests on something the fee table marked uncertain, as the assessment stored with the payment says */
  readonly amountUncertain: boolean;
  readonly method: 'ONLINE' | 'COUNTER';
  readonly expiresAt: Date;
  readonly courtName: string | null;
  readonly payment: { readonly operationRef: string; readonly paidAt: Date; readonly status: string } | null;
  /** the generated «وصل الأداء», once printed */
  readonly receiptDocumentId: string | null;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  /** the draft is a file: online, the payment that succeeded registered it (decision 120) */
  readonly filed: boolean;
}

export async function intentView(intentId: string, now: Date): Promise<IntentView | null> {
  const db = getDb();
  const intent = await db.paymentIntent.findUnique({
    where: { id: intentId },
    select: {
      id: true,
      draftId: true,
      status: true,
      purpose: true,
      amountCents: true,
      breakdown: true,
      method: true,
      expiresAt: true,
      payment: { select: { operationRef: true, paidAt: true, status: true } },
      draft: { select: { channel: true, status: true, court: { select: { name: true } } } },
    },
  });
  if (!intent) return null;
  const receipt = intent.status === 'SUCCEEDED' ? await db.filingDocument.findFirst({ where: { draftId: intent.draftId, kind: 'PAYMENT_RECEIPT' }, select: { id: true } }) : null;
  return {
    id: intent.id,
    draftId: intent.draftId,
    status: intent.status === 'PENDING' && intent.expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : intent.status,
    amountCents: intent.amountCents,
    amountUncertain: paidAmountUncertain({ purpose: intent.purpose, amountCents: intent.amountCents, intent }),
    method: intent.method,
    expiresAt: intent.expiresAt,
    courtName: intent.draft.court?.name ?? null,
    payment: intent.payment,
    receiptDocumentId: receipt?.id ?? null,
    channel: intent.draft.channel,
    filed: intent.draft.status === 'FILED',
  };
}
