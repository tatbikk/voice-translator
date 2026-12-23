import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { formatMoroccoDate, formatMoroccoTime, hasServiceAccount, roleLabelKey, SECURITY_POLICY, type DeadlineCode, type LegalBasis, type RoleCode, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import type { EnvelopeChannel } from '@/generated/prisma/enums';
import { translator } from '@/i18n/translate';
import { clock } from '../clock';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { withServiceableAccounts } from '../accounts/usable';
import { log } from '../log';
import { createNotification } from '../notifications/service';
import { signAloneInTransaction } from '../signature/service';
import { assignAtDispatch } from '../envelopes/designation';
import { depositElectronic } from './deposit';
import type { LimitStatements } from './effects';
import type { PrintContext } from './order-print';
import { SUMMONS_PURPOSE, summonsPrintInput, type SummonsRecord } from './summons';

// «تنفيذ» at the notification office (case.envelopes.dispatch, arts. 83, 84 and 629; Phase 3, شطر 5أ;
// decisions 86, 104 and 127; findings IR-49 and IR-50).
//
// One act per file, the clerk's decision, signed with his secret checked before the transaction: under the
// file's lock, every envelope «جاهز» of the file is dispatched on the channel it was prepared for — the
// channel the law gives the party or the one the rapporteur ordered, written in the summons itself (lot 4و):
// the office chooses none (decision 104). Each summons is signed by the clerk alone on its hash, in the act's
// transaction (art. 84: «مذيلا بتوقيع كاتب الضبط»), and printed by the worker with his signature. The
// warning's envelopes go with them (their order is the rapporteur's, signed already; س89).
//
// Refused, with nothing written: a summons whose hearing was held, has passed or is no longer the file's next
// hearing (the rapporteur summons again), and a summons envelope without its summons (nothing to sign).
//
// An envelope dispatched electronically is deposited at once in the accounts of its party, which are told, and its
// receipt notice issued (art. 629; شطر 5د, deposit.ts): what its order declares on service runs from it. A ready
// warning to a party that no longer has an account to be served in is sent by the law's channel now, the bailiff
// (art. 83; F3-04), recorded; a summons states its channel and is refused (the rapporteur summons again). Each
// warning's addressee receives its service copy, printed by the worker (L4D-S2). The bailiff's envelopes go to the
// bailiff designated in the file while he stands, or wait for the one the plaintiff designates (art. 87; lot 6أ).

type Tx = Prisma.TransactionClient;

export const DISPATCH_ACT = 'case.envelopes.dispatch';
/** The purpose of the clerk's signature on a summons (art. 84). */
export const CLERK_SUMMONS_SIGNATURE = 'CLERK_SUMMONS';
/** The purpose of the warning's envelopes (lot 4d). */
const CURE_PURPOSE = 'CURE_DEFECTS';
/** The envelopes «تنفيذ» dispatches; any other ready envelope is refused. */
// A brief served and the notice that the case is ready (lot 4ج) are dispatched as a warning is: their order is their document.
// Lot 4د: the order granting time to reply (F4-09) and the order of a measure of investigation, its counsel's copy too.
const DISPATCHED_PURPOSES = [SUMMONS_PURPOSE, CURE_PURPOSE, 'BRIEF', 'READY_NOTICE', 'REPLY_ORDER', 'INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT', 'FEE_ORDER', 'PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING'] as const;
type DispatchedPurpose = (typeof DISPATCHED_PURPOSES)[number];
const isDispatchedPurpose = (purpose: string): purpose is DispatchedPurpose => (DISPATCHED_PURPOSES as readonly string[]).includes(purpose);

/** The most envelopes one «تنفيذ» names (a file's parties are at most a few dozen). */
const DISPATCH_ENVELOPES_MAX = 200;

/**
 * The envelopes the window listed and the secret: the clerk signs what he was shown, never an envelope made ready
 * after he opened the list (review of شطر 5أ, F3-R-02).
 */
export const DispatchBody = z.strictObject({
  envelopeIds: z
    .array(z.uuid())
    .min(1)
    .max(DISPATCH_ENVELOPES_MAX)
    .refine((ids) => new Set(ids).size === ids.length),
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
});

export type DispatchRefusal = 'SUMMONS_STALE' | 'SUMMONS_UNSIGNABLE' | 'ENVELOPES_CHANGED' | 'ACCOUNT_UNAVAILABLE';

export interface DispatchInput {
  readonly caseFileId: string;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
  /** the envelopes the window listed, which the clerk signs (F3-R-02) */
  readonly envelopeIds: readonly string[];
}

export type DispatchOutcome =
  | {
      readonly ok: true;
      readonly envelopeIds: readonly string[];
      readonly summonses: number;
      /** the parties a summons deposited electronically served (setsParty) */
      readonly served: readonly string[];
      /** what the receipt notices open, as the envelopes' orders declare it (opensOnService) */
      readonly onService: readonly DeadlineCode[];
      readonly limits: LimitStatements;
    }
  | { readonly ok: false; readonly refusal: DispatchRefusal };

/** Runs inside the act's transaction, after the file's lock and the core's decision on the snapshot rebuilt there. */
export async function dispatchEnvelopes(tx: Tx, input: DispatchInput): Promise<DispatchOutcome> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  const file = await tx.caseFile.findUniqueOrThrow({
    where: { id: caseFileId },
    select: { nextHearing: { select: { id: true, startsAt: true, heldAt: true } } },
  });
  const ready = await tx.envelope.findMany({
    where: { caseFileId, status: 'READY' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, partyId: true, purpose: true, channel: true, documentId: true, hearingId: true, fixedDays: true, personal: true, createdAt: true },
  });
  // The envelopes ready now are exactly those the window listed, or nothing is signed (F3-R-02).
  const listed = new Set(input.envelopeIds);
  if (ready.length !== listed.size || !ready.every((e) => listed.has(e.id))) return { ok: false, refusal: 'ENVELOPES_CHANGED' };
  const documentIds = ready.map((e) => e.documentId).filter((d): d is string => d !== null);
  const documents = new Map(
    (await tx.document.findMany({ where: { id: { in: documentIds }, caseFileId }, select: { id: true, docType: true, sha256: true } })).map((d) => [d.id, d]),
  );
  // Each envelope is checked before anything is written: one refused refuses the act.
  const hearingToCome = hearingStillToCome(file.nextHearing, now);
  const items: { id: string; partyId: string; purpose: DispatchedPurpose; channel: EnvelopeChannel; documentId: string; sha256: string; fixedDays: number | null; personal: boolean; createdAt: Date }[] = [];
  for (const envelope of ready) {
    const document = envelope.documentId ? documents.get(envelope.documentId) : undefined;
    // An envelope of another kind, or without its document of this file, has nothing the office may dispatch.
    if (!isDispatchedPurpose(envelope.purpose) || !document) return { ok: false, refusal: 'SUMMONS_UNSIGNABLE' };
    if (envelope.purpose === SUMMONS_PURPOSE) {
      if (document.docType !== 'SUMMONS') return { ok: false, refusal: 'SUMMONS_UNSIGNABLE' };
      // A summons calls to the hearing set, still to come (memo row 20; IR-46): else the rapporteur summons again.
      if (hearingToCome === null || envelope.hearingId !== hearingToCome) return { ok: false, refusal: 'SUMMONS_STALE' };
    }
    items.push({ id: envelope.id, partyId: envelope.partyId, purpose: envelope.purpose, channel: envelope.channel, documentId: document.id, sha256: document.sha256, fixedDays: envelope.fixedDays, personal: envelope.personal, createdAt: envelope.createdAt });
  }
  // Never in an account that no longer receives service (شطر 5ب, decision 131; F3-01): a summons states its channel,
  // and the rapporteur summons the party again; a warning is sent by the law's channel now, the bailiff (F3-04).
  const electronic = [...new Set(items.filter((e) => e.channel === 'ELECTRONIC').map((e) => e.partyId))];
  const lost = electronic.length > 0 ? await partiesWithoutAccount(tx, caseFileId, electronic) : new Set<string>();
  if (items.some((e) => e.channel === 'ELECTRONIC' && e.purpose === SUMMONS_PURPOSE && lost.has(e.partyId))) return { ok: false, refusal: 'ACCOUNT_UNAVAILABLE' };
  for (const envelope of items) {
    if (envelope.channel !== 'ELECTRONIC' || !lost.has(envelope.partyId)) continue;
    await tx.envelope.update({ where: { id: envelope.id }, data: { channel: 'BAILIFF' } });
    await appendEvent(tx, {
      action: 'case.envelope.redirected',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, from: 'ELECTRONIC', to: 'BAILIFF' },
      caseFileId,
      actor,
      legalBasis,
    });
    envelope.channel = 'BAILIFF';
  }

  let summonses = 0;
  for (const envelope of items) {
    if (envelope.purpose === SUMMONS_PURPOSE) {
      await signAloneInTransaction(tx, {
        documentId: envelope.documentId,
        documentSha256: envelope.sha256,
        caseFileId,
        purpose: CLERK_SUMMONS_SIGNATURE,
        signer: { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role },
        actor,
        legalBasis,
      });
      await enqueue(tx, 'case.summons.print', { documentId: envelope.documentId, legalBasis });
      summonses += 1;
    }
    await tx.envelope.update({ where: { id: envelope.id }, data: { status: 'DISPATCHED', dispatchedAt: now } });
    await appendEvent(tx, {
      action: 'case.envelope.dispatched',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, purpose: envelope.purpose, channel: envelope.channel, documentId: envelope.documentId },
      caseFileId,
      actor,
      legalBasis,
    });
    // The service copy of the warning for its addressee, whatever its channel (L4D-S2).
    if (envelope.purpose === CURE_PURPOSE) await enqueue(tx, 'case.cure-defects.copy', { envelopeId: envelope.id, legalBasis });
  }
  await appendEvent(tx, { action: 'case.envelopes.dispatched', details: { caseFileId, envelopes: items.length, summonses }, caseFileId, actor, legalBasis });
  // Each envelope by the bailiff goes to the bailiff designated in the file, who is told (art. 87; lot 6أ).
  await assignAtDispatch(tx, { caseFileId, actor, now, legalBasis });
  // The deposit in the electronic account and its receipt notice (art. 629).
  const deposit = await depositElectronic(tx, {
    caseFileId,
    actor,
    now,
    legalBasis,
    envelopes: items.filter((e) => e.channel === 'ELECTRONIC').map((e) => ({ id: e.id, partyId: e.partyId, purpose: e.purpose, documentId: e.documentId, fixedDays: e.fixedDays, personal: e.personal, createdAt: e.createdAt })),
  });
  if (!deposit.ok) return { ok: false, refusal: deposit.refusal };
  return { ok: true, envelopeIds: items.map((e) => e.id), summonses, served: deposit.served, onService: deposit.onService, limits: deposit.limits };
}

