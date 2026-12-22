import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { moroccoDay, startOfMoroccoDay, type DeadlineCode } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { serveToParties, type ServedEnvelope } from '../briefs/serve';
import type { LimitStatement, LimitStatements } from '../cases/effects';
import { feesSettled, FEES_DESERVED } from '../cases/snapshot';
import { fileSignedOrder, fileSignedRecord, fileSignedRequest } from '../cases/summons';
import { appendEvent } from '../events/append';
import { none, orderOf, refuse, secret, signed, text, type ActInput, type Outcome } from './acts';

// The expert's fees (Phase 4, lot 4و; arts. 119, 120 and 195 to 197; س109, س111), and the sum recorded by the cashier.
//
// The rapporteur fixes the fees of a report that stands, within the sum of the order or the raise he granted (art. 119), and
// states what the court holds does not cover (art. 196). The order is served on every party and on the expert, each with ten
// days to object before the president (art. 197). Then the rapporteur gives his leave, and the cashier pays, once, from what
// was deposited for the measure and those it replaced: checked here under the measure's lock, and by the database (trigger
// TreasuryEntry_expert_fees). No sum moves by any act of the expert or of a party.

type Tx = Prisma.TransactionClient;

const cents = z.number().int().min(1).max(10_000_000_000);

export const FeeRaiseDecisionBody = z.strictObject({ investigationId: z.uuid(), grantedCents: cents.nullable(), reason: text(2000), secret });
export type FeeRaiseDecision = Omit<z.infer<typeof FeeRaiseDecisionBody>, 'secret'>;
export const FeeStatementBody = z.strictObject({ amountCents: cents, detail: text(4000), secret });
export type FeeStatement = Omit<z.infer<typeof FeeStatementBody>, 'secret'>;
export const FixFeesBody = z.strictObject({ investigationId: z.uuid(), amountCents: cents, reason: text(2000), secret });
export type FixFees = Omit<z.infer<typeof FixFeesBody>, 'secret'>;
export const ObjectFeesBody = z.strictObject({ feeOrderId: z.uuid(), partyId: z.uuid(), reason: text(4000), secret });
export const ObjectOwnFeesBody = z.strictObject({ feeOrderId: z.uuid(), reason: text(4000), secret });
export interface FeeObjection {
  readonly feeOrderId: string;
  readonly partyId?: string;
  readonly reason: string;
}
export const RuleObjectionBody = z.strictObject({ feeOrderId: z.uuid(), amountCents: cents, reason: text(4000), secret });
export type RuleObjection = Omit<z.infer<typeof RuleObjectionBody>, 'secret'>;
export const FeeOrderBody = z.strictObject({ feeOrderId: z.uuid(), secret });
export const RecordDepositBody = z.strictObject({
  partyId: z.uuid(),
  receiptReference: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/),
  paidOn: z.iso.date(),
  secret,
});
export type RecordDeposit = Omit<z.infer<typeof RecordDepositBody>, 'secret'>;

/** What the court holds for a measure, in cents: deposited for it and those of its chain, less what was paid out of it. */
export async function heldFor(tx: Pick<Tx, 'investigation' | 'treasuryEntry'>, investigationId: string): Promise<bigint> {
  const { rootId } = await tx.investigation.findUniqueOrThrow({ where: { id: investigationId }, select: { rootId: true } });
  const root = rootId ?? investigationId;
  const chain = { OR: [{ id: root }, { rootId: root }] };
  const deposits = await tx.investigation.findMany({ where: { ...chain, depositPayment: { is: { status: 'SUCCEEDED' } } }, select: { depositPayment: { select: { amountCents: true } } } });
  const paid = await tx.treasuryEntry.aggregate({ where: { direction: 'OUT', investigation: { is: chain } }, _sum: { amountCents: true } });
  return deposits.reduce((sum, d) => sum + (d.depositPayment?.amountCents ?? 0n), 0n) - (paid._sum.amountCents ?? 0n);
}

