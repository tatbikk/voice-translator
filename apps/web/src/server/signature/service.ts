import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { formatMoroccoDate, formatMoroccoTime, SECURITY_POLICY, openCircle, signCircle, type LegalBasis, type RoleCode, type SignatureCircleState } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getDb } from '../db';
import { asJson } from '../json';
import { documentBytes } from '../documents/service';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { activeLock, attemptsFor, DEFAULT_BUCKET, markAttemptSucceeded, releaseAttempt, reserveAttempt } from '../auth/attempts';
import { hashPassword, verifyPassword } from '../auth/passwords';
import { createNotification } from '../notifications/service';
import { signatureProvider } from './provider';

// The signature service (prompt, «التوقيع الإلكتروني»): the circle of signers in
// order, the personal signing secret (Argon2id, three failures lock it fifteen
// minutes, counted before the check, decision 39), the record of who signed,
// with which role, at which platform time and on which SHA-256 of the document,
// and the voiding of the circle when the document changed after a signature.
// No effect of the signed act is applied here: the caller applies it only once
// the circle is COMPLETED.

interface StoredSigner {
  readonly userId: string;
  readonly roleAssignmentId: string;
  readonly role: RoleCode;
}

export interface SignerRef {
  readonly userId: string;
  readonly roleAssignmentId: string;
}

const signingIdentifier = (userId: string) => createHash('sha256').update(`signing-secret:${userId}`).digest('hex');

export async function setSigningSecret(userId: string, secret: string, actor: EventActor | null = null): Promise<void> {
  const { passwordMin, passwordMax } = SECURITY_POLICY.fields;
  if (secret.length < Math.min(8, passwordMin) || secret.length > passwordMax) throw new Error('signing secret outside the policy');
  const secretHash = await hashPassword(secret);
  await eventTransaction(async (tx) => {
    await tx.signingCredential.upsert({
      where: { userId },
      create: { userId, secretHash, setAt: clock.systemNow() },
      update: { secretHash, setAt: clock.systemNow() },
    });
    await appendEvent(tx, { action: 'signature.secret.set', details: { userId }, actor });
  });
}

async function roleOf(ref: SignerRef): Promise<RoleCode | null> {
  const assignment = await getDb().roleAssignment.findFirst({
    where: { id: ref.roleAssignmentId, userId: ref.userId, revokedAt: null },
    select: { role: true },
  });
  return assignment?.role ?? null;
}

export async function openSignatureCircle(input: {
  documentId: string;
  purpose: string;
  signers: readonly SignerRef[];
  actor?: EventActor | null;
}): Promise<{ id: string }> {
  const doc = await getDb().document.findUnique({ where: { id: input.documentId }, select: { id: true, sha256: true, caseFileId: true } });
  if (!doc) throw new Error('signature circle: unknown document');
  const signers: StoredSigner[] = [];
  for (const ref of input.signers) {
    const role = await roleOf(ref);
    if (!role) throw new Error('signature circle: unknown signer');
    signers.push({ ...ref, role });
  }
  openCircle({ documentSha256: doc.sha256, signers: signers.map((s) => ({ userId: s.userId, role: s.role })) });
  const id = randomUUID();
  await eventTransaction(async (tx) => {
    await tx.signatureCircle.create({
      data: { id, documentId: doc.id, purpose: input.purpose, signers: asJson(signers), documentSha256: doc.sha256, openedAt: clock.now() },
    });
    await appendEvent(tx, {
      action: 'signature.circle.opened',
      details: { circleId: id, documentId: doc.id, documentSha256: doc.sha256, signers: signers.length, purpose: input.purpose },
      caseFileId: doc.caseFileId,
      actor: input.actor ?? null,
    });
  });
  return { id };
}

export type SignResult =
  | { readonly ok: true; readonly completed: boolean; readonly stampKey: string }
  | { readonly ok: false; readonly reason: 'NOT_YOUR_TURN' | 'CIRCLE_CLOSED' | 'INVALID_SECRET' | 'LOCKED' | 'NO_SECRET' | 'DOCUMENT_CHANGED' };

