import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  addDays,
  clientParties,
  lawArticles,
  moroccoDay,
  ORIGINAL_ANSWER_MODES,
  PREPARATION_ORDER_DAYS,
  PREPARATION_ORDER_LIMITS,
  SECURITY_POLICY,
  startOfMoroccoDay,
  type LegalBasis,
  type PreparationOrderKind,
  type ServiceEnvelopePurpose,
} from '@mahkama/core';
import type { PreparationOrder, Prisma } from '@/generated/prisma/client';
import { serveToParties } from '../briefs/serve';
import type { OrderMet } from '../cases/effects';
import { orderServiceFailed } from '../cases/snapshot';
import { fileSignedOrder } from '../cases/summons';
import { releaseSuperseded } from '../envelopes/designation';
import { createCaseDocument } from '../documents/service';
import { appendEvent } from '../events/append';
import { orderOf, refuse, secret, signed, text, type ActInput, type Outcome } from '../expert/acts';
import { paymentGateway } from '../payments/gateway';

// The orders of the preparation (Phase 4, lot 4ح; arts. 105, 122, 619, 628 and 631; ت-110, ت-127, ت-313; س114, س115, س116).
//
// Each runs inside its act's transaction, after the file's lock and the core's decision. An order is the rapporteur's, on a
// fixed signed record the worker prints; it is served on its party as a time to reply is (art. 83; briefs/serve.ts), and its
// limit, linked to it, runs from that service by the days he fixed (cases/deposit.ts). Another than the parties has neither
// envelope nor account: his limit runs from the day of service the rapporteur records (س114). An order is answered by the party
// it is addressed to, never another, and met once: by the document produced, the original received at the registry, or the fee
// paid, the sum of the order whatever the request says. What comes after the limit is accepted and shown late (view.ts): the
// periodic fine of art. 122 and the inadmissibility of art. 619 are the court's to rule (Phase 5).

type Tx = Prisma.TransactionClient;
type Done<T> = Outcome<T> & {
  /** the order whose limit the act meets, and no other's */
  readonly endsLimitsOfOrder?: OrderMet;
  /** the parties whose counsel and account are told, besides whom the table names */
  readonly toldParties?: readonly string[];
  /** the articles it rests on, when its input narrows the table's */
  readonly legalBasis?: LegalBasis;
};

const days = z.number().int().min(PREPARATION_ORDER_DAYS.min).max(PREPARATION_ORDER_DAYS.max);
const kindOfDocument = text(200);
const holder = {
  holderPartyId: z.uuid().optional(),
  thirdPartyName: text(200).optional(),
  thirdPartyAddress: text(500).optional(),
};
/** One holder: a party of the file, or another than the parties by his name and address. */
const oneHolder = (v: { holderPartyId?: string | undefined; thirdPartyName?: string | undefined; thirdPartyAddress?: string | undefined }) =>
  v.holderPartyId !== undefined ? v.thirdPartyName === undefined && v.thirdPartyAddress === undefined : v.thirdPartyName !== undefined && v.thirdPartyAddress !== undefined;

export const RequestBody = z.strictObject({ partyId: z.uuid(), ...holder, documentKind: kindOfDocument, reason: text(2000).optional() }).refine(oneHolder);
export type RequestValue = z.infer<typeof RequestBody>;
export const OrderDocumentBody = z.union([
  z.strictObject({ requestId: z.uuid(), days, secret }),
  z.strictObject({ briefId: z.uuid(), ...holder, documentKind: kindOfDocument, days, secret }).refine(oneHolder),
  z.strictObject({ holderPartyId: z.uuid(), documentKind: kindOfDocument, reason: text(2000).optional(), days, secret }),
]);
type OrderDocumentInput = z.infer<typeof OrderDocumentBody>;
type WithoutSecret<T> = T extends unknown ? Omit<T, 'secret'> : never;
export type OrderDocumentValue = WithoutSecret<OrderDocumentInput>;
export const RefuseRequestBody = z.strictObject({ requestId: z.uuid(), reason: text(2000), secret });
export type RefuseRequestValue = Omit<z.infer<typeof RefuseRequestBody>, 'secret'>;
export const ImpedimentBody = z.strictObject({ orderId: z.uuid(), reason: text(2000) });
export type ImpedimentValue = z.infer<typeof ImpedimentBody>;
export const ThirdServiceBody = z.strictObject({ orderId: z.uuid(), servedOn: z.iso.date(), secret });
export type ThirdServiceValue = Omit<z.infer<typeof ThirdServiceBody>, 'secret'>;
export const OrderOriginalBody = z.strictObject({
  documentIds: z.array(z.uuid()).min(1).max(50).refine((ids) => new Set(ids).size === ids.length),
  reason: text(2000).optional(),
  days,
  secret,
});
export type OrderOriginalValue = Omit<z.infer<typeof OrderOriginalBody>, 'secret'>;
export const AnswerOriginalBody = z
  .strictObject({ orderId: z.uuid(), mode: z.enum(ORIGINAL_ANSWER_MODES), on: z.iso.date().optional(), note: text(2000).optional() })
  .refine((v) => (v.mode === 'UNAVAILABLE' ? v.on === undefined && v.note !== undefined : v.on !== undefined));
