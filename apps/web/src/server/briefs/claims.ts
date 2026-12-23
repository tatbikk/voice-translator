import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  assessCourtFee,
  BriefClaimsSchema,
  canonicalJson,
  claimCategoryOf,
  claimsAdmitted,
  concludes,
  feeAssessmentUncertain,
  type BriefClaim,
  type BriefKind,
  type CaseSnapshot,
  type FeeAssessment,
  type LegalBasis,
  type PartySide,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { sha256Hex } from '../documents/service';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { asJson } from '../json';
import { paymentGateway } from '../payments/gateway';
import { feeSchedule, ruleSetId } from '../rules/store';
import { lockBriefDraft } from './draft-lock';

// The claims of a brief and their court fee (Phase 4, lot 4ط; arts. 26, 69, 173, 176 and 619): a counter claim, an incidental
// claim, an additional or a corrective application, or a brief that carries claims, states them one by one, as the case card does.
// The fee is computed here from them, by the table in force, and never received from the client: what the payer sends is the
// outcome he chose on the simulated gateway, and the amount and the hash of the claims he was shown, refused if either changed. It is paid in
// the transaction that files the brief, under the draft's lock: nothing is filed unpaid, nothing is paid that is not filed.

type Tx = Prisma.TransactionClient;

/** What the payment of the claims of a brief is for, in the payments and the treasury entries. */
export const CLAIM_FEE = 'CLAIM_FEE';
/** The law of a claim filed in the course of a case, and of its fee. */
const CLAIM_BASIS: LegalBasis = { kind: 'LAW', law: '58.25', articles: [69, 176, 619] };

export const ClaimsBody = z.strictObject({ claims: BriefClaimsSchema });
export const ClaimPayment = z.strictObject({ outcome: z.enum(['SUCCEEDED', 'FAILED', 'CANCELLED']), amountCents: z.number().int().positive(), claimsSha256: z.string().regex(/^[0-9a-f]{64}$/) });
export type ClaimPaymentInput = z.infer<typeof ClaimPayment>;

/** The claims kept with a draft; what this version does not read as claims stops the act, never passes as none. */
export const claimsOf = (value: Prisma.JsonValue): readonly BriefClaim[] => BriefClaimsSchema.parse(value);

/**
 * The hash of what is claimed, whatever the order it is read in: shown to the author with his draft and sent back with his payment,
 * so that he files what he was shown (R4I-2); and written in the event of the filing, so that a claim changed since is found (R4I-3).
 */
export function claimsSha256(claims: readonly { readonly nature: string; readonly amountCents: number | null; readonly description?: string | null | undefined }[]): string {
  const stated = claims.map((c) => canonicalJson({ nature: c.nature, amountCents: c.amountCents, description: c.description ? c.description : null })).sort();
  return sha256Hex(new TextEncoder().encode(canonicalJson(stated)));
}

/** What the rapporteur, then whoever is served, is told was filed (lot 4ط; R4I-6): the ending of the key of its text. */
export function filingName(filed: { readonly kind: BriefKind; readonly claims: number }): 'brief' | 'brief-with-claims' | 'application' | 'claim' {
  if (concludes(filed.kind)) return filed.claims > 0 ? 'brief-with-claims' : 'brief';
  return filed.kind === 'ADDITIONAL_APPLICATION' || filed.kind === 'CORRECTIVE_APPLICATION' ? 'application' : 'claim';
}

export interface ClaimsFee {
  readonly claimsSha256: string;
  readonly totalCents: number;
  readonly uncertain: boolean;
  readonly version: string;
  readonly lines: FeeAssessment['lines'];
}

async function assess(claims: readonly BriefClaim[], at: Date): Promise<{ assessment: FeeAssessment; version: string }> {
  const schedule = await feeSchedule(at);
  const assessment = assessCourtFee({ claims: claims.map((c) => ({ nature: c.nature, amountCents: c.amountCents })), filing: 'COUNTER_CLAIM', schedule });
  return { assessment, version: schedule.version };
}

