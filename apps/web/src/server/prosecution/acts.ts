import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { addDays, INCOMPETENCE_REFERRAL_REASON, moroccoDay, PROSECUTION_DAYS, startOfMoroccoDay, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { paragraphsOf } from '../briefs/drafts';
import { textSha256 } from '../briefs/text-hash';
import { fileSignedOrder } from '../cases/summons';
import { appendEvent, type EventActor } from '../events/append';
import { orderOf, refuse, secret, signed, text, type ActInput, type Outcome } from '../expert/acts';
import { referralRules, ruleSetId } from '../rules/store';

// The file presented to the prosecution and her time to read it (art. 20), and the plea that the court has no jurisdiction
// over the subject matter (art. 27) — Phase 4, lot 4ز; ت-046, ت-047, ت-266, ت-316; س39, س107, س112, س113.
//
// Each runs inside its act's transaction, after the file's lock and the core's decision. «عرض الملف»: the rapporteur's signed
// order lists every document and brief filed until then, with their hashes; the row keeps the briefs and their exhibits, which
// the core opens to the prosecution (presentedTo). «تسجيل التوصل» and «طلب مهلة للاطلاع» are hers, from her session, unsigned;
// «تحديد مهلة الاطلاع» is the rapporteur's, signed, and counts from her receipt. «تأكيد الدفع» takes its day from the brief,
// never from the request: the filing of an electronic brief, or the registry's stamp the rapporteur reads on the scan of a
// paper one (س107, decision 147). Confirmed or raised, the plea records the referral of art. 20, item 2, and presents the file.

type Tx = Prisma.TransactionClient;

const days = z.number().int().min(PROSECUTION_DAYS.min).max(PROSECUTION_DAYS.max);
export const PresentBody = z.strictObject({ secret });
export const ReceiveBody = z.strictObject({});
export const RequestTimeBody = z.strictObject({ days });
export const GrantTimeBody = z.strictObject({ days, secret });
export const ConfirmPleaBody = z.strictObject({ briefId: z.uuid(), stampedOn: z.iso.date().optional(), secret });
export type ConfirmPleaValue = Omit<z.infer<typeof ConfirmPleaBody>, 'secret'>;
export const RaisePleaBody = z.strictObject({ raisedOn: z.iso.date(), reason: text(2000), secret });
export type RaisePleaValue = Omit<z.infer<typeof RaisePleaBody>, 'secret'>;
export const PleaJudgmentBody = z.strictObject({ judgmentDate: z.iso.date(), competent: z.boolean(), operative: text(4000), unservedReason: text(2000).optional(), secret });
export type PleaJudgmentValue = Omit<z.infer<typeof PleaJudgmentBody>, 'secret'>;

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

/** What the file holds now that is presented to her: the documents open to the whole file, and every brief with its exhibits. */
async function presentable(tx: Tx, caseFileId: string, pleaBriefId: string | null) {
  // A brief filed once the case was declared ready is withdrawn from the file (art. 106, para. 3), save the one of the plea.
  const briefs = await tx.brief.findMany({
    where: { caseFileId, OR: [{ filedAfterReady: false }, ...(pleaBriefId ? [{ id: pleaBriefId }] : [])] },
    orderBy: { filedAt: 'asc' },
    select: { id: true, kind: true, partyId: true, paragraphs: true, filedAt: true, documentId: true, exhibits: { select: { id: true } } },
  });
  const ofBriefs = briefs.flatMap((b) => [...(b.documentId ? [b.documentId] : []), ...b.exhibits.map((e) => e.id)]);
  const documents = await tx.document.findMany({
    where: { caseFileId, withdrawnAt: null, OR: [{ visibility: 'CASE' }, { id: { in: ofBriefs } }] },
    orderBy: [{ depositedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, docType: true, title: true, sha256: true },
  });
  const kept = new Set(documents.map((d) => d.id));
  return { briefs, documents, briefDocumentIds: ofBriefs.filter((id) => kept.has(id)) };
}

/** Lists in a signed order what is presented, with the hash of each. */
const listed = ({ briefs, documents }: Awaited<ReturnType<typeof presentable>>) => ({
  documents: documents.map((d) => ({ id: d.id, docType: d.docType, title: d.title, sha256: d.sha256 })),
  briefs: briefs.map((b) => {
    const paragraphs = paragraphsOf(b.paragraphs);
    return { id: b.id, kind: b.kind, partyId: b.partyId, filedAt: b.filedAt.toISOString(), textSha256: paragraphs.length > 0 ? textSha256(paragraphs) : null };
  }),
});

/** The presentation written with the order that makes it; the one in force before it ends. */
async function present(tx: Tx, input: ActInput, orderDocumentId: string, what: Awaited<ReturnType<typeof presentable>>): Promise<string> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  await tx.prosecutionPresentation.updateMany({ where: { caseFileId, supersededAt: null }, data: { supersededAt: now } });
  const presentationId = randomUUID();
  await tx.prosecutionPresentation.create({
    data: { id: presentationId, caseFileId, orderDocumentId, presentedByUserId: subject.userId, presentedAt: now, briefIds: what.briefs.map((b) => b.id), documentIds: what.briefDocumentIds },
  });
  await appendEvent(tx, {
    action: 'case.prosecution.presented',
    details: { caseFileId, presentationId, documentId: orderDocumentId, briefs: what.briefs.length, documents: what.documents.length },
    caseFileId,
    actor,
    legalBasis,
  });
  return presentationId;
}

/** «عرض الملف على النيابة العامة» (case.prosecution.present; art. 20). */
export async function presentFile(tx: Tx, input: ActInput): Promise<Outcome<{ presentationId: string; documentId: string }>> {
  const plea = await tx.incompetencePlea.findUnique({ where: { caseFileId: input.caseFileId }, select: { briefId: true } });
  const what = await presentable(tx, input.caseFileId, plea?.briefId ?? null);
  const documentId = await fileSignedOrder(orderOf(tx, input), { act: 'FILE_PRESENTATION', caseFileId: input.caseFileId, ...listed(what), ...signed(input) });
  return { ok: true, value: { presentationId: await present(tx, input, documentId, what), documentId } };
}

/** The presentation in force, locked. */
async function current(tx: Tx, caseFileId: string) {
  await tx.$queryRaw`SELECT id FROM "ProsecutionPresentation" WHERE "caseFileId" = ${caseFileId}::uuid AND "supersededAt" IS NULL FOR UPDATE`;
  return tx.prosecutionPresentation.findFirst({ where: { caseFileId, supersededAt: null } });
}
const gone = refuse('NO_PRESENTATION', 409, 'ACTION_NO_LONGER_AVAILABLE');

/** «تسجيل التوصل بالملف» (case.prosecution.receive; art. 20): the moment her time counts from, once it is fixed. */
export async function receiveFile(tx: Tx, input: ActInput): Promise<Outcome<{ receivedAt: string }>> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  const presentation = await current(tx, caseFileId);
  if (!presentation || presentation.receivedAt !== null) return gone;
  await tx.prosecutionPresentation.update({ where: { id: presentation.id }, data: { receivedAt: now, receivedByUserId: subject.userId } });
  await appendEvent(tx, { action: 'case.prosecution.received', details: { caseFileId, presentationId: presentation.id }, caseFileId, actor, legalBasis });
  return { ok: true, value: { receivedAt: now.toISOString() } };
}

