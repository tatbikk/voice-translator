import 'server-only';
import { onCourtSide, preparationOrderVisible, productionRequestVisible, standsFor, type CaseSnapshot, type OriginalAnswerMode, type PreparationOrderKind, type UserSubject } from '@mahkama/core';
import { orderServiceFailed } from '../cases/snapshot';
import { getDb } from '../db';
import type { LimitView } from '../prosecution/view';

// «أوامر التجهيز» of the file (Phase 4, lot 4ح; conception, lines 171, 193 and 441): the requests for a document, to the court and to
// the party that made each (core, productionRequestVisible), and the orders with their answers and their counters, to the court,
// to the party each is addressed to and to the party that asked for it (core, preparationOrderVisible). Nothing for anyone else.

export interface ProductionRequestView {
  readonly id: string;
  readonly requestedAt: Date;
  readonly requesterName: string;
  readonly holder: { readonly name: string; readonly address: string | null; readonly thirdParty: boolean };
  readonly documentKind: string;
  readonly reason: string | null;
  readonly state: 'PENDING' | 'GRANTED' | 'REFUSED';
  readonly refusalReason: string | null;
}

export interface PreparationOrderView {
  readonly id: string;
  readonly kind: PreparationOrderKind;
  readonly orderedAt: Date;
  readonly days: number;
  readonly partyId: string | null;
  readonly addressee: { readonly name: string; readonly address: string | null; readonly thirdParty: boolean };
  readonly requesterName: string | null;
  readonly documentKind: string | null;
  readonly documents: readonly { readonly id: string; readonly docType: string; readonly title: string | null }[];
  readonly amountCents: number | null;
  readonly reason: string | null;
  /** the subject stands for the party it is addressed to: he answers it */
  readonly own: boolean;
  /** the day it was served on another than the parties, YYYY-MM-DD */
  readonly thirdPartyServedOn: string | null;
  /** TO_SERVE: given to another than the parties, its service not recorded; AWAITED: not met yet; SUPERSEDED: another took its place */
  readonly state: 'TO_SERVE' | 'AWAITED' | 'DONE' | 'SUPERSEDED';
  /** its service failed, and none is done nor on its way: to the court, which serves it again */
  readonly serviceFailed: boolean;
  /**
   * what stands for a receipt of what met it (art. 628: «بوصل يتضمن تاريخ وساعة»; R4H-4): its moment, and the reference of the payment or
   * the hash of the document; to the court and to its addressee
   */
  readonly receipt: { readonly at: Date; readonly operationRef: string | null; readonly sha256: string | null } | null;
  readonly answer: { readonly mode: 'IMPEDIMENT' | OriginalAnswerMode; readonly on: string | null; readonly text: string | null; readonly at: Date } | null;
  /** its counter, to the court and to its addressee; null before its service */
  readonly limit: LimitView | null;
  /** the day it was met, and whether that day is after its last one (س116): read from the limit as it stands (art. 639) */
  readonly completedOn: string | null;
  readonly late: boolean;
  readonly resultDocumentId: string | null;
  /** where the registry keeps the original, to the court's side alone */
  readonly originalLocation: string | null;
  /** the printed copy of the order, once the worker printed it */
  readonly copyDocumentId: string | null;
}

const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