/** The fee of the claims as it stands now, for their author; null without claims, or without a table in force. */
export async function claimsFee(claims: readonly BriefClaim[], at: Date): Promise<ClaimsFee | null> {
  if (claims.length === 0) return null;
  const computed = await assess(claims, at).catch(() => null);
  if (!computed) return null;
  const { assessment, version } = computed;
  return { claimsSha256: claimsSha256(claims), totalCents: assessment.totalCents, uncertain: feeAssessmentUncertain(assessment), version, lines: assessment.lines };
}

/** The claims of the draft, replaced as a whole by its author until it is filed. */
export async function setBriefClaims(
  draft: { readonly id: string; readonly caseFileId: string; readonly paragraphs: Prisma.JsonValue | null },
  actor: EventActor,
  claims: readonly BriefClaim[],
  now: Date,
): Promise<boolean> {
  return eventTransaction(async (tx) => {
    if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
    await tx.briefDraft.update({ where: { id: draft.id }, data: { claims: asJson(claims), updatedAt: now } });
    await appendEvent(tx, {
      action: 'brief.draft.updated',
      details: { caseFileId: draft.caseFileId, draftId: draft.id, part: 'CLAIMS', paragraphs: Array.isArray(draft.paragraphs) ? draft.paragraphs.length : 0 },
      caseFileId: draft.caseFileId,
      actor,
    });
    return true;
  });
}

/** Whether claims may be filed in the file now (art. 106; س117), as the draft's writes ask it. */
export async function claimsAdmittedIn(caseFileId: string): Promise<boolean> {
  const file = await getDb().caseFile.findUnique({ where: { id: caseFileId }, select: { kind: true, status: true } });
  return file !== null && claimsAdmitted(file.kind, file.status);
}

type FailedFee = { readonly action: 'case.claims.fee-failed'; readonly details: { caseFileId: string; draftId: string; partyId: string; outcome: 'FAILED' | 'CANCELLED' } };
type Refused = { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode; readonly record?: FailedFee };
const refuse = (reason: string, status: number, code: ErrorCode): Refused => ({ ok: false, reason, status, code });

/** The payment the gateway settled for the claims, to be booked once their brief is written. */
export interface SettledFee {
  readonly assessment: FeeAssessment;
  readonly version: string;
  readonly inputsDigest: string;
  readonly operationRef: string;
}

/**
 * Settles the fee of the claims of a draft held under its lock: refused when it is owed and not offered, or offered and not owed, or
 * at another amount than the one computed now. Null when the brief claims nothing.
 */
export async function settleClaimsFee(input: {
  readonly draft: { readonly id: string; readonly caseFileId: string; readonly partyId: string };
  readonly snapshot: CaseSnapshot;
  readonly claims: readonly BriefClaim[];
  readonly payment: ClaimPaymentInput | null;
  readonly now: Date;
}): Promise<{ readonly ok: true; readonly fee: SettledFee | null } | Refused> {
  const { draft, snapshot, claims, payment, now } = input;
  if (claims.length === 0) return payment === null ? { ok: true, fee: null } : refuse('NO_FEE_DUE', 422, 'INVALID_INPUT');
  if (!claimsAdmitted(snapshot.kind, snapshot.status)) return refuse('NOT_ADMITTED', 409, 'CLAIMS_NOT_ADMITTED');
  const computed = await assess(claims, now).catch(() => null);
  if (!computed) return refuse('NO_FEE_RULE', 409, 'NO_RULE_IN_FORCE');
  const { assessment, version } = computed;
  const inputsDigest = sha256Hex(new TextEncoder().encode(canonicalJson({ claims, version })));
  if (payment === null) return refuse('FEE_REQUIRED', 422, 'CLAIM_FEE_REQUIRED');
  if (payment.amountCents !== assessment.totalCents || payment.claimsSha256 !== claimsSha256(claims)) return refuse('FEE_CHANGED', 409, 'CLAIM_FEE_CHANGED');
  const result = await paymentGateway().settle({ intentId: draft.id, amountCents: BigInt(assessment.totalCents), chosen: payment.outcome, at: now });
  if (result.status !== 'SUCCEEDED') {
    return {
      ...refuse('PAYMENT_NOT_COMPLETED', 402, 'FEE_PAYMENT_NOT_COMPLETED'),
      // Told once the act is rolled back, which records nothing.
      record: { action: 'case.claims.fee-failed', details: { caseFileId: draft.caseFileId, draftId: draft.id, partyId: draft.partyId, outcome: result.status } },
    };
  }
  return { ok: true, fee: { assessment, version, inputsDigest, operationRef: result.operationRef } };
}

