import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  answeringSide,
  channelOrderAllowed,
  formatMoroccoDate,
  formatMoroccoTime,
  formatSummonsCode,
  hasServiceAccount,
  normalizeSummonsCode,
  onCourtSide,
  ORDERED_CHANNELS,
  SECURITY_POLICY,
  stripInvisible,
  summonedSide,
  summonsChannel,
  summonsGroup,
  SUMMONS_CODE_BYTES,
  summonsReach,
  type AdjournmentCall,
  type CaseSnapshot,
  type EnvelopeChannel,
  type LegalBasis,
  type OrderedChannel,
  type PartySide,
  type ServiceChannelParty,
  type SummonsGroup,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { translator } from '@/i18n/translate';
import { getDb } from '../db';
import type { GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { hmacHex, masterKey } from '../keys';
import { signAloneInTransaction } from '../signature/service';
import { withServiceableAccounts } from '../accounts/usable';
import { releaseSuperseded } from '../envelopes/designation';
import { orderBytes } from './cure-defects';

// «استدعاء الأطراف وتبليغ المقال الافتتاحي» (case.summons.order, arts. 81, 101 and 629), «إعادة الاستدعاء»
// (case.summons.reissue) and «الأمر بالتبليغ بطريقة أخرى» (case.service.order-channel, art. 83) — Phase 3,
// lot 4و; plan of lot 4, decisions 1, 5, 6, 7 and 13; decisions 85, 86 and 100.
//
// The summons is the rapporteur's decision, signed with his secret: it files a fixed order of the file for
// the court alone, signed by him alone in the act's transaction, and for each party summoned a summons
// generated from the file's data by a script (decision 104): the five particulars of art. 81, and for the
// other side the copy of the application and the notice to file its briefs (art. 101). Each party gets one
// envelope «جاهز», linked to its summons and to the hearing, by the channel the law gives it or the one the
// rapporteur ordered (core summonsChannel); nothing is dispatched: «تنفيذ» does, the clerk signing the
// summons (art. 84, lot 5). The summons code, random and long, is written in the summons and kept in the
// database as its keyed hash alone (memo row 18). The summons is printed from the escaped template
// `summons.html` (summonsPrintInput) once the clerk signed it, at «تنفيذ».
//
// «إعادة الاستدعاء» summons again the parties the rapporteur names to the hearing set, superseding their
// envelopes still ready. «الأمر بالتبليغ بطريقة أخرى» keeps, per party, the channel the rapporteur ordered,
// signed and reasoned; the next summons of the party uses it. Its reason is in the order alone.

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'caseParty' | 'serviceChannelOrder' | 'roleAssignment'>;

export const SUMMONS_ACT = 'case.summons.order';
export const SUMMONS_REISSUE_ACT = 'case.summons.reissue';
export const ORDER_CHANNEL_ACT = 'case.service.order-channel';
/** The purpose an envelope of a summons carries. */
export const SUMMONS_PURPOSE = 'SUMMONS';
/** The most parties one order names. */
const PARTIES_MAX = 20;
/** The longest reason of an order of another channel (characters). */
export const CHANNEL_REASON_MAX = 2000;
/** The addresses of art. 81: «موطنهما أو محل إقامتهما», the seat of a legal person, the domicile chosen. */
const SUMMONS_ADDRESS_KINDS = ['DOMICILE', 'RESIDENCE', 'REGISTERED_OFFICE', 'ELECTED'] as const;

const t = translator('ar');

/** The keyed hash of a summons code, the only form of it the database keeps (memo row 18). */
export function summonsCodeHash(code: string): string {
  return hmacHex(masterKey('summons-code-v1'), normalizeSummonsCode(code) ?? code);
}

// ---------------------------------------------------------------------------
// The bodies.

const signingSecret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
const partyIds = z
  .array(z.uuid())
  .min(1)
  .max(PARTIES_MAX)
  .refine((ids) => new Set(ids).size === ids.length);

export const SummonsBody = z.strictObject({ secret: signingSecret });
export const ReissueBody = z.strictObject({ partyIds, secret: signingSecret });
export const ChannelBody = z.strictObject({
  partyIds,
  channel: z.enum(ORDERED_CHANNELS),
  reason: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(CHANNEL_REASON_MAX)),
  secret: signingSecret,
});
export type ReissueInput = Omit<z.infer<typeof ReissueBody>, 'secret'>;
export type ChannelInput = Omit<z.infer<typeof ChannelBody>, 'secret'>;

