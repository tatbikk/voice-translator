import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  INVESTIGATION_KINDS,
  INVESTIGATION_SOURCES,
  MISSION_POINTS,
  daysUnderCeiling,
  moroccoDay,
  SECURITY_POLICY,
  stripInvisible,
  type CaseSnapshot,
  type DeadlineCode,
  type LegalBasis,
  type TimeLimitRule,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { createCaseDocument } from '../documents/service';
import { paymentGateway } from '../payments/gateway';
import { fileSignedOrder } from '../cases/summons';
import type { LimitStatements } from '../cases/effects';
import { serveToParties, type ServedEnvelope } from '../briefs/serve';
import { timeLimitRules } from '../rules/store';
import { supersedeOpenSession, supersedeWaiting } from '../expert/acts';

// The measures of investigation under the rapporteur (Phase 4, lot 4د; arts. 78, 105, 116 to 119 and 123; decision 147).
//
// «الأمر بإجراء تحقيق»: the rapporteur orders a measure (an expertise, a site visit, an inquiry, a handwriting check), or
// enters the operative part of the panel's preliminary judgment that ordered it, marked (art. 117). Its elements are
// numbered points, technical questions for an expertise (arts. 105 and 123); an expertise names an expert of the roll who
// has an account. The sum is the rapporteur's, deposited by the party that asked for the measure, or by the party he
// names when he ordered it on his own motion (art. 119), unless that party benefits from legal aid, whose decision must be
// one registered for it in this case (س47, decision 147). The order is served by art. 83 to every party; the party
// charged with the sum is served itself and its counsel gets a copy (art. 78; س106, decision 147); the deposit limit runs
// from the party's own service (deposit.ts, serviceStatements).
//
// «إيداع مبلغ التحقيق»: the sum of the order, never one the browser sends, at the simulated gateway, once (the
// investigation's lock, its unique payment, trigger Investigation_guard). A payment that failed is told and records
// nothing. Then the authorization of the other party, the measure abandoned (art. 119), withdrawn (art. 118) or held.

type Tx = Prisma.TransactionClient;

const secret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
const text = (max: number) => z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(max));

export const InvestigationOrderBody = z
  .strictObject({
    kind: z.enum(INVESTIGATION_KINDS),
    source: z.enum(INVESTIGATION_SOURCES),
    judgmentDate: z.iso.date().optional(),
    /** the operative part of the panel's preliminary judgment, entered by the rapporteur (art. 117) */
    operative: text(4000).optional(),
    requestedByPartyId: z.uuid().nullable(),
    points: z.array(text(MISSION_POINTS.characters)).min(MISSION_POINTS.min).max(MISSION_POINTS.max),
    expertEntryId: z.uuid().optional(),
    /** the parties agreed on the expert (art. 123): he is never challenged (art. 126; lot 4و) */
    byAgreement: z.boolean().optional(),
    amountCents: z.number().int().min(1).max(10_000_000_000).optional(),
    /** the days to deposit it in, under the ceiling of the table (art. 119; IR-22); the whole of it when not stated */
    depositDays: z.number().int().min(1).optional(),
    depositPartyId: z.uuid(),
    legalAidReference: text(100).optional(),
    secret,
  })
  // A preliminary judgment carries its date and operative part; the rapporteur's order neither.
  .refine((b) => (b.source === 'PRELIMINARY_JUDGMENT') === (b.judgmentDate !== undefined && b.operative !== undefined))
  // An expertise names its expert; no other measure does (art. 123).
  .refine((b) => (b.kind === 'EXPERTISE') === (b.expertEntryId !== undefined))
  .refine((b) => b.byAgreement !== true || b.expertEntryId !== undefined)
  // A sum, unless the party charged benefits from legal aid (art. 119).
  .refine((b) => (b.legalAidReference === undefined) === (b.amountCents !== undefined))
  .refine((b) => b.depositDays === undefined || b.amountCents !== undefined)
  // The party that asked for it deposits it (art. 119: «وتأمر طالبه بإيداعه»).
  .refine((b) => b.requestedByPartyId === null || b.requestedByPartyId === b.depositPartyId);
export type InvestigationOrderValue = Omit<z.infer<typeof InvestigationOrderBody>, 'secret'>;

