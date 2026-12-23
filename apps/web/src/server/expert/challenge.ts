import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { addDays, CHALLENGE_GROUNDS, moroccoDay, REPLACEMENT_GROUNDS, REPORT_DAYS, type ChallengeGround, type DeadlineCode, type ReplacementGround } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { paragraphsOf } from '../briefs/drafts';
import { serveToParties, type ServedEnvelope } from '../briefs/serve';
import type { LimitStatement } from '../cases/effects';
import { fileSignedOrder, fileSignedRecord, fileSignedRequest } from '../cases/summons';
import { partyMeets } from '../cases/service-failure';
import { appendEvent } from '../events/append';
import { createNotification } from '../notifications/service';
import { expertiseOf, isHis, isOpen, none, orderOf, refuse, secret, signed, supersedeOpenSession, supersedeWaiting, text, type ActInput, type Outcome } from './acts';

// The expert challenged, replaced, his limit extended, his report returned (Phase 4, lot 4و; arts. 86 and 123 to 128; س110).
//
// Each runs inside its act's transaction, after the file's lock and the core's decision, on the latest measure, locked.
//
// «طلب تجريح الخبير»: a party's, once, with the grounds of art. 126; while its ruling waits, the core closes the mission to
// the expert (missionExpertOf). The ruling of the court in chambers is entered by the rapporteur, marked. «التنحي عن المهمة»:
// the expert's own. «استبدال الخبير»: a new measure that keeps the points, the sum and the deposit of the one it replaces, and
// names another expert; its order is served as the first was (art. 123), so that each party's time to challenge him runs.
// «إرجاع التقرير»: what it lacks, and the days to complete it (art. 128).

type Tx = Prisma.TransactionClient;

const grounds = z
  .array(z.enum(CHALLENGE_GROUNDS))
  .min(1)
  .max(CHALLENGE_GROUNDS.length)
  .refine((list) => new Set(list).size === list.length);
const days = z.number().int().min(REPORT_DAYS.min).max(REPORT_DAYS.max);

export const ChallengeBody = z.strictObject({ partyId: z.uuid(), grounds, statement: text(4000), secret });
export type ChallengeValue = Omit<z.infer<typeof ChallengeBody>, 'secret'>;
export const RulingBody = z.strictObject({ challengeId: z.uuid(), rulingDate: z.iso.date(), operative: text(4000), secret });
export type RulingValue = Omit<z.infer<typeof RulingBody>, 'secret'>;
export const RecuseBody = z.strictObject({ grounds, reason: text(2000), secret });
export type RecuseValue = Omit<z.infer<typeof RecuseBody>, 'secret'>;
export const ReplaceBody = z.strictObject({ ground: z.enum(REPLACEMENT_GROUNDS), expertEntryId: z.uuid(), reason: text(2000), secret });
export type ReplaceValue = Omit<z.infer<typeof ReplaceBody>, 'secret'>;
export const ExtensionBody = z.strictObject({ days, reason: text(2000), secret });
export type ExtensionValue = Omit<z.infer<typeof ExtensionBody>, 'secret'>;
export const ReturnBody = z.strictObject({ reason: text(4000), reportDays: days, secret });
export type ReturnValue = Omit<z.infer<typeof ReturnBody>, 'secret'>;
export const ServeAgainBody = z.strictObject({ partyId: z.uuid() });
export const ExhaustedBody = z.strictObject({ partyId: z.uuid(), reason: text(2000), secret });

const nameOf = async (tx: Tx, partyId: string) => (await tx.caseParty.findUniqueOrThrow({ where: { id: partyId }, select: { displayName: true } })).displayName;

