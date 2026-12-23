import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  documentVisible,
  moroccoDay,
  onCourtSide,
  WRITTEN_ORDER_OFFICES,
  WRITTEN_ORDER_OUTCOMES,
  WRITTEN_ORDER_TEMPLATES,
  WRITTEN_ORDER_TEXT_MAX,
  writtenOrderAwaits,
  type CaseSnapshot,
  type RoleCode,
  type UserSubject,
  type WrittenOrderOffice,
  type WrittenOrderOutcome,
  type WrittenOrderTemplate,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { fileSignedOrder } from '../cases/summons';
import { getDb } from '../db';
import { appendEvent } from '../events/append';
import { orderOf, refuse, secret, signed, text, type ActInput, type Outcome } from '../expert/acts';

// «أمر بصيغة القاضي» and «تسجيل تنفيذ الأمر» (Phase 4, lot 4ك; art. 105; conception, lines 269 and 349; ت-187, ت-254; س124). Each runs
// inside its act's transaction, after the file's lock and the core's decision. The order is a fixed signed record the worker prints,
// as every order of the rapporteur; its words are his, read as words and nothing else: it opens no limit, prepares no envelope and
// marks nothing served. It is the court's side's, unless he opens it to the parties. The office it names records the day and what
// became of it, once.

type Tx = Prisma.TransactionClient;
type Done<T> = Outcome<T> & {
  /** the office told of the order */
  readonly office?: RoleCode;
  /** the parties told, when the order is open to them */
  readonly toldParties?: readonly string[];
};

export const WrittenOrderBody = z.strictObject({
  template: z.enum(WRITTEN_ORDER_TEMPLATES),
  text: text(WRITTEN_ORDER_TEXT_MAX),
  office: z.enum(WRITTEN_ORDER_OFFICES),
  partyId: z.uuid().optional(),
  openToParties: z.boolean(),
  secret,
  // An order not to serve a brief would tell its opponent of the brief (review R4K-8; س74).
}).refine((v) => !(v.template === 'KEEP_BRIEF' && v.openToParties), { path: ['openToParties'] });
export type WrittenOrderValue = Omit<z.infer<typeof WrittenOrderBody>, 'secret'>;

export const RecordExecutionBody = z.strictObject({ orderId: z.uuid(), outcome: z.enum(WRITTEN_ORDER_OUTCOMES), on: z.iso.date(), note: text(2_000), secret });
export type RecordExecutionValue = Omit<z.infer<typeof RecordExecutionBody>, 'secret'>;

export async function giveWrittenOrder(tx: Tx, input: ActInput & { readonly value: WrittenOrderValue }): Promise<Done<{ orderId: string; documentId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const party = value.partyId === undefined ? null : await tx.caseParty.findFirst({ where: { id: value.partyId, caseFileId }, select: { id: true, displayName: true } });
  if (value.partyId !== undefined && party === null) return refuse('PARTY', 404, 'NOT_FOUND');
  const orderId = randomUUID();
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'WRITTEN_ORDER', caseFileId, orderId, template: value.template, text: value.text, office: value.office, partyId: party?.id ?? null, partyName: party?.displayName ?? null, openToParties: value.openToParties, ...signed(input) },
    value.openToParties ? 'CASE' : 'DEPOSITOR_AND_COURT',
  );
  await tx.writtenOrder.create({
    data: { id: orderId, caseFileId, documentId, template: value.template, text: value.text, office: value.office, partyId: party?.id ?? null, openToParties: value.openToParties, orderedByUserId: subject.userId, orderedAt: now },
  });
  await appendEvent(tx, {
    action: 'case.written-order.given',
    details: { caseFileId, orderId, documentId, office: value.office, template: value.template, openToParties: value.openToParties },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { orderId, documentId }, office: value.office, ...(value.openToParties ? { toldParties: snapshot.parties.map((p) => p.partyId) } : {}) };
}

export async function recordExecution(tx: Tx, input: ActInput & { readonly value: RecordExecutionValue }): Promise<Done<{ orderId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  await tx.$queryRaw`SELECT id FROM "WrittenOrder" WHERE id = ${value.orderId}::uuid FOR UPDATE`;
  // Another office's order, or another file's, does not exist for this one.
  const order = await tx.writtenOrder.findFirst({ where: { id: value.orderId, caseFileId, office: subject.role } });
  if (!order) return refuse('ORDER', 404, 'NOT_FOUND');
  if (order.executedAt !== null) return refuse('EXECUTED', 409, 'NO_CHANGE');
  if (value.on < moroccoDay(order.orderedAt) || value.on > moroccoDay(now)) return refuse('DAY', 422, 'INVALID_INPUT');
  await tx.writtenOrder.update({
    where: { id: order.id },
    data: { executedAt: now, executedByUserId: subject.userId, executionOutcome: value.outcome, executedOn: new Date(`${value.on}T00:00:00Z`), executionNote: value.note },
  });
  await appendEvent(tx, {
    action: 'case.written-order.executed',
    details: { caseFileId, orderId: order.id, documentId: order.documentId, outcome: value.outcome, executedOn: value.on },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { orderId: order.id } };
}

export interface WrittenOrderView {
  readonly id: string;
  readonly orderedAt: Date;
  readonly template: WrittenOrderTemplate;
  readonly text: string;
  readonly office: WrittenOrderOffice;
  readonly partyName: string | null;
  readonly openToParties: boolean;
  readonly state: 'AWAITED' | WrittenOrderOutcome;
  /** the subject's own office is to record what became of it */
  readonly awaitsSubject: boolean;
  /** YYYY-MM-DD */
  readonly executedOn: string | null;
  /** what the office wrote, to the court's side alone */
  readonly executionNote: string | null;
  /** the printed copy, once the worker printed it */
  readonly copyDocumentId: string | null;
}

/** The orders of the file in the judge's own words, each as the core lets the subject read its document. */
export async function writtenOrdersOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<WrittenOrderView[]> {
  const db = getDb();
  const court = onCourtSide(subject, snapshot);
  const rows = (
    await db.writtenOrder.findMany({
      where: { caseFileId: snapshot.caseFileId },
      orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
      include: { party: { select: { displayName: true } }, document: { select: { visibility: true, depositedByUserId: true, addresseePartyId: true, depositedByPartyId: true } } },
    })
  ).filter((o) => court || (o.openToParties && documentVisible(subject, snapshot, o.document.visibility, o.documentId, o.document.depositedByUserId, o.document.addresseePartyId, o.document.depositedByPartyId)));
  if (rows.length === 0) return [];
  const copies = new Map(
    (await db.document.findMany({ where: { caseFileId: snapshot.caseFileId, docType: 'ORDER_COPY', withdrawnAt: null, attestsDocumentId: { in: rows.map((o) => o.documentId) } }, select: { id: true, attestsDocumentId: true } })).map((d) => [d.attestsDocumentId, d.id]),
  );
  return rows.map((o) => ({
    id: o.id,
    orderedAt: o.orderedAt,
    template: o.template,
    text: o.text,
    office: o.office as WrittenOrderOffice,
    partyName: o.party?.displayName ?? null,
    openToParties: o.openToParties,
    state: o.executionOutcome ?? 'AWAITED',
    awaitsSubject: writtenOrderAwaits({ office: o.office, executed: o.executedAt !== null }, subject.role),
    executedOn: o.executedOn?.toISOString().slice(0, 10) ?? null,
    executionNote: court ? o.executionNote : null,
    copyDocumentId: copies.get(o.documentId) ?? null,
  }));
}