export const DepositBody = z.strictObject({ outcome: z.enum(['SUCCEEDED', 'FAILED', 'CANCELLED']) });
export const AuthorizeOtherBody = z.strictObject({ partyId: z.uuid(), secret });
export const SignedBody = z.strictObject({ secret });
export const WithdrawBody = z.strictObject({ reason: text(2000), secret });
/** What the upload carries beside the bytes: the date of the measure and the signing secret in its header, the file's name. */
export const HeldQuery = z.object({ heldOn: z.iso.date(), secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax), name: z.string().max(200).optional() });

export type Outcome<T> =
  | { readonly ok: true; readonly value: T; readonly onService?: readonly DeadlineCode[]; readonly limits?: LimitStatements }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly status: number;
      readonly code: ErrorCode;
      /** told once the act is rolled back (a payment that failed) */
      readonly record?: { readonly action: 'case.investigation.deposit-failed'; readonly details: { caseFileId: string; investigationId: string; partyId: string; outcome: 'FAILED' | 'CANCELLED' } };
    };
const refuse = (reason: string, status = 422, code: ErrorCode = 'INVALID_INPUT') => ({ ok: false, reason, status, code }) as const;

interface ActInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
}

const orderOf = (tx: Tx, input: ActInput) => ({ tx, caseFileId: input.caseFileId, subject: input.subject, actor: input.actor, now: input.now, legalBasis: input.legalBasis });