export const SIMULATED_STAMP_KEY = 'signature.stamp.simulated';

async function circleState(circleId: string) {
  const circle = await getDb().signatureCircle.findUnique({
    where: { id: circleId },
    include: { signatures: { select: { position: true } }, document: { select: { caseFileId: true, storageKey: true } } },
  });
  if (!circle) return null;
  const signers = circle.signers as unknown as StoredSigner[];
  const signedCount = circle.signatures.length;
  const state: SignatureCircleState = {
    documentSha256: circle.documentSha256,
    signers: signers.map((s) => ({ userId: s.userId, role: s.role })),
    signedCount,
    status: circle.status,
    nextSigner: circle.status === 'OPEN' ? (signers[signedCount] ?? null) : null,
  };
  return { circle, signers, state };
}

export async function signDocument(input: SignerRef & { circleId: string; secret: string; actor?: EventActor | null }): Promise<SignResult> {
  const loaded = await circleState(input.circleId);
  if (!loaded) return { ok: false, reason: 'CIRCLE_CLOSED' };
  const { circle, signers, state } = loaded;
  const caseFileId = circle.document.caseFileId;
  const refuse = async (reason: 'NOT_YOUR_TURN' | 'CIRCLE_CLOSED' | 'INVALID_SECRET' | 'LOCKED' | 'NO_SECRET'): Promise<SignResult> => {
    await appendStandaloneEvent({ action: 'signature.refused', details: { circleId: circle.id, reason }, caseFileId, actor: input.actor ?? null });
    return { ok: false, reason };
  };

  if (state.status !== 'OPEN') return refuse('CIRCLE_CLOSED');
  const next = signers[state.signedCount];
  if (!next || next.userId !== input.userId || next.roleAssignmentId !== input.roleAssignmentId) return refuse('NOT_YOUR_TURN');
  const role = await roleOf(input);
  if (role !== next.role) return refuse('NOT_YOUR_TURN');

  const secretCheck = await checkSigningSecret(input.userId, input.secret);
  if (secretCheck !== 'OK') return refuse(secretCheck);

  // The document must still have the hash the circle was opened on.
  const current = await documentBytes(circle.document);
  const currentSha = current?.sha256 ?? '0'.repeat(64);
  const outcome = signCircle(state, { signer: { userId: next.userId, role: next.role }, documentSha256: currentSha, at: clock.now() });
  if (!outcome.ok) {
    if (outcome.reason === 'DOCUMENT_CHANGED') {
      await eventTransaction(async (tx) => {
        await tx.signatureCircle.update({ where: { id: circle.id }, data: { status: 'VOIDED', voidReason: 'DOCUMENT_CHANGED' } });
        await appendEvent(tx, {
          action: 'signature.circle.voided',
          details: { circleId: circle.id, documentId: circle.documentId, reason: 'DOCUMENT_CHANGED', currentSha256: currentSha },
          caseFileId,
          actor: input.actor ?? null,
        });
      });
      return { ok: false, reason: 'DOCUMENT_CHANGED' };
    }
    return refuse(outcome.reason);
  }

  const record = await signatureProvider().sign({
    documentSha256: currentSha,
    signerUserId: next.userId,
    signerRole: next.role,
    circleId: circle.id,
    position: state.signedCount,
    at: clock.now(),
  });
  const completed = outcome.circle.status === 'COMPLETED';
  const recorded = await eventTransaction(async (tx) => {
    // The circle is locked and read again: a concurrent signature or voiding wins (review P1-S-04).
    const locked = await tx.$queryRaw<{ status: string; signed: bigint }[]>`
      SELECT c.status, (SELECT count(*) FROM "Signature" s WHERE s."circleId" = c.id) AS signed
        FROM "SignatureCircle" c WHERE c.id = ${circle.id}::uuid FOR UPDATE`;
    if (locked[0]?.status !== 'OPEN' || Number(locked[0].signed) !== state.signedCount) return false;
    await tx.signature.create({
      data: {
        circleId: circle.id,
        position: state.signedCount,
        signerUserId: next.userId,
        signerRoleAssignmentId: next.roleAssignmentId,
        signerRole: next.role,
        documentSha256: record.documentSha256,
        signedAt: record.signedAt,
        provider: signatureProvider().component.implementation === 'simulated' ? 'SIMULATED' : 'QUALIFIED',
        providerRef: record.providerRef,
      },
    });
    if (completed) await tx.signatureCircle.update({ where: { id: circle.id }, data: { status: 'COMPLETED', completedAt: clock.now() } });
    await appendEvent(tx, {
      action: 'signature.signed',
      details: {
        circleId: circle.id,
        documentId: circle.documentId,
        position: state.signedCount,
        documentSha256: record.documentSha256,
        provider: record.simulated ? 'SIMULATED' : 'QUALIFIED',
      },
      caseFileId,
      actor: input.actor ?? null,
    });
    if (completed) {
      await appendEvent(tx, { action: 'signature.circle.completed', details: { circleId: circle.id, documentId: circle.documentId }, caseFileId, actor: input.actor ?? null });
    }
    return true;
  });
  if (!recorded) return refuse('CIRCLE_CLOSED');
  return { ok: true, completed, stampKey: record.simulated ? SIMULATED_STAMP_KEY : 'signature.stamp.qualified' };
}

