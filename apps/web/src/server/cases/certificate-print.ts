import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatMoroccoDate, formatMoroccoTime, type LegalBasis } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import { clock } from '../clock';
import type { PrintContext } from './order-print';
import { depositedLabelKey, serviceVisibility } from './deposit';

// The bailiff's certificate printed and joined to the file (art. 85: «يجب أن يرجع المكلف بالتبليغ شهادة التسليم إلى كتابة
// الضبط بعد توقيعه عليها وتضم إلى الملف»; conception, «تلقي شواهد التسليم»; lot 6ب). From the certificate's row: what art. 85
// requires for its outcome, the visa of art. 84, and the bailiff who signed it. Never the summons' code. Printed once: the
// row receives its document once (DeliveryCertificate_guard).

const t = translator('ar');

const OUTCOME_KEY: Readonly<Record<string, string>> = {
  SERVED: 'case.certificate.outcome.served',
  REFUSED: 'case.certificate.outcome.refused',
  FAILED_UNKNOWN: 'case.certificate.outcome.failed',
  FAILED_MOVED: 'case.certificate.outcome.failed',
};

export async function printBailiffCertificate(certificateId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const row = await db.deliveryCertificate.findUnique({
    where: { id: certificateId },
    select: {
      id: true,
      source: true,
      documentId: true,
      outcome: true,
      occurredAt: true,
      recordedAt: true,
      recipientName: true,
      recipientIdNumber: true,
      recipientCapacity: true,
      identityRefused: true,
      signature: true,
      localAuthorityVisa: true,
      recordedByUserId: true,
      envelope: {
        select: {
        partyId: true,
          caseFileId: true,
          purpose: true,
          documentId: true,
          party: { select: { displayName: true } },
          caseFile: { select: { number: true, code: true, year: true, nationalRef: true, court: { select: { name: true } } } },
        },
      },
    },
  });
  // Only a certificate of lot 6ب written by the bailiff, never printed; since decision 142 the bailiff files its scan.
  if (!row || row.source !== 'BAILIFF' || row.documentId !== null || row.outcome === null || row.occurredAt === null) return;
  const { outcome, occurredAt } = row;
  const served = row.envelope.documentId;
  const deposited = served ? await db.document.findUnique({ where: { id: served }, select: { sha256: true } }) : null;
  const bailiff = await db.user.findUnique({ where: { id: row.recordedByUserId }, select: { fullName: true } });
  const { envelope } = row;
  const file = envelope.caseFile;
  const at = (d: Date) => t('documents.signedAt', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });
  const rows: { label: string; value: string }[] = [
    { label: t('documents.deliveryCertificate.party'), value: envelope.party.displayName },
    { label: t('documents.deliveryCertificate.kind'), value: t(depositedLabelKey(envelope.purpose)) },
    { label: t('documents.deliveryCertificate.outcome'), value: t(OUTCOME_KEY[outcome] ?? 'case.certificate.outcome.failed') },
    { label: t(row.outcome === 'REFUSED' ? 'documents.deliveryCertificate.refusedAt' : row.outcome === 'SERVED' ? 'documents.deliveryCertificate.servedAt' : 'documents.deliveryCertificate.attemptedAt'), value: at(occurredAt) },
  ];
  if (row.outcome === 'SERVED' || row.outcome === 'REFUSED') {
    if (row.identityRefused) {
      rows.push({ label: t('documents.deliveryCertificate.identity'), value: t('documents.deliveryCertificate.identityRefused') });
    } else {
      if (row.recipientName) rows.push({ label: t('documents.deliveryCertificate.recipient'), value: row.recipientName });
      if (row.recipientIdNumber) rows.push({ label: t('documents.deliveryCertificate.idNumber'), value: row.recipientIdNumber });
    }
  }
  if (row.outcome === 'SERVED') {
    if (row.recipientCapacity) rows.push({ label: t('serviceOffice.paper.capacity'), value: t(`serviceOffice.paper.capacities.${row.recipientCapacity}`) });
    rows.push({ label: t('serviceOffice.paper.signature'), value: t(`serviceOffice.paper.signatures.${row.signature}`) });
    if (row.localAuthorityVisa) rows.push({ label: t('documents.deliveryCertificate.visa'), value: t(`certificate.visa.${row.localAuthorityVisa}`) });
  }
  if (row.outcome === 'FAILED_UNKNOWN' || row.outcome === 'FAILED_MOVED') {
    rows.push({ label: t('serviceOffice.paper.ground'), value: t(`serviceOffice.paper.grounds.${row.outcome === 'FAILED_MOVED' ? 'MOVED' : 'UNKNOWN_AT_ADDRESS'}`) });
  }
  const signedAt = row.recordedAt ?? occurredAt;
  const title = t('documents.title.delivery-certificate');
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [file.court.name],
      title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(file.number)}/${String(file.code)}/${String(file.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: file.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(signedAt),
    },
    data: {
      intro: t('documents.deliveryCertificate.intro'),
      paragraphs: [],
      rows,
      hashLabel: t('documents.receiptNotice.hash'),
      hash: deposited?.sha256 ?? '',
      closing: t('documents.deliveryCertificate.closing'),
    },
    signatures: [{ role: t('documents.deliveryCertificate.signerRole'), name: bailiff?.fullName ?? '', stamp: t('signature.stamp.simulated'), when: at(signedAt), pendingText: '' }],
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(generate, context.signal);
  } catch (error) {
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'delivery-certificate', errorClass: error.stage }, caseFileId: envelope.caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${envelope.caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The certificate is locked: printed once, whatever runs at the same time.
    const [locked] = await tx.$queryRaw<{ documentId: string | null }[]>`SELECT "documentId" FROM "DeliveryCertificate" WHERE id = ${row.id}::uuid FOR UPDATE`;
    if (!locked || locked.documentId !== null) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: envelope.caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'DELIVERY_CERTIFICATE',
        title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: row.recordedByUserId,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: false,
        // Joined to the file (art. 85): open to whoever the file is open to, as the paper certificate (F3-16 stands).
        ...serviceVisibility(envelope),
      },
      { legalBasis },
    );
    await tx.deliveryCertificate.update({ where: { id: row.id }, data: { documentId: id } });
    await appendEvent(tx, { action: 'case.certificate.printed', details: { caseFileId: envelope.caseFileId, certificateId: row.id, documentId: id }, caseFileId: envelope.caseFileId, legalBasis });
  });
}
