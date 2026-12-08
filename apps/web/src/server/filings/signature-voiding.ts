import 'server-only';
import type { LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { appendEvent, type EventActor } from '../events/append';
import { draftBindingDigest, loadDraft } from './drafts';

// The voiding of the lawyer's signature of a draft when what it is bound to
// changes (decision 115; Phase 2 memo, row 31). The digest read again on every
// read already refuses a signature that no longer matches its draft; the voiding
// says so in the event log, at the moment of the change, inside the transaction
// that changes it: every edit of the draft (its card, its court, its case type,
// its bailiff, its application, its documents) and the printing of a new fixed
// copy call it last. A payment opened for the voided signature lapses with it,
// with the reason UNSIGNED (decision 114, seventh): its page no longer offers to
// complete it.

type Tx = Prisma.TransactionClient;

export async function voidSignatureIfChanged(tx: Tx, draftId: string, actor: EventActor | null, legalBasis: LegalBasis | null): Promise<boolean> {
  const row = await tx.filingSignature.findFirst({ where: { draftId, voidedAt: null, caseFileId: null }, select: { id: true, bindingDigest: true } });
  if (!row) return false;
  const fresh = await loadDraft(draftId, tx);
  if (!fresh || fresh.status !== 'DRAFT' || row.bindingDigest === draftBindingDigest(fresh)) return false;
  const now = clock.now();
  await tx.filingSignature.update({ where: { id: row.id }, data: { voidedAt: now, voidReason: 'DRAFT_CHANGED' } });
  await appendEvent(tx, { action: 'filing.signature.voided', details: { draftId, signatureId: row.id, reason: 'DRAFT_CHANGED' }, actor, legalBasis });
  const pending = await tx.paymentIntent.findMany({ where: { draftId, status: 'PENDING' }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  for (const intent of pending) {
    const lapsed = await tx.paymentIntent.updateMany({ where: { id: intent.id, status: 'PENDING' }, data: { status: 'EXPIRED', completedAt: now } });
    if (lapsed.count === 1) await appendEvent(tx, { action: 'payment.expired', details: { intentId: intent.id, reason: 'UNSIGNED' }, actor, legalBasis });
  }
  return true;
}
