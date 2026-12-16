import 'server-only';
import { randomUUID } from 'node:crypto';
import { lawArticles, SERVICE_ENVELOPE_PURPOSES, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { appendEvent, type EventActor } from '../events/append';
import { createNotification } from '../notifications/service';

// The bailiff designated in a file (art. 87; Phase 3, lot 6أ; decisions 101 and 140).
//
// «للمفوض القضائي المعين من طرف المدعي أو وكيله أو محاميه، بمجرد تعيين تاريخ الجلسة، أن يتسلم من كتابة الضبط الطيات
// المتعلقة بالاستدعاء، وجميع إجراءات الملف القضائية الأخرى» (art. 87): the plaintiff's lawyer or the plaintiff designates
// one bailiff for the file, who receives every envelope of service by the bailiff waiting for one, and each one «تنفيذ»
// dispatches after, while he stands in the district of the file's court. Without a designation by the act, the bailiff
// designated at filing, recorded when «تنفيذ» first gives him an envelope. The notification office designates nobody.
//
// A file has one current designation; a new one ends it (REPLACED), and so does the decline of its bailiff (DECLINED):
// an envelope «تنفيذ» dispatches after never goes to a bailiff who declined in the file. The bailiff is told pointing at
// his box, never at the file he may not open.

type Tx = Prisma.TransactionClient;

/** The bailiff's box: where every notice to a bailiff points (he opens no file). */
export const BAILIFF_BOX_PATH = '/bailiff';

/** The envelopes of the file waiting for a bailiff: of service, dispatched by the bailiff, none given, not superseded (F3-47). */
const waitingWhere = (caseFileId: string) =>
  ({ caseFileId, status: 'DISPATCHED', channel: 'BAILIFF', agentUserId: null, supersededAt: null, purpose: { in: [...SERVICE_ENVELOPE_PURPOSES] } }) satisfies Prisma.EnvelopeWhereInput;

/**
 * Whether the user stands as a bailiff in the district of the court (art. 87, «جدول المفوضين العاملين بدائرة المحكمة»):
 * a bailiff's role of that court, not withdrawn, of an enabled account. His account and roles are read under a shared
 * lock, so that a disabling at the same instant waits for the act or is read once written.
 */
export async function standingBailiff(tx: Tx, courtId: string, userId: string): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE "userId" = ${userId}::uuid FOR SHARE`;
  const role = await tx.roleAssignment.findFirst({ where: { userId, role: 'BAILIFF', courtId, ...USABLE_ROLE }, select: { id: true } });
  return role !== null;
}

/** The file's number as it is written («رقم/رمز/سنة»), for the bailiff's notice. */
async function fileNumber(tx: Tx, caseFileId: string): Promise<string> {
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  return `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
}

/** Tells the bailiff, pointing at his box: never the file, which he may not open, nor anything of it but its number. */
export async function informBailiff(tx: Tx, bailiffUserId: string, caseFileId: string, templateKey: string, envelopes: number): Promise<void> {
  await createNotification(tx, {
    userId: bailiffUserId,
    kind: 'INFORMATION',
    templateKey,
    params: { number: await fileNumber(tx, caseFileId), envelopes },
    targetPath: BAILIFF_BOX_PATH,
    caseFileId: null,
  });
}

/** Ends the file's current designation, if any, for the reason given. */
async function endCurrent(tx: Tx, caseFileId: string, reason: 'REPLACED' | 'DECLINED' | 'UNAVAILABLE', now: Date, actor: EventActor | null, legalBasis: LegalBasis, onlyBailiff?: string): Promise<void> {
  const current = await tx.bailiffDesignation.findFirst({ where: { caseFileId, endedAt: null }, select: { id: true, bailiffUserId: true } });
  if (!current || (onlyBailiff !== undefined && current.bailiffUserId !== onlyBailiff)) return;
  await tx.bailiffDesignation.update({ where: { id: current.id }, data: { endedAt: now, endedReason: reason } });
  await appendEvent(tx, { action: 'case.bailiff.designation-ended', details: { caseFileId, designationId: current.id, reason }, caseFileId, actor, legalBasis });
}

/** Gives the envelopes to the designation's bailiff, each recorded. */
async function give(tx: Tx, caseFileId: string, designationId: string, bailiffUserId: string, envelopeIds: readonly string[], actor: EventActor | null, legalBasis: LegalBasis): Promise<void> {
  for (const envelopeId of envelopeIds) {
    await tx.envelope.update({ where: { id: envelopeId }, data: { agentUserId: bailiffUserId, designationId } });
    await appendEvent(tx, { action: 'case.envelope.assigned', details: { caseFileId, envelopeId, designationId, bailiffUserId }, caseFileId, actor, legalBasis });
  }
}

