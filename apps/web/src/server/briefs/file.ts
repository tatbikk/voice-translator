import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { briefClaimsIssue, briefKindAllowed, concludes, moroccoDay, SECURITY_POLICY, stripInvisible, type BriefKind, type CaseSnapshot, type LegalBasis, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { createCaseDocument } from '../documents/service';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { sha256Schema } from '../http/schemas';
import { enqueue } from '../jobs/queue';
import { createNotification } from '../notifications/service';
import { ClaimPayment, claimsOf, recordClaims, settleClaimsFee, type ClaimPaymentInput } from './claims';
import { briefContentDigest, paragraphsOf } from './drafts';
import { textSha256 } from './text-hash';

// The acts that file a brief (Phase 4, lot 4ب; arts. 103, 628 and 631): «إيداع مذكرة» by counsel from his draft, and
// «إيداع ورقي» by the registration clerk from the scan of a paper brief, the place of its original stated (س63). Each
// is signed with its author's secret (checked before the transaction) and files, in one transaction, the brief, the
// document it was filed as and its exhibits, all «لم تبلغ بعد»: read by the court and by whoever stands for the party
// that filed them (visibility PARTY_AND_COURT; core: documentVisible, briefVisible) until the rapporteur serves them
// (lot 4ج). A brief that claims pays the court fee of its claims with its filing (lot 4ط, briefs/claims.ts). Its event names identifiers and counts, never the text. «إنهاء النيابة» is the rapporteur's (decision 100).

type Tx = Prisma.TransactionClient;

export const FileBriefBody = z.strictObject({ draftId: z.uuid(), contentSha256: sha256Schema.optional(), payment: ClaimPayment.optional(), secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional() });
export const FilePaperBriefBody = FileBriefBody.extend({
  originalLocation: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(300)),
});
export const EndRepresentationBody = z.strictObject({
  representationId: z.uuid(),
  reason: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(2000)),
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
});

type FailedClaimFee = Extract<Awaited<ReturnType<typeof settleClaimsFee>>, { readonly ok: false }>['record'];
export type FileOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode; readonly record?: FailedClaimFee };
const refuse = (reason: string, status: number, code: ErrorCode) => ({ ok: false, reason, status, code }) as const;

export interface FiledBrief {
  readonly briefId: string;
  readonly partyId: string;
  readonly filedAt: Date;
  /** the hash of its numbered paragraphs (F4-07), when it has a text */
  readonly textSha256: string | null;
  /** filed once the case was declared ready: kept, marked, never served (art. 106, paras. 2 and 3) */
  readonly afterReady: boolean;
  /** whether it concludes, and so meets its party's time to reply; a claim alone does not (lot 4ط) */
  readonly concludes: boolean;
  readonly kind: BriefKind;
  readonly claims: number;
  /** the court fee paid with it for its claims, null when it claims nothing */
  readonly fee: { readonly amountCents: number; readonly operationRef: string; readonly paidAt: string } | null;
  readonly documents: readonly { readonly id: string; readonly sha256: string; readonly title: string | null }[];
}

