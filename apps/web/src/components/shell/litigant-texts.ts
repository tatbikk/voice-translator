// The fixed texts that explain to a litigant each notification he receives and the state of his case (conception, lines 139 and 401;
// decision 137, item 1; ت-088, ت-287; س126; Phase 4, lot 4ك). They are written from the articles of the law, never generated, and
// shown as awaiting their approval. This module says which notification has which text; a unit test refuses a notification that is
// neither explained nor stated never to reach a litigant.

/** The code of a notification: its template key without its prefix. */
export const noticeCode = (templateKey: string): string => templateKey.replace(/^notifications\./, '');

/** The notifications that explain themselves by one text: it is the same thing for whoever receives it. */
const SHARED: Readonly<Record<string, string>> = {
  'case.deposited.brief-with-claims': 'case.deposited.claim',
  'case.deposited.application': 'case.deposited.claim',
  'case.investigation-withdrawn': 'case.investigation-abandoned',
  'case.expert-challenge-upheld': 'case.expert-challenge-ruled',
  'case.expert-challenge-dismissed': 'case.expert-challenge-ruled',
  'bailiff.released': 'bailiff.declined',
};

/** The notifications no litigant ever receives: of the court, its registry, the prosecution, counsel, the bailiff and the expert. */
export const NOT_FOR_LITIGANTS: readonly string[] = [
  'adminAccountCreated',
  'rapporteurUnavailable',
  'counselUnavailable',
  'summonsStale',
  'court.delegation.granted',
  'court.delegation.ended',
  'case.referred',
  'case.referred-reclassified',
  'case.reclassified',
  'case.note-to-judge',
  'case.rapporteur-assigned',
  'case.rapporteur-changed',
  'case.prosecution-referred',
  'case.prosecution-presented',
  'case.prosecution-received',
  'case.prosecution-time-requested',
  'case.prosecution-time-fixed',
  'case.incompetence-confirmed',
  'case.document-filed',
  'hearing.roll',
  'hearing.composition',
  'hearing.composition-left',
  // Lot 5ج: the minutes and the register wait for the clerk and the president of the hearing alone.
  'hearing.register-to-sign',
  'case.minutes-to-sign',
  'case.minutes-returned',
  'case.minutes-annex-to-sign',
  'case.minutes-annex-returned',
  'case.certificate-recorded',
  'bailiff.designated',
  'bailiff.assigned',
  'bailiff.superseded',
  'bailiff.designated-office',
  'bailiff.address-changed',
  'case.certificate-filed',
  'case.address-looked-up',
  'case.service-minuted',
  'case.service-exhausted',
  'case.brief-filed',
  'case.claim-filed',
  'case.application-filed',
  'case.brief-with-claims-filed',
  'case.counsel-ended',
  'office.delegated',
  'office.delegation-ended',
  'office.firm-set',
  'office.brief-prepared',
  'office.filing-prepared',
  'case.deposited.investigation-counsel',
  'case.month-lapsed',
  'case.expert-accepted',
  'case.expert-declined',
  'case.expert-fee-raise',
  'case.expert-report',
  'expert.appointed',
  'expert.deposited',
  'expert.mission',
  'expert.short-notice',
  'expert.ended',
  'case.production-requested',
  'case.production-ordered',
  'case.original-ordered',
  'case.original-answered',
  'case.fee-warned',
  'case.fee-completed',
  'case.expert-recused',
  'case.expert-extension-requested',
  'case.expert-supplement',
  'case.expert-service-exhausted',
  'case.expert-fee-statement',
  'case.expert-fees-objected',
  'case.expert-fees-to-pay',
  'case.expert-fees-paid',
  'case.written-order',
  'case.written-order-executed',
  'expert.challenged',
  'expert.challenge-dismissed',
  'expert.challenge-upheld',
  'expert.replaced',
  'expert.deadline-extended',
  'expert.extension-refused',
  'expert.report-returned',
  'expert.fee-raise-decided',
  'expert.fees-ordered',
  'expert.fee-ruled',
  'expert.fees-ready',
  'expert.fees-paid',
];
const NEVER = new Set(NOT_FOR_LITIGANTS);

/** The key of the text that explains a notification to a litigant; null for one that never reaches him. */
export function litigantNoticeKey(templateKey: string): string | null {
  const code = noticeCode(templateKey);
  if (!templateKey.startsWith('notifications.') || NEVER.has(code)) return null;
  return `litigant.notice.${Object.hasOwn(SHARED, code) ? (SHARED[code] ?? code) : code}`;
}

/** The texts of the state of a case: where it stands, and what may follow. */
export const litigantStageKeys = (status: string): { readonly now: string; readonly next: string } => ({ now: `litigant.stage.${status}.now`, next: `litigant.stage.${status}.next` });