/** The most the fees may be: the sum of the order, or the raise granted (art. 119); null when the order fixed none (legal aid). */
const capOf = (m: { readonly depositAmountCents: bigint | null; readonly feeRaiseGrantedCents: bigint | null }): bigint | null => m.feeRaiseGrantedCents ?? m.depositAmountCents;
const uncovered = (amount: bigint, held: bigint) => (amount > held ? amount - held : 0n);

const measureSelect = {
  id: true,
  latest: true,
  caseFileId: true,
  kind: true,
  expertUserId: true,
  depositAmountCents: true,
  feeRaiseCents: true,
  feeRaiseRequestedAt: true,
  feeRaiseDecidedAt: true,
  feeRaiseGrantedCents: true,
  feeStatementAt: true,
  reportDepositedAt: true,
  challengeUpheldAt: true,
  recusedAt: true,
  replacedAt: true,
  abandonedAt: true,
  withdrawnAt: true,
  challenges: { where: { ruledAt: null }, select: { id: true } },
  returns: { where: { supplementedAt: null }, select: { id: true } },
  feeOrder: { select: { id: true } },
  expertRollEntry: { select: { fullName: true } },
} as const satisfies Prisma.InvestigationSelect;
type Measure = Prisma.InvestigationGetPayload<{ select: typeof measureSelect }>;

/** A measure of this very file, locked: any of them, its fees outlive the one that followed it. */
async function measureOf(tx: Tx, caseFileId: string, investigationId: string): Promise<Measure | null> {
  await tx.$queryRaw`SELECT id FROM "Investigation" WHERE id = ${investigationId}::uuid FOR UPDATE`;
  const measure = await tx.investigation.findUnique({ where: { id: investigationId }, select: measureSelect });
  return measure?.caseFileId === caseFileId ? measure : null;
}
const ended = (m: Measure) => m.challengeUpheldAt !== null || m.recusedAt !== null || m.replacedAt !== null || m.abandonedAt !== null || m.withdrawnAt !== null;
/** A report that stands, returned to nobody, its expert challenged by nobody, its fees not fixed (the fact FEES_TO_FIX). */
const toFix = (m: Measure) => m.reportDepositedAt !== null && !ended(m) && m.challenges.length === 0 && m.returns.length === 0 && m.feeOrder === null;

/** «البت في طلب رفع الأتعاب» (case.expert.decide-fee-raise; art. 119, last paragraph). */
export async function decideFeeRaise(tx: Tx, input: ActInput & { readonly value: FeeRaiseDecision }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const measure = await measureOf(tx, caseFileId, value.investigationId);
  if (!measure) return refuse('MEASURE');
  if (measure.feeRaiseRequestedAt === null || measure.feeRaiseCents === null || measure.feeRaiseDecidedAt !== null || ended(measure) || measure.feeOrder !== null || !measure.expertUserId) return none;
  const granted = value.grantedCents === null ? null : BigInt(value.grantedCents);
  if (granted !== null && (granted > measure.feeRaiseCents || granted <= (measure.depositAmountCents ?? 0n))) return refuse('NOT_WITHIN_THE_REQUEST');
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'EXPERT_FEE_RAISE_DECISION', caseFileId, investigationId: measure.id, expertName: measure.expertRollEntry?.fullName ?? '', grantedCents: value.grantedCents, reason: value.reason, ...signed(input) },
    'CASE',
  );
  await tx.investigation.update({ where: { id: measure.id }, data: { feeRaiseDecidedAt: now, feeRaiseGrantedCents: granted, feeRaiseDecisionId: documentId } });
  await appendEvent(tx, { action: 'case.expert.fee-raise-decided', details: { caseFileId, investigationId: measure.id, documentId, granted: granted !== null }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId }, filingExpertUserId: measure.expertUserId };
}

