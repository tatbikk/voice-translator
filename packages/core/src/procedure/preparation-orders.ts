// The orders of the preparation (Phase 4, lot 4ح; arts. 105, 122, 619 and 631; س114, س115, س116): what the core knows of them beyond
// the table of the acts.
import type { DeadlineCode } from './snapshot';

/** A document to produce (art. 122), the original of documents filed electronically (art. 631), a court fee to complete (art. 619). */
export const PREPARATION_ORDER_KINDS = ['DOCUMENT', 'ORIGINAL', 'FEE'] as const;
export type PreparationOrderKind = (typeof PREPARATION_ORDER_KINDS)[number];

/** The limit each order opens by its service. */
export const PREPARATION_ORDER_LIMITS = {
  DOCUMENT: 'DOCUMENT_PRODUCTION',
  ORIGINAL: 'ORIGINAL_PRODUCTION',
  FEE: 'FEE_COMPLETION',
} as const satisfies Record<PreparationOrderKind, DeadlineCode>;

/** The days the rapporteur may fix: the articles leave them to him («داخل أجل معقول», «داخل أجل تحدده»). */
export const PREPARATION_ORDER_DAYS = { min: 1, max: 90 } as const;

/**
 * How a party answers an order to bring an original (conception, line 193): brought to the registry, or sent to it by registered
 * mail, on a day it states; or not available, with its reason.
 */
export const ORIGINAL_ANSWER_MODES = ['REGISTRY', 'REGISTERED_MAIL', 'UNAVAILABLE'] as const;
export type OriginalAnswerMode = (typeof ORIGINAL_ANSWER_MODES)[number];