/**
 * The personal signing secret: the lock first, then the attempt is counted
 * before the check (decision 39); the third failure locks it fifteen minutes.
 */
export async function checkSigningSecret(userId: string, secret: string): Promise<'OK' | 'INVALID_SECRET' | 'LOCKED' | 'NO_SECRET'> {
  const identifierHash = signingIdentifier(userId);
  if (await activeLock(identifierHash, DEFAULT_BUCKET)) return 'LOCKED';
  const credential = await getDb().signingCredential.findUnique({ where: { userId }, select: { secretHash: true } });
  if (!credential) return 'NO_SECRET';
  const policy = SECURITY_POLICY.signaturePin;
  const attemptId = await reserveAttempt('SIGNING_SECRET', { identifierHash, bucket: DEFAULT_BUCKET, clientIdHash: null });
  const since = await lastEndedLockForSigning(identifierHash);
  const failures = (await attemptsFor('SIGNING_SECRET', identifierHash, DEFAULT_BUCKET, policy.windowMs, since)).filter((a) => !a.ok).length;
  if (failures > policy.maxFailures) {
    // Answered before its secret was checked: no failure of its holder's (P3-PRE-02). What bounds the guesses is the attempts checked, whose
    // rows stay.
    await releaseAttempt(attemptId);
    return 'LOCKED';
  }
  if (!(await verifyPassword(credential.secretHash, secret))) {
    if (failures >= policy.maxFailures) await lockSigning(userId, identifierHash);
    return 'INVALID_SECRET';
  }
  await markAttemptSucceeded(attemptId);
  return 'OK';
}

interface CircleInTransaction {
  readonly documentId: string;
  readonly documentSha256: string;
  readonly caseFileId: string;
  readonly purpose: string;
  readonly actor: EventActor | null;
  /** the basis of the act the signature belongs to (independent review IR-12) */
  readonly legalBasis?: LegalBasis | null;
}
export type CircleSignerRef = SignerRef & { readonly role: RoleCode };

/** Opens, inside the caller's transaction, a circle on the document's hash: its signers in the order they sign. */
export async function openCircleInTransaction(tx: Prisma.TransactionClient, input: CircleInTransaction & { readonly signers: readonly CircleSignerRef[] }): Promise<{ circleId: string }> {
  const circleId = randomUUID();
  const signers: StoredSigner[] = input.signers.map((s) => ({ userId: s.userId, roleAssignmentId: s.roleAssignmentId, role: s.role }));
  openCircle({ documentSha256: input.documentSha256, signers: signers.map((s) => ({ userId: s.userId, role: s.role })) });
  await tx.signatureCircle.create({
    data: { id: circleId, documentId: input.documentId, purpose: input.purpose, signers: asJson(signers), documentSha256: input.documentSha256, openedAt: clock.now() },
  });
  await appendEvent(tx, {
    action: 'signature.circle.opened',
    details: { circleId, documentId: input.documentId, documentSha256: input.documentSha256, signers: signers.length, purpose: input.purpose },
    caseFileId: input.caseFileId,
    actor: input.actor,
    legalBasis: input.legalBasis ?? null,
  });
  return { circleId };
}

