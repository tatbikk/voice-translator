import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { deemedServiceDate, SERVICE_ENVELOPE_PURPOSES, stripInvisible, type ServiceEnvelopePurpose, type DeadlineCode, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { timeLimitRules } from '../rules/store';
import { inspectUpload, uploadTitle, type UploadType } from '../uploads/inspect';
import { serviceStatements, serviceVisibility } from './deposit';
import type { LimitStatements } from './effects';
import { reachOf, SUMMONS_REACH } from './summons';

/** The start of the minute of a moment: the form of the certificate's effect reads dates to the minute (F3-46). */
const floorToMinute = (at: Date): Date => new Date(Math.floor(at.getTime() / 60_000) * 60_000);

// The certificate of delivery (art. 85; Phase 3, lot 6ب-2; decision 142, the owner's).
//
// The bailiff writes the certificate by hand, quickly, away from his office: what it says cannot always be read by a
// machine. So the certificate is filed as its scan, signed by him and by whoever received the summons, and its effect
// is drawn by the judge rapporteur, who reads it:
//   - the bailiff files the scan (envelope.certificate.file) with the date and hour of his act and the note he wrote
//     on it, as he wrote it, and confirms with his secret;
//   - the notification office files the scan of a paper certificate that came back (case.certificate.record-paper),
//     alone: what it says is not the office's, and a transcription could be wrong;
//   - filing joins the scan to the file and has no other effect; the envelope waits, «CERTIFICATE_FILED»;
//   - the rapporteur draws its effect (case.certificate.assess.*), signed, at the date he reads on it: «سلم»
//     establishes the service of a summons for its party and opens what the service of the envelope opens; «رفض
//     التسلم» opens the tenth day after the refusal (art. 85); «تعذر التبليغ», on its ground (art. 86), establishes
//     the failed service of a summons. He judges whether the service is valid (the visa of a territorial collectivity,
//     art. 84, among others).
// The note stays in the certificate's row; the events carry codes and identifiers.

type Tx = Prisma.TransactionClient;

export const PAPER_CHANNELS = ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const;
export type CertificateOutcome = 'served' | 'refused' | 'failed';
/** The two grounds of impossible service (art. 86; decision 105). */
export const FAILURE_GROUNDS = ['UNKNOWN_AT_ADDRESS', 'MOVED'] as const;

const ACCEPTED: readonly UploadType[] = ['pdf', 'jpeg', 'png'];
/** The note the bailiff copies from his certificate: within the column's bound (DeliveryCertificate_note_check). */
const NOTE_MAX = 1000;

export type Refused = { readonly ok: false; readonly status: number; readonly code: ErrorCode; readonly reason: string };
const refused = (reason: string, status = 422, code: ErrorCode = 'INVALID_INPUT'): Refused => ({ ok: false, status, code, reason });

/** The fields of a filing, in the x-certificate header (never the URL: review M-3); the secret is checked by the executor. */
const PaperQuery = z.strictObject({ name: z.string().min(1).max(255), envelopeId: z.uuid(), secret: z.string().max(200).optional() });
const note = z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(NOTE_MAX));
const BailiffQuery = z.strictObject({ name: z.string().min(1).max(255), actAt: z.iso.datetime({ offset: true }), note, secret: z.string().max(200).optional() });

export interface ScanFiling {
  readonly envelopeId: string;
  /** the bailiff's: the date and hour of his act, and his note; null on paper */
  readonly actAt: Date | null;
  readonly note: string | null;
  readonly scan: { readonly documentId: string; readonly storageKey: string; readonly sha256: string; readonly byteSize: number; readonly mediaType: string; readonly title: string | null };
}

