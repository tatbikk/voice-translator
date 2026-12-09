import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ACTIONS, addDays, moroccoDay, stripInvisible, type DeadlineCode, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { inspectUpload, uploadTitle, type UploadType } from '../uploads/inspect';
import type { LimitStatements } from './effects';

// «تسجيل شهادة تسليم ورقية» (Phase 3, lot «سجل الأعطال والشهادة الورقية»; art. 85; arts. 83, 84 and 86; RV-01; open
// question 96). When the certificate of an envelope dispatched by the clerk, the administrative way or registered
// mail comes back signed, the notification clerk of the file's court records it: its outcome (one of the three, as
// the bailiff's: decision 105), what art. 85 requires for that outcome, and its scan, which joins the file. Once per
// envelope: the envelope leaves «موزع» with it (and the database writes a certificate once).
//   - «سلم» establishes the service of a summons for its party, and opens what the service of the envelope opens
//     (the warning's limit, the days the judge fixed from the day of delivery: art. 77, opensOnService);
//   - «رفض التسلم» opens the tenth day after the refusal (art. 85); the deemed service on that day is lot 6's;
//   - «تعذر التبليغ», unknown at the address or moved from it (art. 86), establishes the failed service of a summons.
// The names and identity numbers stay in the certificate's row and its scan; the events carry codes and identifiers.

type Tx = Prisma.TransactionClient;

export const PAPER_CHANNELS = ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const;
export type PaperOutcome = 'served' | 'refused' | 'failed';

/** Who received the summons (art. 84): the person, one who lives with him, the legal representative of a legal person or who stands for him, its registry office. */
export const RECIPIENT_CAPACITIES = ['SELF', 'COHABITANT', 'LEGAL_REPRESENTATIVE', 'SUBSTITUTE', 'REGISTRY_OFFICE'] as const;
/** The recipient's signature (art. 85, item 3): signed, or the agent noted that he could not or refused to sign. */
export const RECIPIENT_SIGNATURES = ['SIGNED', 'UNABLE', 'REFUSED'] as const;
/** The two grounds of impossible service (art. 86; decision 105). */
export const FAILURE_GROUNDS = ['UNKNOWN_AT_ADDRESS', 'MOVED'] as const;

const ACCEPTED: readonly UploadType[] = ['pdf', 'jpeg', 'png'];

const personName = z.string().transform(stripInvisible).pipe(z.string().trim().min(2).max(120));
const Query = z.strictObject({
  name: z.string().min(1).max(255),
  envelopeId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  // The agent signed the certificate before returning it (art. 85, second paragraph).
  agentSigned: z.literal('true'),
  recipientName: personName.optional(),
  recipientIdNumber: z.string().trim().regex(/^[A-Za-z0-9]{1,20}$/).optional(),
  identityRefused: z.enum(['true', 'false']).optional(),
  recipientCapacity: z.enum(RECIPIENT_CAPACITIES).optional(),
  recipientSignature: z.enum(RECIPIENT_SIGNATURES).optional(),
  ground: z.enum(FAILURE_GROUNDS).optional(),
});

export interface PaperCertificateInput {
  readonly envelopeId: string;
  readonly occurredAt: Date;
  readonly recipientName: string | null;
  readonly recipientIdNumber: string | null;
  readonly identityRefused: boolean;
  readonly recipientCapacity: string | null;
  readonly recipientSignature: string | null;
  readonly ground: (typeof FAILURE_GROUNDS)[number] | null;
  readonly scan: { readonly documentId: string; readonly storageKey: string; readonly sha256: string; readonly byteSize: number; readonly mediaType: string; readonly title: string | null };
}

export type Refused = { readonly ok: false; readonly status: number; readonly code: ErrorCode; readonly reason: string };
const refused = (reason: string, status = 422, code: ErrorCode = 'INVALID_INPUT'): Refused => ({ ok: false, status, code, reason });