// ---------------------------------------------------------------------------
// The parties and their channels.

interface PartyRow {
  readonly id: string;
  readonly side: PartySide;
  readonly displayName: string;
  readonly publicEntityKind: string | null;
  readonly addresses: readonly { readonly kind: string; readonly value: string }[];
}

async function partyRows(db: Db, caseFileId: string): Promise<PartyRow[]> {
  const rows = await db.caseParty.findMany({
    where: { caseFileId },
    orderBy: { position: 'asc' },
    select: {
      id: true,
      side: true,
      displayName: true,
      publicEntityKind: true,
      addresses: { where: { supersededAt: null, kind: { in: [...SUMMONS_ADDRESS_KINDS] } }, orderBy: { validFrom: 'asc' }, select: { kind: true, value: true } },
    },
  });
  return rows;
}

/** The latest channel the rapporteur ordered for each party of the file (art. 83, decision 86). */
async function orderedChannels(db: Db, caseFileId: string): Promise<Map<string, OrderedChannel>> {
  const rows = await db.serviceChannelOrder.findMany({ where: { caseFileId }, orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }], select: { partyId: true, channel: true } });
  const out = new Map<string, OrderedChannel>();
  for (const row of rows) if ((ORDERED_CHANNELS as readonly string[]).includes(row.channel)) out.set(row.partyId, row.channel as OrderedChannel);
  return out;
}

/**
 * What the law reads of a party to serve it: its counsel and accounts from the snapshot, its kind from its row,
 * without the accounts that no longer receive service (شطر 5ب, decision 131).
 */
async function channelParty(db: Db, snapshot: CaseSnapshot, row: PartyRow, personal = false): Promise<ServiceChannelParty> {
  const party = snapshot.parties.find((p) => p.partyId === row.id);
  return withServiceableAccounts(db, {
    // Served on the party itself (art. 78: «باستثناء الأحكام التمهيدية القاضية بتحملات مالية»; lot 4د): its counsel's
    // account is no channel for it.
    counselUserIds: personal ? [] : (party?.counselUserIds ?? []),
    litigantUserId: party?.litigantUserId ?? null,
    eServiceAccepted: party?.facts.includes('E_SERVICE_ACCEPTED') ?? false,
    organizationId: party?.organizationId ?? null,
    publicEntityKind: row.publicEntityKind,
  });
}

/**
 * The channel each party named is served by now, as a summons would be (art. 83; decision 86): its account when it has
 * one that receives service, else the channel the rapporteur ordered for it, else the bailiff (lot 4ج).
 */
export async function serviceChannelsOf(
  db: Db,
  caseFileId: string,
  snapshot: CaseSnapshot,
  partyIds: readonly string[],
  options: { readonly personal?: boolean } = {},
): Promise<Map<string, EnvelopeChannel>> {
  const rows = (await partyRows(db, caseFileId)).filter((r) => partyIds.includes(r.id));
  const ordered = await orderedChannels(db, caseFileId);
  const out = new Map<string, EnvelopeChannel>();
  for (const row of rows) out.set(row.id, summonsChannel(await channelParty(db, snapshot, row, options.personal ?? false), ordered.get(row.id) ?? null));
  return out;
}

/** A party a summons calls, as the windows and the parties' tab show it. */
export interface SummonsParty {
  readonly id: string;
  readonly name: string;
  readonly side: PartySide;
  /** the channel of its next summons: the one ordered, or the law's */
  readonly channel: EnvelopeChannel;
  /** whether the law gives it an account (the electronic account may be ordered for it, plan decision 5) */
  readonly account: boolean;
}

/**
 * The parties a summons calls and the channel of each, to the court's side alone (the conception places the
 * mark in the judge's interface, row ت-186); null for anyone else.
 */
export async function summonsPartiesOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot): Promise<SummonsParty[] | null> {
  if (!onCourtSide(subject, snapshot)) return null;
  const db = getDb();
  const [rows, ordered] = await Promise.all([partyRows(db, caseFileId), orderedChannels(db, caseFileId)]);
  return Promise.all(
    rows
      .filter((r) => summonedSide(snapshot.kind, r.side))
      .map(async (r) => {
        const party = await channelParty(db, snapshot, r);
        return { id: r.id, name: r.displayName, side: r.side, channel: summonsChannel(party, ordered.get(r.id) ?? null), account: hasServiceAccount(party) };
      }),
  );
}