/** «بيان الأتعاب» (case.expert.fee-statement): of his report that waits for its fees; a claim, never a payment (art. 120). */
export async function fileFeeStatement(tx: Tx, input: ActInput & { readonly value: FeeStatement }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const candidates = await tx.investigation.findMany({ where: { caseFileId, expertUserId: subject.userId, reportDepositedAt: { not: null }, feeStatementAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  for (const { id } of candidates) {
    const measure = await measureOf(tx, caseFileId, id);
    if (!measure || !toFix(measure)) continue;
    const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_FEE_STATEMENT', caseFileId, investigationId: id, amountCents: value.amountCents, detail: value.detail, ...signed(input) });
    await tx.investigation.update({ where: { id }, data: { feeStatementAt: now, feeStatementCents: BigInt(value.amountCents), feeStatementText: value.detail, feeStatementDocumentId: documentId } });
    await appendEvent(tx, { action: 'case.expert.fee-statement-filed', details: { caseFileId, investigationId: id }, caseFileId, actor, legalBasis });
    return { ok: true, value: { documentId } };
  }
  return none;
}

/** «أمر تقدير الأتعاب» (case.expert.fix-fees; arts. 195 and 196). */
export async function fixFees(tx: Tx, input: ActInput & { readonly value: FixFees }): Promise<Outcome<{ feeOrderId: string; documentId: string; outstandingCents: number; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  const measure = await measureOf(tx, caseFileId, value.investigationId);
  if (!measure) return refuse('MEASURE');
  if (!toFix(measure) || !measure.expertUserId) return none;
  // Nor while the expert of the latest measure may still be challenged (art. 126; review R4F-2): no other can be.
  if (measure.latest && snapshot.facts.includes('CHALLENGE_WINDOW_OPEN')) return refuse('CHALLENGE_WINDOW', 409, 'ACTION_NO_LONGER_AVAILABLE');
  // The raise he asked for is decided first (art. 119).
  if (measure.feeRaiseRequestedAt !== null && measure.feeRaiseDecidedAt === null) return refuse('FEE_RAISE_TO_DECIDE', 409, 'FEE_RAISE_TO_DECIDE');
  const amount = BigInt(value.amountCents);
  const cap = capOf(measure);
  if (cap !== null && amount > cap) return refuse('ABOVE_THE_SUM', 422, 'FEES_ABOVE_SUM');
  const outstanding = uncovered(amount, await heldFor(tx, measure.id));
  const feeOrderId = randomUUID();
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'EXPERT_FEE_ORDER', caseFileId, investigationId: measure.id, feeOrderId, expertName: measure.expertRollEntry?.fullName ?? '', amountCents: value.amountCents, outstandingCents: Number(outstanding), reason: value.reason, ...signed(input) },
    'CASE',
  );
  await tx.expertFeeOrder.create({
    data: { id: feeOrderId, investigationId: measure.id, caseFileId, expertUserId: measure.expertUserId, amountCents: amount, finalCents: amount, outstandingCents: outstanding, reason: value.reason, documentId, orderedAt: now },
  });
  // Served by art. 83 on every party (art. 196), each party's ten days from its own service; and on the expert in his
  // professional account (art. 625) at once: his ten days run from now, against no party (partyId null).
  const served = await serveToParties(tx, { ...input, documentId, purpose: 'FEE_ORDER', partyIds: snapshot.parties.map((p) => p.partyId), investigationId: measure.id });
  if (!served.ok) return served;
  const own: LimitStatement = { partyId: null, trigger: now, electronic: true, investigationId: measure.id };
  const onService: DeadlineCode[] = ['FEE_OBJECTION'];
  const limits: LimitStatements = { FEE_OBJECTION: [own, ...(served.limits?.FEE_OBJECTION ?? [])] };
  await appendEvent(tx, {
    action: 'case.expert.fees-ordered',
    details: { caseFileId, investigationId: measure.id, feeOrderId, documentId, amountCents: value.amountCents, outstandingCents: Number(outstanding), envelopes: served.value.length },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { feeOrderId, documentId, outstandingCents: Number(outstanding), envelopes: served.value }, onService, limits, filingExpertUserId: measure.expertUserId };
}

async function feeOrderOf(tx: Tx, caseFileId: string, feeOrderId: string) {
  await tx.$queryRaw`SELECT id FROM "ExpertFeeOrder" WHERE id = ${feeOrderId}::uuid FOR UPDATE`;
  const order = await tx.expertFeeOrder.findUnique({ where: { id: feeOrderId }, include: { investigation: { select: { depositAmountCents: true, feeRaiseGrantedCents: true, expertRollEntry: { select: { fullName: true } } } } } });
  return order?.caseFileId === caseFileId ? order : null;
}

/** «الاعتراض على أمر تقدير الأتعاب» (case.expert.object-fees and .object-own-fees; art. 197): once each, within its own ten days. */
export async function objectFees(tx: Tx, input: ActInput & { readonly value: FeeObjection }): Promise<Outcome<{ objectionId: string; documentId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const partyId = value.partyId ?? null;
  const party = partyId === null ? null : snapshot.parties.find((p) => p.partyId === partyId);
  if (partyId !== null && !(party && (party.counselUserIds.includes(subject.userId) || party.litigantUserId === subject.userId))) return refuse('PARTY');
  const order = await feeOrderOf(tx, caseFileId, value.feeOrderId);
  if (!order || (partyId === null && order.expertUserId !== subject.userId)) return refuse('FEE_ORDER');
  // The limit of this very order, of this party or of the expert: the core asked for one in the file.
  const running = await tx.timeLimit.findFirst({ where: { investigationId: order.investigationId, ruleCode: 'FEE_OBJECTION', partyId, status: 'RUNNING', endsAt: { gt: now } }, select: { id: true } });
  if (!running || order.authorizedAt !== null) return refuse('NO_LIMIT', 409, 'ACTION_NO_LONGER_AVAILABLE');
  if (await tx.expertFeeObjection.findFirst({ where: { feeOrderId: order.id, partyId }, select: { id: true } })) return refuse('OBJECTED', 409, 'NO_CHANGE');
  const objectionId = randomUUID();
  const content = {
    act: partyId === null ? 'EXPERT_OWN_FEE_OBJECTION' : 'EXPERT_FEE_OBJECTION',
    caseFileId,
    feeOrderId: order.id,
    objectionId,
    partyId,
    partyName: partyId === null ? '' : (await tx.caseParty.findUniqueOrThrow({ where: { id: partyId }, select: { displayName: true } })).displayName,
    amountCents: Number(order.finalCents),
    reason: value.reason,
    ...signed(input),
  };
  const documentId = partyId === null ? await fileSignedRecord(orderOf(tx, input), content, 'CASE') : await fileSignedRequest(orderOf(tx, input), content);
  await tx.expertFeeObjection.create({ data: { id: objectionId, feeOrderId: order.id, caseFileId, partyId, filedByUserId: subject.userId, filedAt: now, reason: value.reason, documentId } });
  await appendEvent(tx, { action: 'case.expert.fees-objected', details: { caseFileId, feeOrderId: order.id, objectionId, documentId, ...(partyId === null ? {} : { partyId }) }, caseFileId, actor, legalBasis });
  return { ok: true, value: { objectionId, documentId } };
}

/** The president's order on the objections that wait (case.expert.rule-fee-objection; art. 197): the fees left, lowered or raised. */
export async function ruleFeeObjection(tx: Tx, input: ActInput & { readonly value: RuleObjection }): Promise<Outcome<{ documentId: string; outstandingCents: number }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const order = await feeOrderOf(tx, caseFileId, value.feeOrderId);
  if (!order) return refuse('FEE_ORDER');
  const pending = await tx.expertFeeObjection.findMany({ where: { feeOrderId: order.id, ruledAt: null }, select: { id: true } });
  if (pending.length === 0 || order.authorizedAt !== null) return refuse('NO_OBJECTION', 409, 'NO_CHANGE');
  const amount = BigInt(value.amountCents);
  const cap = capOf(order.investigation);
  if (cap !== null && amount > cap) return refuse('ABOVE_THE_SUM', 422, 'FEES_ABOVE_SUM');
  const outstanding = uncovered(amount, await heldFor(tx, order.investigationId));
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'EXPERT_FEE_RULING',
      caseFileId,
      feeOrderId: order.id,
      expertName: order.investigation.expertRollEntry?.fullName ?? '',
      objections: pending.length,
      previousCents: Number(order.finalCents),
      amountCents: value.amountCents,
      outstandingCents: Number(outstanding),
      reason: value.reason,
      ...signed(input),
    },
    'CASE',
  );
  await tx.expertFeeObjection.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { ruledAt: now, rulingDocumentId: documentId } });
  await tx.expertFeeOrder.update({ where: { id: order.id }, data: { finalCents: amount, outstandingCents: outstanding } });
  await appendEvent(tx, {
    action: 'case.expert.fee-objection-ruled',
    details: { caseFileId, feeOrderId: order.id, documentId, objections: pending.length, amountCents: value.amountCents, outstandingCents: Number(outstanding) },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { documentId, outstandingCents: Number(outstanding) }, filingExpertUserId: order.expertUserId };
}