/** The scan, stored under a generated key before any row points at it (documents/service.ts). */
async function storedScan(name: string, bytes: Uint8Array | null, caseFileId: string): Promise<{ ok: true; value: ScanFiling['scan'] } | Refused> {
  const scan = bytes ?? new Uint8Array();
  if (scan.byteLength === 0) return refused('EMPTY', 415, 'FILE_TYPE_MISMATCH');
  const inspected = inspectUpload(scan, { declaredName: name, accept: ACCEPTED });
  if (!inspected.ok) {
    const status = inspected.reason === 'UNSAFE' ? 422 : 415;
    const code: ErrorCode = inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : inspected.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED';
    return refused(inspected.reason, status, code);
  }
  const documentId = randomUUID();
  const storageKey = `cases/${caseFileId}/${documentId}`;
  await documentStore().put(storageKey, scan, inspected.mediaType);
  return { ok: true, value: { documentId, storageKey, sha256: sha256Hex(scan), byteSize: scan.byteLength, mediaType: inspected.mediaType, title: uploadTitle(name) } };
}

/** The notification office's filing: the envelope and the scan, nothing transcribed. */
export async function preparePaperFiling(query: Readonly<Record<string, string>>, bytes: Uint8Array | null, caseFileId: string): Promise<{ ok: true; value: ScanFiling } | Refused> {
  const parsed = PaperQuery.safeParse(query);
  if (!parsed.success) return refused('QUERY');
  const scan = await storedScan(parsed.data.name, bytes, caseFileId);
  if (!scan.ok) return scan;
  return { ok: true, value: { envelopeId: parsed.data.envelopeId, actAt: null, note: null, scan: scan.value } };
}

/** The bailiff's filing: the date of his act, his note, and the scan. */
export async function prepareBailiffFiling(query: Readonly<Record<string, string>>, bytes: Uint8Array | null, envelopeId: string, caseFileId: string): Promise<{ ok: true; value: ScanFiling } | Refused> {
  const parsed = BailiffQuery.safeParse(query);
  if (!parsed.success) return refused('QUERY');
  const scan = await storedScan(parsed.data.name, bytes, caseFileId);
  if (!scan.ok) return scan;
  return { ok: true, value: { envelopeId, actAt: new Date(parsed.data.actAt), note: parsed.data.note, scan: scan.value } };
}

/**
 * Files the certificate's scan, inside the act's transaction: on paper, an envelope of the file dispatched by a paper
 * channel; from the bailiff, his envelope in progress, his act between its acceptance and now. Once per envelope.
 */
