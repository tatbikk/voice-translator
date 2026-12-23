import 'server-only';
import { printSummons } from '../cases/dispatch';
import { printAddressNotice } from '../cases/address-notice-print';
import { printBriefReceipt } from '../briefs/receipt-print';
import { printBailiffCertificate } from '../cases/certificate-print';
import { printServiceMinutes } from '../cases/service-failure';
import { printReceiptNotice, sendDepositMessage } from '../cases/deposit';
import { printCureDefectsCopy, printOrderCopy } from '../cases/order-print';
import { verifyEventChain } from '../events/verify';
import { issueFilingReceipt, issuePaymentReceipt, issueSignatureCertificate, prepareFixedCopy } from '../filings/generated';
import { cleanupExpired } from '../security/maintenance';
import { flushThrottleSummaries } from '../security/refusals';
import type { JobHandlers } from './queue';

// The handlers of every job type, shared by the worker and the tests.
export const JOB_HANDLERS: JobHandlers = {
  'events.verify-chain': async (payload, { stopping }) => {
    await verifyEventChain({ ...(payload.full === undefined ? {} : { full: payload.full }), stopping });
  },
  'maintenance.cleanup': () => cleanupExpired(),
  'security.throttle-summaries': async () => {
    await flushThrottleSummaries();
  },
  // What a job prints carries the basis of the act that queued it (review of the IR-12 fix).
  'filing.fixed-copy': (payload, context) => prepareFixedCopy(payload.draftId, payload.textDigest, context, payload.legalBasis ?? null),
  'payment.receipt': (payload, context) => issuePaymentReceipt(payload.paymentId, context, payload.legalBasis ?? null),
  'filing.receipt': (payload, context) => issueFilingReceipt(payload.caseFileId, context, payload.legalBasis ?? null),
  'filing.signature-certificate': (payload, context) => issueSignatureCertificate(payload.documentId, context, payload.legalBasis ?? null),
  'case.order.print': (payload, context) => printOrderCopy(payload.documentId, context, payload.legalBasis ?? null),
  'case.summons.print': (payload, context) => printSummons(payload.documentId, context, payload.legalBasis ?? null),
  // Phase 3, lot 5د (art. 629; L4D-S2).
  'case.deposit.sms': (payload, context) => sendDepositMessage(payload.userId, payload.caseFileId, context),
  'case.receipt-notice.print': (payload, context) => printReceiptNotice(payload.receiptNoticeId, context, payload.legalBasis ?? null),
  'case.cure-defects.copy': (payload, context) => printCureDefectsCopy(payload.envelopeId, context, payload.legalBasis ?? null),
  // Phase 3, lot 6ب (art. 85).
  'case.certificate.print': (payload, context) => printBailiffCertificate(payload.certificateId, context, payload.legalBasis ?? null),
  // Phase 3, lot 6ج (art. 86).
  'case.service-minutes.print': (payload, context) => printServiceMinutes(payload.caseFileId, payload.partyId, context, payload.legalBasis ?? null),
  // Phase 4, lot 4ي (art. 77).
  'case.address-notice.print': (payload, context) => printAddressNotice(payload.addressNoticeId, context, payload.legalBasis ?? null),
  // Phase 4, lot 4ك (art. 628).
  'case.brief-receipt.print': (payload, context) => printBriefReceipt(payload.briefId, context, payload.legalBasis ?? null),
};
