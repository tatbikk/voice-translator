import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatMoroccoDate, formatMoroccoTime, type LegalBasis } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import type { PrintContext } from '../cases/order-print';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import { dirhamsText } from '../filings/generated';
import { enqueue } from '../jobs/queue';
import { paragraphsOf } from './drafts';
import { textSha256 } from './text-hash';

// «وصل إيداع المذكرة» printed (art. 628: «بوصل يتضمن تاريخ وساعة»; conception, line 191; Phase 4, lot 4ك, left by lot 4ب): the instant
// of the filing, the hash of its text and of each document, and the fee paid with it. Read by the court and by whoever stands for
// the party that filed it (PARTY_AND_COURT), served or not; printed once for a brief (BriefReceipt).

const t = translator('ar');

export async function printBriefReceipt(briefId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const brief = await db.brief.findUnique({
    where: { id: briefId },
    select: {
      id: true,
      caseFileId: true,
      partyId: true,
      kind: true,
      channel: true,
      filedAt: true,
      filedByUserId: true,
      paragraphs: true,
      paperOriginalLocation: true,
      receipt: { select: { documentId: true } },
      party: { select: { displayName: true } },
      document: { select: { sha256: true } },
      exhibits: { orderBy: [{ depositedAt: 'asc' }, { id: 'asc' }], select: { title: true, sha256: true } },
      feePayment: { select: { amountCents: true, operationRef: true } },
      caseFile: { select: { number: true, code: true, year: true, nationalRef: true, court: { select: { name: true } } } },
    },
  });
  if (!brief || brief.receipt !== null) return;
  const filer = await db.user.findUnique({ where: { id: brief.filedByUserId }, select: { fullName: true } });
  const { caseFileId } = brief;
  const paragraphs = paragraphsOf(brief.paragraphs);
  const title = t('documents.title.brief-receipt');
  const T = 'documents.briefReceipt';
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [brief.caseFile.court.name],
      title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(brief.caseFile.number)}/${String(brief.caseFile.code)}/${String(brief.caseFile.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: brief.caseFile.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(brief.filedAt),
    },
    data: {
      intro: t(brief.channel === 'PAPER' ? `${T}.introPaper` : `${T}.intro`),
      paragraphs: [],
      rows: [
        { label: t(`${T}.kind`), value: t(`briefs.kind.${brief.kind}`) },
        { label: t(`${T}.party`), value: brief.party.displayName },
        { label: t(`${T}.filer`), value: filer?.fullName ?? '' },
        { label: t(`${T}.filedAt`), value: t('documents.signedAt', { date: formatMoroccoDate(brief.filedAt), time: formatMoroccoTime(brief.filedAt) }) },
        ...(paragraphs.length > 0 ? [{ label: t(`${T}.textSha`), value: textSha256(paragraphs) }] : []),
        ...(brief.document ? [{ label: t(`${T}.mainSha`), value: brief.document.sha256 }] : []),
        ...brief.exhibits.map((e, i) => ({ label: t(`${T}.exhibit`, { number: i + 1, title: e.title ?? '' }), value: e.sha256 })),
        ...(brief.feePayment ? [{ label: t(`${T}.fee`), value: t(`${T}.feeValue`, { amount: dirhamsText(brief.feePayment.amountCents), reference: brief.feePayment.operationRef }) }] : []),
      ],
      hashLabel: '',
      hash: '',
      closing: t(`${T}.closing`),
    },
    signatures: [],
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(generate, context.signal);
  } catch (error) {
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'brief-receipt', errorClass: error.stage }, caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The brief is locked: its receipt is printed once, whatever runs at the same time.
    await tx.$queryRaw`SELECT id FROM "Brief" WHERE id = ${brief.id}::uuid FOR UPDATE`;
    if (await tx.briefReceipt.findUnique({ where: { briefId: brief.id }, select: { briefId: true } })) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'BRIEF_RECEIPT',
        title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: brief.filedByUserId,
        depositedByPartyId: brief.partyId,
        // The receipt is of the instant of the filing, not of its printing.
        depositedAt: brief.filedAt,
        generated: true,
        simulated: false,
        visibility: 'PARTY_AND_COURT',
      },
      { legalBasis },
    );
    await tx.briefReceipt.create({ data: { briefId: brief.id, documentId: id } });
    await appendEvent(tx, { action: 'case.brief.receipt-printed', details: { caseFileId, briefId: brief.id, documentId: id }, caseFileId, legalBasis });
  });
}

/**
 * The briefs filed and left without their receipt for ten minutes (a job that failed for good, one lost, or a brief filed before the
 * receipts were printed): their printing put back in the queue, the latest first (review R4K-9; as F3-39).
 */
export async function reprintMissingBriefReceipts(now: Date, limit = 25): Promise<number> {
  const db = getDb();
  const waiting = await db.$queryRaw<{ id: string; caseFileId: string }[]>`
    SELECT b."id", b."caseFileId" FROM "Brief" b
     WHERE b."filedAt" < ${new Date(now.getTime() - 10 * 60_000)}
       AND NOT EXISTS (SELECT 1 FROM "BriefReceipt" r WHERE r."briefId" = b."id")
       AND NOT EXISTS (SELECT 1 FROM "Job" j WHERE j."type" = 'case.brief-receipt.print' AND j."status" IN ('PENDING', 'RUNNING') AND j."payload"->>'briefId' = b."id"::text)
     ORDER BY b."filedAt" DESC, b."id" ASC LIMIT ${limit}`;
  for (const { id, caseFileId } of waiting) {
    const filed = await db.event.findFirst({ where: { caseFileId, action: 'case.brief.filed', details: { path: ['briefId'], equals: id } }, select: { legalBasis: true } });
    const legalBasis = (filed?.legalBasis as LegalBasis | null | undefined) ?? undefined;
    await enqueue(null, 'case.brief-receipt.print', { briefId: id, ...(legalBasis ? { legalBasis } : {}) });
  }
  return waiting.length;
}