/** The file's measure under way (the latest, not ended), locked. */
async function ongoing(tx: Tx, caseFileId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest
      AND "abandonedAt" IS NULL AND "withdrawnAt" IS NULL AND "heldAt" IS NULL FOR UPDATE`;
  const id = rows[0]?.id;
  if (!id) return null;
  return tx.investigation.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      kind: true,
      orderDocumentId: true,
      depositAmountCents: true,
      depositPartyId: true,
      depositedAt: true,
      otherDepositPartyId: true,
      legalAidGrantId: true,
      reportDepositedAt: true,
      challengeUpheldAt: true,
      returns: { where: { supplementedAt: null }, select: { id: true } },
      createdAt: true,
    },
  });
}

/** The rule under whose ceiling the judge fixes the days of the deposit (art. 119; IR-22); null when the table in force leaves none. */
export async function depositCeiling(now: Date): Promise<TimeLimitRule | null> {
  const rule = (await timeLimitRules(now)).rules.find((r) => r.code === 'INVESTIGATION_DEPOSIT');
  return rule?.ceiling === true ? rule : null;
}

/** «الأمر بإجراء تحقيق» (case.investigation.order). */
export async function orderInvestigation(
  tx: Tx,
  input: ActInput & { readonly value: InvestigationOrderValue },
): Promise<Outcome<{ investigationId: string; documentId: string; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const known = new Set(snapshot.parties.map((p) => p.partyId));
  if (!known.has(value.depositPartyId) || (value.requestedByPartyId !== null && !known.has(value.requestedByPartyId))) return refuse('PARTY');
  if (value.judgmentDate !== undefined && value.judgmentDate > moroccoDay(now)) return refuse('JUDGMENT_DATE');
  // An expert of the roll who has an account, and whose role of expert stands.
  let expert: { entryId: string; userId: string; fullName: string; specialty: string } | null = null;
  if (value.expertEntryId !== undefined) {
    const entry = await tx.expertRollEntry.findUnique({ where: { id: value.expertEntryId }, select: { id: true, userId: true, fullName: true, specialty: true } });
    if (!entry?.userId) return refuse('EXPERT');
    const standing = await tx.roleAssignment.findFirst({ where: { userId: entry.userId, role: 'EXPERT', revokedAt: null, user: { disabledAt: null } }, select: { id: true } });
    if (!standing) return refuse('EXPERT');
    expert = { entryId: entry.id, userId: entry.userId, fullName: entry.fullName, specialty: entry.specialty };
  }
  // A legal-aid decision registered for that very party in this very case (س47); one answer for any other.
  let legalAid: { id: string } | null = null;
  if (value.legalAidReference !== undefined) {
    const grant = await tx.legalAidGrant.findFirst({ where: { caseFileId, partyId: value.depositPartyId, reference: value.legalAidReference }, select: { id: true } });
    if (!grant) return refuse('LEGAL_AID');
    legalAid = grant;
  }

  // Under the ceiling of the table in force today: the order states them, and the service of the order runs by them (IR-22). A
  // table that leaves none to fix (before 2026-12-24.1) takes none.
  const ceiling = await depositCeiling(now);
  if (value.depositDays !== undefined && (ceiling === null || !daysUnderCeiling(ceiling, value.depositDays))) return refuse('DEPOSIT_DAYS');
  const depositDays = ceiling !== null && value.amountCents !== undefined ? (value.depositDays ?? ceiling.amount) : null;

  const investigationId = randomUUID();
  const names = new Map((await tx.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'INVESTIGATION_ORDER',
      caseFileId,
      investigationId,
      kind: value.kind,
      source: value.source,
      judgmentDate: value.judgmentDate ?? null,
      operative: value.operative ?? null,
      requestedByPartyId: value.requestedByPartyId,
      requestedByName: value.requestedByPartyId ? (names.get(value.requestedByPartyId) ?? '') : null,
      points: value.points.map((point, index) => ({ number: index + 1, text: point })),
      expert: expert ? { entryId: expert.entryId, fullName: expert.fullName, specialty: expert.specialty } : null,
      byAgreement: value.byAgreement ?? false,
      amountCents: value.amountCents ?? null,
      depositDays,
      depositPartyId: value.depositPartyId,
      depositPartyName: names.get(value.depositPartyId) ?? '',
      // Told by its existence: its reference stays in the register of legal-aid decisions (review R4D-7).
      legalAid: legalAid !== null,
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
    'CASE',
  );
  await tx.investigation.create({
    data: {
      id: investigationId,
      caseFileId,
      kind: value.kind,
      source: value.source,
      requestedByPartyId: value.requestedByPartyId,
      points: value.points,
      orderDocumentId: documentId,
      judgmentDate: value.judgmentDate ? new Date(`${value.judgmentDate}T00:00:00Z`) : null,
      expertRollEntryId: expert?.entryId ?? null,
      expertUserId: expert?.userId ?? null,
      byAgreement: value.byAgreement ?? false,
      depositAmountCents: value.amountCents !== undefined ? BigInt(value.amountCents) : null,
      depositDays,
      depositPartyId: value.depositPartyId,
      legalAidGrantId: legalAid?.id ?? null,
      createdAt: now,
    },
  });

  // Served by art. 83 (arts. 105 and 123): the party charged itself, never at its counsel's office alone (art. 78), and
  // its counsel a copy (س106); every other party by its channel.
  const others = snapshot.parties.map((p) => p.partyId).filter((id) => id !== value.depositPartyId);
  const onService: DeadlineCode[] = [];
  const limits: Record<string, NonNullable<LimitStatements[DeadlineCode]>[number][]> = {};
  const envelopes: ServedEnvelope[] = [];
  const merge = (served: { onService?: readonly DeadlineCode[]; limits?: LimitStatements }) => {
    for (const code of served.onService ?? []) if (!onService.includes(code)) onService.push(code);
    for (const [code, statements] of Object.entries(served.limits ?? {})) limits[code] = [...(limits[code] ?? []), ...statements];
  };
  const own = await serveToParties(tx, { ...input, documentId, purpose: 'INVESTIGATION_ORDER', partyIds: [value.depositPartyId], personal: true, investigationId });
  if (!own.ok) return own;
  merge(own);
  envelopes.push(...own.value);
  const counsel = snapshot.parties.find((p) => p.partyId === value.depositPartyId)?.counselUserIds ?? [];
  if (counsel.length > 0) {
    const copy = await serveToParties(tx, { ...input, documentId, purpose: 'INVESTIGATION_COUNSEL', partyIds: [value.depositPartyId], investigationId });
    if (!copy.ok) return copy;
    envelopes.push(...copy.value);
  }
  if (others.length > 0) {
    const rest = await serveToParties(tx, { ...input, documentId, purpose: 'INVESTIGATION_ORDER', partyIds: others, investigationId });
    if (!rest.ok) return rest;
    merge(rest);
    envelopes.push(...rest.value);
  }
  await appendEvent(tx, {
    action: 'case.investigation.ordered',
    details: { caseFileId, investigationId, documentId, kind: value.kind, source: value.source, points: value.points.length, depositDays, legalAid: legalAid !== null, envelopes: envelopes.length },
    caseFileId,
    actor,
    legalBasis,
  });
  return {
    ok: true,
    value: { investigationId, documentId, envelopes },
    onService,
    limits: limits,
  };
}

/** The party the deposit is made for: the one charged, or the other party the rapporteur authorized. */
function depositorOf(snapshot: CaseSnapshot, subject: UserSubject, investigation: { depositPartyId: string | null; otherDepositPartyId: string | null }): string | null {
  const mine = snapshot.parties.filter((p) => p.counselUserIds.includes(subject.userId) || p.litigantUserId === subject.userId).map((p) => p.partyId);
  const allowed = [investigation.otherDepositPartyId, investigation.depositPartyId].filter((id): id is string => id !== null);
  for (const partyId of allowed) {
    if (!mine.includes(partyId)) continue;
    const facts = snapshot.parties.find((p) => p.partyId === partyId)?.facts ?? [];
    if (partyId === investigation.otherDepositPartyId ? facts.includes('DEPOSIT_AUTHORIZED') : facts.includes('DEPOSIT_DUE') || facts.includes('DEPOSIT_AWAITED')) return partyId;
  }
  return null;
}

/** «إيداع مبلغ التحقيق» (case.investigation.deposit): at the simulated gateway, the sum of the order, once. */
export async function depositSum(
  tx: Tx,
  input: ActInput & { readonly value: { readonly outcome: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' } },
): Promise<Outcome<{ paymentId: string; operationRef: string; amountCents: number }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const investigation = await ongoing(tx, caseFileId);
  if (!investigation?.depositAmountCents || investigation.legalAidGrantId !== null) return refuse('NO_SUM', 409, 'NO_CHANGE');
  if (investigation.depositedAt !== null) return refuse('DEPOSITED', 409, 'NO_CHANGE');
  const partyId = depositorOf(snapshot, subject, investigation);
  if (!partyId) return refuse('NOT_DEPOSITOR', 403, 'FORBIDDEN');
  const amountCents = investigation.depositAmountCents;
  const result = await paymentGateway().settle({ intentId: investigation.id, amountCents, chosen: value.outcome, at: now });
  if (result.status !== 'SUCCEEDED') {
    // Told once the act is rolled back, which records nothing: no payment, no deposit.
    return {
      ...refuse('PAYMENT_NOT_COMPLETED', 402, 'PAYMENT_NOT_COMPLETED'),
      record: { action: 'case.investigation.deposit-failed', details: { caseFileId, investigationId: investigation.id, partyId, outcome: result.status } },
    };
  }
  const paymentId = randomUUID();
  const court = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  await tx.payment.create({
    data: {
      id: paymentId,
      caseFileId,
      courtId: court.courtId,
      method: 'ONLINE',
      purpose: 'INVESTIGATION_DEPOSIT',
      amountCents,
      payerUserId: subject.userId,
      payerPartyId: partyId,
      status: 'SUCCEEDED',
      operationRef: result.operationRef,
      paidAt: now,
    },
  });
  // «قيد في محاسبة الصندوق»: the sum held by the cashier for the measure (art. 119).
  await tx.treasuryEntry.create({ data: { caseFileId, courtId: court.courtId, paymentId, direction: 'IN', amountCents, purpose: 'INVESTIGATION_DEPOSIT', at: now } });
  const written = await tx.investigation.updateMany({ where: { id: investigation.id, depositedAt: null }, data: { depositedAt: now, depositPaymentId: paymentId } });
  if (written.count !== 1) return refuse('DEPOSITED', 409, 'NO_CHANGE');
  await appendEvent(tx, {
    action: 'case.investigation.deposited',
    details: { caseFileId, investigationId: investigation.id, paymentId, partyId, amountCents: Number(amountCents) },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { paymentId, operationRef: result.operationRef, amountCents: Number(amountCents) } };
}

/** «الإذن للطرف الآخر بالإيداع» (art. 119, para. 2): a party other than the one charged, signed. */
export async function authorizeOtherParty(tx: Tx, input: ActInput & { readonly value: { readonly partyId: string } }): Promise<Outcome<{ documentId: string; partyId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const investigation = await ongoing(tx, caseFileId);
  if (!investigation) return refuse('NONE', 409, 'NO_CHANGE');
  if (!snapshot.parties.some((p) => p.partyId === value.partyId) || value.partyId === investigation.depositPartyId) return refuse('PARTY');
  const party = await tx.caseParty.findUniqueOrThrow({ where: { id: value.partyId }, select: { displayName: true } });
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'INVESTIGATION_OTHER_PARTY', caseFileId, investigationId: investigation.id, kind: investigation.kind, partyId: value.partyId, partyName: party.displayName, actorUserId: subject.userId, actorRole: subject.role, at: now.toISOString() },
    'CASE',
  );
  const written = await tx.investigation.updateMany({ where: { id: investigation.id, otherDepositPartyId: null, depositedAt: null }, data: { otherDepositPartyId: value.partyId } });
  if (written.count !== 1) return refuse('AUTHORIZED', 409, 'NO_CHANGE');
  await appendEvent(tx, { action: 'case.investigation.other-party-authorized', details: { caseFileId, investigationId: investigation.id, documentId, partyId: value.partyId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId, partyId: value.partyId } };
}

/** The measure ends: abandoned (art. 119, para. 3) or withdrawn (art. 118), by a signed order. */
export async function endInvestigation(
  tx: Tx,
  input: ActInput & { readonly value: { readonly how: 'ABANDONED' | 'WITHDRAWN'; readonly reason: string | null } },
): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const investigation = await ongoing(tx, caseFileId);
  if (!investigation) return refuse('NONE', 409, 'NO_CHANGE');
  if (value.how === 'ABANDONED' && investigation.depositedAt !== null) return refuse('DEPOSITED', 409, 'NO_CHANGE');
  // A report stands, unless its expert was removed or it was returned to him and not completed (arts. 126 and 128; lot 4و).
  if (value.how === 'WITHDRAWN' && investigation.reportDepositedAt !== null && investigation.challengeUpheldAt === null && investigation.returns.length === 0) return refuse('REPORTED', 409, 'NO_CHANGE');
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: value.how === 'ABANDONED' ? 'INVESTIGATION_ABANDONED' : 'INVESTIGATION_WITHDRAWN',
      caseFileId,
      investigationId: investigation.id,
      kind: investigation.kind,
      reason: value.reason,
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
    'CASE',
  );
  const data = value.how === 'ABANDONED' ? { abandonedAt: now, endDocumentId: documentId } : { withdrawnAt: now, endDocumentId: documentId };
  await tx.investigation.update({ where: { id: investigation.id }, data });
  // Its order still at the office is dispatched no more: it would call a party to deposit for nothing (review R4D-10).
  await supersedeWaiting(tx, input, investigation.orderDocumentId ? [investigation.orderDocumentId] : []);
  // Nor the meeting its expert summoned the parties to (lot 4هـ).
  await supersedeOpenSession(tx, input, investigation.id);
  await appendEvent(tx, {
    action: value.how === 'ABANDONED' ? 'case.investigation.abandoned' : 'case.investigation.withdrawn',
    details: { caseFileId, investigationId: investigation.id, documentId },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, value: { documentId } };
}

export interface HeldFiling {
  readonly heldOn: string;
  readonly scan: { readonly documentId: string; readonly storageKey: string; readonly sha256: string; readonly byteSize: number; readonly mediaType: string; readonly title: string | null };
}

/** «تسجيل إنجاز الإجراء»: the minutes joined to the file, and the rapporteur's signed record: «تم تحقيق الدعوى». */
export async function recordHeld(tx: Tx, input: ActInput & { readonly value: HeldFiling }): Promise<Outcome<{ documentId: string; minutesDocumentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const investigation = await ongoing(tx, caseFileId);
  if (investigation?.kind === undefined || investigation.kind === 'EXPERTISE') return refuse('NOT_A_FIELD_MEASURE', 409, 'NO_CHANGE');
  if (investigation.depositedAt === null && investigation.legalAidGrantId === null) return refuse('NOT_DEPOSITED', 409, 'NO_CHANGE');
  // Neither to come nor before its order (review R4D-9).
  if (value.heldOn > moroccoDay(now) || value.heldOn < moroccoDay(investigation.createdAt)) return refuse('HELD_ON');
  await createCaseDocument(
    tx,
    {
      id: value.scan.documentId,
      caseFileId,
      storageKey: value.scan.storageKey,
      sha256: value.scan.sha256,
      byteSize: value.scan.byteSize,
      mediaType: value.scan.mediaType,
      docType: 'INVESTIGATION_MINUTES',
      title: value.scan.title,
      declaredNature: 'ORIGINAL',
      channel: 'PAPER',
      depositedByUserId: subject.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: false,
      simulated: false,
      visibility: 'CASE',
    },
    { actor, legalBasis },
  );
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'INVESTIGATION_HELD',
      caseFileId,
      investigationId: investigation.id,
      kind: investigation.kind,
      heldOn: value.heldOn,
      minutes: { id: value.scan.documentId, sha256: value.scan.sha256 },
      actorUserId: subject.userId,
      actorRole: subject.role,
      at: now.toISOString(),
    },
    'CASE',
  );
  await tx.investigation.update({ where: { id: investigation.id }, data: { heldAt: now, heldOn: new Date(`${value.heldOn}T00:00:00Z`), endDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.investigation.held', details: { caseFileId, investigationId: investigation.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId, minutesDocumentId: value.scan.documentId } };
}
