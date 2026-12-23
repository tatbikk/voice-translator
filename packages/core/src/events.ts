// Closed catalogue of event-log entries (contract §4.3). The event log can never
// be edited or erased, so what enters it is constrained here: details hold only
// identifiers, hashes, counts, enumerated codes, booleans and timestamps. No free
// text, no e-mail, no name, no phone number, no code, no token.
import { z } from 'zod';
import { CURE_ACTION_CONDITIONS, CURE_GROUNDS, CURE_PRIOR_PROCEDURES } from './procedure/cure-defects';
import { COURT_REFERRAL_GROUNDS } from './filing/referrals';
import { NOTE_REASONS } from './procedure/notes';
import { ORIGINAL_ANSWER_MODES, PREPARATION_ORDER_KINDS } from './procedure/preparation-orders';
import { WRITTEN_ORDER_OFFICES, WRITTEN_ORDER_OUTCOMES, WRITTEN_ORDER_TEMPLATES } from './procedure/written-orders';
import { HEARING_MODES } from './procedure/hearing-day';
import { ADJOURNMENT_REASONS, PROSECUTION_ATTENDANCES, REOPENING_GROUNDS } from './procedure/hearing-decisions';
import { ORDERED_CHANNELS } from './procedure/summons';
import { BAILIFF_DECLINE_REASONS, SERVICE_ENVELOPE_PURPOSES } from './procedure/bailiff';
import { AI_FUNCTION_CODES } from './ai/functions';
import { AI_PROVIDERS } from './ai/providers';
import { BAR_STANDINGS, LIFECYCLE_REASONS } from './lifecycle';

export type EventOutcome = 'DONE' | 'DENIED' | 'FAILED';

const id = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const code = z.string().regex(/^[A-Za-z0-9_.:\-/[\]]{1,96}$/);
/**
 * The referrals of a file, each TARGET/GROUND/article/item joined by «:». A file
 * can carry three at once (arts. 18, 20 and 101), longer than one code (fix of the
 * verification of the review fixes): its own bound, from the same characters.
 */
const groundsList = z.string().regex(/^[A-Za-z0-9_.:\-/]{1,400}$/);
const iso = z.iso.datetime({ offset: false, precision: 3 });
const roleCode = z.string().regex(/^[A-Z_]{2,40}$/);
/** Fact codes of the core (CaseFact), joined by «:». */
const factCodes = z.string().regex(/^[A-Z_]{2,40}(:[A-Z_]{2,40}){0,19}$/);

const detailsOf = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);
/** Codes of one closed list of the core, each once, joined by «:» (decision 124). */
const codesOf = (list: readonly string[]) =>
  z.string().refine((value) => {
    const codes = value.split(':');
    return codes.every((c) => list.includes(c)) && new Set(codes).size === codes.length;
  });

/** The kinds of dated rule tables (rules/*.json). */
export const RULE_KINDS = ['TIME_LIMITS', 'FEES', 'HOLIDAYS', 'INTEREST', 'CASE_TYPES', 'DISTRICTS', 'REFERRALS', 'JURISDICTION', 'DISTRIBUTION', 'INDICATIVE_DEADLINES'] as const;

const channel = z.enum(['ELECTRONIC', 'PAPER']);
const draftDocumentKind = z.enum(['APPLICATION_ORIGINAL', 'APPLICATION_COPY', 'EXHIBIT', 'PAYMENT_RECEIPT']);

