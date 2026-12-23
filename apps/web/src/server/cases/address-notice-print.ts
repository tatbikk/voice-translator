import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatMoroccoDate, formatMoroccoTime, type LegalBasis } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import type { PrintContext } from './order-print';

// The receipt of a change of address (conception, line 195: «مع وصل بالتاريخ»; arts. 77 and 628; Phase 4, lot 4ي), one in each
// file the notice reached, read by the court and by whoever stands for the party (PARTY_AND_COURT). Printed once: the notice
// receives its document once (AddressNotice_guard).

const t = translator('ar');

export async function printAddressNotice(addressNoticeId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const notice = await db.addressNotice.findUnique({
    where: { id: addressNoticeId },
    select: {
      id: true,
      noticeId: true,
      caseFileId: true,
      partyId: true,
      lawyerUserId: true,
      change: true,
      files: true,
      filedAt: true,
      documentId: true,
      address: { select: { kind: true, value: true } },
      party: { select: { displayName: true } },
      caseFile: { select: { number: true, code: true, year: true, nationalRef: true, court: { select: { name: true } } } },
    },
  });
  if (!notice || notice.documentId !== null) return;
  const lawyer = await db.user.findUnique({ where: { id: notice.lawyerUserId }, select: { fullName: true } });
  const { caseFileId } = notice;
  const title = t('documents.title.address-notice');
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [notice.caseFile.court.name],
      title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(notice.caseFile.number)}/${String(notice.caseFile.code)}/${String(notice.caseFile.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: notice.caseFile.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(notice.filedAt),
    },
    data: {
      intro: t(notice.change === 'ELECTED' ? 'documents.addressNotice.introElected' : 'documents.addressNotice.intro'),
      paragraphs: [],
      rows: [
        { label: t('documents.addressNotice.party'), value: notice.party.displayName },
        { label: t('documents.addressNotice.lawyer'), value: lawyer?.fullName ?? '' },
        { label: t(`case.parties.address.${notice.address.kind}`), value: notice.address.value },
        { label: t('documents.addressNotice.filedAt'), value: t('documents.signedAt', { date: formatMoroccoDate(notice.filedAt), time: formatMoroccoTime(notice.filedAt) }) },
        { label: t('documents.addressNotice.reference'), value: notice.noticeId },
      ],
      hashLabel: '',
      hash: '',
      closing: t(notice.change === 'ELECTED' ? 'documents.addressNotice.closingElected' : 'documents.addressNotice.closing'),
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
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'address-notice', errorClass: error.stage }, caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The notice is locked: printed once, whatever runs at the same time.
    const [locked] = await tx.$queryRaw<{ documentId: string | null }[]>`SELECT "documentId" FROM "AddressNotice" WHERE id = ${notice.id}::uuid FOR UPDATE`;
    if (!locked || locked.documentId !== null) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'ADDRESS_NOTICE',
        title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: notice.lawyerUserId,
        depositedByPartyId: notice.partyId,
        // The receipt is of the instant of the notice, not of its printing.
        depositedAt: notice.filedAt,
        generated: true,
        simulated: false,
        visibility: 'PARTY_AND_COURT',
      },
      { legalBasis },
    );
    await tx.addressNotice.update({ where: { id: notice.id }, data: { documentId: id } });
    await appendEvent(tx, { action: 'case.address.notice-printed', details: { caseFileId, noticeId: notice.noticeId, documentId: id }, caseFileId, legalBasis });
  });
}