/**
 * Validation outside the transaction: what art. 85 requires for the outcome, then the scan, stored under a
 * generated key before any row points at it (documents/service.ts).
 */
export async function preparePaperCertificate(
  outcome: PaperOutcome,
  query: Readonly<Record<string, string>>,
  bytes: Uint8Array | null,
  caseFileId: string,
): Promise<{ ok: true; value: PaperCertificateInput } | Refused> {
  const parsed = Query.safeParse(query);
  if (!parsed.success) return refused('QUERY');
  const q = parsed.data;
  const identityRefused = q.identityRefused === 'true';
  if (outcome === 'served' && (!q.recipientName || !q.recipientCapacity || !q.recipientSignature)) return refused('ART_85_SERVED');
  // A refusal names the person and his identity number, or notes that he refused to state them (art. 85, fourth paragraph).
  if (outcome === 'refused' && !identityRefused && (!q.recipientName || !q.recipientIdNumber)) return refused('ART_85_REFUSED');
  if (outcome === 'failed' && !q.ground) return refused('ART_86_GROUND');
  if (outcome !== 'failed' && q.ground) return refused('GROUND_OF_ANOTHER_OUTCOME');
  const scan = bytes ?? new Uint8Array();
  if (scan.byteLength === 0) return refused('EMPTY', 415, 'FILE_TYPE_MISMATCH');
  const inspected = inspectUpload(scan, { declaredName: q.name, accept: ACCEPTED });
  if (!inspected.ok) {
    const status = inspected.reason === 'UNSAFE' ? 422 : 415;
    const code: ErrorCode = inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : inspected.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED';
    return refused(inspected.reason, status, code);
  }
  const documentId = randomUUID();
  const storageKey = `cases/${caseFileId}/${documentId}`;
  await documentStore().put(storageKey, scan, inspected.mediaType);
  return {
    ok: true,
    value: {
      envelopeId: q.envelopeId,
      occurredAt: new Date(q.occurredAt),
      recipientName: outcome === 'failed' ? null : (q.recipientName ?? null),
      recipientIdNumber: outcome === 'failed' ? null : (q.recipientIdNumber ?? null),
      identityRefused: outcome === 'refused' && identityRefused,
      recipientCapacity: outcome === 'served' ? (q.recipientCapacity ?? null) : null,
      recipientSignature: outcome === 'served' ? (q.recipientSignature ?? null) : null,
      ground: outcome === 'failed' ? (q.ground ?? null) : null,
      scan: { documentId, storageKey, sha256: sha256Hex(scan), byteSize: scan.byteLength, mediaType: inspected.mediaType, title: uploadTitle(q.name) },
    },
  };
}

/** The order whose service opens a limit, by the purpose of its envelope (transitions.ts «opensOnService»). */
const ORDER_OF_PURPOSE: Readonly<Record<string, string>> = { CURE_DEFECTS: 'case.order.cure-defects' };

const ENVELOPE_STATUS = { served: 'SERVED', refused: 'REFUSED' } as const;

export type RecordOutcome =
  | {
      readonly ok: true;
      readonly documentId: string;
      readonly partyId: string;
      /** the party of a summons, for its declared party facts; null for a warning */
      readonly factsParty: string | null;
      readonly onService: readonly DeadlineCode[];
      readonly limits: LimitStatements;
    }
  | Refused;