export const EVENT_TYPES = {
  'access.code.accepted': { outcome: 'DONE', details: detailsOf({}) },
  'access.code.rejected': { outcome: 'DENIED', details: detailsOf({}) },
  'access.code.blocked': { outcome: 'DENIED', details: detailsOf({ scope: z.enum(['client', 'global']) }) },
  'access.denied': {
    outcome: 'DENIED',
    details: detailsOf({
      step: z.enum(['GATE', 'MODE', 'CSRF', 'SESSION', 'RATE', 'PARAMS', 'AUTHZ', 'REAUTH', 'BODY', 'METHOD']),
      reason: code,
      target: code,
    }),
  },
  'access.throttled': {
    outcome: 'DENIED',
    details: detailsOf({ scope: z.enum(['client', 'session', 'global']), suppressedCount: count, windowStart: iso }),
  },
  'auth.login.succeeded': { outcome: 'DONE', details: detailsOf({ identifierHash: hash }) },
  'auth.login.failed': {
    outcome: 'DENIED',
    details: detailsOf({ identifierHash: hash, reason: z.enum(['INVALID_CREDENTIALS']) }),
  },
  'auth.login.blocked': {
    outcome: 'DENIED',
    details: detailsOf({ identifierHash: hash, bucket: z.enum(['default', 'device']) }),
  },
  'auth.login.throttled': { outcome: 'DENIED', details: detailsOf({}) },
  'auth.second-factor.issued': { outcome: 'DONE', details: detailsOf({ challengeId: id }) },
  'auth.second-factor.failed': { outcome: 'DENIED', details: detailsOf({ remaining: count }) },
  'auth.second-factor.succeeded': { outcome: 'DONE', details: detailsOf({}) },
  'auth.second-factor.refused': {
    outcome: 'DENIED',
    details: detailsOf({ reason: z.enum(['ISSUANCE_CAP', 'LOCKED', 'EXPIRED']) }),
  },
  'auth.account.locked': {
    outcome: 'DONE',
    details: detailsOf({
      cause: z.enum(['PASSWORD', 'SECOND_FACTOR', 'REAUTH']),
      bucket: z.enum(['default', 'device']),
      until: iso,
      /** whether the account holder was told; false past the daily cap of notices (review S-08) */
      notified: z.boolean(),
    }),
  },
  'auth.role.selected': { outcome: 'DONE', details: detailsOf({ roleAssignmentId: id, role: roleCode }) },
  'auth.logout': { outcome: 'DONE', details: detailsOf({}) },
  'auth.session.expired': { outcome: 'DONE', details: detailsOf({ kind: z.enum(['IDLE', 'ABSOLUTE', 'PENDING']) }) },
  'auth.session.revoked': {
    outcome: 'DONE',
    details: detailsOf({
      cause: z.enum([
        'USER_DISABLED',
        'ROLE_REVOKED',
        'NEW_LOGIN',
        'DEMO_SWITCH',
        'REAUTH_LOCK',
        'SECOND_FACTOR_LOCK',
        'LOGOUT',
        // a lawyer who no longer practises (شطر 5ب, decision 130)
        'BAR_STANDING',
        // Phase 3, lot 7 (review R7-2): the account's e-mail or phone changed; its other sessions end.
        'CONTACT_CHANGED',
      ]),
    }),
  },
  'auth.reauth.succeeded': { outcome: 'DONE', details: detailsOf({}) },
  'auth.reauth.failed': { outcome: 'DENIED', details: detailsOf({}) },
  'auth.reauth.blocked': { outcome: 'DENIED', details: detailsOf({ bucket: z.enum(['default', 'device']) }) },
  'account.activated': { outcome: 'DONE', details: detailsOf({ userId: id }) },
  'account.activation.failed': {
    outcome: 'DENIED',
    details: detailsOf({ reason: z.enum(['INVALID_TOKEN', 'PASSWORD_POLICY', 'THROTTLED']) }),
  },
  'admin.account.created': {
    outcome: 'DONE',
    details: detailsOf({
      newUserId: id,
      role: roleCode,
      courtId: id.nullable(),
      /** the firm an assistant joins (lot 4ي, R4J-6) */
      organizationId: id.exactOptional(),
      requestReferenceHash: hash,
    }),
  },
  /** a role added to an account that already existed (review A-18) */
  'admin.role.granted': {
    outcome: 'DONE',
    details: detailsOf({
      userId: id,
      role: roleCode,
      courtId: id.nullable(),
      /** the firm an assistant joins (lot 4ي, R4J-6) */
      organizationId: id.exactOptional(),
      requestReferenceHash: hash,
    }),
  },
  'admin.account.activation-reissued': { outcome: 'DONE', details: detailsOf({ userId: id }) },
  // The settings of the AI layer (Phase 8, lot 8أ; decision 302): identifiers, codes, caps and counts. Never a key, nor a part of
  // one, nor what the administrator typed (a name, a model): the models of a function are the hash of their ordered list.
  'ai.key.added': { outcome: 'DONE', details: detailsOf({ keyId: id, provider: z.enum(AI_PROVIDERS), dailyCap: count }) },
  'ai.key.replaced': { outcome: 'DONE', details: detailsOf({ keyId: id, provider: z.enum(AI_PROVIDERS) }) },
  'ai.key.settings-changed': { outcome: 'DONE', details: detailsOf({ keyId: id, dailyCap: count, disabled: z.boolean() }) },
  'ai.key.deleted': { outcome: 'DONE', details: detailsOf({ keyId: id, provider: z.enum(AI_PROVIDERS), assignmentsEnded: count }) },
  'ai.key.tested': { outcome: 'DONE', details: detailsOf({ keyId: id, result: code }) },
  'ai.assignment.changed': { outcome: 'DONE', details: detailsOf({ functionCode: z.enum(AI_FUNCTION_CODES), count, chainHash: hash }) },
  'ai.trial.run': { outcome: 'DONE', details: detailsOf({ functionCode: z.enum(AI_FUNCTION_CODES), result: code }) },
  'ai.function.activated': { outcome: 'DONE', details: detailsOf({ functionCode: z.enum(AI_FUNCTION_CODES), courtId: id, activationId: id }) },
  'ai.function.deactivated': { outcome: 'DONE', details: detailsOf({ functionCode: z.enum(AI_FUNCTION_CODES), courtId: id, activationId: id }) },
  'ai.user-cap.changed': { outcome: 'DONE', details: detailsOf({ dailyCap: count }) },
  // The account's lifecycle (Phase 3, شطر 5ب; decision 130): the reason as its code, the documented reference as its
  // hash, and the number of sessions the act ended; never a name, a file or free text.
  // The outage register (Phase 3, lot «سجل الأعطال والشهادة الورقية»; decision 111; art. 639): instants and
  // identifiers only; the bulletin's reference as its hash; how many limits each write extended.
  'platform.outage.recorded': {
    outcome: 'DONE',
    details: detailsOf({ outageId: id, startedAt: iso, endedAt: iso.nullable(), limitsExtended: count }),
  },
  'platform.outage.ended': {
    outcome: 'DONE',
    details: detailsOf({ outageId: id, endedAt: iso, limitsExtended: count }),
  },
  'platform.outage.bulletin-recorded': {
    outcome: 'DONE',
    details: detailsOf({ outageId: id, bulletinReferenceHash: hash, limitsSettled: count }),
  },
  'admin.account.disabled': {
    outcome: 'DONE',
    details: detailsOf({ userId: id, reason: z.enum(LIFECYCLE_REASONS.disable), requestReferenceHash: hash, sessionsEnded: count }),
  },
  'admin.account.enabled': {
    outcome: 'DONE',
    details: detailsOf({ userId: id, reason: z.enum(LIFECYCLE_REASONS.enable), requestReferenceHash: hash }),
  },
  'admin.role.revoked': {
    outcome: 'DONE',
    details: detailsOf({ userId: id, roleAssignmentId: id, role: roleCode, reason: z.enum(LIFECYCLE_REASONS.revoke), requestReferenceHash: hash, sessionsEnded: count }),
  },
  'admin.lawyer.standing-changed': {
    outcome: 'DONE',
    details: detailsOf({
      userId: id,
      roleAssignmentId: id,
      from: z.enum(BAR_STANDINGS),
      to: z.enum(BAR_STANDINGS),
      reason: z.enum(LIFECYCLE_REASONS.standing),
      requestReferenceHash: hash,
      sessionsEnded: count,
    }),
  },
  'notification.read': { outcome: 'DONE', details: detailsOf({ notificationId: id }) },
  'preferences.updated': {
    outcome: 'DONE',
    details: detailsOf({
      locale: z.enum(['ar', 'fr', 'zgh']).nullable(),
      readingSize: z.number().int().min(0).max(2).nullable(),
      readingContrast: z.number().int().min(0).max(1).nullable(),
    }),
  },
  'demo.account.switched': { outcome: 'DONE', details: detailsOf({ fromUserId: id.nullable(), toUserId: id }) },
  'demo.outbox.viewed': { outcome: 'DONE', details: detailsOf({ count }) },
  'demo.data.seeded': { outcome: 'DONE', details: detailsOf({ users: count, caseFiles: count }) },
  /** review IR-40: a demo file seeded with a name in place of a case-type code gets the code */
  // The code inside the number goes with the type (review of IR-40); events written before carry the type alone.
  'demo.case.type.recoded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, fromType: code, toType: code, fromCode: count.exactOptional(), toCode: count.exactOptional() }) },
  /**
   * review V-03: the parties of a demo file seeded before their quality and the place of their address
   * get them from the fixture, where the party and its address are the fixture's own; how many parties
   * and addresses were filled, and how many parties of the file the fixture does not know
   */
  /** a demo account the seed owns, put back as the seed made it: enabled, its capacities restored, its lawyer practising (review of شطر 5ب, F3-R-07) */
  'demo.account.restored': { outcome: 'DONE', details: detailsOf({ userId: id, enabled: z.boolean(), roles: count, standings: count }) },
  'demo.parties.completed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, parties: count, addresses: count, unmatched: count }) },
  /** A hearing of a demo panel's schedule («جدول جلسات الهيئة», Phase 3, lot 4ز), which the court programs in Phase 9. */
  'demo.hearing.scheduled': { outcome: 'DONE', details: detailsOf({ hearingId: id, courtId: id, panelId: id, startsAt: iso }) },
  'demo.data.reset': {
    outcome: 'DONE',
    details: detailsOf({ previousHeadSeq: count.nullable(), previousHeadHash: hash.nullable() }),
  },
  'rules.loaded': {
    outcome: 'DONE',
    details: detailsOf({ kind: z.enum(RULE_KINDS), version: code, contentSha256: hash }),
  },
  'document.stored': {
    outcome: 'DONE',
    details: detailsOf({ documentId: id, sha256: hash, byteSize: count, generated: z.boolean(), docType: code }),
  },
  'document.downloaded': { outcome: 'DONE', details: detailsOf({ documentId: id }) },
  /** the stored bytes no longer have the document's hash: nothing is served (review P1-S-11) */
  'document.integrity.failed': { outcome: 'FAILED', details: detailsOf({ documentId: id, currentSha256: hash }) },
  /**
   * review V-01: a Word original written at the file's visibility before the check of the database
   * existed, moved to its depositor's and the court's by the release step after the migration named
   */
  'document.visibility.corrected': {
    outcome: 'DONE',
    details: detailsOf({ documentId: id, caseFileId: id, fromVisibility: code, toVisibility: z.literal('DEPOSITOR_AND_COURT'), migration: code }),
  },
  'document.generation.failed': { outcome: 'FAILED', details: detailsOf({ template: code, errorClass: code }) },
  'signature.secret.set': { outcome: 'DONE', details: detailsOf({ userId: id }) },
  /** three wrong secrets locked the signing of an account (IR-29; decision 39): told to its holder too */
  'signature.secret.locked': { outcome: 'DENIED', details: detailsOf({ userId: id, until: iso }) },
  'signature.circle.opened': {
    outcome: 'DONE',
    details: detailsOf({ circleId: id, documentId: id, documentSha256: hash, signers: count, purpose: code }),
  },
  'signature.signed': {
    outcome: 'DONE',
    details: detailsOf({ circleId: id, documentId: id, position: count, documentSha256: hash, provider: code }),
  },
  'signature.refused': {
    outcome: 'DENIED',
    details: detailsOf({ circleId: id, reason: z.enum(['NOT_YOUR_TURN', 'CIRCLE_CLOSED', 'INVALID_SECRET', 'LOCKED', 'NO_SECRET']) }),
  },
  'signature.circle.completed': { outcome: 'DONE', details: detailsOf({ circleId: id, documentId: id }) },
  'signature.circle.voided': {
    outcome: 'DONE',
    details: detailsOf({ circleId: id, documentId: id, reason: z.enum(['DOCUMENT_CHANGED', 'RETURNED']), currentSha256: hash }),
  },
  'signature.verified': {
    outcome: 'DONE',
    details: detailsOf({ documentId: id, valid: count, changed: count }),
  },
  'case.action.not-executed': { outcome: 'DENIED', details: detailsOf({ action: code }) },

  // Phase 2: the filing path. Details never hold the card's content: names,
  // numbers and addresses stay in the draft and the file (memo row 25).
  'filing.draft.created': { outcome: 'DONE', details: detailsOf({ draftId: id, channel, preparedForUserId: id.exactOptional() }) },
  /** fields: the names of the parts changed, joined by «:» (CASE_TYPE, COURT, LOCALITY, CARD, ATTESTATION, BAILIFF, DEPOSITOR, LAWYER, APPLICATION_MODE) */
  'filing.draft.updated': {
    outcome: 'DONE',
    details: detailsOf({ draftId: id, fields: z.string().regex(/^[A-Z_]{2,20}(:[A-Z_]{2,20}){0,9}$/) }),
  },
  'filing.application.pasted': { outcome: 'DONE', details: detailsOf({ draftId: id, paragraphs: count, characters: count }) },
  'filing.document.uploaded': {
    outcome: 'DONE',
    details: detailsOf({ draftId: id, documentId: id, kind: draftDocumentKind, mediaType: code, sha256: hash, byteSize: count }),
  },
  'filing.document.updated': { outcome: 'DONE', details: detailsOf({ draftId: id, documentId: id, removed: z.boolean() }) },
  'filing.fixed-copy.prepared': { outcome: 'DONE', details: detailsOf({ draftId: id, documentId: id, sha256: hash, paragraphs: count }) },
  /** a request of the filing path refused for its content, not its access (the access refusals are access.denied) */
  'filing.refused': {
    outcome: 'DENIED',
    // documentId: the document asked for through the draft, when it is not one of the draft's (decision 77)
    // intentId: the payment whose settlement was refused (independent review IR-30)
    details: detailsOf({ draftId: id.nullable(), documentId: id.exactOptional(), intentId: id.exactOptional(), reason: code }),
  },
  /**
   * The lawyer's signature of an electronic draft, before its fee (decision 120): the copy's hash the
   * provider signed, the circle it was signed for, the digest of what it is bound to; no file yet.
   */
  'filing.signed': {
    outcome: 'DONE',
    details: detailsOf({ draftId: id, signatureId: id, circleId: id, documentSha256: hash, bindingDigest: hash, provider: z.enum(['SIMULATED', 'QUALIFIED']) }),
  },
  /**
   * The litigant's declaration of art. 627 accepting electronic service, made with his signature
   * (decision 120, lot 3): the event's own time is its date and time; identifiers only (memo row 41).
   */
  'filing.eservice.declared': { outcome: 'DONE', details: detailsOf({ draftId: id, signatureId: id }) },
  /** a signature of a draft voided: what it is bound to changed, or the lawyer signed again */
  'filing.signature.voided': { outcome: 'DONE', details: detailsOf({ draftId: id, signatureId: id, reason: z.enum(['DRAFT_CHANGED', 'SUPERSEDED']) }) },
  /** a draft paid and signed that the platform's sweep could not register, recorded once for its signature (memo row 42) */
  'filing.registration.failed': { outcome: 'FAILED', details: detailsOf({ draftId: id, signatureId: id, reason: code }) },
  'filing.submitted': { outcome: 'DONE', details: detailsOf({ draftId: id, caseFileId: id, channel }) },
  'filing.receipt.issued': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id }) },
  /** «شهادة توقيع» printed beside the signed application, linked to it (independent review IR-07, decision 72) */
  'signature.certificate.issued': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, attestsDocumentId: id, circleId: id }) },
  'payment.intent.opened': {
    outcome: 'DONE',
    details: detailsOf({ intentId: id, draftId: id, amountCents: count, method: z.enum(['ONLINE', 'COUNTER']), ruleVersion: code }),
  },
  'payment.succeeded': { outcome: 'DONE', details: detailsOf({ intentId: id, paymentId: id, amountCents: count, operationRef: code }) },
  'payment.failed': { outcome: 'DONE', details: detailsOf({ intentId: id, paymentId: id }) },
  'payment.cancelled': { outcome: 'DONE', details: detailsOf({ intentId: id, paymentId: id }) },
  /** reason: why a pending payment lapsed (review of the conformance, L2); absent on the events written before it */
  'payment.expired': {
    outcome: 'DONE',
    // UNSIGNED: the electronic draft's signature does not stand, or does not verify (decision 120)
    details: detailsOf({ intentId: id, reason: z.enum(['TIME_RUN_OUT', 'DRAFT_CHANGED', 'ALREADY_PAID', 'DRAFT_FILED', 'NO_DEPOSITOR', 'DRAFT_BLOCKED', 'REPLACED', 'UNSIGNED']).exactOptional() }),
  },
  // documentId: the draft's document; caseDocumentId: the file's, when the draft was a file already (P2-A-11, IR-29).
  'payment.receipt.issued': { outcome: 'DONE', details: detailsOf({ draftId: id, paymentId: id, documentId: id, caseDocumentId: id.exactOptional() }) },
  'registers.commercial.looked-up': { outcome: 'DONE', details: detailsOf({ found: z.boolean() }) },
  /** with the version of the districts table each address was placed by, within or outside the court's district (independent review IR-08) */
  'case.registered': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, draftId: id, number: count, code: count, year: count, channel, districtsVersion: code }),
  },
  /**
   * Recorded even when no referral is due (study, «المرحلة الثانية»): the number
   * of referrals, and each as TARGET/GROUND/article/item, joined by «:» (NONE when none).
   */
  'case.referrals.reviewed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, ruleVersion: code, referrals: count, grounds: groundsList }),
  },
  'case.registration.stamped': { outcome: 'DONE', details: detailsOf({ caseFileId: id }) },
  /**
   * Historical: written by «تصحيح التصنيف» until decision 120 removed the act. No code writes it
   * any more; it stays so that the files that carry it still verify and display (timeline label
   * case.timeline.event.case.registration.reclassified), and so that a rollback still writes a
   * known event.
   */
  'case.registration.reclassified': { outcome: 'DONE', details: detailsOf({ caseFileId: id, fromCode: count, toCode: count }) },
  'case.note.added': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, noteId: id, reason: z.enum(NOTE_REASONS) }),
  },
  'case.document.filed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, action: code }) },
  /** an executor found the file changed since its authorization (a race), or the input invalid */
  'case.action.refused': { outcome: 'DENIED', details: detailsOf({ caseFileId: id, action: code, reason: code }) },
  /** the declared next status of an act, applied by the applier (independent review IR-10); in the demo data, the seeded history */
  'case.transition.recorded': {
    outcome: 'DONE',
    details: detailsOf({ action: code, fromStatus: code, toStatus: code }),
  },
  /** the facts an act declares (transitions.ts «sets»), established by the applier (decision 73), joined by «:» */
  'case.facts.set': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, action: code, facts: factCodes }),
  },
  /** the stored facts an act ends (transitions.ts «clears», review of the fix), retracted by the applier, joined by «:» */
  'case.facts.cleared': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, action: code, facts: factCodes }),
  },
  /**
   * a time limit an act opens (transitions.ts «opens»), computed with the time-limit table in force on the
   * day of its trigger and the calendar in force on the day of the computation (decision 73)
   */
  'case.time-limit.opened': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      timeLimitId: id,
      action: code,
      ruleCode: code,
      ruleVersion: code,
      calendarVersion: code,
      partyId: id.nullable(),
      lastDay: z.iso.date(),
      uncertain: z.boolean(),
    }),
  },
  /**
   * A limit extended again by the outage register (art. 639; decision 111): on the record, the end or the bulletin of
   * an outage (outageId), or on the judge's confirmation (outageId null). Its last day after, and whether the
   * extension is still provisional.
   */
  'case.time-limit.extended': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, timeLimitId: id, outageId: id.nullable(), lastDay: z.iso.date(), provisional: z.boolean() }),
  },
  /** «تأكيد التمديد»: the judge rapporteur confirmed in the file the extension of a limit by recorded outages (decision 111) */
  'case.time-limit.extension-confirmed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, timeLimitId: id, lastDay: z.iso.date(), outages: count }),
  },
  /** a running time limit an act meets: the act it awaited, done within it (transitions.ts «meets») */
  'case.time-limit.met': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, timeLimitId: id, action: code, ruleCode: code }),
  },
  /** a running time limit an act ends without meeting it (transitions.ts «closes») */
  'case.time-limit.closed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, timeLimitId: id, action: code, ruleCode: code }),
  },
  /**
   * «تعيين», «تغيير» or «تغيير القاضي المقرر» (decision 113): who was assigned, by which act, under which
   * delegation, on which version of the distribution rule. The reason stays in the assignment log.
   */
  'case.rapporteur.assigned': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, assignmentId: id, kind: z.enum(['CONFIRM', 'OTHER', 'CHANGE']), assignedUserId: id, delegationId: id.nullable(), ruleVersion: code }),
  },
  /**
   * «إنذار بتصحيح المسطرة» (arts. 11 and 77, lot 4d; decision 124): its order, the days the judge fixed,
   * how many envelopes it left ready, whether the judge kept the ready text as generated, and its grounds,
   * the conditions of art. 11 it names and its prior procedure, as codes of the core's lists. The text,
   * the judge's own ground included, is in the order alone.
   */
  'case.cure-defects.ordered': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      documentId: id,
      days: count,
      envelopes: count,
      readyTextKept: z.boolean(),
      grounds: codesOf(CURE_GROUNDS),
      conditions: codesOf(CURE_ACTION_CONDITIONS).nullable(),
      priorProcedure: z.enum(CURE_PRIOR_PROCEDURES).nullable(),
    }),
  },
  /** an envelope left ready for the notification office by an order (lot 4d): to whom, why, by which channel */
  'case.envelope.prepared': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, purpose: code, channel: z.enum(['ELECTRONIC', 'BAILIFF', 'CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']) }),
  },
  /**
   * «استدعاء الأطراف وتبليغ المقال الافتتاحي» (arts. 81, 101 and 629; lot 4و): its order, the hearing, and how
   * many envelopes it left ready. The summons code is in each summons alone, kept as its keyed hash on
   * its envelope (memo row 18); the names and addresses are in the summons alone.
   */
  'case.summons.ordered': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, hearingId: id, envelopes: count }),
  },
  /** «إعادة الاستدعاء» (lot 4و): as the summons, and how many earlier envelopes still ready it superseded */
  'case.summons.reissued': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, hearingId: id, envelopes: count, superseded: count }),
  },
  // «تنفيذ» (شطر 5أ): each envelope dispatched on its channel, then the act; never a code, a name or an address.
  'case.envelope.dispatched': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, purpose: z.enum(SERVICE_ENVELOPE_PURPOSES), channel: z.enum(['ELECTRONIC', 'BAILIFF', 'CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']), documentId: id }),
  },
  // The paper certificate the notification office recorded (art. 85; lot «سجل الأعطال والشهادة الورقية»): its envelope,
  // outcome and scan; never the name or identity number of whoever received or refused it.
  'case.certificate.recorded': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      envelopeId: id,
      partyId: id,
      purpose: z.enum(SERVICE_ENVELOPE_PURPOSES),
      channel: z.enum(['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']),
      outcome: z.enum(['SERVED', 'REFUSED', 'FAILED_UNKNOWN', 'FAILED_MOVED']),
      documentId: id,
    }),
  },
  /** the facts an act established for the party its executor named (transitions.ts «setsParty») */
  'case.party-facts.set': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, partyId: id, action: code, facts: factCodes }),
  },
  /** the facts of a party's former service, ended by its summons to another hearing (transitions.ts «clearsParty»; lot 5ب) */
  'case.party-facts.cleared': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, partyId: id, action: code, facts: factCodes }),
  },
  'case.envelopes.dispatched': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopes: count, summonses: count }),
  },
  // The deposit in the electronic account (art. 629; lot 5د): its receipt notice, once per envelope, provisional in an
  // account that is not a lawyer's (open question 2); never an account, a name or a code.
  'case.receipt-notice.issued': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, receiptNoticeId: id, provisional: z.boolean(), accounts: count }),
  },
  // The bailiff's certificate printed by the worker and joined to the file (art. 85; lot 6ب).
  'case.certificate.printed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, certificateId: id, documentId: id }),
  },
  // The notice printed by the worker and joined to the file (art. 629).
  'case.receipt-notice.printed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, receiptNoticeId: id, documentId: id }),
  },
  // A document of the court addressed to its party once deposited: its summons and its printed copy (lot 5د).
  'case.document.addressed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, partyId: id }),
  },
  // The service copy of a warning for one of its addressees, printed by the worker (L4D-S2; lot 5د).
  'case.cure-defects.copy-printed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, attestsDocumentId: id, envelopeId: id, partyId: id }),
  },
  // A warning's envelope ready for an account that no longer receives service, sent by the law's channel now (F3-04).
  'case.envelope.redirected': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      envelopeId: id,
      partyId: id,
      from: z.enum(['ELECTRONIC', 'BAILIFF', 'CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']),
      to: z.enum(['ELECTRONIC', 'BAILIFF', 'CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']),
    }),
  },
  // The bailiff designated in a file (art. 87; lot 6أ, decision 140): by the act, or at filing, recorded at «تنفيذ».
  'case.bailiff.designated': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, designationId: id, bailiffUserId: id, source: z.enum(['FILING', 'ACT']), envelopes: count }),
  },
  // Its end: another designation, or its bailiff declined an envelope of the file.
  'case.bailiff.designation-ended': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, designationId: id, reason: z.enum(['REPLACED', 'DECLINED', 'UNAVAILABLE']) }),
  },
  // An envelope given to the bailiff a designation names.
  'case.envelope.assigned': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, designationId: id, bailiffUserId: id }),
  },
  // The bailiff's acts on his envelope (conception, «صندوق الطيات المسندة»): the reason of a decline is a code (س65).
  'envelope.accepted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, envelopeId: id }) },
  'envelope.declined': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, designationId: id.nullable(), reason: z.enum(BAILIFF_DECLINE_REASONS) }),
  },
  'envelope.started': { outcome: 'DONE', details: detailsOf({ caseFileId: id, envelopeId: id }) },
  // The certificate the bailiff wrote and signed (art. 85; lot 6ب): its envelope and outcome, never a name or an
  // identity number; the visa of a territorial collectivity is a code (art. 84).
  'envelope.certificate.recorded': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      envelopeId: id,
      partyId: id,
      purpose: z.enum(SERVICE_ENVELOPE_PURPOSES),
      outcome: z.enum(['SERVED', 'REFUSED', 'FAILED_UNKNOWN', 'FAILED_MOVED']),
      localAuthorityVisa: z.enum(['COUNCIL_PRESIDENT', 'DIRECTOR_GENERAL', 'SERVICES_DIRECTOR', 'REGISTRY_OFFICE']).nullable(),
    }),
  },
  // A certificate of delivery filed, the bailiff's or on paper (art. 85; decision 142): its scan; never the note.
  'case.certificate.filed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, purpose: z.enum(SERVICE_ENVELOPE_PURPOSES), source: z.enum(['BAILIFF', 'PAPER']), documentId: id }),
  },
  // Its effect drawn by the rapporteur (decision 142).
  'case.certificate.assessed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, outcome: z.enum(['SERVED', 'REFUSED', 'FAILED_UNKNOWN', 'FAILED_MOVED']), afterHearing: z.literal(true).exactOptional() }),
  },
  // The tenth day after a refusal: the envelope deemed served (art. 85; lot 6ج).
  'case.service.deemed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id }) },
  // Its failure, recorded once for the envelope (lot 7, F3-37): the class of the failure, never its content.
  'case.service.deemed-failed': { outcome: 'FAILED', details: detailsOf({ caseFileId: id, envelopeId: id, reason: code }) },
  // The address of a party looked up in the national identity card's database (arts. 86 and 610): whether one came, or
  // that there was no card number to look up (a legal person, none, or malformed; review of lot 6ج, R6C-1); never the
  // address nor the card's number.
  'case.address.looked-up': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id, result: z.enum(['FOUND', 'NOT_FOUND', 'NO_CARD']) }) },
  // The minutes of impossible service written (art. 86, third paragraph), then printed by the worker.
  'case.service.minuted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id }) },
  'case.service-minutes.printed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id, documentId: id }) },
  // Service established exhausted (art. 86, fourth paragraph).
  'case.service.exhausted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id }) },
  // The result of the text message telling of a deposit (F3-21): sent, or not.
  'case.deposit.sms.sent': { outcome: 'DONE', details: detailsOf({ caseFileId: id, userId: id }) },
  'case.deposit.sms.failed': { outcome: 'FAILED', details: detailsOf({ caseFileId: id, userId: id }) },
  // Left unsent: the account disabled or without a phone (lot 7, F3-40).
  'case.deposit.sms.skipped': { outcome: 'DONE', details: detailsOf({ caseFileId: id, userId: id, reason: z.enum(['ACCOUNT_DISABLED', 'NO_PHONE']) }) },
  // An envelope released from a bailiff whose account was disabled or whose capacity was withdrawn before he accepted
  // it (F3-25; lot 6ب); one he accepted is kept, and told (open question 98).
  'envelope.released': {
    outcome: 'DONE',
    // SUPERSEDED: «إعادة الاستدعاء» of its party before any bailiff accepted it (lot 4أ, review R4A-1).
    details: detailsOf({ caseFileId: id, envelopeId: id, designationId: id.nullable(), reason: z.enum(['ACCOUNT_DISABLED', 'ROLE_REVOKED', 'SUPERSEDED']) }),
  },
  // A request whose key was already used (L4D-C7): answered with the first result, or refused.
  'case.action.replayed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, action: code }),
  },
  // The summons signed by the clerk, printed by the worker (شطر 5أ).
  'case.summons.printed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, attestsDocumentId: id }),
  },
  /** an envelope still ready, superseded by a new summons of its party (lot 4و): never dispatched */
  // byEnvelopeId: the summons that replaces it; none for the order of a measure that ended (lot 4د, R4D-10).
  'case.envelope.superseded': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, byEnvelopeId: id.exactOptional() }),
  },
  /** «تنفيذ» refused for a summons to a hearing no longer the file's: its rapporteur told, once per hearing (lot 4أ, F3-02) */
  'case.summons.stale-told': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, hearingId: id.nullable(), rapporteurUserId: id }),
  },
  /**
   * a summons on its way (dispatched, its effect not drawn), superseded by a new summons of its party (lot 4أ, F3-47):
   * its status kept, no effect drawn from it
   */
  'case.envelope.superseded-on-its-way': {
    outcome: 'DONE',
    // An expert's summons (lot 4هـ) names no envelope that replaces it: another meeting may be summoned, or none.
    details: detailsOf({ caseFileId: id, envelopeId: id, partyId: id, byEnvelopeId: id.exactOptional() }),
  },
  /**
   * «الأمر بالتبليغ بطريقة أخرى» (art. 83; decision 86; lot 4و): for one party, the channel ordered and its
   * order. The reason is in the order alone.
   */
  'case.service.channel-ordered': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, orderId: id, partyId: id, channel: z.enum(ORDERED_CHANNELS) }),
  },
  /**
   * «إحالة على النيابة العامة» (art. 19, item 4; IR-13, lot 4ز): the referral recorded, its signed order,
   * the referral table it rests on and its ground; never the reason, which is in the order alone
   */
  'case.prosecution.referred': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, referralId: id, documentId: id, ruleVersion: code, ground: z.enum(COURT_REFERRAL_GROUNDS), article: count, item: count }),
  },
  // Phase 4, lot 4ز (arts. 20 and 27): identifiers, counts and codes, never a text.
  'case.prosecution.presented': { outcome: 'DONE', details: detailsOf({ caseFileId: id, presentationId: id, documentId: id, briefs: count, documents: count }) },
  'case.prosecution.received': { outcome: 'DONE', details: detailsOf({ caseFileId: id, presentationId: id }) },
  'case.prosecution.time-requested': { outcome: 'DONE', details: detailsOf({ caseFileId: id, presentationId: id, days: count }) },
  'case.prosecution.time-granted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, presentationId: id, documentId: id, days: count }) },
  'case.prosecution.concluded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, presentationId: id, documentId: id, late: z.boolean() }) },
  /** the briefs not served her conclusions were declared to mention, counted (lot 5أ, F4-22) */
  'case.prosecution.conclusions-withheld': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, briefs: count }) },
  'case.incompetence.confirmed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, pleaId: id, briefId: id, raisedOn: z.iso.date() }) },
  'case.incompetence.raised': { outcome: 'DONE', details: detailsOf({ caseFileId: id, pleaId: id, documentId: id, raisedOn: z.iso.date() }) },
  // Lot 4ح: the orders of the preparation. No kind of document, reason, answer nor name of another than the parties: codes and ids.
  'case.production.requested': { outcome: 'DONE', details: detailsOf({ caseFileId: id, requestId: id, partyId: id, thirdParty: z.boolean() }) },
  'case.production.refused': { outcome: 'DONE', details: detailsOf({ caseFileId: id, requestId: id, documentId: id }) },
  'case.preparation-order.given': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, orderId: id, documentId: id, kind: z.enum(PREPARATION_ORDER_KINDS), partyId: id.nullable(), days: count, documents: count, amountCents: count.nullable() }),
  },
  'case.preparation-order.served-again': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, documentId: id, partyId: id }) },
  'case.preparation-order.superseded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, byOrderId: id }) },
  'case.production.third-party-served': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, servedOn: z.iso.date() }) },
  'case.production.impediment-stated': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, partyId: id }) },
  'case.production.filed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, documentId: id, channel }) },
  'case.original.answered': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, partyId: id, mode: z.enum(ORIGINAL_ANSWER_MODES) }) },
  'case.original.received': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, documents: count }) },
  'case.fee.completed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, paymentId: id, partyId: id, amountCents: count }) },
  'case.fee.completion-failed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, partyId: id, outcome: z.enum(['FAILED', 'CANCELLED']) }) },
  // Lot 4ك. An order in the judge's own words, its office and what became of it, never its text; that a judge saved his private
  // notes, never whose words nor how many; a file downloaded, and the documents it held.
  'case.written-order.given': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, documentId: id, office: z.enum(WRITTEN_ORDER_OFFICES), template: z.enum(WRITTEN_ORDER_TEMPLATES), openToParties: z.boolean() }) },
  'case.written-order.executed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, orderId: id, documentId: id, outcome: z.enum(WRITTEN_ORDER_OUTCOMES), executedOn: z.iso.date() }) },
  'case.judge-notes.saved': { outcome: 'DONE', details: detailsOf({ caseFileId: id, notesId: id }) },
  'case.brief.receipt-printed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, briefId: id, documentId: id }) },
  'case.time-limit.reminded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, timeLimitId: id, lastDay: z.iso.date(), recipients: count }) },
  'case.file.downloaded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documents: count, briefs: count, bytes: count, manifestSha256: hash }) },
  'case.incompetence.judged': { outcome: 'DONE', details: detailsOf({ caseFileId: id, pleaId: id, documentId: id, competent: z.boolean() }) },
  /** the printed copy of a signed order of the file, attesting it (decision 113, item 4; lot 4d) */
  'case.order.printed': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, documentId: id, attestsDocumentId: id }),
  },
  /**
   * «تعيين الجلسة» (arts. 81, 88 and 89; lot 4هـ): the hearing chosen and the file's listing in it; the
   * hearing it left and the listing kept with the move (IR-46), none on a first setting; whether the
   * hearing is earlier than the proposal allows (a warning, decision 55), and whether the proposal was provisional.
   */
  'case.hearing.set': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      hearingId: id,
      listingId: id,
      previousHearingId: id.nullable(),
      movedListingId: id.nullable(),
      earlierThanProposal: z.boolean(),
      proposalUncertain: z.boolean(),
    }),
  },
  /** an automatic transition (transitions.ts AUTOMATIC_TRANSITIONS) the applier ran after the act it follows; no actor */
  'case.transition.automatic': { outcome: 'DONE', details: detailsOf({ caseFileId: id, transition: code, after: code }) },
  /** a new version of a hearing's roll (art. 90, lot 4هـ): its files counted and its sha256, for the file whose act changed it */
  'case.hearing.roll.recorded': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, hearingId: id, rollId: id, version: count, files: count, sha256: hash }),
  },
  /**
   * «تثبيت تشكيلة الهيئة» (arts. 108 to 110; lot 5أ): each version, by identifiers; the reason of a change stays with it.
   * «نمط انعقاد الجلسة» (art. 630).
   */
  'hearing.composition.fixed': {
    outcome: 'DONE',
    details: detailsOf({ hearingId: id, version: count, presidentUserId: id, firstMemberUserId: id.nullable(), secondMemberUserId: id.nullable(), clerkUserId: id }),
  },
  'hearing.mode.decided': { outcome: 'DONE', details: detailsOf({ hearingId: id, mode: z.enum(HEARING_MODES) }) },
  /**
   * The hearing opened and closed by its president, the presences its clerk marked, counted, and its decision on each file (lot 5ب;
   * arts. 88, 90, 91, 100, 104, 106 and 108): codes and identifiers, never a name, a written reason nor a warning.
   */
  'hearing.session.opened': { outcome: 'DONE', details: detailsOf({ hearingId: id, compositionVersion: count }) },
  'hearing.session.raised': { outcome: 'DONE', details: detailsOf({ hearingId: id, decided: count }) },
  'case.hearing.attendance-marked': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, hearingId: id, listingId: id, version: count, present: count, absent: count, prosecution: z.enum(PROSECUTION_ATTENDANCES).nullable() }),
  },
  'case.hearing.adjourned': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, hearingId: id, decisionId: id, toHearingId: id, reason: z.enum(ADJOURNMENT_REASONS), informed: count, summoned: count, earlierThanProposal: z.boolean() }),
  },
  'case.hearing.returned': { outcome: 'DONE', details: detailsOf({ caseFileId: id, hearingId: id, decisionId: id }) },
  /** the parties not warned as arts. 100 and 104 want when several are sued, counted: the president was told of them (س142) */
  'case.hearing.reserved': { outcome: 'DONE', details: detailsOf({ caseFileId: id, hearingId: id, decisionId: id, compositionId: id, toHearingId: id, pronouncementDay: z.iso.date(), unwarned: count }) },
  /** in the hearing, or once reserved, out of any */
  'case.hearing.reopened': { outcome: 'DONE', details: detailsOf({ caseFileId: id, hearingId: id.nullable(), decisionId: id, ground: z.enum(REOPENING_GROUNDS) }) },
  /**
   * The minutes of the file in a hearing (lot 5ج; arts. 91, 112 and 189): a draft written, the clerk's signature, the president's, or
   * the text given back to the clerk; `number` 0 for the minutes, then for each annex. Never what was said, nor what the president remarked.
   */
  'case.minutes.recorded': { outcome: 'DONE', details: detailsOf({ caseFileId: id, listingId: id, minutesId: id, version: count, declarations: count }) },
  'case.minutes.submitted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, listingId: id, minutesId: id, documentId: id, number: count }) },
  'case.minutes.signed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, listingId: id, minutesId: id, documentId: id, number: count }) },
  'case.minutes.returned': { outcome: 'DONE', details: detailsOf({ caseFileId: id, listingId: id, minutesId: id, documentId: id, number: count }) },
  /** «توقيع سجل الجلسة»: position 0 its clerk, 1 its president, on the hash of its content */
  /** its signature refused for the signing secret (review R5C-5), as an act of a file refused */
  'hearing.register.refused': { outcome: 'DENIED', details: detailsOf({ hearingId: id, reason: code }) },
  'hearing.register.signed': { outcome: 'DONE', details: detailsOf({ hearingId: id, registerId: id, position: count, sha256: hash }) },
  /** the open listing of a file named in a hearing before listings existed, restored by the release or the seed (review of lot 4هـ, C-2); no actor */
  'case.hearing.listing.restored': { outcome: 'DONE', details: detailsOf({ caseFileId: id, hearingId: id, listingId: id }) },
  /** the rapporteur opened a file assigned to him, from «ملفات جديدة» (Phase 3, lot 4a): once per assignment */
  'case.file.opened': { outcome: 'DONE', details: detailsOf({ caseFileId: id }) },
  /** the president's delegation to a judge of his court to assign the rapporteur (decision 87) */
  'court.delegation.granted': {
    outcome: 'DONE',
    details: detailsOf({ delegationId: id, courtId: id, deputyUserId: id, startsAt: iso, endsAt: iso }),
  },
  /**
   * decision 134: a court of the judicial map in force created by the release (load-courts), with the
   * hash of its name (no free text enters the log) and the version of the map it comes from
   */
  'court.created': {
    outcome: 'DONE',
    details: detailsOf({
      courtId: id,
      code,
      degree: z.enum(['FIRST_INSTANCE', 'APPEAL']),
      specialty: z.enum(['GENERAL', 'COMMERCIAL', 'ADMINISTRATIVE']),
      appealCourtId: id.nullable(),
      nameSha256: hash,
      mapVersion: code,
      mapSha256: hash,
    }),
  },
  /**
   * decision 134: a court already there under a code of the map takes the map's name, specialty or appeal
   * court, its row kept (the model courts of the demo renamed in place); only what changed is recorded
   */
  'court.updated': {
    outcome: 'DONE',
    details: detailsOf({
      courtId: id,
      code,
      mapVersion: code,
      mapSha256: hash,
      fromNameSha256: hash.exactOptional(),
      toNameSha256: hash.exactOptional(),
      fromSpecialty: z.enum(['GENERAL', 'COMMERCIAL', 'ADMINISTRATIVE']).exactOptional(),
      toSpecialty: z.enum(['GENERAL', 'COMMERCIAL', 'ADMINISTRATIVE']).exactOptional(),
      fromAppealCourtId: id.nullable().exactOptional(),
      toAppealCourtId: id.nullable().exactOptional(),
    }),
  },
  'court.delegation.ended': {
    outcome: 'DONE',
    details: detailsOf({ delegationId: id, courtId: id, deputyUserId: id }),
  },
  'events.chain.verified': {
    outcome: 'DONE',
    details: detailsOf({ headSeq: count, mode: z.enum(['INCREMENTAL', 'FULL']) }),
  },
  'events.chain.broken': {
    outcome: 'FAILED',
    details: detailsOf({ brokenAtSeq: count, reason: code }),
  },
  /** a rule table loaded open-ended receives its end date, nothing else changed (load-rules, review P1-A-18) */
  // Phase 3, lot 7: the confirmation code sent and checked (conception, line 399), the acceptance of electronic
  // service (art. 627), the change of a contact with its receipt, and the space of public-law persons (art. 626):
  // identifiers, channels and counts only; never an address, a phone, a code nor a unit's name.
  'account.contact.code-sent': { outcome: 'DONE', details: detailsOf({ userId: id, purpose: z.enum(['VERIFY', 'CHANGE', 'ORGANIZATION']), channel: z.enum(['EMAIL', 'PHONE']) }) },
  'account.contact.code-refused': { outcome: 'DENIED', details: detailsOf({ userId: id, purpose: z.enum(['VERIFY', 'CHANGE', 'ORGANIZATION']), channel: z.enum(['EMAIL', 'PHONE']), attempts: count }) },
  'account.contact.verified': { outcome: 'DONE', details: detailsOf({ userId: id, channel: z.enum(['EMAIL', 'PHONE']) }) },
  'account.contact.changed': { outcome: 'DONE', details: detailsOf({ userId: id, channel: z.enum(['EMAIL', 'PHONE']), parties: count }) },
  'litigant.e-service.accepted': { outcome: 'DONE', details: detailsOf({ userId: id, parties: count }) },
  // Lot 8 (F3-44): a contact of the organisation recorded, by its identifiers alone, in the transaction of its code.
  'organization.contact.added': { outcome: 'DONE', details: detailsOf({ organizationId: id, contactId: id, channel: z.enum(['EMAIL', 'PHONE']) }) },
  'organization.contact.verified': { outcome: 'DONE', details: detailsOf({ organizationId: id, contactId: id, channel: z.enum(['EMAIL', 'PHONE']) }) },
  'organization.unit.created': { outcome: 'DONE', details: detailsOf({ organizationId: id, unitId: id, kind: z.enum(['LEGAL_SERVICE', 'REGIONAL_DIRECTORATE']) }) },
  'organization.staff.set': { outcome: 'DONE', details: detailsOf({ organizationId: id, roleAssignmentId: id, unitId: id.nullable(), serviceDeputy: z.boolean() }) },
  'organization.case.allocated': { outcome: 'DONE', details: detailsOf({ organizationId: id, caseFileId: id, unitId: id.nullable() }) },
  // Phase 4, lot 4ب (decision 100; س74): the appearance of counsel and the briefs, by identifiers and counts alone;
  // never the text of a power, of a brief or the name of an exhibit (memo row 25), nor the identity number named.
  'case.counsel.appeared': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, partyId: id, representationId: id, partyKey: z.enum(['SUMMONS_CODE', 'ID_NUMBER']), characters: count, textSha256: hash.exactOptional() }),
  },
  /** an appearance refused for what it named: the same answer whatever did not match; the reason is the court's to read */
  'case.counsel.appearance-refused': { outcome: 'DENIED', details: detailsOf({ reason: z.enum(['NO_MATCH', 'ALREADY_COUNSEL', 'OPPOSING_COUNSEL', 'REPRESENTATION_ENDED']) }) },
  // Phase 4, lot 4ي (arts. 77, 78 and 625): what changed and where, never the address nor the name of a firm.
  'case.address.changed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id, noticeId: id, change: z.enum(['PLACE', 'EMAIL', 'ELECTED']), files: count }) },
  'case.address.notice-printed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, noticeId: id, documentId: id }) },
  'office.assistant.delegated': { outcome: 'DONE', details: detailsOf({ organizationId: id, delegationId: id, assistantUserId: id }) },
  'office.delegation.ended': { outcome: 'DONE', details: detailsOf({ organizationId: id, delegationId: id, lawyerUserId: id, assistantUserId: id, reason: z.enum(['LAWYER', 'FIRM_MANAGER', 'CAPACITY_LOST', 'FIRM_CHANGED']) }) },
  'admin.lawyer.firm-set': { outcome: 'DONE', details: detailsOf({ userId: id, roleAssignmentId: id, organizationId: id.nullable(), manager: z.boolean(), requestReferenceHash: hash }) },
  'case.counsel.ended': { outcome: 'DONE', details: detailsOf({ caseFileId: id, partyId: id, representationId: id }) },
  /** preparedForUserId: the lawyer an assistant prepares it for (lot 4ي) */
  'brief.draft.created': { outcome: 'DONE', details: detailsOf({ caseFileId: id, draftId: id, channel, preparedForUserId: id.exactOptional() }) },
  'brief.draft.updated': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, draftId: id, part: z.enum(['TEXT', 'MAIN', 'CLAIMS', 'EXHIBIT_ADDED', 'EXHIBIT_REMOVED']), paragraphs: count, sha256: hash.exactOptional() }),
  },
  'case.brief.filed': {
    outcome: 'DONE',
    // textSha256: the hash of the canonical JSON of its numbered paragraphs (F4-07), when it has a text.
    details: detailsOf({ caseFileId: id, briefId: id, partyId: id, channel, paragraphs: count, documents: count, textSha256: hash.exactOptional(), afterReady: z.boolean().exactOptional() }),
  },
  // Phase 4, lot 4ج (decision 103; arts. 6, 103, 104 and 106): identifiers, counts and hashes, never a text or a reason.
  /** the claims of a brief, and the fee paid with its filing (lot 4ط): by identifiers, counts, sums and the hash of what is claimed, never its text */
  'case.claims.filed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, briefId: id, partyId: id, claims: count, feeCents: count, claimsSha256: hash }) },
  'case.claims.fee-paid': { outcome: 'DONE', details: detailsOf({ caseFileId: id, briefId: id, paymentId: id, partyId: id, amountCents: count }) },
  'case.claims.fee-failed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, draftId: id, partyId: id, outcome: z.enum(['FAILED', 'CANCELLED']) }) },
  /** a brief served opens to the whole file, its documents with it (art. 102; lot 4ج) */
  'case.document.opened': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, briefId: id }) },
  'case.brief.served': { outcome: 'DONE', details: detailsOf({ caseFileId: id, briefId: id, documentId: id, parties: count, electronic: count }) },
  'case.reply-deadline.granted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, parties: count, days: count }) },
  'case.declared-ready': { outcome: 'DONE', details: detailsOf({ caseFileId: id, documentId: id, hearingId: id, unservedBriefs: count, envelopes: count }) },
  /** the month counter of art. 104 ran out: told once to the rapporteur and the president (س105) */
  'case.month-counter.lapsed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, timeLimitId: id }) },
  // Phase 4, lot 4د (arts. 105, 116 to 119 and 123; decision 147): identifiers, counts and sums, never the points of a
  // mission, the operative part of a preliminary judgment, a legal-aid reference or a reason.
  'case.investigation.ordered': {
    outcome: 'DONE',
    details: detailsOf({
      caseFileId: id,
      investigationId: id,
      documentId: id,
      kind: z.enum(['EXPERTISE', 'SITE_VISIT', 'INQUIRY', 'HANDWRITING']),
      source: z.enum(['ORDER', 'PRELIMINARY_JUDGMENT']),
      points: count,
      /** the days fixed for the deposit (art. 119; IR-22); null when nobody owes a sum, or the table in force left none to fix */
      depositDays: count.nullable().exactOptional(),
      legalAid: z.boolean(),
      envelopes: count,
    }),
  },
  'case.investigation.deposited': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, paymentId: id, partyId: id, amountCents: count }) },
  /** a payment of the sum that failed or was cancelled at the simulated gateway: nothing is recorded as deposited */
  'case.investigation.deposit-failed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, partyId: id, outcome: z.enum(['FAILED', 'CANCELLED']) }) },
  'case.investigation.other-party-authorized': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, partyId: id.exactOptional() }) },
  'case.investigation.abandoned': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  'case.investigation.withdrawn': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  /** a measure recorded held with its minutes (the document): «تم تحقيق الدعوى» */
  'case.investigation.held': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  // Phase 4, lot 4هـ (arts. 119, 124 to 127, 625 and 631): identifiers, counts, days and hashes, never a reason, a place, a
  // sum asked for, nor a paragraph of a report.
  'case.expert.accepted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  'case.expert.declined': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id }) },
  'case.expert.mission-transmitted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, documents: count, briefs: count, days: count }) },
  'case.expert.short-notice-authorized': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  'case.expert.fee-raise-requested': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id }) },
  'case.expert.parties-summoned': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, sessionId: id, documentId: id, envelopes: count, shortNotice: z.boolean() }) },
  'case.expert.minutes-filed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, sessionId: id, documentId: id, recordDocumentId: id }) },
  'case.expert.report-deposited': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, investigationId: id, reportId: id, documentId: id, paragraphs: count, annexes: count, late: z.boolean(), textSha256: hash.exactOptional() }),
  },
  // Phase 4, lot 4و (arts. 86, 119, 120, 123 to 128 and 195 to 197): identifiers, counts, days, codes and the sums ordered and
  // paid, never a ground, a statement, a reason, the operative part of a ruling or a sum asked for.
  'case.expert.challenged': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, challengeId: id, partyId: id, documentId: id }) },
  'case.expert.challenge-ruled': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, challengeId: id, documentId: id, upheld: z.boolean() }) },
  'case.expert.recused': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id }) },
  'case.expert.replaced': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, replacedId: id, documentId: id, ground: z.enum(['DECLINED', 'CHALLENGED', 'LATE', 'IMPEDED']), envelopes: count }) },
  'case.expert.extension-requested': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, days: count }) },
  'case.expert.deadline-extended': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, days: count }) },
  'case.expert.extension-refused': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id }) },
  'case.expert.report-returned': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, reportId: id, documentId: id, days: count }) },
  'case.expert.report-supplemented': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, investigationId: id, reportId: id, documentId: id, paragraphs: count, annexes: count, late: z.boolean(), textSha256: hash.exactOptional() }),
  },
  'case.investigation.served-again': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, partyId: id }) },
  'case.expert.service-exhausted': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, partyId: id }) },
  'case.expert.fee-raise-decided': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, documentId: id, granted: z.boolean() }) },
  'case.expert.fee-statement-filed': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id }) },
  'case.expert.fees-ordered': { outcome: 'DONE', details: detailsOf({ caseFileId: id, investigationId: id, feeOrderId: id, documentId: id, amountCents: count, outstandingCents: count, envelopes: count }) },
  'case.expert.fees-objected': { outcome: 'DONE', details: detailsOf({ caseFileId: id, feeOrderId: id, objectionId: id, documentId: id, partyId: id.exactOptional() }) },
  'case.expert.fee-objection-ruled': { outcome: 'DONE', details: detailsOf({ caseFileId: id, feeOrderId: id, documentId: id, objections: count, amountCents: count, outstandingCents: count }) },
  'case.expert.payment-authorized': { outcome: 'DONE', details: detailsOf({ caseFileId: id, feeOrderId: id, documentId: id }) },
  'case.expert.fees-paid': { outcome: 'DONE', details: detailsOf({ caseFileId: id, feeOrderId: id, treasuryEntryId: id, amountCents: count, outstandingCents: count }) },
  'expert.report-draft.created': { outcome: 'DONE', details: detailsOf({ caseFileId: id, draftId: id }) },
  'expert.report-draft.updated': {
    outcome: 'DONE',
    details: detailsOf({ caseFileId: id, draftId: id, part: z.enum(['TEXT', 'MAIN', 'ANNEX_ADDED', 'ANNEX_REMOVED']), paragraphs: count, sha256: hash.exactOptional() }),
  },
  'rules.closed': {
    outcome: 'DONE',
    details: detailsOf({ kind: code, version: code, validTo: z.iso.date(), previousSha256: hash, contentSha256: hash }),
  },
  'system.boot': {
    outcome: 'DONE',
    details: detailsOf({ mode: z.enum(['demo', 'production']), simulatedComponents: count, process: z.enum(['web', 'worker']) }),
  },
} as const satisfies Record<string, { outcome: EventOutcome; details: z.ZodType }>;

export type EventAction = keyof typeof EVENT_TYPES;
export type EventDetails<A extends EventAction> = z.infer<(typeof EVENT_TYPES)[A]['details']>;

export function isEventAction(value: unknown): value is EventAction {
  return typeof value === 'string' && Object.hasOwn(EVENT_TYPES, value);
}

export class EventValidationError extends Error {
  constructor(readonly action: string, readonly issues: readonly string[]) {
    super(`invalid details for event ${action}: ${issues.join('; ')}`);
    this.name = 'EventValidationError';
  }
}

/** Validates the details of an event against its schema; unknown keys are refused. */
export function validateEventDetails<A extends EventAction>(action: A, details: unknown): EventDetails<A> {
  if (!isEventAction(action)) throw new EventValidationError(String(action), ['unknown event action']);
  const result = EVENT_TYPES[action].details.safeParse(details);
  if (!result.success) {
    throw new EventValidationError(
      action,
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.code}`),
    );
  }
  return result.data as EventDetails<A>;
}

export function eventOutcome(action: EventAction): EventOutcome {
  return EVENT_TYPES[action].outcome;
}