// ---------------------------------------------------------------------------
// The summons.

/** A summons, the fixed record of the file's data its print fills the template with (art. 81). */
export interface SummonsRecord {
  readonly act: 'SUMMONS';
  readonly caseFileId: string;
  /** the order that issued it */
  readonly orderDocumentId: string;
  readonly reissue: boolean;
  /** 2. the number of the case and the subject of the claim */
  readonly caseNumber: string;
  readonly nationalRef: string;
  readonly subject: string | null;
  /** 3. the court and its seat */
  readonly court: string;
  readonly seat: string;
  /** 4. the date and hour of appearance and the room */
  readonly hearing: { readonly id: string; readonly startsAt: string; readonly room: string };
  readonly addressee: { readonly partyId: string; readonly name: string; readonly side: string };
  /** 1. the names of the plaintiff and the defendant and their domicile or residence */
  readonly plaintiffs: readonly SummonsPerson[];
  readonly defendants: readonly SummonsPerson[];
  /** the guarantors sued with the debtor, under a heading of their own; absent from a summons filed before (review of lot 4و) */
  readonly guarantors?: readonly SummonsPerson[];
  /** «الطرف الآخر» of art. 101: the copy of the application and the notice to file its briefs */
  readonly answering: boolean;
  readonly application: { readonly documentId: string; readonly sha256: string } | null;
  /** the warnings of arts. 100 and 104, when several are sued (lot 5ب); absent without one */
  readonly warnings?: AdjournmentCall['warnings'];
  readonly channel: EnvelopeChannel;
  /** the summons code (memo row 18): here, and as its keyed hash on the envelope; nowhere else */
  readonly code: string;
  readonly issuedByUserId: string;
  readonly at: string;
}

export interface SummonsPerson {
  readonly name: string;
  readonly addresses: readonly { readonly kind: string; readonly value: string }[];
}

export type SummonsRefusal = 'NOT_A_PARTY' | 'NO_PARTY' | 'HEARING_PASSED';

export interface SummonsInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
  /** the parties of «إعادة الاستدعاء»; every party summoned by the first summons when null */
  readonly partyIds: readonly string[] | null;
}

export type SummonsOutcome =
  | {
      readonly ok: true;
      readonly documentId: string;
      readonly envelopeIds: readonly string[];
      readonly summonsDocumentIds: readonly string[];
      /** the parties summoned, whose time to appear still running «إعادة الاستدعاء» ends (F3-47) */
      readonly partyIds: readonly string[];
      /** those of them served for another hearing before, whose service begins anew (clearsParty; lot 5ب, R5B-4) */
      readonly renewedPartyIds: readonly string[];
    }
  | { readonly ok: false; readonly refusal: SummonsRefusal };

export interface Order {
  readonly tx: Tx;
  readonly caseFileId: string;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
}

/** Who reads a fixed record: the court, the whole file, or the court and one party (lot 4ح, R4H-2). */
type RecordVisibility = 'DEPOSITOR_AND_COURT' | 'CASE' | { readonly addresseePartyId: string };

/** Stores a fixed record and files it as a generated document of the file, for the court alone. */
async function fileRecord(order: Order, id: string, docType: 'ORDER' | 'SUMMONS' | 'EXPERT_RECORD' | 'PARTY_REQUEST', content: Readonly<Record<string, unknown>>, visibility: RecordVisibility = 'DEPOSITOR_AND_COURT'): Promise<string> {
  const { tx, caseFileId, subject, actor, now, legalBasis } = order;
  const bytes = orderBytes(content);
  // A summons holds its code: deposited by nobody, it is the court's side's alone, never a rapporteur's
  // once replaced (review of lot 4و, finding 4). The order, which holds no code, is its signer's.
  const depositedByUserId = docType === 'SUMMONS' ? null : subject.userId;
  const storageKey = `cases/${caseFileId}/${id}`;
  const sha256 = sha256Hex(bytes);
  // The bytes first: a row never points at a missing object (documents/service.ts).
  await documentStore().put(storageKey, bytes, 'application/json');
  await createCaseDocument(
    tx,
    {
      id,
      caseFileId,
      storageKey,
      sha256,
      byteSize: bytes.byteLength,
      mediaType: 'application/json',
      docType,
      title: null,
      declaredNature: null,
      channel: 'ELECTRONIC',
      depositedByUserId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: true,
      simulated: false,
      ...(typeof visibility === 'string' ? { visibility } : { visibility: 'ADDRESSEE' as const, addresseePartyId: visibility.addresseePartyId }),
    },
    { actor, legalBasis },
  );
  return sha256;
}