export async function preparationOrdersOf(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<{ requests: ProductionRequestView[]; orders: PreparationOrderView[] }> {
  const db = getDb();
  const { caseFileId } = snapshot;
  const name = { select: { displayName: true } } as const;
  const requests = (await db.productionRequest.findMany({ where: { caseFileId }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], include: { party: name, holderParty: name } })).filter((r) =>
    productionRequestVisible(subject, snapshot, r.partyId),
  );
  const orders = (
    await db.preparationOrder.findMany({
      where: { caseFileId },
      orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
      include: {
        party: name,
        requesterParty: name,
        payment: { select: { operationRef: true } },
        resultDocument: { select: { sha256: true } },
        envelopes: { select: { status: true, deemedServedAt: true, supersededAt: true } },
        timeLimits: { orderBy: { startsAt: 'desc' }, take: 1, select: { lastDay: true, endsAt: true, status: true } } },
    })
  ).filter((o) => preparationOrderVisible(subject, snapshot, o));
  const copies = new Map(
    (await db.document.findMany({ where: { caseFileId, docType: 'ORDER_COPY', withdrawnAt: null, attestsDocumentId: { in: orders.map((o) => o.documentId) } }, select: { id: true, attestsDocumentId: true } })).map((d) => [d.attestsDocumentId, d.id]),
  );
  const documents = new Map((await db.document.findMany({ where: { caseFileId, id: { in: orders.flatMap((o) => o.documentIds) } }, select: { id: true, docType: true, title: true } })).map((d) => [d.id, d]));
  const court = onCourtSide(subject, snapshot);
  return {
    requests: requests.map((r) => ({
      id: r.id,
      requestedAt: r.requestedAt,
      requesterName: r.party.displayName,
      holder: { name: r.holderParty?.displayName ?? r.thirdPartyName ?? '', address: r.thirdPartyAddress, thirdParty: r.holderPartyId === null },
      documentKind: r.documentKind,
      reason: r.reason,
      state: r.decidedAt === null ? 'PENDING' : r.granted ? 'GRANTED' : 'REFUSED',
      refusalReason: r.refusalReason,
    })),
    orders: orders.map((o) => {
      const own = o.partyId !== null && standsFor(subject, snapshot, o.partyId);
      const limit = o.timeLimits[0];
      const completedOn = day(o.completedOn);
      const late = completedOn !== null && limit !== undefined && completedOn > limit.lastDay;
      const running = limit !== undefined && limit.status === 'RUNNING' && limit.endsAt.getTime() > now.getTime();
      return {
        id: o.id,
        kind: o.kind,
        orderedAt: o.orderedAt,
        days: o.days,
        partyId: o.partyId,
        addressee: { name: o.party?.displayName ?? o.thirdPartyName ?? '', address: o.thirdPartyAddress, thirdParty: o.partyId === null },
        requesterName: o.requesterParty?.displayName ?? null,
        documentKind: o.documentKind,
        documents: o.documentIds.flatMap((id) => documents.get(id) ?? []),
        amountCents: o.amountCents === null ? null : Number(o.amountCents),
        reason: o.reason,
        own,
        thirdPartyServedOn: day(o.thirdPartyServedOn),
        serviceFailed: court && o.completedAt === null && o.supersededAt === null && orderServiceFailed(o.envelopes),
        receipt: o.completedAt !== null && (court || own) ? { at: o.completedAt, operationRef: o.payment?.operationRef ?? null, sha256: o.resultDocument?.sha256 ?? null } : null,
        state: o.completedAt !== null ? 'DONE' : o.supersededAt !== null ? 'SUPERSEDED' : o.partyId === null && o.thirdPartyServedOn === null ? 'TO_SERVE' : 'AWAITED',
        answer: o.answeredAt !== null && o.answerMode !== null ? { mode: o.answerMode as 'IMPEDIMENT' | OriginalAnswerMode, on: day(o.answerOn), text: o.answerText, at: o.answeredAt } : null,
        limit: limit && (court || own) ? { lastDay: limit.lastDay, endsAt: limit.endsAt, state: completedOn !== null ? (late ? 'LAPSED' : 'MET') : running ? 'RUNNING' : 'LAPSED' } : null,
        completedOn,
        late,
        resultDocumentId: o.resultDocumentId,
        originalLocation: court ? o.originalLocation : null,
        // The record is read by its addressee, or by the party that asked when it is given to another than the parties (acts.ts).
        copyDocumentId: court || own || (o.partyId === null && o.requesterPartyId !== null && standsFor(subject, snapshot, o.requesterPartyId)) ? (copies.get(o.documentId) ?? null) : null,
      };
    }),
  };
}

/**
 * The documents «طلب الإدلاء بالأصل» may be asked of, to the court's side alone: those a party filed electronically and the
 * whole file reads, as the act itself checks them again (acts.ts, orderOriginals).
 */
export async function originalChoicesOf(
  subject: UserSubject,
  snapshot: CaseSnapshot,
): Promise<{ id: string; partyId: string; docType: string; title: string | null; depositedAt: Date }[]> {
  if (!onCourtSide(subject, snapshot)) return [];
  const rows = await getDb().document.findMany({
    where: { caseFileId: snapshot.caseFileId, generated: false, channel: 'ELECTRONIC', withdrawnAt: null, visibility: 'CASE', depositedByPartyId: { not: null } },
    orderBy: [{ depositedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, docType: true, title: true, depositedAt: true, depositedByPartyId: true },
  });
  return rows.flatMap(({ depositedByPartyId, ...d }) => (depositedByPartyId ? [{ ...d, partyId: depositedByPartyId }] : []));
}