/** «طلب مهلة للاطلاع» (case.prosecution.request-time; art. 20: «بناء على طلبها»). */
export async function requestTime(tx: Tx, input: ActInput & { readonly value: { readonly days: number } }): Promise<Outcome<{ days: number }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const presentation = await current(tx, caseFileId);
  if (!presentation?.receivedAt || presentation.requestedAt !== null) return gone;
  await tx.prosecutionPresentation.update({ where: { id: presentation.id }, data: { requestedAt: now, requestedDays: value.days } });
  await appendEvent(tx, { action: 'case.prosecution.time-requested', details: { caseFileId, presentationId: presentation.id, days: value.days }, caseFileId, actor, legalBasis });
  return { ok: true, value: { days: value.days } };
}

/** «تحديد مهلة الاطلاع» (case.prosecution.grant-time; art. 20): the days from her receipt, to a day still to come. */
export async function grantTime(tx: Tx, input: ActInput & { readonly value: { readonly days: number } }): Promise<Outcome<{ documentId: string; lastDay: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  const presentation = await current(tx, caseFileId);
  if (!presentation?.receivedAt || presentation.requestedAt === null || presentation.grantedAt !== null) return gone;
  const fixedDate = addDays(moroccoDay(presentation.receivedAt), value.days);
  if (fixedDate <= moroccoDay(now)) return refuse('TIME_ALREADY_PAST', 422, 'PROSECUTION_TIME_PAST');
  const documentId = await fileSignedOrder(orderOf(tx, input), {
    act: 'PROSECUTION_TIME',
    caseFileId,
    presentationId: presentation.id,
    receivedAt: presentation.receivedAt.toISOString(),
    requestedDays: presentation.requestedDays,
    days: value.days,
    ...signed(input),
  });
  await tx.prosecutionPresentation.update({ where: { id: presentation.id }, data: { grantedAt: now, grantedDays: value.days, grantDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.prosecution.time-granted', details: { caseFileId, presentationId: presentation.id, documentId, days: value.days }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId, lastDay: fixedDate }, limits: { PROSECUTION_REVIEW: [{ partyId: null, trigger: presentation.receivedAt, electronic: true, fixedDate }] } };
}

/** The limit of her time on one presentation, once fixed: the one computed from her receipt of it. */
export async function reviewLimitOf(db: Pick<Prisma.TransactionClient, 'timeLimit'>, caseFileId: string, presentation: { readonly receivedAt: Date | null; readonly grantedAt: Date | null }) {
  if (presentation.grantedAt === null || presentation.receivedAt === null) return null;
  return db.timeLimit.findFirst({
    where: { caseFileId, ruleCode: 'PROSECUTION_REVIEW', computation: { path: ['trigger'], equals: presentation.receivedAt.toISOString() } },
    select: { lastDay: true, endsAt: true, status: true },
  });
}

/** Her written conclusions end the presentation in force (arts. 20 and 21), late when her time ran out before them: marked, never refused. */
export async function concludePresentation(tx: Tx, input: { readonly caseFileId: string; readonly actor: EventActor; readonly now: Date; readonly legalBasis: LegalBasis; readonly documentId: string }): Promise<void> {
  const { caseFileId, actor, now, legalBasis, documentId } = input;
  const presentation = await current(tx, caseFileId);
  if (!presentation || presentation.concludedAt !== null) return;
  const limit = await reviewLimitOf(tx, caseFileId, presentation);
  const late = limit !== null && limit.endsAt.getTime() <= now.getTime();
  await tx.prosecutionPresentation.update({ where: { id: presentation.id }, data: { concludedAt: now, conclusionsDocumentId: documentId, concludedLate: late } });
  await appendEvent(tx, { action: 'case.prosecution.concluded', details: { caseFileId, presentationId: presentation.id, documentId, late }, caseFileId, actor, legalBasis });
}

/** The referral of art. 20, item 2 («القضايا المتعلقة بعدم الاختصاص النوعي»), recorded as registration records one; once. */
async function referIncompetence(tx: Tx, input: ActInput, documentId: string): Promise<void> {
  const { caseFileId, actor, now, legalBasis } = input;
  const rules = await referralRules(now);
  const { article, incompetence: item } = rules.prosecution.communication;
  if (item === undefined) throw new Error('referIncompetence: the referral table in force names no item for it');
  const recorded = await tx.caseReferral.findFirst({ where: { caseFileId, target: 'PROSECUTION', ground: 'COMMUNICATION', article, item }, select: { id: true } });
  if (!recorded) {
    const referralId = randomUUID();
    await tx.caseReferral.create({
      data: { id: referralId, caseFileId, target: 'PROSECUTION', ground: 'COMMUNICATION', article, item, reasonCode: INCOMPETENCE_REFERRAL_REASON, ruleSetId: await ruleSetId('REFERRALS', rules.version), createdAt: now },
    });
    await appendEvent(tx, { action: 'case.prosecution.referred', details: { caseFileId, referralId, documentId, ruleVersion: rules.version, ground: 'COMMUNICATION', article, item }, caseFileId, actor, legalBasis });
  }
}

/** Whether the referral table in force knows the ground (its version 2026-12-22.1 on): asked before anything is written. */
const refersIncompetence = async (now: Date) => (await referralRules(now)).prosecution.communication.incompetence !== undefined;

/** The instant the eight days run from: the day it was raised, at its first moment, never before the file was registered. */
function instantOf(day: string, registered: Date, now: Date): Date {
  return day === moroccoDay(now) ? now : new Date(Math.max(startOfMoroccoDay(day).getTime(), registered.getTime()));
}

async function registeredAtOf(tx: Tx, caseFileId: string): Promise<Date> {
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { registeredAt: true, createdAt: true } });
  return file.registeredAt ?? file.createdAt;
}

/** «تأكيد الدفع بعدم الاختصاص النوعي» (case.incompetence.confirm; art. 27; س107). */
export async function confirmPlea(tx: Tx, input: ActInput & { readonly value: ConfirmPleaValue }): Promise<Outcome<{ pleaId: string; documentId: string; raisedOn: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const brief = await tx.brief.findUnique({ where: { id: value.briefId }, select: { id: true, caseFileId: true, kind: true, channel: true, filedAt: true, party: { select: { id: true, displayName: true } } } });
  if (brief?.caseFileId !== caseFileId) return refuse('BRIEF', 404, 'NOT_FOUND');
  const registered = await registeredAtOf(tx, caseFileId);
  const filedOn = moroccoDay(brief.filedAt);
  let raisedOn = filedOn;
  let trigger = brief.filedAt;
  if (brief.channel === 'PAPER') {
    // The registry's stamp, which the rapporteur reads on the scan: after the registration, before the registry filed it here.
    if (value.stampedOn === undefined) return refuse('STAMP_MISSING', 422, 'STAMP_DATE_REQUIRED');
    if (value.stampedOn < moroccoDay(registered) || value.stampedOn > filedOn) return refuse('STAMP_DATE', 422, 'STAMP_DATE_OUT_OF_RANGE');
    raisedOn = value.stampedOn;
    trigger = raisedOn === filedOn ? brief.filedAt : instantOf(raisedOn, registered, now);
  } else if (value.stampedOn !== undefined) return refuse('STAMP_OF_ELECTRONIC');
  if (!(await refersIncompetence(now))) return refuse('NO_REFERRAL_RULE', 409, 'ACTION_NO_LONGER_AVAILABLE');

  const what = await presentable(tx, caseFileId, brief.id);
  const pleaId = randomUUID();
  // The court's and the prosecution's: it names a brief its opponent may not read yet (س74).
  const documentId = await fileSignedOrder(orderOf(tx, input), {
    act: 'INCOMPETENCE_CONFIRMED',
    caseFileId,
    pleaId,
    briefId: brief.id,
    kind: brief.kind,
    channel: brief.channel,
    partyId: brief.party.id,
    partyName: brief.party.displayName,
    filedAt: brief.filedAt.toISOString(),
    raisedOn,
    ...listed(what),
    ...signed(input),
  });
  await tx.incompetencePlea.create({ data: { id: pleaId, caseFileId, mode: 'PLEA', briefId: brief.id, raisedOn: dateOf(raisedOn), confirmedByUserId: subject.userId, confirmedAt: now, orderDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.incompetence.confirmed', details: { caseFileId, pleaId, briefId: brief.id, raisedOn }, caseFileId, actor, legalBasis });
  await referIncompetence(tx, input, documentId);
  await present(tx, input, documentId, what);
  return { ok: true, value: { pleaId, documentId, raisedOn }, limits: { INCOMPETENCE_RULING: [{ partyId: null, trigger, electronic: brief.channel === 'ELECTRONIC' }] } };
}

/** «إثارة عدم الاختصاص النوعي تلقائيا» (case.incompetence.raise; art. 27, para. 1): on the day the rapporteur fixes. */
export async function raisePlea(tx: Tx, input: ActInput & { readonly value: RaisePleaValue }): Promise<Outcome<{ pleaId: string; documentId: string }>> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const registered = await registeredAtOf(tx, caseFileId);
  if (value.raisedOn < moroccoDay(registered) || value.raisedOn > moroccoDay(now)) return refuse('RAISED_ON', 422, 'RAISED_DATE_OUT_OF_RANGE');
  if (!(await refersIncompetence(now))) return refuse('NO_REFERRAL_RULE', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const what = await presentable(tx, caseFileId, null);
  const pleaId = randomUUID();
  // Open to the whole file; what is presented is listed in an order of its own, the court's and the prosecution's: it names
  // briefs that may not be served yet (R4G-8).
  const documentId = await fileSignedOrder(orderOf(tx, input), { act: 'INCOMPETENCE_RAISED', caseFileId, pleaId, raisedOn: value.raisedOn, reason: value.reason, ...signed(input) }, 'CASE');
  await tx.incompetencePlea.create({ data: { id: pleaId, caseFileId, mode: 'EX_OFFICIO', raisedOn: dateOf(value.raisedOn), confirmedByUserId: subject.userId, confirmedAt: now, orderDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.incompetence.raised', details: { caseFileId, pleaId, documentId, raisedOn: value.raisedOn }, caseFileId, actor, legalBasis });
  await referIncompetence(tx, input, documentId);
  const listId = await fileSignedOrder(orderOf(tx, input), { act: 'FILE_PRESENTATION', caseFileId, ...listed(what), ...signed(input) });
  await present(tx, input, listId, what);
  return { ok: true, value: { pleaId, documentId }, limits: { INCOMPETENCE_RULING: [{ partyId: null, trigger: instantOf(value.raisedOn, registered, now), electronic: true }] } };
}

/** «إدخال الحكم في الاختصاص النوعي» (case.incompetence.record-judgment; art. 27, para. 3): its date, its operative part, marked. */
export async function recordPleaJudgment(tx: Tx, input: ActInput & { readonly value: PleaJudgmentValue }): Promise<Outcome<{ documentId: string }>> {
  const { caseFileId, actor, now, legalBasis, value } = input;
  await tx.$queryRaw`SELECT id FROM "IncompetencePlea" WHERE "caseFileId" = ${caseFileId}::uuid FOR UPDATE`;
  const plea = await tx.incompetencePlea.findUnique({ where: { caseFileId }, include: { brief: { select: { servedAt: true } } } });
  if (!plea || plea.judgedAt !== null) return refuse('NO_PLEA', 409, 'ACTION_NO_LONGER_AVAILABLE');
  const raisedOn = plea.raisedOn.toISOString().slice(0, 10);
  if (value.judgmentDate < raisedOn || value.judgmentDate > moroccoDay(now)) return refuse('JUDGMENT_DATE', 422, 'JUDGMENT_DATE_OUT_OF_RANGE');
  // The opponent learns of the plea by its judgment when the brief was not served before: the rapporteur states why (R4G-1; س113).
  const unserved = plea.brief !== null && plea.brief.servedAt === null;
  if (unserved && value.unservedReason === undefined) return refuse('UNSERVED_REASON', 422, 'PLEA_UNSERVED_REASON_REQUIRED');
  const documentId = await fileSignedOrder(
    orderOf(tx, input),
    { act: 'INCOMPETENCE_JUDGMENT', caseFileId, pleaId: plea.id, mode: plea.mode, raisedOn, judgmentDate: value.judgmentDate, competent: value.competent, operative: value.operative, unservedReason: unserved ? value.unservedReason : null, ...signed(input) },
    'CASE',
  );
  await tx.incompetencePlea.update({ where: { id: plea.id }, data: { judgedAt: now, judgmentDate: dateOf(value.judgmentDate), competent: value.competent, operative: value.operative, judgmentDocumentId: documentId } });
  await appendEvent(tx, { action: 'case.incompetence.judged', details: { caseFileId, pleaId: plea.id, documentId, competent: value.competent }, caseFileId, actor, legalBasis });
  return { ok: true, value: { documentId } };
}
