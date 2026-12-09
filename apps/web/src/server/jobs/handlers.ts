import 'server-only';
import { printSummons } from '../cases/dispatch';
import { printOrderCopy } from '../cases/order-print';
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
};