/** Files the order and signs it by the rapporteur alone, in the act's transaction; its copy is printed by the worker. */
export async function fileSignedOrder(order: Order, content: Readonly<Record<string, unknown>>, visibility: RecordVisibility = 'DEPOSITOR_AND_COURT'): Promise<string> {
  return fileSigned(order, 'ORDER', 'RAPPORTEUR_ORDER', content, visibility);
}

/** The purpose of the signature of an expert on what he files (lot 4هـ): his acceptance, his summons, his minutes, his report. */
export const EXPERT_SIGNATURE = 'EXPERT_RECORD';

/** Files what an expert signs, as an order is filed and signed: a fixed record, his signature alone, its copy printed. */
export async function fileSignedRecord(order: Order, content: Readonly<Record<string, unknown>>, visibility: 'DEPOSITOR_AND_COURT' | 'CASE' = 'DEPOSITOR_AND_COURT'): Promise<string> {
  return fileSigned(order, 'EXPERT_RECORD', EXPERT_SIGNATURE, content, visibility);
}

/** The purpose of the signature of a party, or of its counsel, on what it asks of the court in an expertise (lot 4و). */
export const PARTY_SIGNATURE = 'PARTY_REQUEST';

/** Files what a party or its counsel signs (a challenge of the expert, an objection to his fees), as an expert's record is. */
export async function fileSignedRequest(order: Order, content: Readonly<Record<string, unknown>>): Promise<string> {
  return fileSigned(order, 'PARTY_REQUEST', PARTY_SIGNATURE, content, 'CASE');
}

async function fileSigned(
  order: Order,
  docType: 'ORDER' | 'EXPERT_RECORD' | 'PARTY_REQUEST',
  purpose: 'RAPPORTEUR_ORDER' | typeof EXPERT_SIGNATURE | typeof PARTY_SIGNATURE,
  content: Readonly<Record<string, unknown>>,
  visibility: RecordVisibility,
): Promise<string> {
  const documentId = randomUUID();
  const sha256 = await fileRecord(order, documentId, docType, content, visibility);
  const { tx, caseFileId, subject, actor, legalBasis } = order;
  await signAloneInTransaction(tx, {
    documentId,
    documentSha256: sha256,
    caseFileId,
    purpose,
    signer: { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role },
    actor,
    legalBasis,
  });
  await enqueue(tx, 'case.order.print', { documentId, legalBasis });
  return documentId;
}

