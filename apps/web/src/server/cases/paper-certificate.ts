import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { stripInvisible, type DeadlineCode, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { inspectUpload, uploadTitle, type UploadType } from '../uploads/inspect';
import { serviceStatements } from './deposit';
import { enqueue } from '../jobs/queue';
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
//
// Lot 6ب: the bailiff's certificate (envelope.certificate.*), written and signed by the envelope's bailiff in the
// platform (conception, «شهادة التسليم»), is validated and recorded here too, with the same fields and effects; the
// worker prints it (printBailiffCertificate). And the delivery to a territorial collectivity carries the visa of art. 84,
// third paragraph, on paper as from the bailiff.

type Tx = Prisma.TransactionClient;

export const PAPER_CHANNELS = ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const;
export type PaperOutcome = 'served' | 'refused' | 'failed';

/** Who received the summons (art. 84): the person, one who lives with him, the legal representative of a legal person or who stands for him, its registry office. */
export const RECIPIENT_CAPACITIES = ['SELF', 'COHABITANT', 'LEGAL_REPRESENTATIVE', 'SUBSTITUTE', 'REGISTRY_OFFICE'] as const;
/** The recipient's signature (art. 85, item 3): signed, or the agent noted that he could not or refused to sign. */
export const RECIPIENT_SIGNATURES = ['SIGNED', 'UNABLE', 'REFUSED'] as const;
/** The two grounds of impossible service (art. 86; decision 105). */
export const FAILURE_GROUNDS = ['UNKNOWN_AT_ADDRESS', 'MOVED'] as const;

/** Who visaed the service of a territorial collectivity (art. 84, third paragraph). */
export const LOCAL_AUTHORITY_VISAS = ['COUNCIL_PRESIDENT', 'DIRECTOR_GENERAL', 'SERVICES_DIRECTOR', 'REGISTRY_OFFICE'] as const;
export type LocalAuthorityVisa = (typeof LOCAL_AUTHORITY_VISAS)[number];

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
  localAuthorityVisa: z.enum(LOCAL_AUTHORITY_VISAS).optional(),
  // The clerk's signing secret (F3-20): checked by the executor before anything is stored, never kept.
  secret: z.string().max(200).optional(),
});

/** What the certificate states, whoever records it: the fields art. 85 requires for its outcome. */
export interface CertificateFields {
  readonly envelopeId: string;
  readonly occurredAt: Date;
  readonly recipientName: string | null;
  readonly recipientIdNumber: string | null;
  readonly identityRefused: boolean;
  readonly recipientCapacity: string | null;
  readonly recipientSignature: string | null;
  readonly ground: (typeof FAILURE_GROUNDS)[number] | null;
  readonly localAuthorityVisa: LocalAuthorityVisa | null;
}

interface RawFields {
  readonly occurredAt: string;
  readonly recipientName?: string | undefined;
  readonly recipientIdNumber?: string | undefined;
  readonly identityRefused: boolean;
  readonly recipientCapacity?: string | undefined;
  readonly recipientSignature?: string | undefined;
  readonly ground?: (typeof FAILURE_GROUNDS)[number] | undefined;
  readonly localAuthorityVisa?: LocalAuthorityVisa | undefined;
}

/** What art. 85 requires for the outcome (and art. 86 for impossible service); the visa only with a delivery. */
function fieldsOf(outcome: PaperOutcome, envelopeId: string, q: RawFields): { ok: true; value: CertificateFields } | Refused {
  if (outcome === 'served' && (!q.recipientName || !q.recipientCapacity || !q.recipientSignature)) return refused('ART_85_SERVED');
  // A refusal names the person and his identity number, or notes that he refused to state them (art. 85, fourth paragraph).
  if (outcome === 'refused' && !q.identityRefused && (!q.recipientName || !q.recipientIdNumber)) return refused('ART_85_REFUSED');
  if (outcome === 'failed' && !q.ground) return refused('ART_86_GROUND');
  if (outcome !== 'failed' && q.ground) return refused('GROUND_OF_ANOTHER_OUTCOME');
  if (outcome !== 'served' && q.localAuthorityVisa) return refused('ART_84_VISA');
  return {
    ok: true,
    value: {
      envelopeId,
      occurredAt: new Date(q.occurredAt),
      recipientName: outcome === 'failed' ? null : (q.recipientName ?? null),
      recipientIdNumber: outcome === 'failed' ? null : (q.recipientIdNumber ?? null),
      identityRefused: outcome === 'refused' && q.identityRefused,
      recipientCapacity: outcome === 'served' ? (q.recipientCapacity ?? null) : null,
      recipientSignature: outcome === 'served' ? (q.recipientSignature ?? null) : null,
      ground: outcome === 'failed' ? (q.ground ?? null) : null,
      localAuthorityVisa: outcome === 'served' ? (q.localAuthorityVisa ?? null) : null,
    },
  };
}

