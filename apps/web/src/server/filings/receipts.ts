import 'server-only';
import { authorize, type AuthorizationContext, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { caseSnapshot } from '../cases/snapshot';
import { scopesWhere } from '../cases/scope';
import type { Prisma } from '@/generated/prisma/client';
import { ownParty } from '../cases/limits-read';
import { emptyPage, PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';
import { log } from '../log';

// «سجل الوصولات» (conception, line 191: «ويقترح أن تجمع هذه الوصولات في حيز واحد بالواجهة، مرتبة بحسب الملف وتاريخها»;
// arts. 628 and 629; Phase 3, lot 8). The receipts the platform issued in the files the user may open: the receipt of
// deposit, the receipt of payment, the receipt notice, the receipt of a change of address (lot 4ي) and the receipt of a brief (lot 4ك).
// They are selected in the query by the relations through which the core lets the user open a file (as «لائحة الملفات») and by
// the visibility under which it lets him read each document, so that the database counts and pages them whatever their number
// (F4-01), by file (the latest first) then by date; and each row of the page is confirmed by the core as a read of that
// document (case.document.read), so that the register never shows a receipt the file's page would not.

export const RECEIPT_TYPES = ['FILING_RECEIPT', 'PAYMENT_RECEIPT', 'RECEIPT_NOTICE', 'ADDRESS_NOTICE', 'BRIEF_RECEIPT'] as const;
export type ReceiptType = (typeof RECEIPT_TYPES)[number];

export interface ReceiptRow {
  readonly documentId: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly docType: ReceiptType;
  readonly title: string;
  readonly issuedAt: Date;
}

/**
 * The query's form of the core's documentVisible for a party's side (the holders of the register): open to the whole file; or to the
 * party it is addressed to, or that filed it; or deposited by the user himself. A document of the panel's or the judge's is of none
 * of them, and is not selected.
 */
async function receiptVisible(subject: UserSubject): Promise<Prisma.DocumentWhereInput> {
  const own = (await getDb().caseParty.findMany({ where: await ownParty(subject), select: { id: true } })).map((p) => p.id);
  return {
    OR: [
      { visibility: 'CASE' },
      { visibility: 'ADDRESSEE', addresseePartyId: { in: own } },
      { visibility: 'PARTY_AND_COURT', depositedByPartyId: { in: own } },
      { visibility: 'DEPOSITOR_AND_COURT', depositedByUserId: subject.userId },
    ],
  };
}

export async function receiptsOf(subject: UserSubject, context: AuthorizationContext, page = 1): Promise<Page<ReceiptRow>> {
  if (!authorize(subject, 'receipts.list', undefined, context).allowed || !context.now) return emptyPage(PAGE_SIZE.receipts);
  const now = context.now;
  const db = getDb();
  const where: Prisma.DocumentWhereInput = { docType: { in: [...RECEIPT_TYPES] }, withdrawnAt: null, caseFile: scopesWhere(subject, now), AND: [await receiptVisible(subject)] };
  const found = await readPage(PAGE_SIZE.receipts, page, () => db.document.count({ where }), (window) =>
    db.document.findMany({
      where,
      orderBy: [{ caseFile: { year: 'desc' } }, { caseFile: { number: 'desc' } }, { caseFileId: 'asc' }, { depositedAt: 'desc' }, { id: 'asc' }],
      ...window,
      select: {
        id: true,
        caseFileId: true,
        docType: true,
        title: true,
        depositedAt: true,
        visibility: true,
        depositedByUserId: true,
        addresseePartyId: true,
        depositedByPartyId: true,
        caseFile: { select: { number: true, code: true, year: true } },
      },
    }),
  );
  // One snapshot a file of the page, and no other.
  const snapshots = new Map<string, Awaited<ReturnType<typeof caseSnapshot>>>();
  const shown: ReceiptRow[] = [];
  for (const d of found.rows) {
    if (!snapshots.has(d.caseFileId)) snapshots.set(d.caseFileId, await caseSnapshot(d.caseFileId, now));
    const snapshot = snapshots.get(d.caseFileId);
    const allowed =
      snapshot !== undefined &&
      snapshot !== null &&
      authorize(subject, 'case.document.read', { kind: 'case-document', snapshot, visibility: d.visibility, documentId: d.id, depositorUserId: d.depositedByUserId, addresseePartyId: d.addresseePartyId, depositorPartyId: d.depositedByPartyId }, context).allowed;
    if (!allowed) {
      // The query and the core disagree: the core decides, and the difference is a fault to look at.
      log.warn('receipts: a row the query selected is refused by the core', { documentId: d.id });
      continue;
    }
    shown.push({
      documentId: d.id,
      caseFileId: d.caseFileId,
      number: { number: d.caseFile.number, code: d.caseFile.code, year: d.caseFile.year },
      docType: d.docType as ReceiptType,
      title: d.title ?? '',
      issuedAt: d.depositedAt,
    });
  }
  return withRows(found, shown);
}