/** Runs inside the act's transaction, after the file's lock; the snapshot is the one rebuilt there. */
export async function issueSummons(tx: Tx, input: SummonsInput): Promise<SummonsOutcome> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis } = input;
  const reissue = input.partyIds !== null;
  const file = await tx.caseFile.findUniqueOrThrow({
    where: { id: caseFileId },
    select: { number: true, code: true, year: true, nationalRef: true, subject: true, court: { select: { name: true } }, nextHearing: { select: { id: true, startsAt: true, room: true, heldAt: true } } },
  });
  // A summons calls to a hearing still to come (memo row 20): one held or past calls for a new hearing first.
  const hearing = file.nextHearing;
  if (!hearing || hearing.heldAt !== null || hearing.startsAt.getTime() <= now.getTime()) return { ok: false, refusal: 'HEARING_PASSED' };

  const rows = await partyRows(tx, caseFileId);
  const summoned = rows.filter((r) => summonedSide(snapshot.kind, r.side));
  const byId = new Map(summoned.map((r) => [r.id, r]));
  // Each party named a party of this very file on a summoned side, read under its lock (memo row 44).
  if (input.partyIds !== null && !input.partyIds.every((id) => byId.has(id))) return { ok: false, refusal: 'NOT_A_PARTY' };
  const chosen = input.partyIds === null ? summoned : input.partyIds.map((id) => byId.get(id)).filter((r): r is PartyRow => r !== undefined);
  if (chosen.length === 0) return { ok: false, refusal: 'NO_PARTY' };

  const ordered = await orderedChannels(tx, caseFileId);
  const application = await tx.document.findFirst({
    where: { caseFileId, docType: 'APPLICATION', withdrawnAt: null },
    orderBy: { depositedAt: 'desc' },
    select: { id: true, sha256: true },
  });
  const items = await Promise.all(
    chosen.map(async (row) => ({ row, envelopeId: randomUUID(), summonsId: randomUUID(), channel: summonsChannel(await channelParty(tx, snapshot, row), ordered.get(row.id) ?? null) })),
  );
  // What the parties were warned of when the case was adjourned to this hearing (arts. 100 and 104; lot 5ب): printed in every summons to
  // it, the adjournment's own and one issued again (R5B-2).
  const adjournment = await tx.hearingDecision.findFirst({ where: { caseFileId, kind: 'ADJOURNED', toHearingId: hearing.id }, orderBy: { decidedAt: 'desc' }, select: { parties: true } });
  const warnings = new Map(((adjournment?.parties ?? []) as unknown as AdjournmentCall[]).map((c) => [c.partyId, c.warnings]));
  // Served for another hearing, and not for this one: their service begins anew.
  const servedHere = await tx.envelope.findMany({ where: { caseFileId, purpose: SUMMONS_PURPOSE, hearingId: hearing.id, supersededAt: null, OR: [{ servedAt: { not: null } }, { deemedServedAt: { not: null } }] }, select: { partyId: true } });
  const renewedPartyIds = items
    .map((i) => i.row.id)
    .filter((id) => snapshot.parties.some((p) => p.partyId === id && (p.facts.includes('SERVED') || p.facts.includes('DEEMED_SERVED'))) && !servedHere.some((e) => e.partyId === id));
  // The envelopes of the parties summoned still ready: superseded, never dispatched; the first order's too, after an adjournment that
  // summoned one of them (R5B-5).
  const earlier = await tx.envelope.findMany({ where: { caseFileId, purpose: SUMMONS_PURPOSE, status: 'READY', partyId: { in: items.map((i) => i.row.id) } }, orderBy: { createdAt: 'asc' }, select: { id: true, partyId: true } });
  // Their summonses that left and whose effect is not drawn: marked superseded, their status kept, for the bailiff may
  // be on his way; no effect is drawn from them (F3-47, PH3-R-1). Locked, as every act on an envelope locks it.
  const onTheirWay = await tx.envelope.findMany({ where: { caseFileId, partyId: { in: items.map((i) => i.row.id) }, ...SUMMONS_ON_ITS_WAY, ...NOT_TO_A_PAST_HEARING(now) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, partyId: true } });
  if (onTheirWay.length > 0) await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ANY(${onTheirWay.map((e) => e.id)}::uuid[]) ORDER BY id FOR UPDATE`;

  const order: Order = { tx, caseFileId, subject, actor, now, legalBasis };
  const caseNumber = `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
  const documentId = await fileSignedOrder(order, {
    act: reissue ? 'SUMMONS_REISSUE' : 'SUMMONS',
    caseFileId,
    hearingId: hearing.id,
    hearingStartsAt: hearing.startsAt.toISOString(),
    room: hearing.room,
    partyIds: items.map((i) => i.row.id),
    partyNames: items.map((i) => i.row.displayName),
    channels: items.map((i) => i.channel),
    envelopeIds: items.map((i) => i.envelopeId),
    summonsDocumentIds: items.map((i) => i.summonsId),
    supersededEnvelopeIds: [...earlier, ...onTheirWay].map((e) => e.id),
    actorUserId: subject.userId,
    actorRole: subject.role,
    at: now.toISOString(),
  });

  const person = (r: PartyRow): SummonsPerson => ({ name: r.displayName, addresses: r.addresses.map((a) => ({ kind: a.kind, value: a.value })) });
  const inGroup = (group: SummonsGroup) => summoned.filter((r) => summonsGroup(r.side) === group).map(person);
  for (const item of items) {
    const answering = answeringSide(item.row.side);
    const code = formatSummonsCode(randomBytes(SUMMONS_CODE_BYTES));
    const record: SummonsRecord = {
      act: 'SUMMONS',
      caseFileId,
      orderDocumentId: documentId,
      reissue,
      caseNumber,
      nationalRef: file.nationalRef,
      subject: file.subject,
      court: file.court.name,
      // The court's name holds its city; its seat's address is the court's administration's (Phase 9, open question 83).
      seat: file.court.name,
      hearing: { id: hearing.id, startsAt: hearing.startsAt.toISOString(), room: hearing.room },
      addressee: { partyId: item.row.id, name: item.row.displayName, side: item.row.side },
      plaintiffs: inGroup('CLAIMANTS'),
      defendants: inGroup('DEFENDANTS'),
      guarantors: inGroup('GUARANTORS'),
      answering,
      application: answering && application ? { documentId: application.id, sha256: application.sha256 } : null,
      ...((warnings.get(item.row.id) ?? []).length > 0 ? { warnings: [...(warnings.get(item.row.id) ?? [])] } : {}),
      channel: item.channel,
      code,
      issuedByUserId: subject.userId,
      at: now.toISOString(),
    };
    await fileRecord(order, item.summonsId, 'SUMMONS', record as unknown as Record<string, unknown>);
    await tx.envelope.create({
      data: {
        id: item.envelopeId,
        caseFileId,
        partyId: item.row.id,
        purpose: SUMMONS_PURPOSE,
        channel: item.channel,
        status: 'READY',
        documentId: item.summonsId,
        hearingId: hearing.id,
        summonsCodeHash: summonsCodeHash(code),
        createdAt: now,
      },
    });
    await appendEvent(tx, {
      action: 'case.envelope.prepared',
      details: { caseFileId, envelopeId: item.envelopeId, partyId: item.row.id, purpose: SUMMONS_PURPOSE, channel: item.channel },
      caseFileId,
      actor,
      legalBasis,
    });
  }
  for (const envelope of earlier) {
    const by = items.find((i) => i.row.id === envelope.partyId);
    if (!by) throw new Error('summons: a superseded envelope has no new summons');
    await tx.envelope.update({ where: { id: envelope.id }, data: { status: 'SUPERSEDED' } });
    await appendEvent(tx, {
      action: 'case.envelope.superseded',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, byEnvelopeId: by.envelopeId },
      caseFileId,
      actor,
      legalBasis,
    });
  }
  for (const envelope of onTheirWay) {
    const by = items.find((i) => i.row.id === envelope.partyId);
    if (!by) throw new Error('summons: a superseded envelope has no new summons');
    const marked = await tx.envelope.updateMany({ where: { id: envelope.id, ...SUMMONS_ON_ITS_WAY }, data: { supersededAt: now } });
    if (marked.count !== 1) throw new Error('summons: an envelope on its way changed under its lock');
    await appendEvent(tx, {
      action: 'case.envelope.superseded-on-its-way',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, byEnvelopeId: by.envelopeId },
      caseFileId,
      actor,
      legalBasis,
    });
  }
  // The bailiff of a superseded envelope: released if he has not accepted it, told either way (review R4A-1).
  await releaseSuperseded(tx, { caseFileId, envelopeIds: onTheirWay.map((e) => e.id), actor, legalBasis });
  if (reissue) {
    await appendEvent(tx, {
      action: 'case.summons.reissued',
      details: { caseFileId, documentId, hearingId: hearing.id, envelopes: items.length, superseded: earlier.length + onTheirWay.length },
      caseFileId,
      actor,
      legalBasis,
    });
  } else {
    await appendEvent(tx, { action: 'case.summons.ordered', details: { caseFileId, documentId, hearingId: hearing.id, envelopes: items.length }, caseFileId, actor, legalBasis });
  }
  return { ok: true, documentId, envelopeIds: items.map((i) => i.envelopeId), summonsDocumentIds: items.map((i) => i.summonsId), partyIds: items.map((i) => i.row.id), renewedPartyIds };
}

