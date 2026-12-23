import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SECURITY_POLICY, stripInvisible, type CaseSnapshot, type DeadlineCode, type LegalBasis, type ServiceEnvelopePurpose, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { depositElectronic, type DepositedEnvelope } from '../cases/deposit';
import type { LimitStatements } from '../cases/effects';
import { setHearing } from '../cases/hearing';
import { fileSignedOrder, serviceChannelsOf, type Order } from '../cases/summons';
import { paragraphsOf } from './drafts';
import { textSha256 } from './text-hash';

// The exchange of briefs under the rapporteur (Phase 4, lot 4ج; decision 103; arts. 6, 103, 104, 106 and 630).
//
// «تبليغ المذكرة»: the rapporteur serves a brief not served to the parties he ticks, never the one that filed it. A signed
// order records the brief, the hash of its text and of each of its documents, and the parties; the brief and its
// documents open to the whole file (art. 102: the parties' right to read the file), once; each party ticked is served as a
// summons would be (art. 83; decision 86): in its account at once, by the deposit, its notification and its receipt
// notice (art. 629), or by an envelope «جاهز» that «تنفيذ» dispatches to the file's bailiff (art. 87) or to the channel
// the rapporteur ordered for it. A brief filed after the case was declared ready is never served (art. 106, para. 2).
//
// «منح أجل للتعقيب» (art. 6): the days the rapporteur fixes, from the order, against each party he names, who is told.
//
// «اعتبار القضية جاهزة» (art. 106): the rapporteur chooses the hearing of his panel the case is listed in, and states a
// reason when a brief was not served (س74, provisional); the order is served to every party as a brief is, and opens no
// time to appear. The core decided the act may be done (the replies' limits ran out, or the case was investigated).

type Tx = Prisma.TransactionClient;

const secret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
const partyIds = z.array(z.uuid()).min(1).max(50);

export const ServeBriefBody = z.strictObject({ briefId: z.uuid(), partyIds, secret });
export const ReplyDeadlineBody = z.strictObject({ partyIds, days: z.number().int().min(1).max(90), secret });
export const DeclareReadyBody = z.strictObject({
  hearingId: z.uuid(),
  /** the briefs not served the rapporteur was shown, which his reason is given for (PH4-R-4) */
  unservedBriefIds: z.array(z.uuid()).max(500).optional(),
  unservedReason: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(2000)).optional(),
  secret,
});

export type ServeOutcome<T> =
  | {
      readonly ok: true;
      readonly value: T;
      /** what the services in an account opened at once, as their order declares it on service */
      readonly onService?: readonly DeadlineCode[];
      readonly limits?: LimitStatements;
    }
  | { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode };
const refuse = (reason: string, status: number, code: ErrorCode) => ({ ok: false, reason, status, code }) as const;

interface ActInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
}

export interface ServedEnvelope {
  readonly envelopeId: string;
  readonly partyId: string;
  readonly channel: string;
  /** served by the act itself, in an account (art. 629) */
  readonly served: boolean;
}

/** Each party named once, a party of this very file (read under its lock), and none of `excluded`. */
function partiesOf(snapshot: CaseSnapshot, ids: readonly string[], excluded: string | null): string[] | null {
  const unique = [...new Set(ids)];
  const known = new Set(snapshot.parties.map((p) => p.partyId));
  if (unique.length !== ids.length || !unique.every((id) => known.has(id) && id !== excluded)) return null;
  return unique;
}

/**
 * Serves the order `documentId` to the parties named, as a summons would be: in an account at once (deposited, told and
 * its receipt notice issued), any other by an envelope «جاهز» for «تنفيذ».
 */