/** Tells an expert in his own space, where the notice leads (art. 625): never at the file. */
export async function tellExpert(tx: Tx, caseFileId: string, userId: string, templateKey: string): Promise<void> {
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  await createNotification(tx, { userId, kind: 'INFORMATION', templateKey, params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}` }, targetPath: '/expert', caseFileId });
}

/** «طلب تجريح الخبير» (case.expert.challenge; art. 126). */
export async function fileChallenge(tx: Tx, input: ActInput & { readonly value: ChallengeValue }): Promise<Outcome<{ challengeId: string; documentId: string }>> {
  const { caseFileId, snapshot, subject, actor, now, legalBasis, value } = input;
  const party = snapshot.parties.find((p) => p.partyId === value.partyId);
  if (!party || !(party.counselUserIds.includes(subject.userId) || party.litigantUserId === subject.userId)) return refuse('PARTY');
  // The very party named, its own limit open: the core asked for one of those he stands for.
  if (!partyMayChallenge(input, value.partyId)) return refuse('PARTY_LIMIT', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest FOR UPDATE`;
  const investigationId = rows[0]?.id;
  if (!investigationId) return none;
  const measure = await tx.investigation.findUniqueOrThrow({ where: { id: investigationId }, select: { expertRollEntry: { select: { fullName: true } } } });
  const challengeId = randomUUID();
  const documentId = await fileSignedRequest(orderOf(tx, input), {
    act: 'EXPERT_CHALLENGE',
    caseFileId,
    investigationId,
    challengeId,
    partyId: value.partyId,
    partyName: await nameOf(tx, value.partyId),
    expertName: measure.expertRollEntry?.fullName ?? '',
    grounds: value.grounds,
    statement: value.statement,
    ...signed(input),
  });
  await tx.expertChallenge.create({ data: { id: challengeId, investigationId, caseFileId, partyId: value.partyId, filedByUserId: subject.userId, filedAt: now, grounds: value.grounds, statement: value.statement, documentId } });
  // He is asked to stop (art. 126): the meeting to come is called off, and he summons the parties again if the challenge is
  // dismissed; one already held keeps its minutes to be filed then (review R4F-5).
  await supersedeOpenSession(tx, input, investigationId, 'TO_COME');
  await appendEvent(tx, { action: 'case.expert.challenged', details: { caseFileId, investigationId, challengeId, partyId: value.partyId, documentId }, caseFileId, actor, legalBasis });
  // «داخل أجل خمسة (5) أيام من تاريخ تقديمه»: the court's time to rule on this request.
  return { ok: true, value: { challengeId, documentId }, limits: { CHALLENGE_RULING: [{ partyId: value.partyId, trigger: now, electronic: true, investigationId }] } };
}

const partyMayChallenge = (input: ActInput, partyId: string) => {
  const { snapshot, now } = input;
  const facts = snapshot.parties.find((p) => p.partyId === partyId)?.facts ?? [];
  return !facts.includes('EXPERT_CHALLENGED') && snapshot.deadlines.some((d) => d.code === 'EXPERT_CHALLENGE' && d.partyId === partyId && (d.status ?? 'RUNNING') === 'RUNNING' && d.endsAt.getTime() > now.getTime());
};

/** The ruling of the court in chambers entered by the rapporteur (case.expert.challenge.uphold and .dismiss; art. 126). */
export async function ruleChallenge(tx: Tx, input: ActInput & { readonly value: RulingValue }, upheld: boolean): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  await tx.$queryRaw`SELECT id FROM "ExpertChallenge" WHERE id = ${value.challengeId}::uuid FOR UPDATE`;
  const challenge = await tx.expertChallenge.findUnique({
    where: { id: value.challengeId },
    select: { caseFileId: true, investigationId: true, partyId: true, filedAt: true, ruledAt: true, party: { select: { displayName: true } }, investigation: { select: { latest: true, expertRollEntry: { select: { fullName: true } } } } },
  });
  if (challenge?.caseFileId !== caseFileId || !challenge.investigation.latest) return refuse('CHALLENGE', 422);
  if (challenge.ruledAt !== null) return refuse('RULED', 409, 'NO_CHANGE');
  if (value.rulingDate < moroccoDay(challenge.filedAt) || value.rulingDate > moroccoDay(now)) return refuse('RULING_DATE');
  const { investigationId } = challenge;
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'EXPERT_CHALLENGE_RULING',
      caseFileId,
      investigationId,
      challengeId: value.challengeId,
      partyName: challenge.party.displayName,
      expertName: challenge.investigation.expertRollEntry?.fullName ?? '',
      upheld,
      rulingDate: value.rulingDate,
      operative: value.operative,
      ...signed(input),
    },
    'CASE',
  );
  await tx.expertChallenge.update({
    where: { id: value.challengeId },
    data: { outcome: upheld ? 'UPHELD' : 'DISMISSED', ruledAt: now, rulingDate: new Date(`${value.rulingDate}T00:00:00Z`), operative: value.operative, rulingDocumentId: documentId },
  });
  if (upheld) {
    await tx.investigation.update({ where: { id: investigationId }, data: { challengeUpheldAt: now } });
    await supersedeOpenSession(tx, input, investigationId);
  }
  await appendEvent(tx, { action: 'case.expert.challenge-ruled', details: { caseFileId, investigationId, challengeId: value.challengeId, documentId, upheld }, caseFileId, actor, legalBasis });
  // A challenge dismissed ends the court's time on it alone; one upheld, every limit of the expert removed.
  return { ok: true, value: { documentId }, ...(upheld ? {} : { endsLimitsOf: [challenge.partyId] }) };
}