export type AnswerOriginalValue = z.infer<typeof AnswerOriginalBody>;
export const ReceiveOriginalBody = z.strictObject({ orderId: z.uuid(), location: text(300), secret });
export type ReceiveOriginalValue = Omit<z.infer<typeof ReceiveOriginalBody>, 'secret'>;
export const OrderFeeBody = z.strictObject({ partyId: z.uuid(), amountCents: z.number().int().min(1).max(10_000_000_000), reason: text(2000), days, secret });
export type OrderFeeValue = Omit<z.infer<typeof OrderFeeBody>, 'secret'>;
export const ServeOrderAgainBody = z.strictObject({ orderId: z.uuid() });
export type ServeOrderAgainValue = z.infer<typeof ServeOrderAgainBody>;
export const PayFeeBody = z.strictObject({ orderId: z.uuid(), outcome: z.enum(['SUCCEEDED', 'FAILED', 'CANCELLED']) });
export type PayFeeValue = z.infer<typeof PayFeeBody>;
export const RecordFeeBody = z.strictObject({ orderId: z.uuid(), receiptReference: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/), paidOn: z.iso.date(), secret });
export type RecordFeeValue = Omit<z.infer<typeof RecordFeeBody>, 'secret'>;

const DOCUMENT_NATURES = ['ORIGINAL', 'CERTIFIED_COPY', 'PHOTOCOPY'] as const;
/** What the upload of a document produced carries beside its bytes, in its header: the order, its nature (art. 631), the secret. */
const fileFields = { orderId: z.uuid(), nature: z.enum(DOCUMENT_NATURES), secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax), name: z.string().min(1).max(255) };
export const FileQuery = z.strictObject(fileFields);
/** On paper, the registry states where it keeps it. */
export const FilePaperQuery = z.strictObject({ ...fileFields, location: text(300) });
export interface ProducedFiling {
  readonly orderId: string;
  readonly nature: (typeof DOCUMENT_NATURES)[number];
  /** set by the registry alone: the document came on paper */
  readonly location: string | null;
  readonly scan: { readonly documentId: string; readonly storageKey: string; readonly sha256: string; readonly byteSize: number };
}

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const notFound = refuse('ORDER', 404, 'NOT_FOUND');
const decided = refuse('DECIDED', 409, 'NO_CHANGE');
const met = refuse('MET', 409, 'NO_CHANGE');
const ended = (order: Pick<PreparationOrder, 'completedAt' | 'supersededAt'>) => order.completedAt !== null || order.supersededAt !== null;

async function nameOf(tx: Tx, partyId: string): Promise<string> {
  return (await tx.caseParty.findUniqueOrThrow({ where: { id: partyId }, select: { displayName: true } })).displayName;
}

/** The order named, of this file and of this kind, locked. */
async function ofFile(tx: Tx, caseFileId: string, orderId: string, kind: PreparationOrderKind): Promise<PreparationOrder | null> {
  await tx.$queryRaw`SELECT id FROM "PreparationOrder" WHERE id = ${orderId}::uuid FOR UPDATE`;
  return tx.preparationOrder.findFirst({ where: { id: orderId, caseFileId, kind } });
}