export async function recordPaperCertificate(
  tx: Tx,
  input: { caseFileId: string; outcome: PaperOutcome; value: PaperCertificateInput; userId: string; actor: EventActor; now: Date; legalBasis: LegalBasis },
): Promise<RecordOutcome> {
  const { caseFileId, outcome, value, actor, now, legalBasis } = input;
  await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${value.envelopeId}::uuid FOR UPDATE`;
  const envelope = await tx.envelope.findFirst({
    where: { id: value.envelopeId, caseFileId },
    select: { id: true, partyId: true, purpose: true, channel: true, status: true, dispatchedAt: true, fixedDays: true, certificate: { select: { id: true } } },
  });
  if (!envelope || !(PAPER_CHANNELS as readonly string[]).includes(envelope.channel) || envelope.status !== 'DISPATCHED' || envelope.certificate !== null || !envelope.dispatchedAt) {
    return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  }
  if (envelope.purpose !== 'SUMMONS' && envelope.purpose !== 'CURE_DEFECTS') return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  // The delivery, the refusal or the attempt happened after the dispatch and not after now.
  if (value.occurredAt.getTime() > now.getTime() || value.occurredAt.getTime() < envelope.dispatchedAt.getTime()) return refused('OCCURRED_AT');

  const recorded = outcome === 'failed' ? (value.ground === 'MOVED' ? 'FAILED_MOVED' : 'FAILED_UNKNOWN') : ENVELOPE_STATUS[outcome];
  await createCaseDocument(
    tx,
    {
      id: value.scan.documentId,
      caseFileId,
      storageKey: value.scan.storageKey,
      sha256: value.scan.sha256,
      byteSize: value.scan.byteSize,
      mediaType: value.scan.mediaType,
      docType: 'DELIVERY_CERTIFICATE',
      title: value.scan.title,
      declaredNature: 'ORIGINAL',
      channel: 'PAPER',
      depositedByUserId: input.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: false,
      simulated: false,
      // Joined to the file (art. 85): open to whoever the file is open to (conception, line 263).
      visibility: 'CASE',
    },
    { actor, legalBasis },
  );
  await tx.deliveryCertificate.create({
    data: {
      id: randomUUID(),
      envelopeId: envelope.id,
      recipientName: value.recipientName,
      recipientIdNumber: value.recipientIdNumber,
      recipientCapacity: value.recipientCapacity,
      identityRefused: value.identityRefused,
      occurredAt: value.occurredAt,
      signature: value.recipientSignature ?? 'AGENT_ONLY',
      outcome: recorded,
      recordedByUserId: input.userId,
      recordedAt: now,
      source: 'PAPER',
      documentId: value.scan.documentId,
    },
  });
  const changed = await tx.envelope.updateMany({
    where: { id: envelope.id, status: 'DISPATCHED' },
    data: { status: recorded, ...(outcome === 'served' ? { servedAt: value.occurredAt } : {}) },
  });
  if (changed.count !== 1) return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  await appendEvent(tx, {
    action: 'case.certificate.recorded',
    details: {
      caseFileId,
      envelopeId: envelope.id,
      partyId: envelope.partyId,
      purpose: envelope.purpose,
      channel: envelope.channel as (typeof PAPER_CHANNELS)[number],
      outcome: recorded,
      documentId: value.scan.documentId,
    },
    caseFileId,
    actor,
    legalBasis,
  });

  const factsParty = envelope.purpose === 'SUMMONS' && outcome !== 'refused' ? envelope.partyId : null;
  const limits: LimitStatements =
    outcome === 'refused' ? { DEEMED_SERVICE_AFTER_REFUSAL: [{ partyId: envelope.partyId, trigger: value.occurredAt, electronic: false }] } : {};
  let onService: readonly DeadlineCode[] = [];
  if (outcome === 'served') {
    const order = ORDER_OF_PURPOSE[envelope.purpose];
    onService = order ? (ACTIONS[order]?.procedure?.opensOnService ?? []) : [];
    if (onService.length > 0) {
      if (envelope.fixedDays === null) return refused('NO_FIXED_DAYS', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
      const fixedDate = addDays(moroccoDay(value.occurredAt), envelope.fixedDays);
      for (const code of onService) (limits as Record<string, unknown>)[code] = [{ partyId: envelope.partyId, trigger: value.occurredAt, electronic: false, fixedDate }];
    }
  }
  return { ok: true, documentId: value.scan.documentId, partyId: envelope.partyId, factsParty, onService, limits };
}
