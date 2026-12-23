import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  addDays,
  CONCILIATION_OUTCOMES,
  documentVisible,
  moroccoDay,
  moroccoInstant,
  REPORT_DAYS,
  SECURITY_POLICY,
  stripInvisible,
  type CaseSnapshot,
  type ConciliationOutcome,
  type DeadlineCode,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { paragraphsOf } from '../briefs/drafts';
import { serveToParties, type ServedEnvelope } from '../briefs/serve';
import { textSha256 } from '../briefs/text-hash';
import type { LimitStatements } from '../cases/effects';
import { fileSignedOrder, fileSignedRecord, type Order } from '../cases/summons';
import { createCaseDocument } from '../documents/service';
import { releaseSuperseded } from '../envelopes/designation';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { counselSummoned, noticeBefore, servedInTime } from './notice';

// «فضاء الخبير» (Phase 4, lot 4هـ; arts. 119, 120, 124 to 127, 625 and 631; س47, س65, س66 and س75): what the acts of the
// expert, and of the rapporteur towards him, write. Each runs inside the act's transaction, after the file's lock and the
// core's decision, on the latest measure, locked; each is signed, on a fixed record the worker prints.
//
// «قبول المهمة» and «الاعتذار عن المهمة»: from the appointment (relation APPOINTED_EXPERT). «تبليغ المأمورية إلى الخبير»: the
// documents and briefs the rapporteur opens to him, each open to the whole file already, and the days of his report. The
// core alone decides what he then reads (missionDocumentVisible). «استدعاء الأطراف»: each party itself and its counsel, by
// art. 83, for a date that leaves five whole days (notice.ts). «محضر الخبرة»: of a meeting that took place, everyone it calls
// attending or served in time. «إيداع التقرير»: his draft, with the minutes, served to the parties (art. 124). No act here
// records or moves money (art. 120).

type Tx = Prisma.TransactionClient;

export const secret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
export const text = (max: number) => z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(max));
const uniqueIds = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length);

/** The declaration of art. 126 is given by the act itself: never accepted without it. */
export const AcceptBody = z.strictObject({ noGround: z.literal(true), secret });
export const ReasonBody = z.strictObject({ reason: text(2000), secret });
export const MissionBody = z.strictObject({
  documentIds: uniqueIds(200),
  briefIds: uniqueIds(100),
  reportDays: z.number().int().min(REPORT_DAYS.min).max(REPORT_DAYS.max),
  secret,
});
export type MissionValue = Omit<z.infer<typeof MissionBody>, 'secret'>;
export const FeeRaiseBody = z.strictObject({ amountCents: z.number().int().min(1).max(10_000_000_000), reason: text(2000), secret });
export type FeeRaiseValue = Omit<z.infer<typeof FeeRaiseBody>, 'secret'>;
export const SummonPartiesBody = z.strictObject({
  date: z.iso.date(),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  place: text(300),
  secret,
});
export type SummonPartiesValue = Omit<z.infer<typeof SummonPartiesBody>, 'secret'>;
export const ReportBody = z.strictObject({ draftId: z.uuid(), secret });

const partyList = z
  .string()
  .max(2000)
  .default('')
  .transform((value) => (value === '' ? [] : value.split(',')))
  .pipe(uniqueIds(50));
/** What the upload of the minutes carries beside the bytes, in its header: who attended, the conciliation, the secret. */
export const MinutesQuery = z.strictObject({
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax),
  conciliation: z.enum(CONCILIATION_OUTCOMES),
  attended: partyList,
  attendedCounsel: partyList,
  name: z.string().max(255).optional(),
  title: z.string().optional(),
});
export interface MinutesFiling {
  readonly conciliation: ConciliationOutcome;
  readonly attended: readonly string[];
  readonly attendedCounsel: readonly string[];
  readonly scan: { readonly documentId: string; readonly storageKey: string; readonly sha256: string; readonly byteSize: number; readonly mediaType: string; readonly title: string | null };
}

