import 'server-only';

// The response envelope of every API route (contract §6):
//   { ok: true, data } | { ok: false, error: { code, messageKey, fields?, retryAfterSeconds? } }
// messageKey is an i18n key; the client renders the Arabic text.

export type ErrorCode =
  | 'ACCESS_CODE_REQUIRED'
  | 'ACCESS_CODE_INVALID'
  | 'NOT_FOUND'
  | 'CSRF_REJECTED'
  | 'SESSION_REQUIRED'
  | 'TOO_MANY_REQUESTS'
  | 'FORBIDDEN'
  | 'REAUTH_REQUIRED'
  | 'INVALID_INPUT'
  | 'PAYLOAD_TOO_LARGE'
  | 'METHOD_NOT_ALLOWED'
  | 'INTERNAL'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'INVALID_CODE'
  | 'CODE_EXPIRED'
  | 'INVALID_TOKEN'
  | 'PASSWORD_POLICY'
  | 'CASE_NOT_FOUND'
  | 'ROLE_NOT_COMBINABLE'
  | 'EMAIL_TAKEN'
  | 'UNAVAILABLE'
  | 'ACTION_NOT_EXECUTABLE_HERE'
  // Phase 2
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'FILE_TYPE_MISMATCH'
  | 'FILE_TYPE_NOT_ACCEPTED'
  | 'FILE_UNSAFE'
  | 'DRAFT_DOCUMENT_LIMIT'
  | 'CASE_DOCUMENT_LIMIT'
  | 'DRAFT_INCOMPLETE'
  | 'CLAIMS_LOCKED'
  | 'ALREADY_FILED'
  | 'PAYMENT_ALREADY_COMPLETED'
  | 'DOCUMENT_CHANGED'
  | 'DRAFT_CHANGED'
  | 'DRAFT_LIMIT'
  | 'DEPOSITOR_LOCKED'
  | 'PAYMENT_LAPSED'
  | 'SIGNING_SECRET_INVALID'
  | 'SIGNING_LOCKED'
  | 'NO_SIGNING_SECRET'
  | 'ACTION_NO_LONGER_AVAILABLE'
  | 'NO_RULE_IN_FORCE'
  | 'DRAFT_NOT_SIGNED'
  | 'ESERVICE_DECLARATION_REQUIRED'
  // Phase 3
  | 'NO_TIME_LIMIT_RULE_IN_FORCE'
  // Phase 4, lot 4ك
  | 'ARCHIVE_TOO_LARGE'
  | 'NOTES_CHANGED'
  // Phase 5, lot 5أ: the composition of a hearing, and how it is held
  | 'HEARING_CLOSED'
  | 'COMPOSITION_INVALID'
  | 'COMPOSITION_CHANGED'
  | 'COMPOSITION_REASON_REQUIRED'
  // lot 5ب: a hearing opened and closed, the presences, what stands against reserving a case, a service after its hearing
  | 'HEARING_NOT_OPENABLE'
  | 'HEARING_FILES_UNDECIDED'
  | 'ATTENDANCE_INVALID'
  | 'ATTENDANCE_CHANGED'
  | 'PARTY_NOT_CALLED'
  | 'SHORT_NOTICE_RAISED'
  | 'RAPPORTEUR_NOT_SITTING'
  | 'PROSECUTION_TIME_RUNNING'
  // lot 5ج: the minutes written over another version, or without what took place; a withdrawal or a settlement that is not its party's;
  // a text the president may not sign as it is; the register out of its turn, or before every minutes is signed
  | 'MINUTES_CHANGED'
  | 'MINUTES_INCOMPLETE'
  | 'DECLARATION_INVALID'
  | 'MINUTES_NOT_SIGNABLE'
  | 'REGISTER_NOT_NOW'
  | 'REGISTER_CHANGED'
  | 'HEARING_MINUTES_PENDING'
  | 'DEPUTY_NOT_ELIGIBLE'
  | 'DELEGATION_PERIOD_INVALID'
  | 'DELEGATION_ENDED'
  | 'NO_PROPOSAL'
  | 'NOT_THE_PROPOSAL'
  | 'JUDGE_NOT_ELIGIBLE'
  | 'HEARING_NOT_AVAILABLE'
  | 'SAME_HEARING'
  | 'HEARING_PASSED'
  | 'SUMMONS_STALE'
  // Phase 4, lot 4أ: a summons superseded, or calling to a hearing no longer the file's, has no effect (F3-47).
  | 'SUMMONS_SUPERSEDED'
  // Phase 4, lot 4أ: the date of the act a certificate records is out of its bounds (F3-46).
  | 'CERTIFICATE_DATE_OUT_OF_RANGE'
  | 'SUMMONS_UNSIGNABLE'
  | 'ENVELOPES_CHANGED'
  | 'BRIEFS_CHANGED'
  | 'ACCOUNT_UNAVAILABLE'
  // Phase 3, lot 6أ: a bailiff who does not stand in the district of the file's court (art. 87).
  | 'BAILIFF_NOT_ELIGIBLE'
  | 'NO_CHANGE'
  // Phase 4, lot 4ج: a brief filed after the case was declared ready is never served (art. 106); a case declared ready
  // with a brief not served states why (س74).
  | 'BRIEF_FILED_AFTER_READY'
  | 'UNSERVED_REASON_REQUIRED'
  // Lot 4ي: «محل المخابرة» lies within the district of the file's court (art. 78).
  | 'ADDRESS_OUTSIDE_DISTRICT'
  // Lot 4د: the payment of an investigation's sum did not complete at the gateway; nothing was deposited.
  | 'PAYMENT_NOT_COMPLETED'
  // Lot 4هـ: the expert's account or role no longer stands; a date that leaves no five whole days (art. 127); minutes before
  // the meeting; a party neither attending nor served in time (art. 127, under pain of nullity).
  | 'EXPERT_UNAVAILABLE'
  | 'EXPERT_NOTICE_TOO_SHORT'
  | 'EXPERT_MEETING_TO_COME'
  | 'EXPERT_PARTY_NOT_SERVED'
  // Phase 4, lot 4و: a replacement whose ground the file does not bear out; a limit not longer than the one that runs; an
  // address the look-up found and never tried; fees while a raise waits, above the sum, or not settled; nothing held; a sum
  // paid after its limit, and a receipt recorded already.
  | 'REPLACEMENT_GROUND_NOT_MET'
  | 'EXTENSION_NOT_LATER'
  // Lot 4ز (arts. 20 and 27)
  | 'PROSECUTION_TIME_PAST'
  | 'STAMP_DATE_REQUIRED'
  | 'STAMP_DATE_OUT_OF_RANGE'
  | 'RAISED_DATE_OUT_OF_RANGE'
  | 'JUDGMENT_DATE_OUT_OF_RANGE'
  | 'PLEA_UNSERVED_REASON_REQUIRED'
  // Lot 4ح (arts. 122, 619 and 631)
  | 'BRIEF_NOT_SERVED'
  | 'SERVICE_DATE_OUT_OF_RANGE'
  | 'ORIGINALS_NOT_OF_ONE_PARTY'
  | 'ORIGINAL_ALREADY_ASKED'
  | 'ANSWER_DATE_PAST'
  | 'PAYMENT_DATE_OUT_OF_RANGE'
  | 'FEE_PAYMENT_NOT_COMPLETED'
  // Lot 4ط (arts. 26, 106, 173 and 619): the claims filed in the course of a case, and their fee.
  | 'BRIEF_KIND_NOT_OF_PARTY'
  | 'CLAIMS_REQUIRED'
  | 'CLAIMS_NOT_ADMITTED'
  | 'CLAIM_FEE_REQUIRED'
  | 'CLAIM_FEE_CHANGED'
  | 'ADDRESS_NOT_TRIED'
  | 'FEE_RAISE_TO_DECIDE'
  | 'FEES_ABOVE_SUM'
  | 'FEES_NOT_SETTLED'
  | 'NOTHING_HELD'
  | 'PAID_AFTER_LIMIT'
  | 'RECEIPT_REFERENCE_USED'
  | 'LAST_ADMINISTRATOR'
  | 'NO_SERVICE_ACCOUNT'
  | 'UNKNOWN_REFERRAL_GROUND'
  | 'REFERRAL_ALREADY_RECORDED'
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»
  | 'OUTAGE_OVERLAP'
  | 'OUTAGE_NOT_ENDED'
  | 'ENVELOPE_NOT_AWAITING_CERTIFICATE'
  // Phase 3, lot 5د (L4D-C7)
  | 'IDEMPOTENCY_KEY_REUSED'
  // Phase 3, lot 7: the litigant's space (art. 627)
  | 'CONTACT_CODE_INVALID'
  | 'CONTACT_NOT_VERIFIED'
  | 'DECLARATION_REQUIRED'
  | 'E_SERVICE_ALREADY_ACCEPTED'
  // Phase 4, lot 4ب: one answer for an appearance that names nothing that matches (decision 100); a second appearance.
  | 'APPEARANCE_NO_MATCH'
  | 'ALREADY_COUNSEL'
  // Review of lot 4ب: counsel of another side (R4B-1); a representation the rapporteur ended (R4B-2).
  | 'OPPOSING_COUNSEL'
  | 'REPRESENTATION_ENDED'
  // Phase 8, lot 8أ: the settings of the AI layer
  | 'AI_KEY_LIMIT'
  | 'AI_PROVIDER_NOT_CONFIGURED'
  | 'AI_EXTERNAL_NOT_ALLOWED'
  | 'AI_DAILY_CAP'
  | 'AI_FUNCTION_NOT_READY'
  | 'AI_FUNCTION_NOT_MEASURED'
  | 'AI_FUNCTION_NOT_ASSIGNED';

export interface ResponseOptions {
  readonly cookies?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
}

function build(status: number, payload: unknown, options: ResponseOptions = {}): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...options.headers,
  });
  for (const cookie of options.cookies ?? []) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(payload), { status, headers });
}

export function ok(data: unknown = {}, options?: ResponseOptions): Response {
  return build(200, { ok: true, data }, options);
}

export function fail(
  status: number,
  code: ErrorCode,
  extra: { fields?: Record<string, string>; retryAfterSeconds?: number; correlationId?: string } = {},
  options: ResponseOptions = {},
): Response {
  const error: Record<string, unknown> = { code, messageKey: `errors.${code}` };
  if (extra.fields) error.fields = extra.fields;
  if (extra.retryAfterSeconds !== undefined) error.retryAfterSeconds = extra.retryAfterSeconds;
  if (extra.correlationId) error.correlationId = extra.correlationId;
  const headers: Record<string, string> = { ...options.headers };
  if (extra.retryAfterSeconds !== undefined) headers['Retry-After'] = String(extra.retryAfterSeconds);
  return build(status, { ok: false, error }, { cookies: options.cookies ?? [], headers });
}

export function notFound(options?: ResponseOptions): Response {
  return fail(404, 'NOT_FOUND', {}, options);
}
