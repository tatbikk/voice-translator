import 'server-only';
import { randomUUID } from 'node:crypto';
import { SECURITY_POLICY, filingReady, type Resource, type UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import { asJson } from '../json';
import { enqueue } from '../jobs/queue';
import { ruleSetId } from '../rules/store';
import { checksOf, draftFee, feeDigest, intentVersion, loadDraft, parseCard, standingSignature, type DraftWithParts } from '../filings/drafts';
import { prepareRegistration, registerInTransaction, registrationBlocker, verifiedSignature, type Blocker, type Prepared, type Registered } from '../filings/registration';
import type { FilingSignature } from '@/generated/prisma/client';
import { paymentGateway, type GatewayOutcome } from './gateway';

// Payments of the filing path (prompt, «الأداء»): the platform computes the
// amount from the claims, opens a payment on the gateway, and records its
// outcome once. A successful payment produces the payment, its operation
// reference, the treasury entry («قيد في محاسبة الصندوق») and the receipt. A
// failure or a cancellation is recorded and changes nothing else. Opening carries
// the basis of «filing.draft.pay», the outcome that of «payment.simulate»
// (independent review IR-12, decision 74).
//
// On the electronic channel (decision 120) «أداء الرسوم القضائية» opens only for
// a draft the lawyer signed, whose signature still stands; and the payment that
// succeeds registers the file in the transaction that records it, with the circle
// built from that signature: no second step. Everything registration would refuse
// is checked under the draft's lock before the gateway is asked anything, so that
// no money is recorded for a draft that cannot be registered. This is sound with
// the simulated gateway, which answers inside the transaction; a real gateway
// records the money first and registers in a later transaction
// (docs/production-readiness.md).

type OpenRefusal = 'DRAFT_INCOMPLETE' | 'NO_RULE_IN_FORCE' | 'DRAFT_NOT_SIGNED';
export type OpenResult = { readonly ok: true; readonly intentId: string; readonly amountCents: number } | { readonly ok: false; readonly status: number; readonly code: OpenRefusal };

/** Opens a payment for the draft's fee, once nothing blocks the filing and, on the electronic channel, once it is signed (memo rows 3, 4 and 30). */
export async function openPayment(draft: DraftWithParts, subject: UserSubject, actor: EventActor): Promise<OpenResult> {
  const now = clock.now();
  const refuse = async (code: OpenRefusal): Promise<OpenResult> => {
    await appendStandaloneEvent({ action: 'filing.refused', details: { draftId: draft.id, reason: code }, actor });
    return { ok: false, status: 409, code };
  };
  // The core asked for a standing signature; it can be voided between the two (memo row 30).
  if (draft.channel === 'ELECTRONIC' && !standingSignature(draft)) return refuse('DRAFT_NOT_SIGNED');
  const checks = await checksOf(draft, now);
  if (!filingReady(checks)) return refuse('DRAFT_INCOMPLETE');
  const card = parseCard(draft.card);
  const fee = await draftFee(card, draft.courtId, now).catch(() => null);
  if (!fee) return refuse('NO_RULE_IN_FORCE');
  const feeRuleSetId = await ruleSetId('FEES', fee.version);
  const id = randomUUID();
  const opened = await eventTransaction(async (tx) => {
    // Under the draft's lock, as every edit that voids a signature: the signature still stands.
    await tx.$queryRaw`SELECT id FROM "FilingDraft" WHERE id = ${draft.id}::uuid FOR UPDATE`;
    if (draft.channel === 'ELECTRONIC') {
      const fresh = await loadDraft(draft.id, tx);
      if (!fresh || !standingSignature(fresh)) return false;
    }
    // An earlier pending payment of the draft lapses: one page at a time; each lapse is recorded (findings IR-29).
    const replaced = await tx.paymentIntent.findMany({ where: { draftId: draft.id, status: 'PENDING' }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    for (const old of replaced) {
      const changed = await tx.paymentIntent.updateMany({ where: { id: old.id, status: 'PENDING' }, data: { status: 'EXPIRED', completedAt: now } });
      if (changed.count === 1) await appendEvent(tx, { action: 'payment.expired', details: { intentId: old.id, reason: 'REPLACED' }, actor, legalBasis: basisOf('filing.draft.pay', now) });
    }
    await tx.paymentIntent.create({
      data: {
        id,
        draftId: draft.id,
        purpose: 'COURT_FEE',
        amountCents: BigInt(fee.assessment.totalCents),
        inputsDigest: fee.digest,
        breakdown: asJson({ version: fee.version, ...fee.assessment }),
        ruleSetId: feeRuleSetId,
        method: draft.channel === 'PAPER' ? 'COUNTER' : 'ONLINE',
        createdByUserId: subject.userId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + SECURITY_POLICY.paymentIntent.ttlMs),
      },
    });
    await appendEvent(tx, {
      action: 'payment.intent.opened',
      details: { intentId: id, draftId: draft.id, amountCents: fee.assessment.totalCents, method: draft.channel === 'PAPER' ? 'COUNTER' : 'ONLINE', ruleVersion: fee.version },
      actor,
      legalBasis: basisOf('filing.draft.pay', now),
    });
    return true;
  });
  if (!opened) return refuse('DRAFT_NOT_SIGNED');
  return { ok: true, intentId: id, amountCents: fee.assessment.totalCents };
}

export interface IntentRow {
  readonly id: string;
  readonly draftId: string;
  readonly createdByUserId: string;
  /** the role assignment that owns the intent's draft (decision 120; memo row 36) */
  readonly draft: { readonly ownerRoleAssignmentId: string };
  readonly status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  readonly expiresAt: Date;
  readonly amountCents: bigint;
  readonly method: 'ONLINE' | 'COUNTER';
}

export async function loadIntent(intentId: string): Promise<IntentRow | null> {
  return getDb().paymentIntent.findUnique({
    where: { id: intentId },
    select: { id: true, draftId: true, createdByUserId: true, status: true, expiresAt: true, amountCents: true, method: true, draft: { select: { ownerRoleAssignmentId: true } } },
  });
}

const effectiveStatus = (intent: Pick<IntentRow, 'status' | 'expiresAt'>, now: Date) =>
  intent.status === 'PENDING' && intent.expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : intent.status;

/** The resource the core decides the gateway page on. */
export async function intentResource(intentId: string): Promise<Resource | null> {
  const intent = await loadIntent(intentId);
  if (!intent) return null;
  return { kind: 'payment-intent', ownerUserId: intent.createdByUserId, ownerRoleAssignmentId: intent.draft.ownerRoleAssignmentId, status: effectiveStatus(intent, clock.now()) };
}

export type SettleOutcome =
  | {
      readonly ok: true;
      readonly status: GatewayOutcome;
      readonly paymentId: string;
      readonly operationRef: string;
      readonly paidAt: Date;
      readonly amountCents: number;
      /** the file the successful payment of a signed electronic draft registered (decision 120) */
      readonly registered: Registered | null;
    }
  | { readonly ok: false; readonly code: 'PAYMENT_ALREADY_COMPLETED' | 'PAYMENT_LAPSED' };

type LapseReason = 'DRAFT_FILED' | 'ALREADY_PAID' | 'DRAFT_CHANGED' | 'NO_DEPOSITOR' | 'DRAFT_BLOCKED' | 'UNSIGNED';

/** The reason a payment lapses for, when registration could not follow it. */
const LAPSE_OF_BLOCKER: Readonly<Record<Blocker, LapseReason>> = {
  ALREADY_FILED: 'DRAFT_FILED',
  UNSIGNED: 'UNSIGNED',
  DRAFT_CHANGED: 'DRAFT_CHANGED',
  DOCUMENT_CHANGED: 'DRAFT_CHANGED',
  DRAFT_INCOMPLETE: 'DRAFT_BLOCKED',
};

/**
 * What the registration of an electronic draft rests on, read before the settlement's transaction:
 * its signature, verified with its provider (memo row 33), and the reads of the registration (the
 * copy's bytes, the rule tables). What fails here lapses the payment, under the lock, before the gateway.
 */
type Readiness = { readonly ok: true; readonly prepared: Prepared; readonly signature: FilingSignature } | { readonly ok: false; readonly reason: LapseReason };

async function registrationReadiness(intentId: string, now: Date): Promise<Readiness | null> {
  const owner = await getDb().paymentIntent.findUnique({ where: { id: intentId }, select: { draftId: true } });
  const draft = owner ? await loadDraft(owner.draftId) : null;
  if (draft?.channel !== 'ELECTRONIC' || draft.status !== 'DRAFT') return null;
  const signature = await verifiedSignature(draft);
  if (!signature) return { ok: false, reason: 'UNSIGNED' };
  const preparation = await prepareRegistration(draft, now);
  // The copy's bytes no longer have the hash signed: the signature no longer holds for them.
  if (!preparation.ok) return { ok: false, reason: preparation.code === 'DOCUMENT_CHANGED' ? 'UNSIGNED' : 'DRAFT_BLOCKED' };
  return { ok: true, prepared: preparation.prepared, signature };
}

/** Records the outcome the payer chose on «أداء (محاكاة)»: once, under the intent's lock (memo row 5). */
export async function settlePayment(intentId: string, subject: UserSubject, chosen: GatewayOutcome, actor: EventActor): Promise<SettleOutcome> {
  const readiness = await registrationReadiness(intentId, clock.now());
  const outcome = await eventTransaction(async (tx) => {
    // The draft first, then the intent: the order of every transaction that holds both.
    const owner = await tx.paymentIntent.findUnique({ where: { id: intentId }, select: { draftId: true } });
    if (!owner) return null;
    await tx.$queryRaw`SELECT id FROM "FilingDraft" WHERE id = ${owner.draftId}::uuid FOR UPDATE`;
    const locked = await tx.$queryRaw<{ status: string; expiresAt: Date }[]>`
      SELECT status::text AS status, "expiresAt" FROM "PaymentIntent" WHERE id = ${intentId}::uuid FOR UPDATE`;
    const row = locked[0];
    const now = clock.now();
    const legalBasis = basisOf('payment.simulate', now);
    if (!row) return null;
    // Lapsed already (its time, its claims, its court, its depositor or its signature changed): said so, not «already recorded».
    if (row.status === 'EXPIRED') return 'LAPSED' as const;
    if (row.status !== 'PENDING') return null;
    if (row.expiresAt.getTime() <= now.getTime()) {
      await tx.paymentIntent.update({ where: { id: intentId }, data: { status: 'EXPIRED', completedAt: now } });
      await appendEvent(tx, { action: 'payment.expired', details: { intentId, reason: 'TIME_RUN_OUT' }, actor, legalBasis });
      return 'LAPSED' as const;
    }
    const intent = await tx.paymentIntent.findUniqueOrThrow({ where: { id: intentId }, select: { draftId: true, amountCents: true, method: true, breakdown: true, inputsDigest: true, ruleSetId: true } });
    // Read under the draft's lock: its claims and court cannot change while the payment is recorded.
    const draft = await tx.filingDraft.findUniqueOrThrow({ where: { id: intent.draftId }, select: { id: true, channel: true, courtId: true, card: true, status: true, paperDepositor: true } });
    // A draft is paid once (review P2-S-10): not again once paid or filed, whatever intent is presented.
    const paidBefore = await tx.paymentIntent.count({ where: { draftId: intent.draftId, status: 'SUCCEEDED', id: { not: intentId } } });
    // The claims or the court changed since the payment was opened: it covers nothing any more,
    // and is not recorded as paid (audit G025).
    const stale = intent.inputsDigest !== feeDigest(parseCard(draft.card), draft.courtId, intentVersion(intent));
    // At the counter the receipt names the depositor (art. 628): no payment is recorded without one (fix review L4).
    const nobodyPays = intent.method === 'COUNTER' && !(typeof (draft.paperDepositor as { name?: unknown } | null)?.name === 'string' && (draft.paperDepositor as { name: string }).name.trim() !== '');
    const fresh = draft.status === 'DRAFT' ? await loadDraft(intent.draftId, tx) : null;
    // What registration would refuse, read again under the draft's lock before the gateway is asked
    // anything (decision 120): the signature standing, unchanged, by a lawyer still in office (UNSIGNED),
    // then what blocks the filing and what changed (decisions 66 and 67; findings «IR-02 (الأداء بعد
    // المنع)», V-23). On paper, what blocks the filing that did not when the payment was opened.
    let blocker: LapseReason | null = null;
    if (fresh && draft.channel === 'ELECTRONIC') {
      if (!readiness) blocker = 'UNSIGNED';
      else if (!readiness.ok) blocker = readiness.reason;
      else {
        const found = await registrationBlocker(tx, fresh, readiness.prepared, now, readiness.signature);
        blocker = found ? LAPSE_OF_BLOCKER[found] : null;
      }
    } else if (fresh && !filingReady(await checksOf(fresh, now))) blocker = 'DRAFT_BLOCKED';
    const reason: LapseReason | null =
      draft.status !== 'DRAFT' ? 'DRAFT_FILED' : paidBefore > 0 ? 'ALREADY_PAID' : stale ? 'DRAFT_CHANGED' : nobodyPays ? 'NO_DEPOSITOR' : blocker;
    if (reason !== null) {
      // The intent lapses: nothing is asked of the gateway, nothing is recorded as paid.
      await tx.paymentIntent.update({ where: { id: intentId }, data: { status: 'EXPIRED', completedAt: now } });
      await appendEvent(tx, { action: 'payment.expired', details: { intentId, reason }, actor, legalBasis });
      return 'LAPSED' as const;
    }
    const result = await paymentGateway().settle({ intentId, amountCents: intent.amountCents, chosen, at: now });
    const paymentId = randomUUID();
    await tx.payment.create({
      data: {
        id: paymentId,
        caseFileId: null,
        courtId: draft.courtId,
        draftId: intent.draftId,
        intentId,
        method: intent.method,
        purpose: 'COURT_FEE',
        amountCents: intent.amountCents,
        payerUserId: subject.userId,
        status: result.status,
        operationRef: result.operationRef,
        paidAt: now,
      },
    });
    await tx.paymentIntent.update({ where: { id: intentId }, data: { status: result.status, completedAt: now } });
    let registered: Registered | null = null;
    if (result.status === 'SUCCEEDED') {
      // «قيد في محاسبة الصندوق», and the fee as it was paid.
      await tx.treasuryEntry.create({
        data: { courtId: draft.courtId, draftId: intent.draftId, paymentId, direction: 'IN', amountCents: intent.amountCents, purpose: 'COURT_FEE', at: now },
      });
      const breakdown = intent.breakdown as { totalCents?: number };
      await tx.feeAssessment.create({
        data: {
          draftId: intent.draftId,
          filing: 'APPLICATION',
          ruleSetId: intent.ruleSetId,
          totalCents: BigInt(breakdown.totalCents ?? Number(intent.amountCents)),
          breakdown: intent.breakdown ?? {},
          inputsDigest: intent.inputsDigest,
          assessedAt: now,
        },
      });
      await appendEvent(tx, { action: 'payment.succeeded', details: { intentId, paymentId, amountCents: Number(intent.amountCents), operationRef: result.operationRef }, actor, legalBasis });
      // The signed electronic draft is registered now, in this transaction: no second step (decision 120).
      // The payer acts; the registration's events carry the basis of «التوقيع والإيداع» (decision 74).
      if (fresh && draft.channel === 'ELECTRONIC' && readiness?.ok) {
        registered = await registerInTransaction(tx, {
          fresh,
          prepared: readiness.prepared,
          payment: { id: paymentId, inputsDigest: intent.inputsDigest },
          signature: readiness.signature,
          actor,
          now,
        });
      }
      // The receipt is printed after the registration: it joins the file (P2-A-11).
      await enqueue(tx, 'payment.receipt', { paymentId, legalBasis });
    } else {
      await appendEvent(tx, { action: result.status === 'FAILED' ? 'payment.failed' : 'payment.cancelled', details: { intentId, paymentId }, actor, legalBasis });
    }
    return { status: result.status, paymentId, operationRef: result.operationRef, paidAt: now, amountCents: Number(intent.amountCents), registered };
  });
  // An outcome already recorded, or an intent that lapsed (its time, its claims, its signature or its draft): each with its own answer (fix review L6).
  if (!outcome || outcome === 'LAPSED') {
    const code = outcome === 'LAPSED' ? 'PAYMENT_LAPSED' : 'PAYMENT_ALREADY_COMPLETED';
    // Named by its draft and its payment (independent review IR-30); a payment unknown names neither.
    const owner = await getDb().paymentIntent.findUnique({ where: { id: intentId }, select: { draftId: true } });
    await appendStandaloneEvent({ action: 'filing.refused', details: { draftId: owner?.draftId ?? null, ...(owner ? { intentId } : {}), reason: code }, actor });
    return { ok: false, code };
  }
  return { ok: true, ...outcome };
}