export type Outcome<T> =
  | {
      readonly ok: true;
      readonly value: T;
      readonly limits?: LimitStatements;
      /** what the services the act made in an account opened at once, as its order declares it on service (lot 4و) */
      readonly onService?: readonly DeadlineCode[];
      /** the parties whose limits the act meets or closes, when it is one party's (lot 4و) */
      readonly endsLimitsOf?: readonly string[];
      /** the expert whose report the act concerns, told in his space (target FILING_EXPERT; lot 4و) */
      readonly filingExpertUserId?: string;
    }
  | { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode };
export const refuse = (reason: string, status = 422, code: ErrorCode = 'INVALID_INPUT') => ({ ok: false, reason, status, code }) as const;

export interface ActInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
}

export const orderOf = (tx: Tx, input: ActInput): Order => ({ tx, caseFileId: input.caseFileId, subject: input.subject, actor: input.actor, now: input.now, legalBasis: input.legalBasis });
export const signed = (input: ActInput) => ({ actorUserId: input.subject.userId, actorRole: input.subject.role, at: input.now.toISOString() });

/**
 * The expertise under way of the file (the latest measure, not ended nor reported), locked; or, `returned`, the one whose
 * report was returned to its expert and is not completed (art. 128; lot 4و).
 */
export async function expertiseOf(tx: Tx, caseFileId: string, which: 'WORKING' | 'RETURNED' | 'EITHER' = 'WORKING') {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest AND kind = 'EXPERTISE'
      AND "abandonedAt" IS NULL AND "withdrawnAt" IS NULL FOR UPDATE`;
  const id = rows[0]?.id;
  if (!id) return null;
  const found = await tx.investigation.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      reportDepositedAt: true,
      extensionRequestedAt: true,
      extensionDecidedAt: true,
      returns: { where: { supplementedAt: null }, select: { id: true, reportId: true, returnedAt: true } },
      expertUserId: true,
      depositAmountCents: true,
      acceptedAt: true,
      declinedAt: true,
      missionNotifiedAt: true,
      shortNoticeAt: true,
      partiesSummonedAt: true,
      minutesFiledAt: true,
      expertRollEntry: { select: { fullName: true, specialty: true } },
    },
  });
  const returned = found.returns.length > 0;
  const working = found.reportDepositedAt === null;
  return (which === 'EITHER' ? working || returned : which === 'RETURNED' ? returned : working) ? found : null;
}
export type Expertise = NonNullable<Awaited<ReturnType<typeof expertiseOf>>>;
export const none = refuse('NO_EXPERTISE', 409, 'NO_CHANGE');

/** The act's expert is the one the measure names, whatever the snapshot said when it was authorized. */
export const isHis = (expertise: Expertise, input: ActInput) => expertise.expertUserId === input.subject.userId && expertise.declinedAt === null;
/** His mission is served on him and accepted (its sum settled, or it would not have been served). */
export const isOpen = (expertise: Expertise, input: ActInput) => isHis(expertise, input) && expertise.missionNotifiedAt !== null && expertise.acceptedAt !== null;

/** «قبول المهمة» (case.expert.accept): signed, with the declaration that no ground of art. 126 exists. */
export async function acceptMission(tx: Tx, input: ActInput): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || !isHis(expertise, input) || expertise.acceptedAt !== null) return none;
  const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_ACCEPTANCE', caseFileId, investigationId: expertise.id, noGround: true, ...signed(input) }, 'CASE');
  await tx.investigation.update({ where: { id: expertise.id }, data: { acceptedAt: now, acceptanceDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.accepted', details: { caseFileId, investigationId: expertise.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** «الاعتذار عن المهمة» (case.expert.decline; س65): signed, its reason the court's side's alone; the matter is the rapporteur's again. */
export async function declineMission(tx: Tx, input: ActInput & { readonly value: { readonly reason: string } }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || !isHis(expertise, input) || expertise.acceptedAt !== null) return none;
  const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_DECLINE', caseFileId, investigationId: expertise.id, reason: value.reason, ...signed(input) });
  await tx.investigation.update({ where: { id: expertise.id }, data: { declinedAt: now, declineReason: value.reason, declineDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.declined', details: { caseFileId, investigationId: expertise.id }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** «تبليغ المأمورية إلى الخبير» (case.expert.transmit-mission; arts. 124 and 625). */
export async function transmitMission(tx: Tx, input: ActInput & { readonly value: MissionValue }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, subject, snapshot, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise?.expertUserId || expertise.declinedAt !== null || expertise.missionNotifiedAt !== null) return none;
  // Never to an expert whose account or role no longer stands: the rapporteur names another (art. 125).
  const standing = await tx.roleAssignment.findFirst({ where: { ...USABLE_ROLE, userId: expertise.expertUserId, role: 'EXPERT' }, select: { id: true } });
  if (!standing) return refuse('EXPERT_UNAVAILABLE', 409, 'EXPERT_UNAVAILABLE');
  // Only what is open to the whole file (never a draft of a judgment, a brief not served, a party's own summons), read here
  // under the file's lock, and what the rapporteur himself reads.
  const documents = await tx.document.findMany({
    where: { id: { in: value.documentIds }, caseFileId, visibility: 'CASE', withdrawnAt: null, mediaType: { not: 'application/json' } },
    select: { id: true, sha256: true, title: true, docType: true, visibility: true, depositedByUserId: true },
  });
  // Nor what the prosecution wrote of a plea its opponent may not know of yet: the order lists it, for the whole file (PH4-R-5).
  if (documents.some((d) => snapshot.withheldConclusions?.documentIds.includes(d.id))) return refuse('WITHHELD');
  if (documents.length !== value.documentIds.length || !documents.every((d) => documentVisible(subject, snapshot, d.visibility, d.id, d.depositedByUserId))) return refuse('DOCUMENT');
  const briefs = await tx.brief.findMany({ where: { id: { in: value.briefIds }, caseFileId, servedAt: { not: null } }, select: { id: true, kind: true, paragraphs: true } });
  if (briefs.length !== value.briefIds.length || !briefs.every((b) => paragraphsOf(b.paragraphs).length > 0)) return refuse('BRIEF');

  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'MISSION_TRANSMISSION',
      caseFileId,
      investigationId: expertise.id,
      expertName: expertise.expertRollEntry?.fullName ?? '',
      days: value.reportDays,
      documents: documents.map((d) => ({ id: d.id, sha256: d.sha256, title: d.title, docType: d.docType })),
      briefs: briefs.map((b) => ({ id: b.id, kind: b.kind, textSha256: textSha256(paragraphsOf(b.paragraphs)) })),
      ...signed(input),
    },
    'CASE',
  );
  await tx.investigation.update({
    where: { id: expertise.id },
    data: { missionNotifiedAt: now, missionDocumentId: documentId, missionDocumentIds: documents.map((d) => d.id), missionBriefIds: briefs.map((b) => b.id) },
  });
  await appendEvent(tx, {
    action: 'case.expert.mission-transmitted',
    details: { caseFileId, investigationId: expertise.id, documentId, documents: documents.length, briefs: briefs.length, days: value.reportDays },
    caseFileId,
    actor,
    legalBasis,
  });
  // The limit of the report runs from the order (art. 124), served in the expert's professional account at once.
  const fixedDate = addDays(moroccoDay(now), value.reportDays);
  return { ok: true, value: { documentId }, limits: { EXPERT_REPORT: [{ partyId: null, trigger: now, electronic: true, fixedDate, investigationId: expertise.id }] } };
}

/** «الإذن بأجل أقصر للاستدعاء» (case.expert.authorize-short-notice; art. 127, para. 2). */
export async function authorizeShortNotice(tx: Tx, input: ActInput & { readonly value: { readonly reason: string } }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || expertise.shortNoticeAt !== null) return none;
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'EXPERT_SHORT_NOTICE', caseFileId, investigationId: expertise.id, expertName: expertise.expertRollEntry?.fullName ?? '', reason: value.reason, ...signed(input) },
    'CASE',
  );
  await tx.investigation.update({ where: { id: expertise.id }, data: { shortNoticeAt: now, shortNoticeDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.short-notice-authorized', details: { caseFileId, investigationId: expertise.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** «طلب رفع الأتعاب» (case.expert.request-fee-raise; art. 119, para. 4): it changes no sum; the rapporteur decides it (lot 4و). */
export async function requestFeeRaise(tx: Tx, input: ActInput & { readonly value: FeeRaiseValue }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || !isOpen(expertise, input)) return none;
  if (expertise.depositAmountCents !== null && BigInt(value.amountCents) <= expertise.depositAmountCents) return refuse('NOT_A_RAISE');
  const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_FEE_RAISE', caseFileId, investigationId: expertise.id, amountCents: value.amountCents, reason: value.reason, ...signed(input) });
  await tx.investigation.update({ where: { id: expertise.id }, data: { feeRaiseRequestedAt: now, feeRaiseCents: BigInt(value.amountCents), feeRaiseReason: value.reason, feeRaiseDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.fee-raise-requested', details: { caseFileId, investigationId: expertise.id }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** The envelopes of the documents given still at the office: dispatched no more. */
export async function supersedeWaiting(tx: Tx, input: Pick<ActInput, 'caseFileId' | 'actor' | 'legalBasis'>, documentIds: readonly string[]): Promise<void> {
  const { caseFileId, actor, legalBasis } = input;
  if (documentIds.length === 0) return;
  const waiting = await tx.envelope.findMany({ where: { caseFileId, documentId: { in: [...documentIds] }, status: 'READY' }, select: { id: true, partyId: true } });
  for (const envelope of waiting) {
    await tx.envelope.update({ where: { id: envelope.id }, data: { status: 'SUPERSEDED' } });
    await appendEvent(tx, { action: 'case.envelope.superseded', details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId }, caseFileId, actor, legalBasis });
  }
}

/**
 * Ends the meeting of the mission not minuted yet, when a later summons or the end of the mission leaves it no object. Its
 * summonses still at the office are dispatched no more; those that left and have no effect yet are marked superseded, and
 * have none (review R4E-4; Envelope_superseded_guard), their bailiff released or told, as for a hearing's (F3-47, R4A-1).
 */
export async function supersedeOpenSession(tx: Tx, input: Pick<ActInput, 'caseFileId' | 'actor' | 'legalBasis' | 'now'>, investigationId: string, which: 'ANY' | 'TO_COME' = 'ANY'): Promise<void> {
  const open = await tx.expertSession.findMany({ where: { investigationId, supersededAt: null, minutesFiledAt: null, ...(which === 'TO_COME' ? { meetingAt: { gt: input.now } } : {}) }, select: { id: true, summonsDocumentId: true } });
  for (const session of open) await tx.expertSession.update({ where: { id: session.id }, data: { supersededAt: input.now } });
  const summonses = open.map((s) => s.summonsDocumentId);
  await supersedeWaiting(tx, input, summonses);
  if (summonses.length === 0) return;
  const { caseFileId, actor, legalBasis } = input;
  const onTheirWay = {
    caseFileId,
    documentId: { in: summonses },
    purpose: { in: ['EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL'] },
    dispatchedAt: { not: null },
    supersededAt: null,
    deemedServedAt: null,
    status: { in: ['DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED'] },
  } satisfies Prisma.EnvelopeWhereInput;
  const marked: string[] = [];
  for (const envelope of await tx.envelope.findMany({ where: onTheirWay, orderBy: { id: 'asc' }, select: { id: true, partyId: true } })) {
    const done = await tx.envelope.updateMany({ where: { ...onTheirWay, id: envelope.id }, data: { supersededAt: input.now } });
    if (done.count !== 1) throw new Error('expert: a summons on its way changed under the lock of its file');
    await appendEvent(tx, { action: 'case.envelope.superseded-on-its-way', details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId }, caseFileId, actor, legalBasis });
    marked.push(envelope.id);
  }
  await releaseSuperseded(tx, { caseFileId, envelopeIds: marked, actor, legalBasis });
}

/**
 * The summonses to a meeting that passed, still at the notification office (lot 4و): dispatched no more, or each «تنفيذ» of the
 * file would send a party to a meeting held. The expert summons again. The worker runs it; returns how many it marked.
 */
export async function supersedePastMeetings(now: Date, limit = 50): Promise<number> {
  const past = await getDb().envelope.findMany({
    where: { status: 'READY', purpose: { in: ['EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL'] }, investigation: { is: { sessions: { some: { meetingAt: { lte: now } } } } } },
    select: { id: true, caseFileId: true, documentId: true },
    take: limit,
  });
  let marked = 0;
  for (const envelope of past) {
    marked += await eventTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${envelope.caseFileId}::uuid FOR UPDATE`;
      const session = envelope.documentId ? await tx.expertSession.findUnique({ where: { summonsDocumentId: envelope.documentId }, select: { meetingAt: true } }) : null;
      if (!session || session.meetingAt.getTime() > now.getTime()) return 0;
      const done = await tx.envelope.updateMany({ where: { id: envelope.id, status: 'READY' }, data: { status: 'SUPERSEDED' } });
      if (done.count !== 1) return 0;
      const { partyId } = await tx.envelope.findUniqueOrThrow({ where: { id: envelope.id }, select: { partyId: true } });
      await appendEvent(tx, { action: 'case.envelope.superseded', details: { caseFileId: envelope.caseFileId, envelopeId: envelope.id, partyId }, caseFileId: envelope.caseFileId });
      return 1;
    });
  }
  return marked;
}

