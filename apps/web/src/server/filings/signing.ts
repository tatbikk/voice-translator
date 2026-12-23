import 'server-only';
import { randomUUID } from 'node:crypto';
import { filesForHimself, filingReady, lawArticles, signatureBinding, type UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { asJson } from '../json';
import { signatureProvider } from '../signature/provider';
import { checkSigningSecret } from '../signature/service';
import { bindingInputOf, checksOf, coveringIntent, draftBindingDigest, loadDraft, parseCard, type DraftWithParts } from './drafts';
import { prepareRegistration, refusedFiling, registerInTransaction, registrationBlocker, type Refusal, type Registered } from './registration';

// «التوقيع والإيداع» on the electronic channel (decision 120): on screen 5,
// «فحص المقال والتوقيع», the lawyer (or the litigant who files for himself, with
// his declaration of art. 627) signs the fixed copy of his application
// with his signing secret, before «أداء الرسوم القضائية». The signature is an
// act of its own, kept in "FilingSignature" with the digest of what it is bound
// to (core signatureBinding): the copy, the court, the case type, the whole
// card, the bailiff and the documents with their nature. Nothing is registered
// yet: the payment that succeeds registers the file, with the circle built from
// this signature. Signing again voids the earlier signature. A draft whose fee
// is paid already (paid before the deployment of this order, or left
// unregistered by a blocker the sweep recorded) is registered at once, in the
// transaction of its signature.
//
// The secret is checked first, outside any transaction: its attempts count even
// if the signing fails, three wrong lock it (decision 39; memo row 34). Then the
// copy's bytes in the store must still have its hash (memo row 20), and the
// provider signs that hash for a circle allocated here, outside the transaction.
// Under the draft's lock, the draft must still be what was signed, and nothing
// that would stop its registration may stand.

export type SignOutcome = { readonly ok: true; readonly signatureId: string; readonly registered: Registered | null } | Refusal;

export async function signDraft(draftId: string, subject: UserSubject, secret: string | null, actor: EventActor, options: { readonly eServiceAccepted?: boolean; readonly contentSha256?: string | null } = {}): Promise<SignOutcome> {
  const draft = await loadDraft(draftId);
  if (!draft) return refusedFiling(draftId, actor, 404, 'NOT_FOUND');
  if (draft.channel !== 'ELECTRONIC' || draft.status !== 'DRAFT') return refusedFiling(draftId, actor, 409, draft.status === 'DRAFT' ? 'DRAFT_INCOMPLETE' : 'ALREADY_FILED');
  // The digest of the draft as it was shown to him: what an assistant prepared (lot 4ي, R4J-1) is signed as the lawyer read it,
  // never as it was changed since; asked again under the lock below, where the draft must still be this one.
  const seen = options.contentSha256 ?? null;
  if (seen === null ? draft.preparedByUserId !== null : seen !== draftBindingDigest(draft)) return refusedFiling(draftId, actor, 409, 'DRAFT_CHANGED');
  const now = clock.now();
  // A litigant who files for himself declares, with his signature, that he accepts electronic service
  // (art. 627; decision 120, lot 3; memo row 39): explicit in the request, never assumed. Asked before
  // the secret, which a refused declaration does not spend.
  const litigant = filesForHimself(subject.role);
  if (litigant && options.eServiceAccepted !== true) return refusedFiling(draftId, actor, 422, 'ESERVICE_DECLARATION_REQUIRED');

  // 1. Nothing blocks the filing: «فحص المقال» says so first.
  if (!filingReady(await checksOf(draft, now))) return refusedFiling(draftId, actor, 409, 'DRAFT_INCOMPLETE');
  const copy = draft.documents.find((d) => d.kind === 'APPLICATION_COPY');
  if (!copy) return refusedFiling(draftId, actor, 409, 'DRAFT_INCOMPLETE');

  // 2. The signature (art. 76): the secret before anything else.
  if (!secret) return refusedFiling(draftId, actor, 422, 'SIGNING_SECRET_INVALID');
  const checked = await checkSigningSecret(subject.userId, secret);
  if (checked === 'LOCKED') return refusedFiling(draftId, actor, 423, 'SIGNING_LOCKED');
  if (checked === 'NO_SECRET') return refusedFiling(draftId, actor, 409, 'NO_SIGNING_SECRET');
  if (checked === 'INVALID_SECRET') return refusedFiling(draftId, actor, 422, 'SIGNING_SECRET_INVALID');

  // 3. The copy signed is the one the lawyer saw, and what a registration reads is in force.
  const preparation = await prepareRegistration(draft, now);
  if (!preparation.ok) return refusedFiling(draftId, actor, preparation.status, preparation.code);
  const { prepared } = preparation;

  // 4. The provider signs the copy's hash, for the circle the file's application will carry.
  const binding = bindingInputOf(draft);
  const bindingDigest = draftBindingDigest(draft);
  const circleId = randomUUID();
  const provider = signatureProvider();
  const record = await provider.sign({ documentSha256: copy.sha256, signerUserId: subject.userId, signerRole: subject.role, circleId, position: 0, at: now });
  const providerName = record.simulated ? 'SIMULATED' : 'QUALIFIED';

  const result = await eventTransaction(async (tx): Promise<SignOutcome> => {
    // 5. Under the draft's lock: still open, still what was signed, nothing standing in the way.
    await tx.$queryRaw`SELECT id FROM "FilingDraft" WHERE id = ${draftId}::uuid FOR UPDATE`;
    const fresh = (await loadDraft(draftId, tx)) as DraftWithParts;
    if (fresh.status !== 'DRAFT') return { ok: false, status: 409, code: 'ALREADY_FILED' };
    if (draftBindingDigest(fresh) !== bindingDigest) return { ok: false, status: 409, code: 'DRAFT_CHANGED' };
    const blocker = await registrationBlocker(tx, fresh, prepared, now, null);
    if (blocker) return { ok: false, status: 409, code: blocker === 'UNSIGNED' ? 'DRAFT_CHANGED' : blocker };
    const legalBasis = prepared.legalBasis;

    // Signing again replaces the earlier signature: voided first, with its event (one stands at a time).
    const earlier = await tx.filingSignature.findMany({ where: { draftId, voidedAt: null, caseFileId: null }, select: { id: true } });
    for (const old of earlier) {
      await tx.filingSignature.update({ where: { id: old.id }, data: { voidedAt: now, voidReason: 'SUPERSEDED' } });
      await appendEvent(tx, { action: 'filing.signature.voided', details: { draftId, signatureId: old.id, reason: 'SUPERSEDED' }, actor, legalBasis });
    }
    const signatureId = randomUUID();
    const row = await tx.filingSignature.create({
      data: {
        id: signatureId,
        draftId,
        filingDocumentId: copy.id,
        documentSha256: record.documentSha256,
        bindingDigest,
        binding: asJson(signatureBinding(binding)),
        circleId,
        signerUserId: subject.userId,
        signerRoleAssignmentId: subject.roleAssignmentId,
        signerRole: subject.role,
        provider: providerName,
        providerRef: record.providerRef,
        signedAt: record.signedAt,
        eServiceAcceptedAt: litigant ? now : null,
      },
    });
    await appendEvent(tx, {
      action: 'filing.signed',
      details: { draftId, signatureId, circleId, documentSha256: record.documentSha256, bindingDigest, provider: providerName },
      actor,
      legalBasis,
    });
    if (litigant) {
      // The declaration, dated by its own event, with identifiers only (memo row 41).
      await appendEvent(tx, { action: 'filing.eservice.declared', details: { draftId, signatureId }, actor, legalBasis: lawArticles(627) });
    }

    // 6. A draft whose fee is paid already is registered now, from this signature.
    const intent = coveringIntent(fresh, parseCard(fresh.card), fresh.intents);
    if (!intent?.payment) return { ok: true, signatureId, registered: null };
    const registered = await registerInTransaction(tx, {
      fresh,
      prepared,
      payment: { id: intent.payment.id, inputsDigest: intent.inputsDigest },
      signature: row,
      actor,
      now,
    });
    return { ok: true, signatureId, registered };
  });
  if (!result.ok) return refusedFiling(draftId, actor, result.status, result.code);
  return result;
}
