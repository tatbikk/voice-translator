import 'server-only';
import { authorize, type AuthorizationContext, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { caseSnapshot } from '../cases/snapshot';
import { scopesWhere } from '../cases/scope';
import { emptyPage, PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';

// «سجل الوصولات» (conception, line 191: «ويقترح أن تجمع هذه الوصولات في حيز واحد بالواجهة، مرتبة بحسب الملف وتاريخها»;
// arts. 628 and 629; Phase 3, lot 8). The receipts the platform issued in the files the user may open: the receipt of
// deposit, the receipt of payment and the receipt notice. They are selected in the query by the relations through
// which the core lets the user open a file (as «لائحة الملفات»), a page at a time, by file (the latest first) then by
// date; and each row is confirmed by the core as a read of that document (case.document.read), so that the register
// never shows a receipt the file's page would not.

export const RECEIPT_TYPES = ['FILING_RECEIPT', 'PAYMENT_RECEIPT', 'RECEIPT_NOTICE'] as const;
export type ReceiptType = (typeof RECEIPT_TYPES)[number];

export interface ReceiptRow {
  readonly documentId: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly docType: ReceiptType;
  readonly title: string;
  readonly issuedAt: Date;
}

export async function receiptsOf(subject: UserSubject, context: AuthorizationContext, page = 1): Promise<Page<ReceiptRow>> {
  if (!authorize(subject, 'receipts.list', undefined, context).allowed || !context.now) return emptyPage(PAGE_SIZE.receipts);
  const now = context.now;
  const db = getDb();
  const where = { docType: { in: [...RECEIPT_TYPES] }, withdrawnAt: null, caseFile: scopesWhere(subject, now) };
  const read = await readPage(
    PAGE_SIZE.receipts,
    page,
    () => db.document.count({ where }),
    (window) =>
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
          caseFile: { select: { number: true, code: true, year: true } },
        },
      }),
  );
  const snapshots = new Map<string, Awaited<ReturnType<typeof caseSnapshot>>>();
  const out: ReceiptRow[] = [];
  for (const d of read.rows) {
    if (!snapshots.has(d.caseFileId)) snapshots.set(d.caseFileId, await caseSnapshot(d.caseFileId, now));
    const snapshot = snapshots.get(d.caseFileId);
    if (!snapshot) continue;
    const resource = { kind: 'case-document' as const, snapshot, visibility: d.visibility, documentId: d.id, depositorUserId: d.depositedByUserId, addresseePartyId: d.addresseePartyId };
    if (!authorize(subject, 'case.document.read', resource, context).allowed) continue;
    out.push({
      documentId: d.id,
      caseFileId: d.caseFileId,
      number: { number: d.caseFile.number, code: d.caseFile.code, year: d.caseFile.year },
      docType: d.docType as ReceiptType,
      title: d.title ?? '',
      issuedAt: d.depositedAt,
    });
  }
  return withRows(read, out);
}