/** «الإذن بصرف الأتعاب» (case.expert.authorize-payment; art. 120; ت-224): the form drawn from the order itself. */
export async function authorizePayment(tx: Tx, input: ActInput & { readonly value: { readonly feeOrderId: string } }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const order = await feeOrderOf(tx, caseFileId, value.feeOrderId);
  if (!order) return refuse('FEE_ORDER');
  if (!(await tx.expertFeeOrder.findFirst({ where: { AND: [{ id: order.id }, feesSettled(now)] }, select: { id: true } }))) return refuse('NOT_SETTLED', 409, 'FEES_NOT_SETTLED');
  if ((await heldFor(tx, order.investigationId)) <= 0n) return refuse('NOTHING_HELD', 409, 'NOTHING_HELD');
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'EXPERT_FEE_AUTHORIZATION', caseFileId, feeOrderId: order.id, expertName: order.investigation.expertRollEntry?.fullName ?? '', amountCents: Number(order.finalCents), outstandingCents: Number(order.outstandingCents), ...signed(input) },
    'CASE',
  );
  await tx.expertFeeOrder.update({ where: { id: order.id }, data: { authorizedAt: now, authorizationDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.payment-authorized', details: { caseFileId, feeOrderId: order.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId }, filingExpertUserId: order.expertUserId };
}

/** «صرف أتعاب الخبير» (case.expert.pay-fees; art. 120): the sum authorized, or what the court holds of it, once. */
export async function payFees(tx: Tx, input: ActInput & { readonly value: { readonly feeOrderId: string } }): Promise<Outcome<{ treasuryEntryId: string; amountCents: number; outstandingCents: number }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const order = await feeOrderOf(tx, caseFileId, value.feeOrderId);
  if (!order) return refuse('FEE_ORDER');
  if (order.authorizedAt === null || order.paidAt !== null) return refuse('NOT_PAYABLE', 409, 'NO_CHANGE');
  // The report still stands, returned to nobody, whatever the leave given before (review R4F-2).
  if (!(await tx.investigation.findFirst({ where: { AND: [{ id: order.investigationId }, FEES_DESERVED] }, select: { id: true } }))) return refuse('REPORT_NOT_STANDING', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const held = await heldFor(tx, order.investigationId);
  const amount = order.finalCents < held ? order.finalCents : held;
  if (amount <= 0n) return refuse('NOTHING_HELD', 409, 'NOTHING_HELD');
  const { courtId } = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  const treasuryEntryId = randomUUID();
  await tx.treasuryEntry.create({
    data: { id: treasuryEntryId, caseFileId, courtId, direction: 'OUT', amountCents: amount, purpose: 'EXPERT_FEES', beneficiary: order.expertUserId, investigationId: order.investigationId, feeOrderId: order.id, at: now },
  });
  const outstanding = order.finalCents - amount;
  await tx.expertFeeOrder.update({ where: { id: order.id }, data: { paidAt: now, paidByUserId: subject.userId } });
  await appendEvent(tx, { action: 'case.expert.fees-paid', details: { caseFileId, feeOrderId: order.id, treasuryEntryId, amountCents: Number(amount), outstandingCents: Number(outstanding) }, caseFileId, actor, legalBasis });
  return { ok: true, value: { treasuryEntryId, amountCents: Number(amount), outstandingCents: Number(outstanding) }, filingExpertUserId: order.expertUserId };
}

/**
 * «تقييد أداء بصندوق المحكمة» (case.investigation.record-deposit; art. 119; F4-14; س109): the sum of the order paid at the counter
 * by the party charged or the one authorized, by the reference of its receipt, once in the court; on a day from the order
 * on, and within the limit of the party charged, which a record made late never costs it.
 */
export async function recordDeposit(tx: Tx, input: ActInput & { readonly value: RecordDeposit }): Promise<Outcome<{ paymentId: string; amountCents: number }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest
      AND "abandonedAt" IS NULL AND "withdrawnAt" IS NULL AND "heldAt" IS NULL AND "depositedAt" IS NULL FOR UPDATE`;
  const id = rows[0]?.id;
  if (!id) return none;
  const measure = await tx.investigation.findUniqueOrThrow({ where: { id }, select: { depositAmountCents: true, depositPartyId: true, otherDepositPartyId: true, rootId: true, createdAt: true, root: { select: { createdAt: true } } } });
  if (measure.depositAmountCents === null) return none;
  const facts = snapshot.parties.find((p) => p.partyId === value.partyId)?.facts ?? [];
  const authorized = value.partyId === measure.otherDepositPartyId && facts.includes('DEPOSIT_AUTHORIZED');
  if (!authorized && !(value.partyId === measure.depositPartyId && (facts.includes('DEPOSIT_DUE') || facts.includes('DEPOSIT_AWAITED')))) return refuse('PARTY');
  if (value.paidOn > moroccoDay(now) || value.paidOn < moroccoDay(measure.root?.createdAt ?? measure.createdAt)) return refuse('PAID_ON');
  if (!authorized) {
    const limit = await tx.timeLimit.findFirst({ where: { caseFileId, ruleCode: 'INVESTIGATION_DEPOSIT', partyId: value.partyId, investigationId: { in: [id, ...(measure.rootId ? await chainOf(tx, measure.rootId) : [])] } }, orderBy: { endsAt: 'desc' }, select: { lastDay: true } });
    if (limit?.lastDay && value.paidOn > limit.lastDay) return refuse('PAID_AFTER_LIMIT', 422, 'PAID_AFTER_LIMIT');
  }
  const { courtId } = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  const operationRef = `COUNTER:${courtId}:${value.receiptReference.toUpperCase()}`;
  if (await tx.payment.findUnique({ where: { operationRef }, select: { id: true } })) return refuse('REFERENCE_USED', 409, 'RECEIPT_REFERENCE_USED');
  const paymentId = randomUUID();
  const amountCents = measure.depositAmountCents;
  await tx.payment.create({
    data: {
      id: paymentId,
      caseFileId,
      courtId,
      method: 'COUNTER',
      purpose: 'INVESTIGATION_DEPOSIT',
      amountCents,
      payerPartyId: value.partyId,
      status: 'SUCCEEDED',
      operationRef,
      paidAt: value.paidOn === moroccoDay(now) ? now : new Date(startOfMoroccoDay(value.paidOn).getTime() + 12 * 3_600_000),
    },
  });
  await tx.treasuryEntry.create({ data: { caseFileId, courtId, paymentId, direction: 'IN', amountCents, purpose: 'INVESTIGATION_DEPOSIT', at: now } });
  await tx.investigation.update({ where: { id }, data: { depositedAt: now, depositPaymentId: paymentId } });
  await appendEvent(tx, { action: 'case.investigation.deposited', details: { caseFileId, investigationId: id, paymentId, partyId: value.partyId, amountCents: Number(amountCents) }, caseFileId, actor, legalBasis });
  return { ok: true, value: { paymentId, amountCents: Number(amountCents) } };
}

const chainOf = async (tx: Tx, rootId: string) => (await tx.investigation.findMany({ where: { OR: [{ id: rootId }, { rootId }] }, select: { id: true } })).map((m) => m.id);