export type DesignationRefusal = 'BAILIFF_NOT_ELIGIBLE' | 'NOTHING_TO_DESIGNATE';

/**
 * «تعيين المفوض القضائي» (case.bailiff.designate): runs inside the act's transaction, after the file's lock and the
 * core's decision on the snapshot rebuilt there (the holder is the plaintiff's lawyer or the plaintiff).
 */
export async function designateBailiff(
  tx: Tx,
  input: { readonly caseFileId: string; readonly bailiffUserId: string; readonly designatorUserId: string; readonly actor: EventActor; readonly now: Date; readonly legalBasis: LegalBasis },
): Promise<{ ok: true; designationId: string; envelopeIds: string[] } | { ok: false; refusal: DesignationRefusal }> {
  const { caseFileId, bailiffUserId, actor, now, legalBasis } = input;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true } });
  if (!(await standingBailiff(tx, file.courtId, bailiffUserId))) return { ok: false, refusal: 'BAILIFF_NOT_ELIGIBLE' };
  const waiting = await tx.envelope.findMany({ where: waitingWhere(caseFileId), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
  if (waiting.length === 0) return { ok: false, refusal: 'NOTHING_TO_DESIGNATE' };
  await endCurrent(tx, caseFileId, 'REPLACED', now, actor, legalBasis);
  const designationId = randomUUID();
  await tx.bailiffDesignation.create({ data: { id: designationId, caseFileId, bailiffUserId, designatedByUserId: input.designatorUserId, source: 'ACT', designatedAt: now } });
  await appendEvent(tx, { action: 'case.bailiff.designated', details: { caseFileId, designationId, bailiffUserId, source: 'ACT', envelopes: waiting.length }, caseFileId, actor, legalBasis });
  const envelopeIds = waiting.map((e) => e.id);
  await give(tx, caseFileId, designationId, bailiffUserId, envelopeIds, actor, legalBasis);
  await informBailiff(tx, bailiffUserId, caseFileId, 'notifications.bailiff.designated', envelopeIds.length);
  return { ok: true, designationId, envelopeIds };
}

/**
 * At «تنفيذ», after the envelopes are dispatched: each envelope of service by the bailiff waiting for one goes to the
 * bailiff designated in the file while he stands — the current designation, or, when the file never had one, the
 * bailiff designated at filing, then recorded with who filed. Otherwise it waits (BAILIFF_TO_DESIGNATE). Returns whom
 * it gave envelopes to, who is told.
 */
export async function assignAtDispatch(
  tx: Tx,
  input: { readonly caseFileId: string; readonly actor: EventActor; readonly now: Date; readonly legalBasis: LegalBasis },
): Promise<{ bailiffUserId: string; envelopeIds: string[] } | null> {
  const { caseFileId, actor, now, legalBasis } = input;
  const waiting = await tx.envelope.findMany({ where: waitingWhere(caseFileId), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
  if (waiting.length === 0) return null;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { courtId: true, designatedBailiffUserId: true, filedByUserId: true } });
  let designation = await tx.bailiffDesignation.findFirst({ where: { caseFileId, endedAt: null }, select: { id: true, bailiffUserId: true } });
  if (!designation) {
    // The bailiff designated at filing, only while the file never had a designation (one ended was declined or replaced).
    const ever = await tx.bailiffDesignation.count({ where: { caseFileId } });
    if (ever > 0 || !file.designatedBailiffUserId) return null;
    if (!(await standingBailiff(tx, file.courtId, file.designatedBailiffUserId))) return null;
    const id = randomUUID();
    await tx.bailiffDesignation.create({ data: { id, caseFileId, bailiffUserId: file.designatedBailiffUserId, designatedByUserId: file.filedByUserId, source: 'FILING', designatedAt: now } });
    await appendEvent(tx, {
      action: 'case.bailiff.designated',
      details: { caseFileId, designationId: id, bailiffUserId: file.designatedBailiffUserId, source: 'FILING', envelopes: waiting.length },
      caseFileId,
      actor,
      legalBasis,
    });
    designation = { id, bailiffUserId: file.designatedBailiffUserId };
  } else if (!(await standingBailiff(tx, file.courtId, designation.bailiffUserId))) {
    return null;
  }
  const envelopeIds = waiting.map((e) => e.id);
  await give(tx, caseFileId, designation.id, designation.bailiffUserId, envelopeIds, actor, legalBasis);
  await informBailiff(tx, designation.bailiffUserId, caseFileId, 'notifications.bailiff.assigned', envelopeIds.length);
  return { bailiffUserId: designation.bailiffUserId, envelopeIds };
}

/**
 * The decline of an envelope by its bailiff (envelope.decline): the envelope released, and the file's current
 * designation ended when it is his, so that nothing more goes to him in the file. Returns who designated him.
 */
export async function releaseOnDecline(
  tx: Tx,
  input: { readonly caseFileId: string; readonly envelopeId: string; readonly bailiffUserId: string; readonly actor: EventActor; readonly now: Date; readonly legalBasis: LegalBasis },
): Promise<{ designationId: string | null; designatorUserId: string | null }> {
  const { caseFileId, envelopeId, bailiffUserId, actor, now, legalBasis } = input;
  const envelope = await tx.envelope.findUniqueOrThrow({ where: { id: envelopeId }, select: { designationId: true, designation: { select: { designatedByUserId: true } } } });
  // An envelope given before this lot names no designation (the seeded ones): released all the same (6A-R-6).
  await tx.envelope.update({ where: { id: envelopeId }, data: { agentUserId: null, designationId: null } });
  await endCurrent(tx, caseFileId, 'DECLINED', now, actor, legalBasis, bailiffUserId);
  return { designationId: envelope.designationId, designatorUserId: envelope.designation?.designatedByUserId ?? null };
}

/**
 * The envelopes «إعادة الاستدعاء» superseded (lot 4أ, F3-47; review R4A-1), inside the act, under their locks: one no
 * bailiff accepted is released, recorded, and its bailiff told, so that it waits for nobody and is in nobody's box; one he
 * accepted stays his (Envelope_agent_guard), his box marks it superseded, and he is told. The file's designation stands:
 * the new summons goes to the same bailiff.
 */
export async function releaseSuperseded(
  tx: Tx,
  input: { readonly caseFileId: string; readonly envelopeIds: readonly string[]; readonly actor: EventActor; readonly legalBasis: LegalBasis },
): Promise<void> {
  const { caseFileId, actor, legalBasis } = input;
  if (input.envelopeIds.length === 0) return;
  const envelopes = await tx.envelope.findMany({
    where: { id: { in: [...input.envelopeIds] }, caseFileId, agentUserId: { not: null } },
    select: { id: true, agentUserId: true, acceptedAt: true, designationId: true },
    orderBy: { id: 'asc' },
  });
  const told = new Map<string, number>();
  for (const envelope of envelopes) {
    const bailiffUserId = envelope.agentUserId;
    if (bailiffUserId === null) continue;
    if (envelope.acceptedAt === null) {
      const released = await tx.envelope.updateMany({ where: { id: envelope.id, agentUserId: bailiffUserId, acceptedAt: null }, data: { agentUserId: null, designationId: null } });
      if (released.count === 1) {
        await appendEvent(tx, { action: 'envelope.released', details: { caseFileId, envelopeId: envelope.id, designationId: envelope.designationId, reason: 'SUPERSEDED' }, caseFileId, actor, legalBasis });
      }
    }
    told.set(bailiffUserId, (told.get(bailiffUserId) ?? 0) + 1);
  }
  for (const [bailiffUserId, count] of told) await informBailiff(tx, bailiffUserId, caseFileId, 'notifications.bailiff.superseded', count);
}

/**
 * The bailiff whose account is disabled or whose capacity is withdrawn (F3-25; lot 6ب), inside the administrator's act:
 * in the files of the court given (every court when null) where he no longer stands, each envelope given to him and not
 * accepted is released, and his current designation ended, so that the file waits for a bailiff and the plaintiff
 * designates another; whoever designated him is told. An envelope he accepted stays his (Envelope_agent_guard; open
 * question 98): the rapporteur and whoever designated him are told, and the rapporteur may order another channel.
 */
export async function releaseUnavailableBailiff(
  tx: Tx,
  input: { readonly userId: string; readonly courtId: string | null; readonly reason: 'ACCOUNT_DISABLED' | 'ROLE_REVOKED'; readonly actor: EventActor; readonly now: Date },
): Promise<void> {
  const { userId, reason, actor, now } = input;
  const legalBasis = lawArticles(87);
  const stands = new Map<string, boolean>();
  const told = new Set<string>();
  // Every page of his envelopes, to the end (lot 7, F3-30): none left given to him unseen.
  let after: string | null = null;
  for (;;) {
    const envelopes: ReleasableEnvelope[] = await tx.envelope.findMany({
      where: {
        agentUserId: userId,
        status: { in: ['DISPATCHED', 'IN_PROGRESS'] },
        ...(input.courtId ? { caseFile: { courtId: input.courtId } } : {}),
        ...(after ? { id: { gt: after } } : {}),
      },
      select: { id: true, caseFileId: true, acceptedAt: true, designationId: true, caseFile: { select: { courtId: true, rapporteurUserId: true } }, designation: { select: { designatedByUserId: true } } },
      orderBy: { id: 'asc' },
      take: RELEASE_PAGE,
    });
    if (envelopes.length === 0) break;
    after = envelopes.at(-1)?.id ?? null;
    for (const envelope of envelopes) {
      const court = envelope.caseFile.courtId;
      if (!stands.has(court)) stands.set(court, await standingBailiff(tx, court, userId));
      if (stands.get(court)) continue;
      // Whoever designated him while he still stands for the plaintiff, otherwise the plaintiff's counsel now, as the
      // notification target DESIGNATOR reads it (lot 7, F3-31).
      const designators = await designatorsNow(tx, envelope.caseFileId, envelope.designation?.designatedByUserId ?? null);
      // Released only if still not accepted, read with the write itself: an acceptance at the same instant keeps the
      // envelope his, and the act goes on (lot 7, F3-29).
      const released =
        envelope.acceptedAt === null &&
        (await tx.envelope.updateMany({ where: { id: envelope.id, agentUserId: userId, acceptedAt: null }, data: { agentUserId: null, designationId: null } })).count === 1;
      if (released) {
        await appendEvent(tx, { action: 'envelope.released', details: { caseFileId: envelope.caseFileId, envelopeId: envelope.id, designationId: envelope.designationId, reason }, caseFileId: envelope.caseFileId, actor, legalBasis });
        await endCurrent(tx, envelope.caseFileId, 'UNAVAILABLE', now, actor, legalBasis, userId);
        for (const who of designators) await tellOnce(tx, told, who, envelope.caseFileId, 'notifications.bailiff.released');
      } else {
        for (const who of [envelope.caseFile.rapporteurUserId, ...designators]) {
          if (who) await tellOnce(tx, told, who, envelope.caseFileId, 'notifications.bailiff.unavailable');
        }
      }
    }
  }
}

const RELEASE_PAGE = 500;

interface ReleasableEnvelope {
  readonly id: string;
  readonly caseFileId: string;
  readonly acceptedAt: Date | null;
  readonly designationId: string | null;
  readonly caseFile: { readonly courtId: string; readonly rapporteurUserId: string | null };
  readonly designation: { readonly designatedByUserId: string | null } | null;
}

/** Who designated the bailiff, while he still stands for the plaintiff; otherwise the plaintiff's counsel now (F3-31). */
async function designatorsNow(tx: Tx, caseFileId: string, designator: string | null): Promise<string[]> {
  if (!designator) return [];
  const plaintiffs = await tx.caseParty.findMany({
    where: { caseFileId, side: 'PLAINTIFF' },
    select: { litigantUserId: true, representations: { where: { endedAt: null }, select: { lawyerUserId: true } } },
  });
  const counsel = plaintiffs.flatMap((p) => p.representations.map((r) => r.lawyerUserId));
  const side = new Set([...counsel, ...plaintiffs.flatMap((p) => (p.litigantUserId ? [p.litigantUserId] : []))]);
  return side.has(designator) ? [designator] : [...new Set(counsel)];
}

/** One notice per person, file and kind, to an enabled account, pointing at the file. */
async function tellOnce(tx: Tx, told: Set<string>, userId: string, caseFileId: string, templateKey: string): Promise<void> {
  const key = `${userId}:${caseFileId}:${templateKey}`;
  if (told.has(key)) return;
  told.add(key);
  const enabled = await tx.user.findFirst({ where: { id: userId, disabledAt: null }, select: { id: true } });
  if (!enabled) return;
  await createNotification(tx, {
    userId,
    kind: 'INFORMATION',
    templateKey,
    params: { number: await fileNumber(tx, caseFileId) },
    targetPath: `/cases/${caseFileId}`,
    caseFileId,
  });
}