/**
 * The next signature of an open circle, inside the caller's transaction, by a signer whose secret was checked just before: refused
 * out of his turn, on a circle closed, or once the stored document is not the one the circle was opened on.
 */
export async function signInTransaction(
  tx: Prisma.TransactionClient,
  input: { readonly circleId: string; readonly signer: CircleSignerRef; readonly actor: EventActor | null; readonly legalBasis?: LegalBasis | null },
): Promise<{ readonly ok: true; readonly completed: boolean } | { readonly ok: false; readonly reason: 'NOT_YOUR_TURN' | 'CIRCLE_CLOSED' | 'DOCUMENT_CHANGED' }> {
  const { circleId, signer, actor } = input;
  await tx.$queryRaw`SELECT id FROM "SignatureCircle" WHERE id = ${circleId}::uuid FOR UPDATE`;
  const circle = await tx.signatureCircle.findUnique({ where: { id: circleId }, include: { _count: { select: { signatures: true } }, document: { select: { caseFileId: true, storageKey: true } } } });
  if (circle?.status !== 'OPEN') return { ok: false, reason: 'CIRCLE_CLOSED' };
  const signers = circle.signers as unknown as StoredSigner[];
  const position = circle._count.signatures;
  if (signers[position]?.roleAssignmentId !== signer.roleAssignmentId) return { ok: false, reason: 'NOT_YOUR_TURN' };
  const now = clock.now();
  const signed = signCircle(
    { documentSha256: circle.documentSha256, signers: signers.map((s) => ({ userId: s.userId, role: s.role })), signedCount: position, status: 'OPEN', nextSigner: signers[position] ?? null },
    { signer: { userId: signer.userId, role: signer.role }, documentSha256: (await documentBytes(circle.document))?.sha256 ?? '0'.repeat(64), at: now },
  );
  if (!signed.ok) return { ok: false, reason: signed.reason };
  await writeSignature(tx, { circleId, documentId: circle.documentId, documentSha256: circle.documentSha256, position, signer, now, caseFileId: circle.document.caseFileId, actor, legalBasis: input.legalBasis ?? null, completes: signed.circle.status === 'COMPLETED' });
  return { ok: true, completed: signed.circle.status === 'COMPLETED' };
}

async function writeSignature(
  tx: Prisma.TransactionClient,
  input: {
    readonly circleId: string;
    readonly documentId: string;
    readonly documentSha256: string;
    readonly position: number;
    readonly signer: CircleSignerRef;
    readonly now: Date;
    readonly caseFileId: string;
    readonly actor: EventActor | null;
    readonly legalBasis: LegalBasis | null;
    readonly completes: boolean;
  },
): Promise<void> {
  const { circleId, documentId, position, signer, now, caseFileId, actor, legalBasis } = input;
  const record = await signatureProvider().sign({ documentSha256: input.documentSha256, signerUserId: signer.userId, signerRole: signer.role, circleId, position, at: now });
  await tx.signature.create({
    data: {
      circleId,
      position,
      signerUserId: signer.userId,
      signerRoleAssignmentId: signer.roleAssignmentId,
      signerRole: signer.role,
      documentSha256: record.documentSha256,
      signedAt: record.signedAt,
      provider: signatureProvider().component.implementation === 'simulated' ? 'SIMULATED' : 'QUALIFIED',
      providerRef: record.providerRef,
    },
  });
  if (input.completes) await tx.signatureCircle.update({ where: { id: circleId }, data: { status: 'COMPLETED', completedAt: now } });
  await appendEvent(tx, {
    action: 'signature.signed',
    details: { circleId, documentId, position, documentSha256: record.documentSha256, provider: record.simulated ? 'SIMULATED' : 'QUALIFIED' },
    caseFileId,
    actor,
    legalBasis,
  });
  if (input.completes) await appendEvent(tx, { action: 'signature.circle.completed', details: { circleId, documentId }, caseFileId, actor, legalBasis });
}