export async function fileCertificate(
  tx: Tx,
  input: { caseFileId: string; source: 'PAPER' | 'BAILIFF'; value: ScanFiling; userId: string; actor: EventActor; now: Date; legalBasis: LegalBasis },
): Promise<{ ok: true; certificateId: string; documentId: string } | Refused> {
  const { caseFileId, source, value, actor, now, legalBasis } = input;
  await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${value.envelopeId}::uuid FOR UPDATE`;
  const envelope = await tx.envelope.findFirst({
    where: { id: value.envelopeId, caseFileId },
    select: { id: true, partyId: true, purpose: true, channel: true, status: true, dispatchedAt: true, acceptedAt: true, agentUserId: true, certificate: { select: { id: true } } },
  });
  const notAwaiting = refused('NOT_AWAITING', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  if (!envelope || envelope.certificate !== null || !envelope.dispatchedAt) return notAwaiting;
  if (!(SERVICE_ENVELOPE_PURPOSES as readonly string[]).includes(envelope.purpose)) return notAwaiting;
  const awaiting =
    source === 'PAPER'
      ? (PAPER_CHANNELS as readonly string[]).includes(envelope.channel) && envelope.status === 'DISPATCHED'
      : envelope.channel === 'BAILIFF' && envelope.status === 'IN_PROGRESS' && envelope.agentUserId === input.userId && envelope.acceptedAt !== null;
  if (!awaiting) return notAwaiting;
  if (value.actAt && (value.actAt.getTime() > now.getTime() || value.actAt.getTime() < (envelope.acceptedAt ?? envelope.dispatchedAt).getTime())) return refused('ACT_AT');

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
      channel: source === 'PAPER' ? 'PAPER' : 'ELECTRONIC',
      depositedByUserId: input.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: false,
      simulated: false,
      // Joined to the file (art. 85): open to whoever the file is open to (conception, line 263; F3-16 stands).
      // That of an order of the preparation is its party's and the court's, as the order (F4-24, PH4-R-2).
      ...serviceVisibility(envelope),
    },
    { actor, legalBasis },
  );
  const certificateId = randomUUID();
  await tx.deliveryCertificate.create({
    data: { id: certificateId, envelopeId: envelope.id, recordedByUserId: input.userId, recordedAt: now, source, documentId: value.scan.documentId, note: value.note, actAt: value.actAt },
  });
  const changed = await tx.envelope.updateMany({ where: { id: envelope.id, status: envelope.status }, data: { status: 'CERTIFICATE_FILED' } });
  if (changed.count !== 1) return notAwaiting;
  await appendEvent(tx, {
    action: 'case.certificate.filed',
    details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, purpose: envelope.purpose as ServiceEnvelopePurpose, source, documentId: value.scan.documentId },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, certificateId, documentId: value.scan.documentId };
}

/** The rapporteur's reading of a certificate filed (case.certificate.assess.*). */
export const AssessBody = z.strictObject({
  envelopeId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  ground: z.enum(FAILURE_GROUNDS).optional(),
  secret: z.string().min(1).max(200).optional(),
});
export interface Assessment {
  readonly envelopeId: string;
  readonly occurredAt: Date;
  readonly ground: (typeof FAILURE_GROUNDS)[number] | null;
}

export function prepareAssessment(outcome: CertificateOutcome, body: z.infer<typeof AssessBody>): { ok: true; value: Assessment } | Refused {
  if (outcome === 'failed' && !body.ground) return refused('ART_86_GROUND');
  if (outcome !== 'failed' && body.ground) return refused('GROUND_OF_ANOTHER_OUTCOME');
  return { ok: true, value: { envelopeId: body.envelopeId, occurredAt: new Date(body.occurredAt), ground: outcome === 'failed' ? (body.ground ?? null) : null } };
}

/** The tenth day after a refusal (art. 85), by the rule in force on it; null when none is. */
export async function deemedServiceAt(refusedAt: Date): Promise<Date | null> {
  const rule = (await timeLimitRules(refusedAt)).rules.find((r) => r.code === 'DEEMED_SERVICE_AFTER_REFUSAL');
  return rule ? deemedServiceDate(refusedAt, rule).at : null;
}

const ENVELOPE_STATUS = { served: 'SERVED', refused: 'REFUSED' } as const;

export type AssessOutcome =
  | {
      readonly ok: true;
      readonly partyId: string;
      /** the party of a summons, for its declared party facts; null for a warning */
      readonly factsParty: string | null;
      readonly onService: readonly DeadlineCode[];
      readonly limits: LimitStatements;
      /** false for a service done after the hearing its summons called to: recorded, and without effect (art. 88; lot 5ب) */
      readonly effective: boolean;
    }
  | Refused;

/**
 * Draws the effect of a certificate filed, inside the act's transaction: once, at a date between the dispatch (the bailiff's acceptance) and the filing.
 * What it opens is what the bailiff's or the paper certificate opened before (lot «سجل الأعطال والشهادة الورقية»).
 */
export async function assessCertificate(
  tx: Tx,
  input: { caseFileId: string; outcome: CertificateOutcome; value: Assessment; userId: string; actor: EventActor; now: Date; legalBasis: LegalBasis },
): Promise<AssessOutcome> {
  const { caseFileId, outcome, value, actor, now, legalBasis } = input;
  await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${value.envelopeId}::uuid FOR UPDATE`;
  const envelope = await tx.envelope.findFirst({
    where: { id: value.envelopeId, caseFileId },
    select: {
      id: true,
      partyId: true,
      status: true,
      createdAt: true,
      dispatchedAt: true,
      acceptedAt: true,
      fixedDays: true,
      documentId: true,
      personal: true,
      ...SUMMONS_REACH,
      certificate: { select: { id: true, outcome: true, recordedAt: true } },
    },
  });
  const notAwaiting = refused('NOT_FILED', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
  if (!envelope || envelope.status !== 'CERTIFICATE_FILED' || !envelope.certificate || envelope.certificate.outcome !== null || !envelope.dispatchedAt) return notAwaiting;
  // No effect from a summons superseded, or calling to a hearing the file left before its time (F3-47, PH3-R-1): its
  // certificate stays in the file, read under the file's lock.
  const reach = reachOf(envelope, now);
  if (reach === 'BARRED') return refused(envelope.supersededAt ? 'SUPERSEDED' : 'HEARING_CHANGED', 409, 'SUMMONS_SUPERSEDED');
  // What the certificate records happened after the dispatch (after the bailiff accepted the envelope) and before the
  // certificate was filed (review of lot 6ب-2, 6B2-R-1). The form reads the date to the minute: the earliest is the
  // minute of the acceptance (F3-46).
  const earliest = floorToMinute(envelope.acceptedAt ?? envelope.dispatchedAt);
  const latest = envelope.certificate.recordedAt ?? now;
  if (value.occurredAt.getTime() > Math.min(latest.getTime(), now.getTime()) || value.occurredAt.getTime() < earliest.getTime()) {
    return refused('OCCURRED_AT', 422, 'CERTIFICATE_DATE_OUT_OF_RANGE');
  }
  // Its hearing came already (F4-03; art. 88, para. 3; س128): a service done before it, or deemed done before it, is lawful however late its
  // certificate; one after it has no effect on it, and the party is summoned to the next. A failed one is what it is.
  if (reach === 'PAST' && envelope.hearing && outcome !== 'failed') {
    const effectiveAt = outcome === 'served' ? value.occurredAt : await deemedServiceAt(value.occurredAt);
    if (effectiveAt === null || effectiveAt.getTime() >= envelope.hearing.startsAt.getTime()) {
      // Recorded as it happened, and the summons spent: it serves nobody, waits for nobody and holds nothing pending (review R5B-3).
      const late = ENVELOPE_STATUS[outcome];
      await tx.deliveryCertificate.update({ where: { id: envelope.certificate.id }, data: { outcome: late, occurredAt: value.occurredAt, assessedByUserId: input.userId, assessedAt: now } });
      const spent = await tx.envelope.updateMany({ where: { id: envelope.id, status: 'CERTIFICATE_FILED', supersededAt: null }, data: { supersededAt: now } });
      if (spent.count !== 1) return notAwaiting;
      await appendEvent(tx, { action: 'case.certificate.assessed', details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, outcome: late, afterHearing: true }, caseFileId, actor, legalBasis });
      return { ok: true, partyId: envelope.partyId, factsParty: null, onService: [], limits: {}, effective: false };
    }
  }

  const recorded = outcome === 'failed' ? (value.ground === 'MOVED' ? 'FAILED_MOVED' : 'FAILED_UNKNOWN') : ENVELOPE_STATUS[outcome];
  await tx.deliveryCertificate.update({ where: { id: envelope.certificate.id }, data: { outcome: recorded, occurredAt: value.occurredAt, assessedByUserId: input.userId, assessedAt: now } });
  const changed = await tx.envelope.updateMany({
    where: { id: envelope.id, status: 'CERTIFICATE_FILED' },
    data: { status: recorded, ...(outcome === 'served' ? { servedAt: value.occurredAt } : {}) },
  });
  if (changed.count !== 1) return notAwaiting;
  await appendEvent(tx, { action: 'case.certificate.assessed', details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, outcome: recorded }, caseFileId, actor, legalBasis });

  const factsParty = envelope.purpose === 'SUMMONS' && outcome !== 'refused' ? envelope.partyId : null;
  const limits: LimitStatements =
    outcome === 'refused' ? { DEEMED_SERVICE_AFTER_REFUSAL: [{ partyId: envelope.partyId, trigger: value.occurredAt, electronic: false }] } : {};
  let onService: readonly DeadlineCode[] = [];
  if (outcome === 'served') {
    // What the service of the envelope opens, as its order declares it: the warning's limit by the days fixed
    // (art. 77), the time to appear of a summons by the place of its party (arts. 88 and 89; lot 5د).
    const statements = await serviceStatements(tx, envelope, value.occurredAt, { electronic: false });
    if (!statements) return refused('NO_FIXED_DAYS', 409, 'ENVELOPE_NOT_AWAITING_CERTIFICATE');
    // No time to appear at a hearing that came (F4-03).
    if (reach !== 'PAST') {
      onService = statements.codes;
      Object.assign(limits, statements.limits);
    }
  }
  return { ok: true, partyId: envelope.partyId, factsParty, onService, limits, effective: true };
}