export async function fileBrief(
  tx: Tx,
  input: {
    readonly caseFileId: string;
    readonly snapshot: CaseSnapshot;
    readonly subject: UserSubject;
    readonly actor: EventActor;
    readonly now: Date;
    readonly draftId: string;
    readonly channel: 'ELECTRONIC' | 'PAPER';
    readonly originalLocation: string | null;
    readonly payment: ClaimPaymentInput | null;
    /** the digest of the draft as its author was shown it: required for one an assistant prepared (lot 4ي, R4J-1) */
    readonly contentSha256: string | null;
    readonly legalBasis: LegalBasis;
  },
): Promise<FileOutcome<FiledBrief>> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  // Locked: a draft is filed once, whatever the requests racing on it.
  await tx.$queryRaw`SELECT id FROM "BriefDraft" WHERE id = ${input.draftId}::uuid FOR UPDATE`;
  const draft = await tx.briefDraft.findUnique({
    where: { id: input.draftId },
    include: { exhibits: { where: { removedAt: null }, orderBy: { position: 'asc' } } },
  });
  // Another's draft, a draft of another file or channel, a draft filed: one that does not exist for him.
  if (!draft || draft.caseFileId !== caseFileId || draft.ownerUserId !== subject.userId || draft.channel !== input.channel || draft.filedAt !== null) {
    return refuse('DRAFT', 404, 'NOT_FOUND');
  }
  if (input.contentSha256 === null ? draft.preparedByUserId !== null : input.contentSha256 !== briefContentDigest(draft)) return refuse('DRAFT_CHANGED', 409, 'DRAFT_CHANGED');
  const party = input.snapshot.parties.find((p) => p.partyId === draft.partyId);
  if (!party) return refuse('PARTY', 404, 'NOT_FOUND');
  // Counsel files for the party he represents now (his representation may have ended since the draft was opened).
  if (input.channel === 'ELECTRONIC' && !party.counselUserIds.includes(subject.userId)) return refuse('NOT_COUNSEL', 403, 'FORBIDDEN');
  const paragraphs = paragraphsOf(draft.paragraphs);
  const hasMain = draft.mainStorageKey !== null && draft.mainSha256 !== null && draft.mainMediaType !== null && draft.mainByteSize !== null;
  if (paragraphs.length === 0 && !hasMain) return refuse('EMPTY', 422, 'DRAFT_INCOMPLETE');
  if (input.channel === 'PAPER' && !hasMain) return refuse('NO_SCAN', 422, 'DRAFT_INCOMPLETE');
  if (!briefKindAllowed(draft.kind, party.side)) return refuse('KIND', 422, 'BRIEF_KIND_NOT_OF_PARTY');
  const claims = claimsOf(draft.claims);
  const issue = briefClaimsIssue(draft.kind, claims.length);
  if (issue) return refuse(issue, 422, issue);
  // Asked of the gateway last: every other refusal came before (lot 4ط).
  const settled = await settleClaimsFee({ draft, snapshot: input.snapshot, claims, payment: input.payment, now });
  if (!settled.ok) return settled;

  const documents: { id: string; sha256: string; title: string | null }[] = [];
  let mainDocumentId: string | null = null;
  const common = {
    caseFileId,
    channel: input.channel,
    paperOriginalLocation: input.originalLocation,
    depositedByUserId: subject.userId,
    depositedByPartyId: draft.partyId,
    depositedAt: now,
    generated: false,
    simulated: false,
    visibility: 'PARTY_AND_COURT',
  } as const;
  if (hasMain) {
    mainDocumentId = randomUUID();
    await createCaseDocument(
      tx,
      {
        ...common,
        id: mainDocumentId,
        storageKey: draft.mainStorageKey as string,
        sha256: draft.mainSha256 as string,
        byteSize: draft.mainByteSize as number,
        mediaType: draft.mainMediaType as string,
        docType: 'BRIEF',
        title: null,
        declaredNature: input.channel === 'PAPER' ? 'ORIGINAL' : null,
      },
      { actor, legalBasis },
    );
    documents.push({ id: mainDocumentId, sha256: draft.mainSha256 as string, title: null });
  }
  const briefId = randomUUID();
  const hash = paragraphs.length > 0 ? textSha256(paragraphs) : null;
  const afterReady = input.snapshot.status === 'READY';
  await tx.brief.create({
    data: {
      id: briefId,
      caseFileId,
      partyId: draft.partyId,
      draftId: draft.id,
      kind: draft.kind,
      channel: input.channel,
      ...(paragraphs.length > 0 ? { paragraphs } : {}),
      documentId: mainDocumentId,
      filedByUserId: subject.userId,
      filedAt: now,
      paperOriginalLocation: input.originalLocation,
      filedAfterReady: afterReady,
    },
  });
  for (const exhibit of draft.exhibits) {
    const id = randomUUID();
    await createCaseDocument(
      tx,
      {
        ...common,
        id,
        storageKey: exhibit.storageKey,
        sha256: exhibit.sha256,
        byteSize: exhibit.byteSize,
        mediaType: exhibit.mediaType,
        docType: 'BRIEF_EXHIBIT',
        title: exhibit.title,
        declaredNature: exhibit.declaredNature,
        briefId,
      },
      { actor, legalBasis },
    );
    documents.push({ id, sha256: exhibit.sha256, title: exhibit.title });
  }
  await tx.briefDraft.update({ where: { id: draft.id }, data: { filedAt: now, updatedAt: now } });
  await appendEvent(tx, {
    action: 'case.brief.filed',
    details: {
      caseFileId,
      briefId,
      partyId: draft.partyId,
      channel: input.channel,
      paragraphs: paragraphs.length,
      documents: documents.length,
      ...(hash !== null ? { textSha256: hash } : {}),
      ...(afterReady ? { afterReady } : {}),
    },
    caseFileId,
    actor,
    legalBasis,
  });
  await enqueue(tx, 'case.brief-receipt.print', { briefId, legalBasis });
  const fee = settled.fee
    ? await recordClaims(tx, { caseFileId, briefId, kind: draft.kind, party, channel: input.channel, payerUserId: subject.userId, claims, fee: settled.fee, actor, now })
    : null;
  return { ok: true, value: { briefId, partyId: draft.partyId, filedAt: now, textSha256: hash, afterReady, concludes: concludes(draft.kind), kind: draft.kind, claims: claims.length, fee, documents } };
}

/** «إنهاء النيابة» (decision 100): the rapporteur ends a representation of the file, with its reason; the lawyer is told. */
export async function endRepresentation(
  tx: Tx,
  input: {
    readonly caseFileId: string;
    readonly subject: UserSubject;
    readonly actor: EventActor;
    readonly now: Date;
    readonly representationId: string;
    readonly reason: string;
    readonly legalBasis: LegalBasis;
  },
): Promise<FileOutcome<{ partyId: string; lawyerUserId: string }>> {
  const { caseFileId, now } = input;
  const representation = await tx.representation.findUnique({
    where: { id: input.representationId },
    select: { id: true, endedAt: true, lawyerUserId: true, party: { select: { id: true, caseFileId: true } } },
  });
  if (!representation || representation.party.caseFileId !== caseFileId) return refuse('REPRESENTATION', 404, 'NOT_FOUND');
  if (representation.endedAt !== null) return refuse('ENDED', 409, 'NO_CHANGE');
  await tx.representation.update({ where: { id: representation.id }, data: { endedAt: now, endedByUserId: input.subject.userId, endReason: input.reason } });
  await appendEvent(tx, {
    action: 'case.counsel.ended',
    details: { caseFileId, partyId: representation.party.id, representationId: representation.id },
    caseFileId,
    actor: input.actor,
    legalBasis: input.legalBasis,
  });
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  // The lawyer is told in his space, without a link to the file he may no longer open.
  await createNotification(tx, {
    userId: representation.lawyerUserId,
    kind: 'INFORMATION',
    templateKey: 'notifications.case.counsel-ended',
    params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, day: moroccoDay(now) },
    caseFileId,
  });
  return { ok: true, value: { partyId: representation.party.id, lawyerUserId: representation.lawyerUserId } };
}