/** The same, for the party it is addressed to: another's order does not exist for whoever does not stand for it. */
async function ofSubject(tx: Tx, input: ActInput, orderId: string, kind: PreparationOrderKind): Promise<(PreparationOrder & { readonly partyId: string }) | null> {
  const order = await ofFile(tx, input.caseFileId, orderId, kind);
  const { partyId } = order ?? {};
  if (!order || !partyId || !clientParties(input.subject, input.snapshot).some((p) => p.partyId === partyId)) return null;
  return { ...order, partyId };
}

const PURPOSES = { DOCUMENT: 'PRODUCTION_ORDER', ORIGINAL: 'ORIGINAL_ORDER', FEE: 'FEE_WARNING' } as const satisfies Record<PreparationOrderKind, ServiceEnvelopePurpose>;

interface NewOrder {
  readonly kind: PreparationOrderKind;
  readonly days: number;
  readonly partyId: string | null;
  readonly thirdPartyName?: string;
  readonly thirdPartyAddress?: string;
  readonly requestId?: string;
  readonly briefId?: string;
  readonly requesterPartyId?: string;
  readonly documentKind?: string;
  readonly documentIds?: readonly string[];
  readonly amountCents?: number;
  readonly reason?: string;
}

/** Signs the order, writes its row, and serves it on its party; another than the parties waits for his service to be recorded. */
async function give(tx: Tx, input: ActInput, order: NewOrder, content: Readonly<Record<string, unknown>> & { readonly act: string }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  const orderId = randomUUID();
  // Read by the court and by the party ordered; an order to another than the parties, by the one that asked for it, who gave his
  // address. The party that asked follows the rest in the panel, not in this record (core, preparationOrderVisible; R4H-2).
  const reader = order.partyId ?? order.requesterPartyId;
  if (!reader) throw new Error('give: an order has its party, or the party that asked for it');
  const documentId = await fileSignedOrder(orderOf(tx, input), { caseFileId, orderId, days: order.days, reason: order.reason ?? null, ...content, ...signed(input) }, { addresseePartyId: reader });
  const { amountCents, documentIds, ...fields } = order;
  await tx.preparationOrder.create({
    data: { id: orderId, caseFileId, documentId, orderedByUserId: subject.userId, orderedAt: now, ...fields, documentIds: [...(documentIds ?? [])], amountCents: amountCents === undefined ? null : BigInt(amountCents) },
  });
  await appendEvent(tx, {
    action: 'case.preparation-order.given',
    details: { caseFileId, orderId, documentId, kind: order.kind, partyId: order.partyId, days: order.days, documents: documentIds?.length ?? 0, amountCents: amountCents ?? null },
    caseFileId,
    actor,
    legalBasis,
  });
  const value = { orderId, documentId };
  if (order.partyId === null) return { ok: true, value };
  const served = await serveToParties(tx, { ...input, documentId, purpose: PURPOSES[order.kind], partyIds: [order.partyId], fixedDays: order.days, preparationOrderId: orderId });
  if (!served.ok) return served;
  return { ok: true, value, onService: served.onService ?? [], limits: served.limits ?? {} };
}

// ---------------------------------------------------------------------------
// A document held by a party or by another (art. 122)

/** «طلب الإدلاء بمستند» (case.production.request): in writing, the kind of the document alone required; the holder is not told. */
export async function requestProduction(tx: Tx, input: ActInput & { readonly value: RequestValue }): Promise<Done<{ requestId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  if (!clientParties(subject, snapshot).some((p) => p.partyId === value.partyId)) return refuse('NOT_FOR_PARTY');
  const { holderPartyId } = value;
  if (holderPartyId !== undefined && (holderPartyId === value.partyId || !snapshot.parties.some((p) => p.partyId === holderPartyId))) return refuse('HOLDER');
  const requestId = randomUUID();
  await tx.productionRequest.create({
    data: {
      id: requestId,
      caseFileId,
      partyId: value.partyId,
      requestedByUserId: subject.userId,
      requestedAt: now,
      holderPartyId: holderPartyId ?? null,
      thirdPartyName: value.thirdPartyName ?? null,
      thirdPartyAddress: value.thirdPartyAddress ?? null,
      documentKind: value.documentKind,
      reason: value.reason ?? null,
    },
  });
  await appendEvent(tx, { action: 'case.production.requested', details: { caseFileId, requestId, partyId: value.partyId, thirdParty: holderPartyId === undefined }, caseFileId, actor, legalBasis });
  return { ok: true, value: { requestId } };
}