/** The parties given that no longer have an account to be served in (arts. 626 to 629), their accounts read now. */
async function partiesWithoutAccount(tx: Tx, caseFileId: string, partyIds: readonly string[]): Promise<Set<string>> {
  const parties = await tx.caseParty.findMany({
    where: { caseFileId, id: { in: [...partyIds] } },
    select: {
      id: true,
      litigantUserId: true,
      eServiceAcceptedAt: true,
      organizationId: true,
      publicEntityKind: true,
      representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
    },
  });
  const lost = new Set(partyIds.filter((id) => !parties.some((p) => p.id === id)));
  // The accounts are read under a shared lock: a disabling or a withdrawal at the same instant waits for «تنفيذ», or
  // «تنفيذ» reads it once written (review of شطر 5ب, F3-R-08).
  const userIds = [...new Set(parties.flatMap((p) => [...p.representations.map((r) => r.lawyerUserId), ...(p.litigantUserId ? [p.litigantUserId] : [])]))];
  if (userIds.length > 0) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ANY(${userIds}::uuid[]) FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE "userId" = ANY(${userIds}::uuid[]) FOR SHARE`;
  }
  for (const p of parties) {
    const party = await withServiceableAccounts(tx, {
      counselUserIds: p.representations.map((r) => r.lawyerUserId),
      litigantUserId: p.litigantUserId,
      eServiceAccepted: p.eServiceAcceptedAt !== null,
      organizationId: p.organizationId,
      publicEntityKind: p.publicEntityKind,
    });
    if (!hasServiceAccount(party)) lost.add(p.id);
  }
  return lost;
}

// ---------------------------------------------------------------------------
// The envelopes ready of one file, as the board and the window show them.

/** The file's hearing a summons may call to: set, not held, still to come (memo row 20; IR-46); null otherwise. */
export function hearingStillToCome(hearing: { readonly id: string; readonly startsAt: Date; readonly heldAt: Date | null } | null, now: Date): string | null {
  return hearing !== null && hearing.heldAt === null && hearing.startsAt.getTime() > now.getTime() ? hearing.id : null;
}

/**
 * Whether «تنفيذ» is barred on the file by a summons ready for a hearing that is not the file's hearing still to come
 * (SUMMONS_STALE): «طيات جاهزة» says it before the clerk signs (F3-02).
 */
export async function filesWithStaleSummons(caseFileIds: readonly string[], now: Date): Promise<Set<string>> {
  if (caseFileIds.length === 0) return new Set();
  const rows = await getDb().caseFile.findMany({
    where: { id: { in: [...caseFileIds] } },
    select: { id: true, nextHearing: { select: { id: true, startsAt: true, heldAt: true } }, envelopes: { where: { status: 'READY', purpose: SUMMONS_PURPOSE }, select: { hearingId: true } } },
  });
  const out = new Set<string>();
  for (const row of rows) {
    const toCome = hearingStillToCome(row.nextHearing, now);
    if (row.envelopes.some((e) => toCome === null || e.hearingId !== toCome)) out.add(row.id);
  }
  return out;
}

/**
 * «تنفيذ» refused for a summons to a hearing that is not the file's hearing still to come (SUMMONS_STALE): the rapporteur
 * is told that he must summon again (F3-02), once per file and hearing, whoever asked and however often. The file is
 * locked, so that two refusals at once tell him once.
 */
export async function tellRapporteurOfStaleSummons(caseFileId: string): Promise<void> {
  // A failure here never hides the refusal's reason from the clerk: it is logged by its class (review R4A-6).
  await eventTransaction((tx) => noticeOfStaleSummons(tx, caseFileId)).catch((error: unknown) => {
    log.warn('stale summons not told', { caseFileId, errorClass: (error as Error).name });
  });
}

/** The summonses that call a party to a hearing the file left, still in the court or on their way, or without their effect drawn (F4-02). */
export function staleSummonsesOf(tx: Tx, caseFileId: string): Promise<number> {
  return tx.envelope.count({ where: { caseFileId, purpose: SUMMONS_PURPOSE, hearingLeft: true, supersededAt: null, status: { in: ['READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED'] } } });
}

/** The notice itself, in the transaction of whoever found it: once per file and hearing. */
export async function noticeOfStaleSummons(tx: Tx, caseFileId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
  const file = await tx.caseFile.findUnique({ where: { id: caseFileId }, select: { number: true, code: true, year: true, rapporteurUserId: true, nextHearingId: true } });
  if (!file?.rapporteurUserId) return;
  const hearing = file.nextHearingId ?? 'NONE';
  const told = await tx.notification.count({
    where: { userId: file.rapporteurUserId, caseFileId, templateKey: 'notifications.summonsStale', params: { path: ['hearing'], equals: hearing } },
  });
  if (told > 0) return;
  await createNotification(tx, {
    userId: file.rapporteurUserId,
    kind: 'INFORMATION',
    templateKey: 'notifications.summonsStale',
    params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, hearing },
    targetPath: `/cases/${caseFileId}`,
    caseFileId,
  });
  // Recorded, by identifiers (review R4A-6).
  await appendEvent(tx, { action: 'case.summons.stale-told', details: { caseFileId, hearingId: file.nextHearingId, rapporteurUserId: file.rapporteurUserId }, caseFileId });
}

export interface ReadyEnvelope {
  readonly id: string;
  readonly party: string;
  readonly purpose: string;
  readonly channel: string;
  /** the hearing a summons calls to; null for a warning */
  readonly hearingStartsAt: Date | null;
}

/** The ready envelopes of the files given, each file's in the order they were prepared. The caller authorized each file. */
export async function readyEnvelopesOf(caseFileIds: readonly string[]): Promise<Map<string, ReadyEnvelope[]>> {
  const out = new Map<string, ReadyEnvelope[]>();
  if (caseFileIds.length === 0) return out;
  const rows = await getDb().envelope.findMany({
    where: { caseFileId: { in: [...caseFileIds] }, status: 'READY' },
    orderBy: [{ createdAt: 'asc' }, { party: { position: 'asc' } }, { id: 'asc' }],
    select: { id: true, caseFileId: true, purpose: true, channel: true, party: { select: { displayName: true, position: true } }, hearing: { select: { startsAt: true } } },
  });
  for (const row of rows) {
    const list = out.get(row.caseFileId) ?? [];
    list.push({ id: row.id, party: row.party.displayName, purpose: row.purpose, channel: row.channel, hearingStartsAt: row.hearing?.startsAt ?? null });
    out.set(row.caseFileId, list);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The printed summons (art. 84; lot 4و): printed by the worker once the clerk signed it, from its fixed record,
// with his signature, his stamp and the date and hour of his signature. The copy joins the file, linked to the
// summons it attests, at the summons' visibility (the court's alone until it is delivered), once.

const t = translator('ar');

function parseSummons(bytes: Uint8Array): SummonsRecord | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof value === 'object' && value !== null && (value as { act?: unknown }).act === 'SUMMONS' ? (value as SummonsRecord) : null;
  } catch {
    return null;
  }
}

/** Prints the summons `documentId` signed by the clerk, once. */
export async function printSummons(documentId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const doc = await db.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      caseFileId: true,
      docType: true,
      sha256: true,
      storageKey: true,
      visibility: true,
      addresseePartyId: true,
      caseFile: { select: { court: { select: { degree: true } } } },
      circles: {
        where: { status: 'COMPLETED', purpose: CLERK_SUMMONS_SIGNATURE },
        orderBy: { openedAt: 'asc' },
        select: { documentSha256: true, signatures: { orderBy: { position: 'asc' }, select: { signerUserId: true, signerRole: true, signedAt: true, provider: true } } },
      },
    },
  });
  if (doc?.docType !== 'SUMMONS') return;
  if (await db.document.findFirst({ where: { attestsDocumentId: doc.id, docType: 'SUMMONS_COPY' }, select: { id: true } })) return;
  const circle = doc.circles.find((c) => c.documentSha256 === doc.sha256 && c.signatures.length > 0);
  const stored = await documentStore().get(doc.storageKey);
  const record = stored && sha256Hex(stored) === doc.sha256 ? parseSummons(stored) : null;
  const signature = circle?.signatures[0];
  if (!signature || !record) {
    // Nothing to print: a summons the clerk did not sign, or a record that is not the one signed.
    log.warn('summons not printed', { documentId, signed: Boolean(signature), intact: Boolean(record) });
    return;
  }
  const clerk = await db.user.findUnique({ where: { id: signature.signerUserId }, select: { fullName: true } });
  const input = summonsPrintInput(record, {
    name: clerk?.fullName ?? '',
    role: t(roleLabelKey(signature.signerRole as RoleCode, doc.caseFile.court.degree)),
    stamp: t(signature.provider === 'SIMULATED' ? 'signature.stamp.simulated' : 'signature.stamp.qualified'),
    when: t('documents.signedAt', { date: formatMoroccoDate(signature.signedAt), time: formatMoroccoTime(signature.signedAt) }),
  });
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(input, context.signal);
  } catch (error) {
    // A failure is tried again within the job's attempts; only the last is recorded (review P2-A-05).
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'summons', errorClass: error.stage }, caseFileId: doc.caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${doc.caseFileId}/${id}`;
  const digest = sha256Hex(bytes);
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The summons is locked: one copy, whatever runs at the same time; its visibility read under the lock, so that a
    // deposit at the same instant addresses the copy too (lot 5د).
    await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${doc.id}::uuid FOR UPDATE`;
    if (await tx.document.findFirst({ where: { attestsDocumentId: doc.id, docType: 'SUMMONS_COPY' }, select: { id: true } })) return;
    const current = await tx.document.findUniqueOrThrow({ where: { id: doc.id }, select: { visibility: true, addresseePartyId: true } });
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: doc.caseFileId,
        storageKey: key,
        sha256: digest,
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'SUMMONS_COPY',
        title: t('documents.title.summons'),
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: signature.provider === 'SIMULATED',
        // As the summons when it is printed: its party's and the court's once deposited (lot 5د), the court's before.
        visibility: current.visibility,
        attestsDocumentId: doc.id,
        addresseePartyId: current.addresseePartyId,
      },
      { legalBasis },
    );
    await appendEvent(tx, { action: 'case.summons.printed', details: { caseFileId: doc.caseFileId, documentId: id, attestsDocumentId: doc.id }, caseFileId: doc.caseFileId, legalBasis });
  });
}