/** «استدعاء الأطراف» (case.expert.summon-parties; art. 127). */
export async function summonParties(
  tx: Tx,
  input: ActInput & { readonly value: SummonPartiesValue },
): Promise<Outcome<{ sessionId: string; documentId: string; envelopes: ServedEnvelope[]; lastServiceDay: string | null }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || !isOpen(expertise, input)) return none;
  const meetingAt = moroccoInstant(`${value.date} ${value.time}`);
  const shortNotice = expertise.shortNoticeAt !== null;
  if (meetingAt.getTime() <= now.getTime()) return refuse('MEETING_PAST', 409, 'EXPERT_NOTICE_TOO_SHORT');
  const notice = await noticeBefore(value.date, now);
  if (!notice) return refuse('NO_RULE', 409, 'NO_TIME_LIMIT_RULE_IN_FORCE');
  // A date that would leave no five whole days even to a party served today is refused, unless the rapporteur authorized
  // a shorter one for urgency.
  if (!shortNotice && (notice.lastServiceDay === null || moroccoDay(now) > notice.lastServiceDay)) return refuse('NOTICE', 409, 'EXPERT_NOTICE_TOO_SHORT');

  await supersedeOpenSession(tx, input, expertise.id);
  const names = new Map((await tx.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const documentId = await fileSignedRecord(
    orderOf(tx, input),
    {
      act: 'EXPERT_SUMMONS',
      caseFileId,
      investigationId: expertise.id,
      expertName: expertise.expertRollEntry?.fullName ?? '',
      meetingAt: meetingAt.toISOString(),
      place: value.place,
      shortNotice,
      partyNames: snapshot.parties.map((p) => names.get(p.partyId) ?? ''),
      ...signed(input),
    },
    'CASE',
  );
  const sessionId = randomUUID();
  await tx.expertSession.create({ data: { id: sessionId, investigationId: expertise.id, caseFileId, meetingAt, place: value.place, shortNotice, summonsDocumentId: documentId, createdAt: now } });
  if (expertise.partiesSummonedAt === null) await tx.investigation.update({ where: { id: expertise.id }, data: { partiesSummonedAt: now } });

  // «يستدعي الأطراف ودفاعهم ووكلائهم، طبقا لمقتضيات المادة 83»: each party itself, and its counsel besides.
  const envelopes: ServedEnvelope[] = [];
  const own = await serveToParties(tx, { ...input, documentId, purpose: 'EXPERT_SUMMONS', partyIds: snapshot.parties.map((p) => p.partyId), personal: true, investigationId: expertise.id });
  if (!own.ok) return own;
  envelopes.push(...own.value);
  const represented = snapshot.parties.filter((p) => p.counselUserIds.length > 0).map((p) => p.partyId);
  if (represented.length > 0) {
    const counsel = await serveToParties(tx, { ...input, documentId, purpose: 'EXPERT_SUMMONS_COUNSEL', partyIds: represented, investigationId: expertise.id });
    if (!counsel.ok) return counsel;
    envelopes.push(...counsel.value);
  }
  await appendEvent(tx, {
    action: 'case.expert.parties-summoned',
    details: { caseFileId, investigationId: expertise.id, sessionId, documentId, envelopes: envelopes.length, shortNotice },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { sessionId, documentId, envelopes, lastServiceDay: notice.lastServiceDay } };
}

/** «محضر الخبرة» (case.expert.attendance-minutes; art. 127, paras. 2 and 3). */
export async function fileMinutes(tx: Tx, input: ActInput & { readonly value: MinutesFiling }): Promise<Outcome<{ sessionId: string; documentId: string; recordDocumentId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId);
  if (!expertise || !isOpen(expertise, input)) return none;
  const session = await tx.expertSession.findFirst({ where: { investigationId: expertise.id, supersededAt: null, minutesFiledAt: null }, select: { id: true, meetingAt: true, place: true, shortNotice: true, summonsDocumentId: true, createdAt: true } });
  if (!session) return refuse('NO_SESSION', 409, 'NO_CHANGE');
  if (session.meetingAt.getTime() > now.getTime()) return refuse('MEETING_TO_COME', 409, 'EXPERT_MEETING_TO_COME');
  const known = new Set(snapshot.parties.map((p) => p.partyId));
  if (![...value.attended, ...value.attendedCounsel].every((id) => known.has(id))) return refuse('PARTY');

  // «لا يقوم بمهمته إلا بحضور أطراف النزاع ومحاميهم أو بعد التأكد من توصلهم بالاستدعاء بصفة قانونية»: every party of the file
  // and the counsel it has now attended the meeting, or were served in time; under pain of nullity, no minutes otherwise. A
  // party whose service the rapporteur established exhausted (art. 86), then or during the expertise (F4-16), holds nothing
  // back. A counsel who came after the
  // summons was called by none of it (R4E-1). The notice is the one the meeting was summoned by: a shorter one authorized
  // since repairs nothing (R4E-3).
  const notice = await noticeBefore(moroccoDay(session.meetingAt), now);
  if (!notice) return refuse('NO_RULE', 409, 'NO_TIME_LIMIT_RULE_IN_FORCE');
  const called = await tx.envelope.findMany({ where: { caseFileId, documentId: session.summonsDocumentId }, select: { partyId: true, purpose: true, servedAt: true, deemedServedAt: true } });
  const inTime = (partyId: string, purpose: 'EXPERT_SUMMONS' | 'EXPERT_SUMMONS_COUNSEL') =>
    called.some((e) => e.partyId === partyId && e.purpose === purpose && servedInTime(e.servedAt ?? e.deemedServedAt, session.meetingAt, notice, session.shortNotice));
  const standing = await tx.representation.findMany({ where: { party: { is: { caseFileId } }, endedAt: null }, select: { partyId: true, startedAt: true } });
  const answered = snapshot.parties.every((party) => {
    const id = party.partyId;
    const itself = value.attended.includes(id) || party.facts.includes('SERVICE_EXHAUSTED') || party.facts.includes('MEASURE_EXHAUSTED') || inTime(id, 'EXPERT_SUMMONS');
    const counsel = standing.filter((r) => r.partyId === id);
    return itself && (counsel.length === 0 || value.attendedCounsel.includes(id) || (counselSummoned(counsel, session.createdAt) && inTime(id, 'EXPERT_SUMMONS_COUNSEL')));
  });
  if (!answered) return refuse('NOT_SERVED_IN_TIME', 409, 'EXPERT_PARTY_NOT_SERVED');

  await createCaseDocument(
    tx,
    {
      id: value.scan.documentId,
      caseFileId,
      storageKey: value.scan.storageKey,
      sha256: value.scan.sha256,
      byteSize: value.scan.byteSize,
      mediaType: value.scan.mediaType,
      docType: 'EXPERT_MINUTES',
      title: value.scan.title,
      declaredNature: 'ORIGINAL',
      channel: 'ELECTRONIC',
      depositedByUserId: subject.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: false,
      simulated: false,
      visibility: 'CASE',
    },
    { actor, legalBasis },
  );
  const names = new Map((await tx.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const recordDocumentId = await fileSignedRecord(
    orderOf(tx, input),
    {
      act: 'EXPERT_MINUTES',
      caseFileId,
      investigationId: expertise.id,
      sessionId: session.id,
      meetingAt: session.meetingAt.toISOString(),
      place: session.place,
      conciliation: value.conciliation,
      attended: value.attended,
      attendedNames: value.attended.map((id) => names.get(id) ?? ''),
      attendedCounsel: value.attendedCounsel,
      attendedCounselNames: value.attendedCounsel.map((id) => names.get(id) ?? ''),
      minutes: { id: value.scan.documentId, sha256: value.scan.sha256 },
      ...signed(input),
    },
    'CASE',
  );
  await tx.expertSession.update({
    where: { id: session.id },
    data: {
      minutesFiledAt: now,
      minutesDocumentId: value.scan.documentId,
      minutesRecordId: recordDocumentId,
      conciliation: value.conciliation,
      attendedPartyIds: [...value.attended],
      attendedCounselPartyIds: [...value.attendedCounsel],
    },
  });
  if (expertise.minutesFiledAt === null) await tx.investigation.update({ where: { id: expertise.id }, data: { minutesFiledAt: now } });
  // A summons to a meeting that took place is dispatched no more.
  await supersedeWaiting(tx, input, [session.summonsDocumentId]);
  await appendEvent(tx, {
    action: 'case.expert.minutes-filed',
    details: { caseFileId, investigationId: expertise.id, sessionId: session.id, documentId: value.scan.documentId, recordDocumentId },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { sessionId: session.id, documentId: value.scan.documentId, recordDocumentId } };
}

export interface ReportReceipt {
  readonly reportId: string;
  readonly recordDocumentId: string;
  readonly filedAt: string;
  readonly late: boolean;
  readonly textSha256: string | null;
  readonly documents: readonly { readonly id: string; readonly sha256: string; readonly title: string | null }[];
  readonly envelopes: readonly ServedEnvelope[];
}

type ReportInput = ActInput & { readonly value: { readonly draftId: string } };

/** «إيداع التقرير» (case.expert.deposit-report; arts. 124, 127 and 631): the expert's draft, once, without copies. */
export const depositReport = (tx: Tx, input: ReportInput): Promise<Outcome<ReportReceipt>> => fileReport(tx, input, false);

/** «تدارك النقص» (case.expert.supplement; art. 128; lot 4و): a report that completes the one returned, which never changes. */
export const supplementReport = (tx: Tx, input: ReportInput): Promise<Outcome<ReportReceipt>> => fileReport(tx, input, true);

async function fileReport(tx: Tx, input: ReportInput, supplement: boolean): Promise<Outcome<ReportReceipt>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId, supplement ? 'RETURNED' : 'WORKING');
  if (!expertise || !isOpen(expertise, input)) return none;
  const returned = supplement ? (expertise.returns[0] ?? null) : null;
  await tx.$queryRaw`SELECT id FROM "ExpertReportDraft" WHERE id = ${value.draftId}::uuid FOR UPDATE`;
  const draft = await tx.expertReportDraft.findUnique({ where: { id: value.draftId }, include: { annexes: { where: { removedAt: null }, orderBy: { position: 'asc' } } } });
  // Another's draft, one of another mission, one deposited: one that does not exist for him.
  if (!draft || draft.ownerUserId !== subject.userId || draft.investigationId !== expertise.id || draft.filedAt !== null) return refuse('DRAFT', 404, 'NOT_FOUND');
  const paragraphs = paragraphsOf(draft.paragraphs);
  const main = draft.mainStorageKey !== null && draft.mainSha256 !== null && draft.mainMediaType !== null && draft.mainByteSize !== null
    ? { storageKey: draft.mainStorageKey, sha256: draft.mainSha256, mediaType: draft.mainMediaType, byteSize: draft.mainByteSize }
    : null;
  if (paragraphs.length === 0 && !main) return refuse('EMPTY', 422, 'DRAFT_INCOMPLETE');

  const common = {
    caseFileId,
    channel: 'ELECTRONIC',
    declaredNature: 'ORIGINAL',
    depositedByUserId: subject.userId,
    depositedByPartyId: null,
    depositedAt: now,
    generated: false,
    simulated: false,
    visibility: 'CASE',
  } as const;
  const documents: { id: string; sha256: string; title: string | null }[] = [];
  let documentId: string | null = null;
  if (main) {
    documentId = randomUUID();
    await createCaseDocument(tx, { ...common, id: documentId, ...main, docType: 'EXPERT_REPORT', title: null }, { actor, legalBasis });
    documents.push({ id: documentId, sha256: main.sha256, title: null });
  }
  const annexDocumentIds: string[] = [];
  for (const annex of draft.annexes) {
    const id = randomUUID();
    await createCaseDocument(tx, { ...common, id, storageKey: annex.storageKey, sha256: annex.sha256, byteSize: annex.byteSize, mediaType: annex.mediaType, docType: 'EXPERT_ANNEX', title: annex.title }, { actor, legalBasis });
    annexDocumentIds.push(id);
    documents.push({ id, sha256: annex.sha256, title: annex.title });
  }
  // The minutes are annexed to the report by the platform (art. 127: «في محضر مرفق بالتقرير»).
  const minuted = supplement ? [] : await tx.expertSession.findMany({ where: { investigationId: expertise.id, minutesFiledAt: { not: null } }, orderBy: { meetingAt: 'asc' }, select: { minutesDocument: { select: { id: true, sha256: true } } } });
  const minutes = minuted.map((s) => s.minutesDocument).filter((d): d is { id: string; sha256: string } => d !== null);
  if (!supplement && minutes.length === 0) return refuse('NO_MINUTES', 409, 'NO_CHANGE');
  // Late: once the limit of this very mission ran out (art. 125 lets it be replaced, never forfeits it).
  const limit = await tx.timeLimit.findFirst({ where: { investigationId: expertise.id, ruleCode: 'EXPERT_REPORT' }, orderBy: [{ startsAt: 'desc' }, { endsAt: 'desc' }], select: { endsAt: true } });
  const late = limit !== null && limit.endsAt.getTime() <= now.getTime();
  const hash = paragraphs.length > 0 ? textSha256(paragraphs) : null;
  const reportId = randomUUID();
  const recordDocumentId = await fileSignedRecord(
    orderOf(tx, input),
    {
      act: supplement ? 'EXPERT_SUPPLEMENT' : 'EXPERT_REPORT',
      caseFileId,
      investigationId: expertise.id,
      reportId,
      expertName: expertise.expertRollEntry?.fullName ?? '',
      paragraphs: paragraphs.length,
      textSha256: hash,
      document: main && documentId ? { id: documentId, sha256: main.sha256 } : null,
      annexes: documents.filter((d) => d.id !== documentId),
      minutes,
      late,
      ...signed(input),
    },
    'CASE',
  );
  await tx.expertReport.create({
    data: {
      id: reportId,
      investigationId: expertise.id,
      caseFileId,
      draftId: draft.id,
      ...(paragraphs.length > 0 ? { paragraphs } : {}),
      documentId,
      recordDocumentId,
      annexDocumentIds,
      minutesDocumentIds: minutes.map((m) => m.id),
      filedByUserId: subject.userId,
      filedAt: now,
      late,
      supplementsReportId: returned?.reportId ?? null,
    },
  });
  await tx.expertReportDraft.update({ where: { id: draft.id }, data: { filedAt: now, updatedAt: now } });
  if (returned) await tx.expertReportReturn.update({ where: { id: returned.id }, data: { supplementedAt: now, supplementId: reportId } });
  else await tx.investigation.update({ where: { id: expertise.id }, data: { reportDepositedAt: now, reportDocumentId: documentId ?? recordDocumentId } });
  await supersedeOpenSession(tx, input, expertise.id);
  // «تشعر كتابة الضبط الأطراف بمجرد وضع التقرير المذكور بها لتسلم نسخة منه» (art. 124): each party by its channel (conception, 331).
  const served = await serveToParties(tx, { ...input, documentId: recordDocumentId, purpose: 'EXPERT_REPORT', partyIds: snapshot.parties.map((p) => p.partyId), investigationId: expertise.id });
  if (!served.ok) return served;
  await appendEvent(tx, {
    action: supplement ? 'case.expert.report-supplemented' : 'case.expert.report-deposited',
    details: { caseFileId, investigationId: expertise.id, reportId, documentId: recordDocumentId, paragraphs: paragraphs.length, annexes: annexDocumentIds.length, late, ...(hash !== null ? { textSha256: hash } : {}) },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { reportId, recordDocumentId, filedAt: now.toISOString(), late, textSha256: hash, documents, envelopes: served.value } };
}