/** The summonses of the file still ready to a hearing that decided on it: they call nobody any more, and would hold back the next dispatch (lot 5ب, R5B-6). */
export async function dropReadySummonses(tx: Tx, input: { readonly caseFileId: string; readonly hearingId: string; readonly actor: EventActor; readonly legalBasis: LegalBasis }): Promise<void> {
  const { caseFileId, hearingId, actor, legalBasis } = input;
  const rows = await tx.envelope.findMany({ where: { caseFileId, purpose: SUMMONS_PURPOSE, status: 'READY', hearingId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, partyId: true } });
  for (const row of rows) {
    await tx.envelope.update({ where: { id: row.id }, data: { status: 'SUPERSEDED' } });
    await appendEvent(tx, { action: 'case.envelope.superseded', details: { caseFileId, envelopeId: row.id, partyId: row.partyId }, caseFileId, actor, legalBasis });
  }
}

/**
 * A summons that left and whose effect is not drawn: on its way, its certificate filed, or refused and its tenth day not
 * come. «إعادة الاستدعاء» marks it superseded (F3-47); the database refuses the mark on any other (Envelope_superseded_guard).
 */
export const SUMMONS_ON_ITS_WAY = {
  purpose: SUMMONS_PURPOSE,
  supersededAt: null,
  dispatchedAt: { not: null },
  deemedServedAt: null,
  status: { in: ['DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED'] },
} satisfies Prisma.EnvelopeWhereInput;

