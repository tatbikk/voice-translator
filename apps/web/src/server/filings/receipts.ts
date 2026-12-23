import 'server-only';
import { authorize, type AuthorizationContext, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { caseSnapshot } from '../cases/snapshot';
import { scopesWhere } from '../cases/scope';
import { emptyPage, PAGE_SIZE, readPage, type Page } from '../lists/paging';

// «سجل الوصولات» (conception, line 191: «ويقترح أن تجمع هذه الوصولات في حيز واحد بالواجهة، مرتبة بحسب الملف وتاريخها»;
// arts. 628 and 629; Phase 3, lot 8). The receipts the platform issued in the files the user may open: the receipt of
// deposit, the receipt of payment, the receipt notice and the receipt of a change of address (lot 4ي). They are selected in the query by the relations through
// which the core lets the user open a file (as «لائحة الملفات»), a page at a time, by file (the latest first) then by
// date; and each row is confirmed by the core as a read of that document (case.document.read), so that the register
// never shows a receipt the file's page would not.

export const RECEIPT_TYPES = ['FILING_RECEIPT', 'PAYMENT_RECEIPT', 'RECEIPT_NOTICE', 'ADDRESS_NOTICE'] as const;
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
 * The most receipts one register reads before the core's check (F3-50): the files a lawyer or a litigant may open hold
 * far fewer. Beyond it the oldest are left out, without notice yet (review R4A-2, in docs/security/findings.md).
 */
export const RECEIPTS_READ_MAX = 2000;

export async function receiptsOf(subject: UserSubject, context: AuthorizationContext, page = 1): Promise<Page<ReceiptRow>> {
  if (!authorize(subject, 'receipts.list', undefined, context).allowed || !context.now) return emptyPage(PAGE_SIZE.receipts);
  const now = context.now;
  const db = getDb();
  const where = { docType: { in: [...RECEIPT_TYPES] }, withdrawnAt: null, caseFile: scopesWhere(subject, now) };
  // Every candidate is read, then each is confirmed by the core as a read of that document, and only then counted and
  // paged: the total and the pages count what is shown, never a receipt the core hides (F3-50, PH3-R-4).
  const candidates = await db.document.findMany({
    where,
    orderBy: [{ caseFile: { year: 'desc' } }, { caseFile: { number: 'desc' } }, { caseFileId: 'asc' }, { depositedAt: 'desc' }, { id: 'asc' }],
    take: RECEIPTS_READ_MAX,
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
  });
  const snapshots = new Map<string, Awaited<ReturnType<typeof caseSnapshot>>>();
  const shown: ReceiptRow[] = [];
  for (const d of candidates) {
    if (!snapshots.has(d.caseFileId)) snapshots.set(d.caseFileId, await caseSnapshot(d.caseFileId, now));
    const snapshot = snapshots.get(d.caseFileId);
    if (!snapshot) continue;
    const resource = { kind: 'case-document' as const, snapshot, visibility: d.visibility, documentId: d.id, depositorUserId: d.depositedByUserId, addresseePartyId: d.addresseePartyId, depositorPartyId: d.depositedByPartyId };
    if (!authorize(subject, 'case.document.read', resource, context).allowed) continue;
    shown.push({
      documentId: d.id,
      caseFileId: d.caseFileId,
      number: { number: d.caseFile.number, code: d.caseFile.code, year: d.caseFile.year },
      docType: d.docType as ReceiptType,
      title: d.title ?? '',
      issuedAt: d.depositedAt,
    });
  }
  return readPage(
    PAGE_SIZE.receipts,
    page,
    () => Promise.resolve(shown.length),
    (window) => Promise.resolve(shown.slice(window.skip, window.skip + window.take)),
  );
}