async function lockedRequest(tx: Tx, caseFileId: string, requestId: string) {
  await tx.$queryRaw`SELECT id FROM "ProductionRequest" WHERE id = ${requestId}::uuid FOR UPDATE`;
  return tx.productionRequest.findFirst({ where: { id: requestId, caseFileId } });
}

/**
 * «الأمر بالإدلاء بمستند» (case.order.produce-document): on a request of the file or on one made in a brief already served (art. 122),
 * or of the rapporteur's own motion (art. 105).
 */
export async function orderProduction(tx: Tx, input: ActInput & { readonly value: OrderDocumentValue }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, snapshot, now, value } = input;
  if (!('requestId' in value) && !('briefId' in value)) return orderOfOwnMotion(tx, input, value);
  let asked: { requesterPartyId: string; holderPartyId: string | null; thirdPartyName: string | null; thirdPartyAddress: string | null; documentKind: string; requestId?: string; briefId?: string };
  if ('requestId' in value) {
    const request = await lockedRequest(tx, caseFileId, value.requestId);
    if (!request) return refuse('REQUEST', 404, 'NOT_FOUND');
    if (request.decidedAt !== null) return decided;
    asked = { requesterPartyId: request.partyId, holderPartyId: request.holderPartyId, thirdPartyName: request.thirdPartyName, thirdPartyAddress: request.thirdPartyAddress, documentKind: request.documentKind, requestId: request.id };
  } else {
    const brief = await tx.brief.findFirst({ where: { id: value.briefId, caseFileId }, select: { id: true, partyId: true, servedAt: true } });
    if (!brief) return refuse('BRIEF', 404, 'NOT_FOUND');
    // The order names who asked for what: never before the brief that asks for it is served (س74).
    if (brief.servedAt === null) return refuse('BRIEF_NOT_SERVED', 409, 'BRIEF_NOT_SERVED');
    const { holderPartyId } = value;
    if (holderPartyId !== undefined && (holderPartyId === brief.partyId || !snapshot.parties.some((p) => p.partyId === holderPartyId))) return refuse('HOLDER');
    asked = { requesterPartyId: brief.partyId, holderPartyId: holderPartyId ?? null, thirdPartyName: value.thirdPartyName ?? null, thirdPartyAddress: value.thirdPartyAddress ?? null, documentKind: value.documentKind, briefId: brief.id };
  }
  const { requesterPartyId, holderPartyId, thirdPartyName, thirdPartyAddress, documentKind, requestId, briefId } = asked;
  const given = await give(
    tx,
    input,
    {
      kind: 'DOCUMENT',
      days: value.days,
      partyId: holderPartyId,
      requesterPartyId,
      documentKind,
      ...(thirdPartyName !== null && thirdPartyAddress !== null ? { thirdPartyName, thirdPartyAddress } : {}),
      ...(requestId ? { requestId } : {}),
      ...(briefId ? { briefId } : {}),
    },
    {
      act: 'PRODUCTION_ORDER',
      requesterPartyId,
      requesterName: await nameOf(tx, requesterPartyId),
      partyId: holderPartyId,
      addresseeName: holderPartyId ? await nameOf(tx, holderPartyId) : thirdPartyName,
      thirdPartyAddress,
      documentKind,
      requestId: requestId ?? null,
      briefId: briefId ?? null,
    },
  );
  if (!given.ok) return given;
  if (requestId) await tx.productionRequest.update({ where: { id: requestId }, data: { decidedAt: now, granted: true } });
  return { ...given, toldParties: [requesterPartyId] };
}

/** The same order of the rapporteur's own motion (art. 105: «ويأمر بتقديم المستندات التي يراها ضرورية»), on a party alone. */
async function orderOfOwnMotion(
  tx: Tx,
  input: ActInput,
  value: { readonly holderPartyId: string; readonly documentKind: string; readonly reason?: string | undefined; readonly days: number },
): Promise<Done<{ orderId: string; documentId: string }>> {
  if (!input.snapshot.parties.some((p) => p.partyId === value.holderPartyId)) return refuse('HOLDER');
  const legalBasis = lawArticles(105);
  const given = await give(
    tx,
    { ...input, legalBasis },
    { kind: 'DOCUMENT', days: value.days, partyId: value.holderPartyId, documentKind: value.documentKind, ...(value.reason ? { reason: value.reason } : {}) },
    { act: 'PRODUCTION_ORDER', partyId: value.holderPartyId, addresseeName: await nameOf(tx, value.holderPartyId), documentKind: value.documentKind },
  );
  return given.ok ? { ...given, legalBasis } : given;
}