/**
 * Not a summons to a hearing that came: a service done before it is lawful, whenever its certificate comes (art. 88, para. 3; lot 5ب), and
 * opens no time to appear beside the one of the new summons.
 */
const NOT_TO_A_PAST_HEARING = (now: Date): Prisma.EnvelopeWhereInput => ({ OR: [{ hearingId: null }, { hearingLeft: true }, { hearing: { is: { startsAt: { gt: now } } } }] });

/** What says whether the service of an envelope may have an effect now, as the core asks it (summonsReach; F3-47, F4-02, F5-01). */
export const SUMMONS_REACH = { purpose: true, supersededAt: true, hearingId: true, hearingLeft: true, hearing: { select: { startsAt: true } } } as const satisfies Prisma.EnvelopeSelect;
export function reachOf(envelope: Prisma.EnvelopeGetPayload<{ select: typeof SUMMONS_REACH }>, now: Date): ReturnType<typeof summonsReach> {
  return summonsReach({ ...envelope, hearingStartsAt: envelope.hearing?.startsAt ?? null }, now);
}

// ---------------------------------------------------------------------------
// «الأمر بالتبليغ بطريقة أخرى».

export type ChannelRefusal = 'NOT_A_PARTY' | 'NO_ACCOUNT';

export interface ChannelOrderInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
  readonly value: ChannelInput;
}

export type ChannelOutcome = { readonly ok: true; readonly documentId: string; readonly orderIds: readonly string[] } | { readonly ok: false; readonly refusal: ChannelRefusal };

/** Runs inside the act's transaction, after the file's lock. */
export async function orderServiceChannel(tx: Tx, input: ChannelOrderInput): Promise<ChannelOutcome> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const rows = await partyRows(tx, caseFileId);
  const byId = new Map(rows.filter((r) => summonedSide(snapshot.kind, r.side)).map((r) => [r.id, r]));
  // Each party a party of this very file on a summoned side (memo row 44).
  const chosen = value.partyIds.map((id) => byId.get(id));
  if (!chosen.every((r): r is PartyRow => r !== undefined)) return { ok: false, refusal: 'NOT_A_PARTY' };
  // Never the electronic account of a party who has none (plan decision 5, memo row 45).
  const channel = value.channel;
  for (const r of chosen) if (!channelOrderAllowed(channel, await channelParty(tx, snapshot, r))) return { ok: false, refusal: 'NO_ACCOUNT' };

  const order: Order = { tx, caseFileId, subject, actor, now, legalBasis };
  // The reason, free text, is in the signed order alone (memo row 46).
  const documentId = await fileSignedOrder(order, {
    act: 'SERVICE_CHANNEL',
    caseFileId,
    partyIds: chosen.map((r) => r.id),
    partyNames: chosen.map((r) => r.displayName),
    channel,
    reason: value.reason,
    actorUserId: subject.userId,
    actorRole: subject.role,
    at: now.toISOString(),
  });
  const orderIds: string[] = [];
  for (const row of chosen) {
    const id = randomUUID();
    await tx.serviceChannelOrder.create({ data: { id, caseFileId, partyId: row.id, channel, documentId, orderedByUserId: subject.userId, orderedAt: now } });
    await appendEvent(tx, { action: 'case.service.channel-ordered', details: { caseFileId, documentId, orderId: id, partyId: row.id, channel }, caseFileId, actor, legalBasis });
    orderIds.push(id);
  }
  return { ok: true, documentId, orderIds };
}