/** Adds the claims of a brief just written to those of the file, and books their fee: the assessment, the payment, the treasury entry. */
export async function recordClaims(
  tx: Tx,
  input: {
    readonly caseFileId: string;
    readonly briefId: string;
    readonly kind: BriefKind;
    readonly party: { readonly partyId: string; readonly side: PartySide };
    readonly channel: 'ELECTRONIC' | 'PAPER';
    readonly payerUserId: string;
    readonly claims: readonly BriefClaim[];
    readonly fee: SettledFee;
    readonly actor: EventActor;
    readonly now: Date;
  },
): Promise<{ readonly amountCents: number; readonly operationRef: string; readonly paidAt: string }> {
  const { caseFileId, briefId, claims, fee, actor, now } = input;
  const { partyId, side } = input.party;
  const amountCents = BigInt(fee.assessment.totalCents);
  for (const claim of claims) {
    await tx.claim.create({
      data: {
        id: randomUUID(),
        caseFileId,
        briefId,
        partyId,
        category: claimCategoryOf(input.kind, side),
        nature: claim.nature,
        amountCents: claim.amountCents === null ? null : BigInt(claim.amountCents),
        basis: claim.description ? claim.description : null,
        filedAt: now,
        claimants: { create: [{ partyId }] },
      },
    });
  }
  const { courtId } = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  await tx.feeAssessment.create({
    data: {
      caseFileId,
      briefId,
      filing: 'COUNTER_CLAIM',
      ruleSetId: await ruleSetId('FEES', fee.version),
      totalCents: amountCents,
      breakdown: asJson({ version: fee.version, ...fee.assessment }),
      inputsDigest: fee.inputsDigest,
      assessedAt: now,
    },
  });
  const paymentId = randomUUID();
  await tx.payment.create({
    data: {
      id: paymentId,
      caseFileId,
      courtId,
      briefId,
      // At the counter the payer is the party, never the clerk who records the payment (art. 628; decision 60).
      method: input.channel === 'PAPER' ? 'COUNTER' : 'ONLINE',
      ...(input.channel === 'PAPER' ? {} : { payerUserId: input.payerUserId }),
      payerPartyId: partyId,
      purpose: CLAIM_FEE,
      amountCents,
      status: 'SUCCEEDED',
      operationRef: fee.operationRef,
      paidAt: now,
    },
  });
  await tx.treasuryEntry.create({ data: { caseFileId, courtId, paymentId, direction: 'IN', amountCents, purpose: CLAIM_FEE, at: now } });
  await appendEvent(tx, { action: 'case.claims.filed', details: { caseFileId, briefId, partyId, claims: claims.length, feeCents: fee.assessment.totalCents, claimsSha256: claimsSha256(claims) }, caseFileId, actor, legalBasis: CLAIM_BASIS });
  await appendEvent(tx, { action: 'case.claims.fee-paid', details: { caseFileId, briefId, paymentId, partyId, amountCents: fee.assessment.totalCents }, caseFileId, actor, legalBasis: CLAIM_BASIS });
  return { amountCents: fee.assessment.totalCents, operationRef: fee.operationRef, paidAt: now.toISOString() };
}