/** «رفض طلب الإدلاء بمستند» (case.production.refuse): signed with its reason, told to the party that asked alone. */
export async function refuseProduction(tx: Tx, input: ActInput & { readonly value: RefuseRequestValue }): Promise<Done<{ requestId: string; documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const request = await lockedRequest(tx, caseFileId, value.requestId);
  if (!request) return refuse('REQUEST', 404, 'NOT_FOUND');
  if (request.decidedAt !== null) return decided;
  // The court's: it tells of a request its holder is never told of.
  const documentId = await fileSignedOrder(orderOf(tx, input), {
    act: 'PRODUCTION_REFUSAL',
    caseFileId,
    requestId: request.id,
    requesterName: await nameOf(tx, request.partyId),
    addresseeName: request.holderPartyId ? await nameOf(tx, request.holderPartyId) : request.thirdPartyName,
    documentKind: request.documentKind,
    reason: value.reason,
    ...signed(input),
  });
  await tx.productionRequest.update({ where: { id: request.id }, data: { decidedAt: now, granted: false, refusalReason: value.reason, refusalDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.production.refused', details: { caseFileId, requestId: request.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { requestId: request.id, documentId }, toldParties: [request.partyId] };
}

/** «تسجيل تبليغ الأمر إلى الغير» (case.production.record-third-service; س114): his limit runs from the day the rapporteur records. */
export async function recordThirdService(tx: Tx, input: ActInput & { readonly value: ThirdServiceValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const order = await ofFile(tx, caseFileId, value.orderId, 'DOCUMENT');
  if (!order || order.partyId !== null) return notFound;
  if (ended(order) || order.thirdPartyServedOn !== null) return met;
  if (value.servedOn < moroccoDay(order.orderedAt) || value.servedOn > moroccoDay(now)) return refuse('SERVED_ON', 422, 'SERVICE_DATE_OUT_OF_RANGE');
  await tx.preparationOrder.update({ where: { id: order.id }, data: { thirdPartyServedOn: dateOf(value.servedOn) } });
  await appendEvent(tx, { action: 'case.production.third-party-served', details: { caseFileId, orderId: order.id, servedOn: value.servedOn }, caseFileId, actor, legalBasis });
  const trigger = value.servedOn === moroccoDay(now) ? now : new Date(Math.max(startOfMoroccoDay(value.servedOn).getTime(), order.orderedAt.getTime()));
  return {
    ok: true,
    value: { orderId: order.id },
    limits: { [PREPARATION_ORDER_LIMITS.DOCUMENT]: [{ partyId: null, trigger, electronic: false, fixedDate: addDays(value.servedOn, order.days), preparationOrderId: order.id }] },
  };
}

/** «التصريح بتعذر الإدلاء» (case.production.impediment): its reason, once; the limit runs on, the court weighs it (art. 122). */
export async function stateImpediment(tx: Tx, input: ActInput & { readonly value: ImpedimentValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const order = await ofSubject(tx, input, value.orderId, 'DOCUMENT');
  if (!order) return notFound;
  if (ended(order) || order.answeredAt !== null) return met;
  await tx.preparationOrder.update({ where: { id: order.id }, data: { answeredAt: now, answeredByUserId: subject.userId, answerMode: 'IMPEDIMENT', answerText: value.reason } });
  await appendEvent(tx, { action: 'case.production.impediment-stated', details: { caseFileId, orderId: order.id, partyId: order.partyId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { orderId: order.id }, toldParties: order.requesterPartyId ? [order.requesterPartyId] : [] };
}

/**
 * «الإدلاء بالمستند» (case.production.file), by the party ordered, and «تسجيل الإدلاء بكتابة الضبط» (case.production.record-paper), by the
 * registry for whoever brings it on paper, another than the parties included. Open to the whole file at once (س115).
 */
export async function fileProduced(tx: Tx, input: ActInput & { readonly value: ProducedFiling }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const paper = value.location !== null;
  const order = paper ? await ofFile(tx, caseFileId, value.orderId, 'DOCUMENT') : await ofSubject(tx, input, value.orderId, 'DOCUMENT');
  if (!order) return notFound;
  if (ended(order)) return met;
  const { documentId } = value.scan;
  await createCaseDocument(
    tx,
    {
      id: documentId,
      caseFileId,
      storageKey: value.scan.storageKey,
      sha256: value.scan.sha256,
      byteSize: value.scan.byteSize,
      mediaType: 'application/pdf',
      docType: 'PRODUCED_DOCUMENT',
      title: order.documentKind,
      declaredNature: value.nature,
      channel: paper ? 'PAPER' : 'ELECTRONIC',
      paperOriginalLocation: value.location,
      depositedByUserId: subject.userId,
      depositedByPartyId: order.partyId,
      depositedAt: now,
      generated: false,
      simulated: false,
      visibility: 'CASE',
    },
    { actor, legalBasis },
  );
  await tx.preparationOrder.update({ where: { id: order.id }, data: { completedAt: now, completedByUserId: subject.userId, completedOn: dateOf(moroccoDay(now)), resultDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.production.filed', details: { caseFileId, orderId: order.id, documentId, channel: paper ? 'PAPER' : 'ELECTRONIC' }, caseFileId, actor, legalBasis });
  return { ok: true, value: { orderId: order.id, documentId }, endsLimitsOfOrder: { orderId: order.id, on: moroccoDay(now) } };
}

// ---------------------------------------------------------------------------
// The original of documents filed electronically (art. 631)

/** «طلب الإدلاء بالأصل» (case.order.produce-original): of documents one party filed electronically and the whole file may read. */
export async function orderOriginals(tx: Tx, input: ActInput & { readonly value: OrderOriginalValue }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, snapshot, value } = input;
  const documents = await tx.document.findMany({
    where: { id: { in: value.documentIds }, caseFileId, generated: false, channel: 'ELECTRONIC', withdrawnAt: null, visibility: 'CASE', depositedByPartyId: { not: null } },
    orderBy: [{ depositedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, docType: true, title: true, sha256: true, depositedByPartyId: true },
  });
  const partyId = documents[0]?.depositedByPartyId ?? null;
  // Of one party: the order is its own. A document not served yet would be told to the file by it (س74).
  if (documents.length !== value.documentIds.length || partyId === null || documents.some((d) => d.depositedByPartyId !== partyId) || !snapshot.parties.some((p) => p.partyId === partyId)) {
    return refuse('DOCUMENTS', 422, 'ORIGINALS_NOT_OF_ONE_PARTY');
  }
  // Asked for once: an order whose service failed is served again (serveOrderAgain).
  const pending = await tx.preparationOrder.count({ where: { caseFileId, kind: 'ORIGINAL', completedAt: null, documentIds: { hasSome: value.documentIds } } });
  if (pending > 0) return refuse('ASKED', 409, 'ORIGINAL_ALREADY_ASKED');
  return give(
    tx,
    input,
    { kind: 'ORIGINAL', days: value.days, partyId, documentIds: documents.map((d) => d.id), ...(value.reason ? { reason: value.reason } : {}) },
    { act: 'ORIGINAL_ORDER', partyId, addresseeName: await nameOf(tx, partyId), documents: documents.map((d) => ({ id: d.id, docType: d.docType, title: d.title, sha256: d.sha256 })) },
  );
}

/** «الجواب عن طلب الأصل» (case.original.answer; conception, line 193): how the originals reach the registry, or why they do not. */
export async function answerOriginal(tx: Tx, input: ActInput & { readonly value: AnswerOriginalValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const order = await ofSubject(tx, input, value.orderId, 'ORIGINAL');
  if (!order) return notFound;
  if (ended(order) || order.answeredAt !== null) return met;
  if (value.on !== undefined && (value.on < moroccoDay(now) || value.on > addDays(moroccoDay(now), PREPARATION_ORDER_DAYS.max))) return refuse('ANSWER_ON', 422, 'ANSWER_DATE_PAST');
  await tx.preparationOrder.update({
    where: { id: order.id },
    data: { answeredAt: now, answeredByUserId: subject.userId, answerMode: value.mode, answerOn: value.on ? dateOf(value.on) : null, answerText: value.note ?? null },
  });
  await appendEvent(tx, { action: 'case.original.answered', details: { caseFileId, orderId: order.id, partyId: order.partyId, mode: value.mode }, caseFileId, actor, legalBasis });
  return { ok: true, value: { orderId: order.id } };
}

/** «تسجيل تسلم الأصل» (case.original.receive): by the registry, with the place it keeps them. */
export async function receiveOriginal(tx: Tx, input: ActInput & { readonly value: ReceiveOriginalValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const order = await ofFile(tx, caseFileId, value.orderId, 'ORIGINAL');
  if (!order) return notFound;
  if (ended(order)) return met;
  await tx.preparationOrder.update({ where: { id: order.id }, data: { completedAt: now, completedByUserId: subject.userId, completedOn: dateOf(moroccoDay(now)), originalLocation: value.location } });
  await appendEvent(tx, { action: 'case.original.received', details: { caseFileId, orderId: order.id, documents: order.documentIds.length }, caseFileId, actor, legalBasis });
  return { ok: true, value: { orderId: order.id }, endsLimitsOfOrder: { orderId: order.id, on: moroccoDay(now) }, toldParties: order.partyId ? [order.partyId] : [] };
}

// ---------------------------------------------------------------------------
// A court fee to complete (arts. 619 and 628)

/**
 * «الإنذار باستكمال الرسم» (case.order.complete-fee): the sum left to pay and why, on the party that owes it. A warning of the party
 * still waiting gives way to this one: its limit ends, its envelopes on their way serve nothing more, and it is paid no more.
 */
export async function orderFee(tx: Tx, input: ActInput & { readonly value: OrderFeeValue }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  if (!snapshot.parties.some((p) => p.partyId === value.partyId)) return refuse('PARTY');
  const earlier = await tx.preparationOrder.findMany({ where: { caseFileId, kind: 'FEE', partyId: value.partyId, completedAt: null, supersededAt: null }, select: { id: true } });
  for (const { id } of earlier) {
    await tx.preparationOrder.update({ where: { id }, data: { supersededAt: now } });
    await tx.envelope.updateMany({ where: { preparationOrderId: id, status: 'READY' }, data: { status: 'SUPERSEDED' } });
    const onTheirWay = await tx.envelope.findMany({ where: { preparationOrderId: id, supersededAt: null, status: { in: ['DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED'] } }, select: { id: true } });
    const envelopeIds = onTheirWay.map((e) => e.id);
    await tx.envelope.updateMany({ where: { id: { in: envelopeIds } }, data: { supersededAt: now } });
    await releaseSuperseded(tx, { caseFileId, envelopeIds, actor, legalBasis });
  }
  const given = await give(
    tx,
    input,
    { kind: 'FEE', days: value.days, partyId: value.partyId, amountCents: value.amountCents, reason: value.reason },
    { act: 'FEE_WARNING', partyId: value.partyId, addresseeName: await nameOf(tx, value.partyId), amountCents: value.amountCents },
  );
  if (!given.ok) return given;
  for (const { id } of earlier) await appendEvent(tx, { action: 'case.preparation-order.superseded', details: { caseFileId, orderId: id, byOrderId: given.value.orderId }, caseFileId, actor, legalBasis });
  return { ...given, endsLimitsOf: [value.partyId] };
}

/** «إعادة تبليغ الأمر» (case.preparation-order.serve-again; arts. 83 and 105): the same order, whose service failed, by a new envelope. */
export async function serveOrderAgain(tx: Tx, input: ActInput & { readonly value: ServeOrderAgainValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, actor, legalBasis, value } = input;
  await tx.$queryRaw`SELECT id FROM "PreparationOrder" WHERE id = ${value.orderId}::uuid FOR UPDATE`;
  const order = await tx.preparationOrder.findFirst({ where: { id: value.orderId, caseFileId }, include: { envelopes: { select: { status: true, deemedServedAt: true, supersededAt: true } } } });
  if (!order) return notFound;
  if (ended(order) || order.partyId === null || !orderServiceFailed(order.envelopes)) return refuse('NOT_FAILED', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const served = await serveToParties(tx, { ...input, documentId: order.documentId, purpose: PURPOSES[order.kind], partyIds: [order.partyId], fixedDays: order.days, preparationOrderId: order.id });
  if (!served.ok) return served;
  await appendEvent(tx, { action: 'case.preparation-order.served-again', details: { caseFileId, orderId: order.id, documentId: order.documentId, partyId: order.partyId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { orderId: order.id }, onService: served.onService ?? [], limits: served.limits ?? {} };
}

/** Books what completes the fee, the sum of the warning, and meets it on the day it was paid. */
async function book(
  tx: Tx,
  input: ActInput,
  order: PreparationOrder & { readonly partyId: string | null },
  payment: { readonly method: 'ONLINE' | 'COUNTER'; readonly operationRef: string; readonly paidAt: Date; readonly paidOn: string },
): Promise<Done<{ paymentId: string; operationRef: string; amountCents: number }>> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  if (order.amountCents === null || order.partyId === null) throw new Error('book: a fee to complete has its sum and its party');
  const { courtId } = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  const paymentId = randomUUID();
  const { amountCents, partyId } = order;
  await tx.payment.create({
    data: {
      id: paymentId,
      caseFileId,
      courtId,
      method: payment.method,
      purpose: 'COURT_FEE_COMPLETION',
      amountCents,
      ...(payment.method === 'ONLINE' ? { payerUserId: subject.userId } : {}),
      payerPartyId: partyId,
      status: 'SUCCEEDED',
      operationRef: payment.operationRef,
      paidAt: payment.paidAt,
    },
  });
  await tx.treasuryEntry.create({ data: { caseFileId, courtId, paymentId, direction: 'IN', amountCents, purpose: 'COURT_FEE_COMPLETION', at: now } });
  await tx.preparationOrder.update({ where: { id: order.id }, data: { completedAt: now, completedByUserId: subject.userId, completedOn: dateOf(payment.paidOn), paymentId } });
  await appendEvent(tx, { action: 'case.fee.completed', details: { caseFileId, orderId: order.id, paymentId, partyId, amountCents: Number(amountCents) }, caseFileId, actor, legalBasis });
  return { ok: true, value: { paymentId, operationRef: payment.operationRef, amountCents: Number(amountCents) }, endsLimitsOfOrder: { orderId: order.id, on: payment.paidOn } };
}

/** «استكمال الرسم القضائي» (case.fee.complete): by the simulated gateway; a payment that fails books nothing. */
export async function payFee(tx: Tx, input: ActInput & { readonly value: PayFeeValue }) {
  const { caseFileId, now, value } = input;
  const order = await ofSubject(tx, input, value.orderId, 'FEE');
  if (!order || order.amountCents === null) return notFound;
  if (ended(order)) return met;
  const result = await paymentGateway().settle({ intentId: order.id, amountCents: order.amountCents, chosen: value.outcome, at: now });
  if (result.status !== 'SUCCEEDED') {
    return {
      ...refuse('PAYMENT_NOT_COMPLETED', 402, 'FEE_PAYMENT_NOT_COMPLETED'),
      // Told once the act is rolled back, which records nothing.
      record: { action: 'case.fee.completion-failed' as const, details: { caseFileId, orderId: order.id, partyId: order.partyId, outcome: result.status } },
    };
  }
  return book(tx, input, order, { method: 'ONLINE', operationRef: result.operationRef, paidAt: now, paidOn: moroccoDay(now) });
}

/** «تقييد استكمال الرسم» (case.fee.record-completion; س109): paid at the counter, by a receipt used once, on a day since the warning. */
export async function recordFee(tx: Tx, input: ActInput & { readonly value: RecordFeeValue }): Promise<Done<{ paymentId: string; operationRef: string; amountCents: number }>> {
  const { caseFileId, now, value } = input;
  const order = await ofFile(tx, caseFileId, value.orderId, 'FEE');
  if (!order) return notFound;
  if (ended(order)) return met;
  if (value.paidOn > moroccoDay(now) || value.paidOn < moroccoDay(order.orderedAt)) return refuse('PAID_ON', 422, 'PAYMENT_DATE_OUT_OF_RANGE');
  const { courtId } = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  const operationRef = `COUNTER:${courtId}:${value.receiptReference.toUpperCase()}`;
  if (await tx.payment.findUnique({ where: { operationRef }, select: { id: true } })) return refuse('REFERENCE_USED', 409, 'RECEIPT_REFERENCE_USED');
  const paidAt = value.paidOn === moroccoDay(now) ? now : new Date(startOfMoroccoDay(value.paidOn).getTime() + 12 * 3_600_000);
  return book(tx, input, order, { method: 'COUNTER', operationRef, paidAt, paidOn: value.paidOn });
}