// ---------------------------------------------------------------------------
// The printed summons (memo row 46): every value from the record, escaped by the template.

const people = (list: readonly SummonsPerson[]) =>
  list.map((p) => ({ name: p.name, addresses: p.addresses.map((a) => ({ text: t('documents.summons.address', { kind: t(`case.parties.address.${a.kind}`), value: a.value }) })) }));

/** The heading of each group of a summons, by the number of its parties: one, two, more (review of lot 4و, finding 2). */
const GROUP_LABELS: Readonly<Record<SummonsGroup, readonly [string, string, string]>> = {
  CLAIMANTS: ['documents.summons.claimants.one', 'documents.summons.claimants.two', 'documents.summons.claimants.many'],
  DEFENDANTS: ['documents.summons.defendants.one', 'documents.summons.defendants.two', 'documents.summons.defendants.many'],
  GUARANTORS: ['documents.summons.guarantors.one', 'documents.summons.guarantors.two', 'documents.summons.guarantors.many'],
};
const groupLabel = ([one, two, many]: readonly [string, string, string], n: number) => t(n <= 1 ? one : n === 2 ? two : many);

/** The clerk's signature a summons is printed with, once he signed it at «تنفيذ» (art. 84; شطر 5أ). */
export interface ClerkSignatureBox {
  readonly name: string;
  readonly role: string;
  readonly stamp: string;
  readonly when: string;
}

/** What the worker prints a summons from: the template `summons`, the record's values and, once signed, the clerk's signature. */
export function summonsPrintInput(record: SummonsRecord, clerk: ClerkSignatureBox | null = null): GenerateInput {
  const startsAt = new Date(record.hearing.startsAt);
  return {
    template: 'summons',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [record.court],
      title: t('documents.title.summons'),
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: record.caseNumber,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: record.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(new Date(record.at)),
    },
    data: {
      intro: t('documents.summons.intro'),
      addresseeLabel: t('documents.summons.addressee'),
      addressee: record.addressee.name,
      plaintiffsLabel: groupLabel(GROUP_LABELS.CLAIMANTS, record.plaintiffs.length),
      plaintiffs: people(record.plaintiffs),
      defendantsLabel: groupLabel(GROUP_LABELS.DEFENDANTS, record.defendants.length),
      defendants: people(record.defendants),
      guarantorGroup: (record.guarantors ?? []).length > 0 ? [{ label: groupLabel(GROUP_LABELS.GUARANTORS, (record.guarantors ?? []).length), guarantors: people(record.guarantors ?? []) }] : [],
      caseLabel: t('documents.summons.case'),
      caseNumber: record.caseNumber,
      subjectLabel: t('documents.summons.subject'),
      subject: record.subject ?? t('documents.summons.noSubject'),
      courtLabel: t('documents.summons.court'),
      court: record.court,
      seatLabel: t('documents.summons.seat'),
      seat: record.seat,
      hearingLabel: t('documents.summons.hearing'),
      hearing: t('documents.summons.hearingAt', { date: formatMoroccoDate(startsAt), time: formatMoroccoTime(startsAt), room: record.hearing.room }),
      electDomicile: t('documents.summons.electDomicile'),
      answering: record.answering
        ? [
            {
              copy: t(record.application ? 'documents.summons.copy' : 'documents.summons.copyMissing'),
              briefs: t('documents.summons.briefs'),
              hashLabel: t('documents.summons.copyHash'),
              hash: record.application?.sha256 ?? '',
            },
          ]
        : [],
      warnings: (record.warnings ?? []).map((w) => ({ text: t(`documents.summons.warning.${w}`) })),
      channelLabel: t('documents.summons.channel'),
      channel: t(`case.services.channel.${record.channel}`),
      codeLabel: t('documents.summons.code'),
      code: record.code,
      codeHint: t('documents.summons.codeHint'),
    },
    // Art. 84: «مذيلا بتوقيع كاتب الضبط», signed at «تنفيذ» (decisions 86 and 104; شطر 5أ).
    signatures: [
      clerk
        ? { role: clerk.role, name: clerk.name, stamp: clerk.stamp, when: clerk.when, pendingText: '' }
        : { role: t('documents.summons.clerk'), name: '', stamp: null, when: null, pendingText: t('documents.summons.clerkPending') },
    ],
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
}
