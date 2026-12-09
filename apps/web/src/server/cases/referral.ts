import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  authorize,
  courtReferralBasis,
  courtReferralGround,
  courtReferralGrounds,
  SECURITY_POLICY,
  stripInvisible,
  type CaseSnapshot,
  type CourtReferralGroundCode,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, type EventActor } from '../events/append';
import { referralRules, ruleSetId } from '../rules/store';
import { fileSignedOrder } from './summons';

// «إحالة على النيابة العامة» (case.prosecution.refer; art. 19, item 4, and arts. 18 and 20) — Phase 3,
// lot 4ز; IR-13; plan of lot 4, decision 12; decision 61.
//
// The rapporteur refers the file of his own motion, a human decision signed with his secret and reasoned,
// on a ground the referral table in force knows for the prosecution (core courtReferralGrounds): the
// prosecution a principal party (art. 18) or the file communicated to it (art. 20). The referral is recorded
// as registration records it (CaseReferral, with the table in force), with its own reason code
// (COURT_REFERRAL); a ground already recorded for the file, at registration or by an earlier referral, is
// refused, as registration and the reclassification keep one referral per target and ground. The order is a
// fixed record of the file for the court alone, signed by the rapporteur alone in the act's transaction and
// printed by the worker; it alone holds the reason. The event holds identifiers and codes. The applier makes
// the file referred to the prosecution (REFERRED_TO_PROSECUTION, its first moment kept), and the executor
// informs the prosecution of the file's court (decision 61: information, not legal service).

type Tx = Prisma.TransactionClient;

export const REFERRAL_ACT = 'case.prosecution.refer';
/** The reason code of a referral the rapporteur made after registration. */
export const COURT_REFERRAL_REASON = 'COURT_REFERRAL';
/** The longest reason of a referral (characters), as an order of another channel. */
export const REFERRAL_REASON_MAX = 2000;

export const ReferralBody = z.strictObject({
  // A code, checked against the table in force inside the act: an unknown one is refused as such.
  ground: z.string().regex(/^[A-Z_]{2,40}$/),
  item: z.number().int().min(1).max(99),
  reason: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(REFERRAL_REASON_MAX)),
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
});
export type ReferralInput = Omit<z.infer<typeof ReferralBody>, 'secret'>;

export type ReferralRefusal = 'UNKNOWN_GROUND' | 'ALREADY_RECORDED';

export interface ReferralOrderInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly value: ReferralInput;
}

export type ReferralOutcome =
  | {
      readonly ok: true;
      readonly referralId: string;
      readonly documentId: string;
      readonly ground: CourtReferralGroundCode;
      readonly article: number;
      readonly item: number;
      readonly legalBasis: LegalBasis;
    }
  | { readonly ok: false; readonly refusal: ReferralRefusal };

/** Runs inside the act's transaction, after the file's lock. */
export async function referToProsecution(tx: Tx, input: ReferralOrderInput): Promise<ReferralOutcome> {
  const { caseFileId, subject, actor, now, value } = input;
  const rules = await referralRules(now);
  const ground = courtReferralGround(rules, value.ground, value.item);
  if (!ground) return { ok: false, refusal: 'UNKNOWN_GROUND' };
  // One referral per target and ground, as registration and the reclassification record them.
  const recorded = await tx.caseReferral.findFirst({ where: { caseFileId, target: 'PROSECUTION', ground: ground.ground }, select: { id: true } });
  if (recorded) return { ok: false, refusal: 'ALREADY_RECORDED' };

  const legalBasis = courtReferralBasis(ground);
  const tableId = await ruleSetId('REFERRALS', rules.version);
  // The reason, free text, is in the signed order alone (memo row 46).
  const documentId = await fileSignedOrder(
    { tx, caseFileId, subject, actor, now, legalBasis },
    {
      act: 'PROSECUTION_REFERRAL',
      caseFileId,
      ground: ground.ground,
      article: ground.article,
      item: ground.item,
      ruleVersion: rules.version,
      reason: value.reason,
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
  );
  const referralId = randomUUID();
  await tx.caseReferral.create({
    data: {
      id: referralId,
      caseFileId,
      target: 'PROSECUTION',
      ground: ground.ground,
      article: ground.article,
      item: ground.item,
      reasonCode: COURT_REFERRAL_REASON,
      ruleSetId: tableId,
      createdAt: now,
    },
  });
  await appendEvent(tx, {
    action: 'case.prosecution.referred',
    details: { caseFileId, referralId, documentId, ruleVersion: rules.version, ground: ground.ground, article: ground.article, item: ground.item },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, referralId, documentId, ground: ground.ground, article: ground.article, item: ground.item, legalBasis };
}

/** A ground the window offers, with whether the file already has a referral on it. */
export interface ReferralChoice {
  readonly ground: CourtReferralGroundCode;
  readonly article: number;
  readonly item: number;
  readonly recorded: boolean;
}

/** The grounds of the table in force, for whoever may refer the file; null for anyone else. */
export async function referralChoicesOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<ReferralChoice[] | null> {
  const env = getEnv();
  if (!authorize(subject, REFERRAL_ACT, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const [rules, recorded] = await Promise.all([
    referralRules(now),
    getDb().caseReferral.findMany({ where: { caseFileId, target: 'PROSECUTION' }, select: { ground: true } }),
  ]);
  const grounds = new Set<string>(recorded.map((r) => r.ground));
  return courtReferralGrounds(rules).map((g) => ({ ...g, recorded: grounds.has(g.ground) }));
}