/** The bailiff's certificate (lot 6ب): a JSON body, his signing secret apart (checked by the executor). */
export const BailiffCertificateBody = z.strictObject({
  occurredAt: z.iso.datetime({ offset: true }),
  recipientName: personName.optional(),
  recipientIdNumber: z.string().trim().regex(/^[A-Za-z0-9]{1,20}$/).optional(),
  identityRefused: z.boolean().optional(),
  recipientCapacity: z.enum(RECIPIENT_CAPACITIES).optional(),
  recipientSignature: z.enum(RECIPIENT_SIGNATURES).optional(),
  ground: z.enum(FAILURE_GROUNDS).optional(),
  localAuthorityVisa: z.enum(LOCAL_AUTHORITY_VISAS).optional(),
  secret: z.string().min(1).max(200).optional(),
});

export function prepareBailiffCertificate(outcome: PaperOutcome, envelopeId: string, body: z.infer<typeof BailiffCertificateBody>): { ok: true; value: CertificateFields } | Refused {
  return fieldsOf(outcome, envelopeId, { ...body, identityRefused: body.identityRefused === true });
}

export interface PaperCertificateInput extends CertificateFields {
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
  const { secret: _secret, agentSigned: _signed, name: _name, envelopeId, identityRefused, ...q } = parsed.data;
  const fields = fieldsOf(outcome, envelopeId, { ...q, identityRefused: identityRefused === 'true' });
  if (!fields.ok) return fields;
  const scan = bytes ?? new Uint8Array();
  if (scan.byteLength === 0) return refused('EMPTY', 415, 'FILE_TYPE_MISMATCH');
  const inspected = inspectUpload(scan, { declaredName: parsed.data.name, accept: ACCEPTED });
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
      ...fields.value,
      scan: { documentId, storageKey, sha256: sha256Hex(scan), byteSize: scan.byteLength, mediaType: inspected.mediaType, title: uploadTitle(parsed.data.name) },
    },
  };
}

const ENVELOPE_STATUS = { served: 'SERVED', refused: 'REFUSED' } as const;

export type RecordOutcome =
  | {
      readonly ok: true;
      readonly certificateId: string;
      /** the scan joined to the file (paper); null for the bailiff's, which the worker prints after the act */
      readonly documentId: string | null;
      readonly partyId: string;
      /** the party of a summons, for its declared party facts; null for a warning */
      readonly factsParty: string | null;
      readonly onService: readonly DeadlineCode[];
      readonly limits: LimitStatements;
    }
  | Refused;

type RecordInput<V> = { caseFileId: string; outcome: PaperOutcome; value: V; userId: string; actor: EventActor; now: Date; legalBasis: LegalBasis };

export function recordPaperCertificate(tx: Tx, input: RecordInput<PaperCertificateInput>): Promise<RecordOutcome> {
  return recordCertificate(tx, { ...input, source: 'PAPER' });
}

/** The bailiff's certificate (envelope.certificate.*; lot 6ب), inside the act's transaction, the envelope locked. */
export function recordBailiffCertificate(tx: Tx, input: RecordInput<CertificateFields>): Promise<RecordOutcome> {
  return recordCertificate(tx, { ...input, source: 'BAILIFF' });
}