/** «التنحي عن المهمة» (case.expert.recuse; art. 126): after his acceptance; its grounds and reason are the court's side's to read. */
export async function recuse(tx: Tx, input: ActInput & { readonly value: RecuseValue }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId, 'EITHER');
  if (!expertise || !isHis(expertise, input) || expertise.acceptedAt === null) return none;
  const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_RECUSAL', caseFileId, investigationId: expertise.id, grounds: value.grounds, reason: value.reason, ...signed(input) });
  await tx.investigation.update({ where: { id: expertise.id }, data: { recusedAt: now, recusalGrounds: value.grounds, recusalReason: value.reason, recusalDocumentId: documentId } });
  await supersedeOpenSession(tx, input, expertise.id);
  await appendEvent(tx, { action: 'case.expert.recused', details: { caseFileId, investigationId: expertise.id }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** What the file must bear out for each ground of a replacement (arts. 125 and 126); an impediment is the judge's to assess. */
const BORNE_OUT: Readonly<Record<ReplacementGround, readonly string[]>> = {
  DECLINED: ['MISSION_DECLINED', 'EXPERT_RECUSED'],
  CHALLENGED: ['CHALLENGE_UPHELD'],
  LATE: ['EXPERT_LATE'],
  IMPEDED: [],
};

/** «استبدال الخبير» (case.expert.replace; art. 125). */
export async function replaceExpert(tx: Tx, input: ActInput & { readonly value: ReplaceValue }): Promise<Outcome<{ investigationId: string; documentId: string; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  const facts: readonly string[] = BORNE_OUT[value.ground];
  if (facts.length > 0 && !facts.some((f) => (snapshot.facts as readonly string[]).includes(f))) return refuse('GROUND', 409, 'REPLACEMENT_GROUND_NOT_MET');
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest AND kind = 'EXPERTISE'
      AND "abandonedAt" IS NULL AND "withdrawnAt" IS NULL AND "replacedAt" IS NULL FOR UPDATE`;
  const id = rows[0]?.id;
  if (!id) return none;
  const old = await tx.investigation.findUniqueOrThrow({ where: { id }, include: { expertRollEntry: { select: { fullName: true } } } });
  const rootId = old.rootId ?? old.id;
  // Another expert of the roll, whose account and role stand, never named in this measure before.
  const entry = await tx.expertRollEntry.findUnique({ where: { id: value.expertEntryId }, select: { id: true, userId: true, fullName: true, specialty: true } });
  if (!entry?.userId) return refuse('EXPERT');
  const named = await tx.investigation.count({ where: { OR: [{ id: rootId }, { rootId }], expertUserId: entry.userId } });
  const standing = await tx.roleAssignment.findFirst({ where: { ...USABLE_ROLE, userId: entry.userId, role: 'EXPERT' }, select: { id: true } });
  if (named > 0 || !standing) return refuse('EXPERT');

  const investigationId = randomUUID();
  const points = paragraphsOf(old.points);
  const owed = old.depositedAt === null && old.legalAidGrantId === null;
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    {
      act: 'EXPERT_REPLACEMENT',
      caseFileId,
      investigationId,
      replacedId: old.id,
      ground: value.ground,
      reason: value.reason,
      previousExpertName: old.expertRollEntry?.fullName ?? '',
      expert: { entryId: entry.id, fullName: entry.fullName, specialty: entry.specialty },
      points: points.map((point, index) => ({ number: index + 1, text: point })),
      amountCents: old.depositAmountCents === null ? null : Number(old.depositAmountCents),
      depositDays: old.depositDays,
      depositPartyId: old.depositPartyId,
      depositPartyName: old.depositPartyId ? await nameOf(tx, old.depositPartyId) : '',
      deposited: old.depositedAt !== null,
      legalAid: old.legalAidGrantId !== null,
      ...signed(input),
    },
    'CASE',
  );
  await tx.investigation.update({ where: { id: old.id }, data: { replacedAt: now, replacementGround: value.ground } });
  await supersedeWaiting(tx, input, old.orderDocumentId ? [old.orderDocumentId] : []);
  await supersedeOpenSession(tx, input, old.id);
  await tx.investigation.create({
    data: {
      id: investigationId,
      caseFileId,
      kind: old.kind,
      source: old.source,
      requestedByPartyId: old.requestedByPartyId,
      points,
      orderDocumentId: documentId,
      judgmentDate: old.judgmentDate,
      expertRollEntryId: entry.id,
      expertUserId: entry.userId,
      depositAmountCents: old.depositAmountCents,
      depositDays: old.depositDays,
      depositPartyId: old.depositPartyId,
      legalAidGrantId: old.legalAidGrantId,
      // The sum already deposited is the new measure's; the payment stays the first's (rootId, trigger TreasuryEntry_expert_fees).
      depositedAt: old.depositedAt,
      depositDueFrom: old.depositDueFrom,
      otherDepositPartyId: old.otherDepositPartyId,
      replacesId: old.id,
      rootId,
      createdAt: now,
    },
  });

  // «وتشعر كتابة الضبط الأطراف فورا بهذا التغيير» (art. 125): served with the appointment (art. 123). The party charged is served
  // itself, and its counsel a copy, only while its sum is owed and its limit has not run yet (art. 78; س106).
  const onService: DeadlineCode[] = [];
  const limits: Record<string, LimitStatement[]> = {};
  const envelopes: ServedEnvelope[] = [];
  const itself = owed && old.depositDueFrom === null ? old.depositPartyId : null;
  const everyone = snapshot.parties.map((p) => p.partyId);
  const services = [
    ...(itself ? [{ purpose: 'INVESTIGATION_ORDER' as const, partyIds: [itself], personal: true }] : []),
    ...(itself && (snapshot.parties.find((p) => p.partyId === itself)?.counselUserIds.length ?? 0) > 0 ? [{ purpose: 'INVESTIGATION_COUNSEL' as const, partyIds: [itself], personal: false }] : []),
    { purpose: 'INVESTIGATION_ORDER' as const, partyIds: everyone.filter((p) => p !== itself), personal: false },
  ];
  for (const service of services) {
    if (service.partyIds.length === 0) continue;
    const served = await serveToParties(tx, { ...input, ...service, documentId, investigationId });
    if (!served.ok) return served;
    envelopes.push(...served.value);
    for (const code of served.onService ?? []) if (!onService.includes(code)) onService.push(code);
    for (const [code, statements] of Object.entries(served.limits ?? {})) limits[code] = [...(limits[code] ?? []), ...statements];
  }
  // The former expert is told he is replaced, unless he is the one who declined or withdrew.
  if (old.expertUserId && old.declinedAt === null && old.recusedAt === null) await tellExpert(tx, caseFileId, old.expertUserId, 'notifications.expert.replaced');
  await appendEvent(tx, { action: 'case.expert.replaced', details: { caseFileId, investigationId, replacedId: old.id, documentId, ground: value.ground, envelopes: envelopes.length }, caseFileId, actor, legalBasis });
  return { ok: true, value: { investigationId, documentId, envelopes }, onService, limits };
}

/** «طلب تمديد الأجل» (case.expert.request-extension; art. 124), once. */
export async function requestExtension(tx: Tx, input: ActInput & { readonly value: ExtensionValue }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId, 'EITHER');
  if (!expertise || !isOpen(expertise, input) || expertise.extensionRequestedAt !== null) return none;
  const documentId = await fileSignedRecord(orderOf(tx, input), { act: 'EXPERT_EXTENSION_REQUEST', caseFileId, investigationId: expertise.id, days: value.days, reason: value.reason, ...signed(input) });
  await tx.investigation.update({ where: { id: expertise.id }, data: { extensionRequestedAt: now, extensionDays: value.days, extensionReason: value.reason, extensionDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.expert.extension-requested', details: { caseFileId, investigationId: expertise.id, days: value.days }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** «تمديد أجل الخبرة» (case.expert.extend-deadline; art. 124): the days from the order, to a day later than the limit's. */
export async function extendDeadline(tx: Tx, input: ActInput & { readonly value: ExtensionValue }): Promise<Outcome<{ documentId: string; lastDay: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId, 'EITHER');
  if (!expertise) return none;
  const current = await tx.timeLimit.findFirst({ where: { investigationId: expertise.id, ruleCode: 'EXPERT_REPORT' }, orderBy: { endsAt: 'desc' }, select: { lastDay: true } });
  const fixedDate = addDays(moroccoDay(now), value.days);
  if (current?.lastDay && fixedDate <= current.lastDay) return refuse('NOT_LATER', 422, 'EXTENSION_NOT_LATER');
  const documentId = await fileSignedOrder(orderOf(tx, input), { act: 'EXPERT_DEADLINE_EXTENSION', caseFileId, investigationId: expertise.id, expertName: expertise.expertRollEntry?.fullName ?? '', days: value.days, reason: value.reason, ...signed(input) }, 'CASE');
  if (expertise.extensionRequestedAt !== null && expertise.extensionDecidedAt === null) await tx.investigation.update({ where: { id: expertise.id }, data: { extensionDecidedAt: now, extensionGranted: true } });
  await appendEvent(tx, { action: 'case.expert.deadline-extended', details: { caseFileId, investigationId: expertise.id, documentId, days: value.days }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId, lastDay: fixedDate }, limits: { EXPERT_REPORT: [{ partyId: null, trigger: now, electronic: true, fixedDate, investigationId: expertise.id }] } };
}

/** «رفض التمديد» (case.expert.refuse-extension). */
export async function refuseExtension(tx: Tx, input: ActInput & { readonly value: { readonly reason: string } }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const expertise = await expertiseOf(tx, caseFileId, 'EITHER');
  if (!expertise?.extensionRequestedAt || expertise.extensionDecidedAt !== null) return none;
  const documentId = await fileSignedOrder(orderOf(tx, input), { act: 'EXPERT_EXTENSION_REFUSED', caseFileId, investigationId: expertise.id, expertName: expertise.expertRollEntry?.fullName ?? '', reason: value.reason, ...signed(input) }, 'CASE');
  await tx.investigation.update({ where: { id: expertise.id }, data: { extensionDecidedAt: now, extensionGranted: false } });
  await appendEvent(tx, { action: 'case.expert.extension-refused', details: { caseFileId, investigationId: expertise.id, documentId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

/** «إرجاع التقرير إلى الخبير» (case.expert.return-report; art. 128): the last report deposited, «دون مصاريف». */
export async function returnReport(tx: Tx, input: ActInput & { readonly value: ReturnValue }): Promise<Outcome<{ documentId: string; lastDay: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest AND "reportDepositedAt" IS NOT NULL FOR UPDATE`;
  const investigationId = rows[0]?.id;
  if (!investigationId) return none;
  const report = await tx.expertReport.findFirst({ where: { investigationId }, orderBy: { filedAt: 'desc' }, select: { id: true, investigation: { select: { expertRollEntry: { select: { fullName: true } } } } } });
  if (!report) return none;
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'EXPERT_REPORT_RETURN', caseFileId, investigationId, reportId: report.id, expertName: report.investigation.expertRollEntry?.fullName ?? '', reason: value.reason, days: value.reportDays, ...signed(input) },
    'CASE',
  );
  await tx.expertReportReturn.create({ data: { id: randomUUID(), investigationId, caseFileId, reportId: report.id, reason: value.reason, days: value.reportDays, documentId, returnedAt: now } });
  await appendEvent(tx, { action: 'case.expert.report-returned', details: { caseFileId, investigationId, reportId: report.id, documentId, days: value.reportDays }, caseFileId, actor, legalBasis });
  const fixedDate = addDays(moroccoDay(now), value.reportDays);
  return { ok: true, value: { documentId, lastDay: fixedDate }, limits: { EXPERT_REPORT: [{ partyId: null, trigger: now, electronic: true, fixedDate, investigationId }] } };
}