/** Voids, inside the caller's transaction, a circle whose document is given back unsigned by its next signer (lot 5ج): what was signed signs nothing more. */
export async function voidReturnedCircle(tx: Prisma.TransactionClient, input: { readonly circleId: string; readonly documentId: string; readonly documentSha256: string; readonly caseFileId: string; readonly actor: EventActor | null; readonly legalBasis?: LegalBasis | null }): Promise<void> {
  const { circleId, documentId, caseFileId, actor } = input;
  await tx.signatureCircle.update({ where: { id: circleId }, data: { status: 'VOIDED', voidReason: 'RETURNED' } });
  await appendEvent(tx, { action: 'signature.circle.voided', details: { circleId, documentId, reason: 'RETURNED', currentSha256: input.documentSha256 }, caseFileId, actor, legalBasis: input.legalBasis ?? null });
}

/**
 * Signs, inside the caller's transaction, a document with a single signer whose
 * secret was checked just before (the filing of an application, art. 76): the
 * circle is opened, signed and completed at once, on the document's hash.
 */
export async function signAloneInTransaction(tx: Prisma.TransactionClient, input: CircleInTransaction & { readonly signer: CircleSignerRef }): Promise<{ circleId: string }> {
  const { circleId } = await openCircleInTransaction(tx, { ...input, signers: [input.signer] });
  await writeSignature(tx, { ...input, circleId, position: 0, now: clock.now(), legalBasis: input.legalBasis ?? null, completes: true });
  return { circleId };
}

/**
 * Builds, inside the caller's transaction, the completed circle of a document from a signature made
 * earlier for it (decision 120: the lawyer signs his application before its fee, and the file is born
 * when the fee is paid). The circle takes the identifier the provider signed for, and the signature its
 * signer, role, time and reference, so that it verifies as it was made. The caller verified the
 * signature with its provider before its transaction (memo row 33); no secret is asked here.
 */
export async function completeCircleFromPriorSignature(
  tx: Prisma.TransactionClient,
  input: {
    documentId: string;
    caseFileId: string;
    purpose: string;
    prior: {
      readonly circleId: string;
      readonly signerUserId: string;
      readonly signerRoleAssignmentId: string;
      readonly signerRole: RoleCode;
      readonly documentSha256: string;
      readonly signedAt: Date;
      readonly provider: string;
      readonly providerRef: string;
    };
    actor: EventActor | null;
    legalBasis?: LegalBasis | null;
  },
): Promise<{ circleId: string }> {
  const legalBasis = input.legalBasis ?? null;
  const { prior } = input;
  const signers: StoredSigner[] = [{ userId: prior.signerUserId, roleAssignmentId: prior.signerRoleAssignmentId, role: prior.signerRole }];
  openCircle({ documentSha256: prior.documentSha256, signers: signers.map((s) => ({ userId: s.userId, role: s.role })) });
  const now = clock.now();
  await tx.signatureCircle.create({
    data: { id: prior.circleId, documentId: input.documentId, purpose: input.purpose, signers: asJson(signers), documentSha256: prior.documentSha256, openedAt: prior.signedAt },
  });
  await appendEvent(tx, {
    action: 'signature.circle.opened',
    details: { circleId: prior.circleId, documentId: input.documentId, documentSha256: prior.documentSha256, signers: 1, purpose: input.purpose },
    caseFileId: input.caseFileId,
    actor: input.actor,
    legalBasis,
  });
  await tx.signature.create({
    data: {
      circleId: prior.circleId,
      position: 0,
      signerUserId: prior.signerUserId,
      signerRoleAssignmentId: prior.signerRoleAssignmentId,
      signerRole: prior.signerRole,
      documentSha256: prior.documentSha256,
      signedAt: prior.signedAt,
      provider: prior.provider,
      providerRef: prior.providerRef,
    },
  });
  await tx.signatureCircle.update({ where: { id: prior.circleId }, data: { status: 'COMPLETED', completedAt: now } });
  await appendEvent(tx, {
    action: 'signature.signed',
    details: { circleId: prior.circleId, documentId: input.documentId, position: 0, documentSha256: prior.documentSha256, provider: prior.provider },
    caseFileId: input.caseFileId,
    actor: input.actor,
    legalBasis,
  });
  await appendEvent(tx, { action: 'signature.circle.completed', details: { circleId: prior.circleId, documentId: input.documentId }, caseFileId: input.caseFileId, actor: input.actor, legalBasis });
  return { circleId: prior.circleId };
}