async function recordCertificate(
  tx: Tx,
  input: RecordInput<CertificateFields | PaperCertificateInput> & { source: 'PAPER' | 'BAILIFF' },
): Promise<RecordOutcome> {
  const { caseFileId, outcome, value, actor, now, legalBasis, source } = input;
  await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${value.envelopeId}::uuid FOR UPDATE`;
  const envelope = await tx.envelope.findFirst({
    where: { id: value.envelopeId, caseFileId },
    select: {
      id: true,
      partyId: true,
      purpose: true,
      channel: true,
      status: true,
      dispatchedAt: true,
      acceptedAt: true,
      agentUserId: true,
      fixedDays: true,
      certificate: { select: { id: true } },
      party: { select: { publicEntityKind: true } },
    },
  });
  if (!envelope || envelope.certificate !== null || !envelope.dispatchedAt) return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  if (envelope.purpose !== 'SUMMONS' && envelope.purpose !== 'CURE_DEFECTS') return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  // On paper: an envelope dispatched by a paper channel. From the bailiff: his envelope, in progress (the core decided
  // as much on its snapshot; checked again on the row locked).
  const awaiting =
    source === 'PAPER'
      ? (PAPER_CHANNELS as readonly string[]).includes(envelope.channel) && envelope.status === 'DISPATCHED'
      : envelope.channel === 'BAILIFF' && envelope.status === 'IN_PROGRESS' && envelope.agentUserId === input.userId && envelope.acceptedAt !== null;
  if (!awaiting) return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  // The delivery, the refusal or the attempt happened after the dispatch (after the bailiff accepted the envelope) and not after now.
  const earliest = source === 'BAILIFF' && envelope.acceptedAt ? envelope.acceptedAt : envelope.dispatchedAt;
  if (value.occurredAt.getTime() > now.getTime() || value.occurredAt.getTime() < earliest.getTime()) return refused('OCCURRED_AT');
  // A territorial collectivity is served validly only with the visa of art. 84, third paragraph; no other party has one.
  const localAuthority = envelope.party.publicEntityKind === 'LOCAL_AUTHORITY';
  if (outcome === 'served' && localAuthority && value.localAuthorityVisa === null) return refused('ART_84_VISA');
  if (!localAuthority && value.localAuthorityVisa !== null) return refused('ART_84_VISA');

  const recorded = outcome === 'failed' ? (value.ground === 'MOVED' ? 'FAILED_MOVED' : 'FAILED_UNKNOWN') : ENVELOPE_STATUS[outcome];
  const scan = 'scan' in value ? value.scan : null;
  if (scan) {
    await createCaseDocument(
      tx,
      {
        id: scan.documentId,
        caseFileId,
        storageKey: scan.storageKey,
        sha256: scan.sha256,
        byteSize: scan.byteSize,
        mediaType: scan.mediaType,
        docType: 'DELIVERY_CERTIFICATE',
        title: scan.title,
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
  }
  const certificateId = randomUUID();
  await tx.deliveryCertificate.create({
    data: {
      id: certificateId,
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
      source,
      documentId: scan?.documentId ?? null,
      localAuthorityVisa: value.localAuthorityVisa,
    },
  });
  const from = source === 'PAPER' ? 'DISPATCHED' : 'IN_PROGRESS';
  const changed = await tx.envelope.updateMany({
    where: { id: envelope.id, status: from },
    data: { status: recorded, ...(outcome === 'served' ? { servedAt: value.occurredAt } : {}) },
  });
  if (changed.count !== 1) return refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  const purpose = envelope.purpose;
  if (scan) {
    await appendEvent(tx, {
      action: 'case.certificate.recorded',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, purpose, channel: envelope.channel as (typeof PAPER_CHANNELS)[number], outcome: recorded, documentId: scan.documentId },
      caseFileId,
      actor,
      legalBasis,
    });
  } else {
    await appendEvent(tx, {
      action: 'envelope.certificate.recorded',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, purpose, outcome: recorded, localAuthorityVisa: value.localAuthorityVisa },
      caseFileId,
      actor,
      legalBasis,
    });
    // Printed by the worker and joined to the file (art. 85: «وتضم إلى الملف»).
    await enqueue(tx, 'case.certificate.print', { certificateId, legalBasis });
  }

  const factsParty = envelope.purpose === 'SUMMONS' && outcome !== 'refused' ? envelope.partyId : null;
  const limits: LimitStatements =
    outcome === 'refused' ? { DEEMED_SERVICE_AFTER_REFUSAL: [{ partyId: envelope.partyId, trigger: value.occurredAt, electronic: false }] } : {};
  let onService: readonly DeadlineCode[] = [];
  if (outcome === 'served') {
    // What the service of the envelope opens, as its order declares it: the warning's limit by the days fixed
    // (art. 77), the time to appear of a summons by the place of its party (arts. 88 and 89; lot 5د).
    const statements = await serviceStatements(tx, envelope, value.occurredAt, { electronic: false });
    if (!statements) return refused('NO_FIXED_DAYS', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
    onService = statements.codes;
    Object.assign(limits, statements.limits);
  }
  return { ok: true, certificateId, documentId: scan?.documentId ?? null, partyId: envelope.partyId, factsParty, onService, limits };
}