export async function serveToParties(
  tx: Tx,
  input: ActInput & {
    readonly documentId: string;
    readonly purpose: ServiceEnvelopePurpose;
    readonly partyIds: readonly string[];
    /** the days the judge fixed for the limit the service opens (art. 77; F4-09) */
    readonly fixedDays?: number | null;
    /** served on the party itself, never at its counsel's office (art. 78; lot 4د) */
    readonly personal?: boolean;
    /** the measure of investigation the document is of (lot 4و) */
    readonly investigationId?: string;
    /** the order of the preparation the document is (lot 4ح) */
    readonly preparationOrderId?: string;
  },
): Promise<ServeOutcome<ServedEnvelope[]>> {
  const { caseFileId, snapshot, actor, now, legalBasis, documentId, purpose } = input;
  const fixedDays = input.fixedDays ?? null;
  const personal = input.personal ?? false;
  const channels = await serviceChannelsOf(tx, caseFileId, snapshot, input.partyIds, { personal });
  const envelopes: ServedEnvelope[] = [];
  const electronic: DepositedEnvelope[] = [];
  for (const partyId of input.partyIds) {
    const channel = channels.get(partyId) ?? 'BAILIFF';
    const envelopeId = randomUUID();
    await tx.envelope.create({ data: { id: envelopeId, caseFileId, partyId, purpose, channel, status: 'READY', documentId, fixedDays, personal, investigationId: input.investigationId ?? null, preparationOrderId: input.preparationOrderId ?? null, createdAt: now } });
    await appendEvent(tx, { action: 'case.envelope.prepared', details: { caseFileId, envelopeId, partyId, purpose, channel }, caseFileId, actor, legalBasis });
    if (channel === 'ELECTRONIC') {
      // An account is served at once: «تلقائيا وفوريا» (conception, line 266); no «تنفيذ» stands between.
      await tx.envelope.update({ where: { id: envelopeId }, data: { status: 'DISPATCHED', dispatchedAt: now } });
      await appendEvent(tx, { action: 'case.envelope.dispatched', details: { caseFileId, envelopeId, partyId, purpose, channel, documentId }, caseFileId, actor, legalBasis });
      electronic.push({ id: envelopeId, partyId, purpose, documentId, fixedDays, personal, createdAt: now });
    }
    envelopes.push({ envelopeId, partyId, channel, served: channel === 'ELECTRONIC' });
  }
  const deposited = await depositElectronic(tx, { caseFileId, actor, now, legalBasis, envelopes: electronic });
  if (!deposited.ok) return refuse(deposited.refusal, 409, 'ACCOUNT_UNAVAILABLE');
  return { ok: true, value: envelopes, onService: deposited.onService, limits: deposited.limits };
}

const orderOf = (tx: Tx, input: ActInput): Order => ({ tx, caseFileId: input.caseFileId, subject: input.subject, actor: input.actor, now: input.now, legalBasis: input.legalBasis });