/** The envelopes of the latest measure to the party itself, the newest first (art. 86; F4-16). */
const servicesOf = (tx: Tx, investigationId: string, partyId: string) =>
  tx.envelope.findMany({
    where: { investigationId, partyId, purpose: { in: ['INVESTIGATION_ORDER', 'EXPERT_SUMMONS'] }, supersededAt: null, status: { not: 'SUPERSEDED' } },
    orderBy: { createdAt: 'desc' },
    select: { purpose: true, status: true, personal: true, documentId: true, createdAt: true },
  });
const failed = (status: string) => status === 'FAILED_UNKNOWN' || status === 'FAILED_MOVED';

/** «إعادة تبليغ الأمر» (case.investigation.serve-again; arts. 83 and 86): the order of the measure, to a party its service failed on. */
export async function serveAgain(tx: Tx, input: ActInput & { readonly value: { readonly partyId: string } }): Promise<Outcome<{ documentId: string; envelopes: ServedEnvelope[] }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  if (!partyMeets('case.investigation.serve-again', snapshot, value.partyId, now)) return refuse('PARTY_NOT_CONCERNED', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const measure = await tx.investigation.findFirst({ where: { caseFileId, latest: true }, select: { id: true, orderDocumentId: true } });
  // The summons to a meeting is the expert's to give again, by a new date (art. 127); the order alone is served again here.
  const [last] = measure ? (await servicesOf(tx, measure.id, value.partyId)).filter((e) => e.purpose === 'INVESTIGATION_ORDER') : [];
  if (!measure?.orderDocumentId || !last || !failed(last.status)) return refuse('ORDER_NOT_FAILED', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const served = await serveToParties(tx, { ...input, documentId: measure.orderDocumentId, purpose: 'INVESTIGATION_ORDER', partyIds: [value.partyId], personal: last.personal, investigationId: measure.id });
  if (!served.ok) return served;
  await appendEvent(tx, { action: 'case.investigation.served-again', details: { caseFileId, investigationId: measure.id, documentId: measure.orderDocumentId, partyId: value.partyId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId: measure.orderDocumentId, envelopes: served.value }, onService: served.onService ?? [], limits: served.limits ?? {} };
}

/** «إثبات استنفاد التبليغ أثناء الخبرة» (case.expert.service-exhausted; art. 86; س110): never while an address the look-up found was not tried. */
export async function establishMeasureExhausted(tx: Tx, input: ActInput & { readonly value: { readonly partyId: string; readonly reason: string } }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, snapshot, actor, now, legalBasis, value } = input;
  if (!partyMeets('case.expert.service-exhausted', snapshot, value.partyId, now)) return refuse('PARTY_NOT_CONCERNED', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const measure = await tx.investigation.findFirst({ where: { caseFileId, latest: true }, select: { id: true } });
  if (!measure) return none;
  const services = (await servicesOf(tx, measure.id, value.partyId)).filter((e) => failed(e.status));
  const found = await tx.partyAddress.findFirst({ where: { partyId: value.partyId, source: 'NATIONAL_ID_DATABASE', supersededAt: null }, orderBy: { validFrom: 'desc' }, select: { validFrom: true } });
  const tried = services[0]?.createdAt;
  if (!tried || (found?.validFrom && tried.getTime() < found.validFrom.getTime())) return refuse('ADDRESS_NOT_TRIED', 409, 'ADDRESS_NOT_TRIED');
  const documentId = await fileSignedOrder(orderOf(tx, input), { act: 'EXPERT_SERVICE_EXHAUSTED', caseFileId, investigationId: measure.id, partyId: value.partyId, partyName: await nameOf(tx, value.partyId), reason: value.reason, ...signed(input) }, 'CASE');
  await tx.expertServiceExhaustion.create({ data: { id: randomUUID(), investigationId: measure.id, partyId: value.partyId, documentId, establishedAt: now } });
  await appendEvent(tx, { action: 'case.expert.service-exhausted', details: { caseFileId, investigationId: measure.id, documentId, partyId: value.partyId }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}

export type { ChallengeGround };