/** Locks the signing of the account, once for a burst of wrong secrets, and says so in the log and to its holder (IR-29). */
async function lockSigning(userId: string, identifierHash: string): Promise<void> {
  await eventTransaction(async (tx) => {
    const now = clock.systemNow();
    if (await tx.lockout.findFirst({ where: { identifierHash, bucket: DEFAULT_BUCKET.storage, until: { gt: now } }, select: { id: true } })) return;
    const until = new Date(now.getTime() + SECURITY_POLICY.signaturePin.lockMs);
    await tx.lockout.create({ data: { identifierHash, bucket: DEFAULT_BUCKET.storage, cause: 'SIGNING_SECRET', createdAt: now, until } });
    await appendEvent(tx, { action: 'signature.secret.locked', details: { userId, until: until.toISOString() }, actor: { userId, roleAssignmentId: null, role: null, viaDemoSwitch: false } });
    await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.signature.locked', params: { date: formatMoroccoDate(until), time: formatMoroccoTime(until) } });
  });
}

async function lastEndedLockForSigning(identifierHash: string): Promise<Date | null> {
  const row = await getDb().lockout.findFirst({
    where: { identifierHash, bucket: DEFAULT_BUCKET.storage, cause: 'SIGNING_SECRET', until: { lte: clock.systemNow() } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return row ? new Date(row.createdAt.getTime() + 1) : null;
}

export interface SignatureView {
  readonly signatureId: string;
  readonly circleId: string;
  readonly position: number;
  readonly signerUserId: string;
  readonly signerRole: string;
  readonly signedAt: Date;
  readonly simulated: boolean;
  readonly status: 'VALID' | 'DOCUMENT_CHANGED' | 'INVALID';
}

/** «التحقق من التوقيع»: every signature of the document against its current bytes. */
export async function verifyDocumentSignatures(documentId: string, actor: EventActor | null = null): Promise<SignatureView[]> {
  const doc = await getDb().document.findUnique({ where: { id: documentId }, select: { storageKey: true, caseFileId: true } });
  if (!doc) return [];
  const current = await documentBytes(doc);
  const currentSha = current?.sha256 ?? '0'.repeat(64);
  const signatures = await getDb().signature.findMany({
    where: { circle: { documentId } },
    orderBy: [{ circleId: 'asc' }, { position: 'asc' }],
  });
  const views: SignatureView[] = [];
  for (const s of signatures) {
    // Who signed, with which role, where and when: from the row, never from the reference (review P1-S-09).
    const status = await signatureProvider().verify(
      {
        documentSha256: s.documentSha256,
        providerRef: s.providerRef,
        signedAt: s.signedAt,
        signerUserId: s.signerUserId,
        signerRole: s.signerRole,
        circleId: s.circleId,
        position: s.position,
      },
      currentSha,
    );
    views.push({
      signatureId: s.id,
      circleId: s.circleId,
      position: s.position,
      signerUserId: s.signerUserId,
      signerRole: s.signerRole,
      signedAt: s.signedAt,
      simulated: s.provider === 'SIMULATED',
      status,
    });
  }
  await appendStandaloneEvent({
    action: 'signature.verified',
    details: { documentId, valid: views.filter((v) => v.status === 'VALID').length, changed: views.filter((v) => v.status !== 'VALID').length },
    caseFileId: doc.caseFileId,
    actor,
  });
  return views;
}