/** «تبليغ المذكرة» (case.brief.serve): inside the act's transaction, after the file's lock and the core's decision. */
export async function serveBrief(
  tx: Tx,
  input: ActInput & { readonly value: { readonly briefId: string; readonly partyIds: readonly string[] } },
): Promise<ServeOutcome<{ documentId: string; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  // Locked: a brief is served once, whatever the requests racing on it.
  await tx.$queryRaw`SELECT id FROM "Brief" WHERE id = ${value.briefId}::uuid FOR UPDATE`;
  const brief = await tx.brief.findUnique({
    where: { id: value.briefId },
    select: {
      id: true,
      caseFileId: true,
      partyId: true,
      kind: true,
      channel: true,
      paragraphs: true,
      filedAt: true,
      servedAt: true,
      filedAfterReady: true,
      document: { select: { id: true, sha256: true } },
      exhibits: { orderBy: { depositedAt: 'asc' }, select: { id: true, sha256: true } },
      claims: { orderBy: { id: 'asc' }, select: { category: true, nature: true, amountCents: true } },
    },
  });
  if (!brief || brief.caseFileId !== caseFileId) return refuse('BRIEF', 404, 'NOT_FOUND');
  if (brief.servedAt !== null) return refuse('SERVED', 409, 'NO_CHANGE');
  if (brief.filedAfterReady) return refuse('AFTER_READY', 409, 'BRIEF_FILED_AFTER_READY');
  const parties = partiesOf(snapshot, value.partyIds, brief.partyId);
  if (!parties) return refuse('PARTY', 422, 'INVALID_INPUT');

  const paragraphs = paragraphsOf(brief.paragraphs);
  const documents = [...(brief.document ? [brief.document] : []), ...brief.exhibits];
  const channels = await serviceChannelsOf(tx, caseFileId, snapshot, parties);
  const names = new Map((await tx.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'BRIEF_SERVICE',
      caseFileId,
      briefId: brief.id,
      kind: brief.kind,
      channel: brief.channel,
      filerPartyId: brief.partyId,
      filerName: names.get(brief.partyId) ?? '',
      filedAt: brief.filedAt.toISOString(),
      // The hash of its text and of each document served (F4-07): what was served is what was filed.
      textSha256: paragraphs.length > 0 ? textSha256(paragraphs) : null,
      documents: documents.map((d) => ({ id: d.id, sha256: d.sha256 })),
      // What it claims, as it was filed (lot 4ط).
      claims: brief.claims.map((c) => ({ category: c.category, nature: c.nature, amountCents: c.amountCents === null ? null : Number(c.amountCents) })),
      partyIds: parties,
      partyNames: parties.map((id) => names.get(id) ?? ''),
      channels: parties.map((id) => channels.get(id) ?? 'BAILIFF'),
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
    'CASE',
  );
  const written = await tx.brief.updateMany({ where: { id: brief.id, servedAt: null }, data: { servedAt: now, serviceDocumentId: documentId } });
  if (written.count !== 1) return refuse('SERVED', 409, 'NO_CHANGE');
  // The brief and its documents open to the whole file, once (trigger Document_brief_guard).
  for (const document of documents) {
    await tx.document.update({ where: { id: document.id }, data: { visibility: 'CASE' } });
    await appendEvent(tx, { action: 'case.document.opened', details: { caseFileId, documentId: document.id, briefId: brief.id }, caseFileId, actor, legalBasis });
  }
  const served = await serveToParties(tx, { ...input, documentId, purpose: 'BRIEF', partyIds: parties });
  if (!served.ok) return served;
  await appendEvent(tx, {
    action: 'case.brief.served',
    details: { caseFileId, briefId: brief.id, documentId, parties: parties.length, electronic: served.value.filter((e) => e.served).length },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { documentId, envelopes: served.value } };
}

/**
 * «منح أجل للتعقيب» (case.order.reply-deadline, art. 6): the order, served to each party named by art. 83 as art. 105,
 * para. 3 wants it (F4-09, lot 4د): in an account at once, any other by an envelope «تنفيذ» dispatches. The limit of each
 * party runs, by the days fixed, from its service (the receipt notice in an account, the certificate otherwise).
 */
export async function grantReplyDeadline(
  tx: Tx,
  input: ActInput & { readonly value: { readonly partyIds: readonly string[]; readonly days: number } },
): Promise<ServeOutcome<{ documentId: string; envelopes: ServedEnvelope[]; onService: readonly DeadlineCode[]; limits: LimitStatements }>> {
  const { caseFileId, snapshot, subject, actor, legalBasis, now, value } = input;
  const parties = partiesOf(snapshot, value.partyIds, null);
  if (!parties) return refuse('PARTY', 422, 'INVALID_INPUT');
  const names = new Map((await tx.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'REPLY_DEADLINE', caseFileId, partyIds: parties, partyNames: parties.map((id) => names.get(id) ?? ''), days: value.days, actorUserId: subject.userId, actorRole: subject.role, at: now.toISOString() },
    'CASE',
  );
  const served = await serveToParties(tx, { ...input, documentId, purpose: 'REPLY_ORDER', partyIds: parties, fixedDays: value.days });
  if (!served.ok) return served;
  await appendEvent(tx, { action: 'case.reply-deadline.granted', details: { caseFileId, documentId, parties: parties.length, days: value.days }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId, envelopes: served.value, onService: served.onService ?? [], limits: served.limits ?? {} } };
}

/** «اعتبار القضية جاهزة» (case.declare-ready, art. 106): the hearing, the order, its notice served to every party. */
export async function declareReady(
  tx: Tx,
  input: ActInput & { readonly value: { readonly hearingId: string; readonly unservedReason: string | null; readonly unservedBriefIds: readonly string[] } },
): Promise<ServeOutcome<{ documentId: string; hearingId: string; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  // A brief filed and not served is named by the reason the rapporteur states (س74, provisional).
  const waiting = await tx.brief.findMany({ where: { caseFileId, servedAt: null, filedAfterReady: false }, select: { id: true } });
  const unserved = waiting.length;
  if (unserved > 0 && value.unservedReason === null) return refuse('UNSERVED_REASON', 422, 'UNSERVED_REASON_REQUIRED');
  // His reason is for the briefs he was shown: one filed since, never served after this act, is shown to him first (PH4-R-4).
  const shown = new Set(value.unservedBriefIds);
  if (shown.size !== unserved || !waiting.every((b) => shown.has(b.id))) return refuse('BRIEFS_CHANGED', 409, 'BRIEFS_CHANGED');
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { nextHearingId: true } });
  // The hearing set already stays; another is set as «تعيين الجلسة» sets one: of the panel, of the court, to come.
  if (file.nextHearingId !== value.hearingId) {
    const set = await setHearing(tx, { caseFileId, snapshot, subject, actor, now, value: { hearingId: value.hearingId }, legalBasis });
    if (!set.ok) return refuse(set.refusal, 422, 'HEARING_NOT_AVAILABLE');
  } else {
    const hearing = await tx.hearing.findUniqueOrThrow({ where: { id: value.hearingId }, select: { startsAt: true, heldAt: true } });
    if (hearing.heldAt !== null || hearing.startsAt.getTime() <= now.getTime()) return refuse('HEARING_PASSED', 422, 'HEARING_NOT_AVAILABLE');
  }
  const hearing = await tx.hearing.findUniqueOrThrow({ where: { id: value.hearingId }, select: { startsAt: true, room: true } });
  const parties = snapshot.parties.map((p) => p.partyId);
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'CASE_READY',
      caseFileId,
      hearingId: value.hearingId,
      hearingStartsAt: hearing.startsAt.toISOString(),
      room: hearing.room,
      unservedBriefs: unserved,
      unservedReason: unserved > 0 ? value.unservedReason : null,
      partyIds: parties,
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
    'CASE',
  );
  const served = await serveToParties(tx, { ...input, documentId, purpose: 'READY_NOTICE', partyIds: parties });
  if (!served.ok) return served;
  await appendEvent(tx, {
    action: 'case.declared-ready',
    details: { caseFileId, documentId, hearingId: value.hearingId, unservedBriefs: unserved, envelopes: served.value.length },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { documentId, hearingId: value.hearingId, envelopes: served.value } };
}
