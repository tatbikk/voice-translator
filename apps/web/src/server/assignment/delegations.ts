import 'server-only';
import { addDays, DEPUTY_ROLES, formatMoroccoDate, moroccoDay, SECURITY_POLICY, startOfMoroccoDay, type Resource, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import type { ErrorCode } from '../http/responses';
import { createNotification } from '../notifications/service';
import { checkSigningSecret } from '../signature/service';

// The president's delegation to a judge of his court to assign the rapporteur
// (decision 87; memo rows 33 and 34). The president grants it and ends it, in
// his own court, signed with his signing secret checked before the transaction;
// the deputy is a judge of that court other than the president himself. A
// delegation counts only while in force at the platform's time, and the file's
// snapshot and the lists' query read it with the same predicate (inForce).

type Tx = Prisma.TransactionClient;
type Db = Tx | ReturnType<typeof getDb>;

/**
 * A delegation in force at the given time: begun, not past, not ended before.
 * The one predicate of the snapshot (cases/snapshot.ts) and of the query (cases/scope.ts).
 */
export const inForce = (now: Date): Prisma.CourtDelegationWhereInput => ({
  startsAt: { lte: now },
  endsAt: { gt: now },
  OR: [{ endedAt: null }, { endedAt: { gt: now } }],
});

/** The judges in force as the president's deputies in the court at the given time. */
export async function deputiesOf(courtId: string, now: Date, db: Db = getDb()): Promise<string[]> {
  const rows = await db.courtDelegation.findMany({ where: { courtId, ...inForce(now) }, select: { deputyUserId: true }, orderBy: { createdAt: 'asc' } });
  return [...new Set(rows.map((r) => r.deputyUserId))];
}

/** The court the subject acts in, his role's, with its deputies in force at the platform's time; none without a court. */
export async function subjectCourt(subject: UserSubject | null | undefined, now: Date = clock.now()): Promise<Resource | null> {
  if (!subject?.courtId) return null;
  return { kind: 'court', courtId: subject.courtId, presidentDeputyUserIds: await deputiesOf(subject.courtId, now) };
}

export async function delegationResource(delegationId: string): Promise<Resource | null> {
  const row = await getDb().courtDelegation.findUnique({ where: { id: delegationId }, select: { courtId: true, endedAt: true, endsAt: true } });
  if (!row) return null;
  const now = clock.now();
  // A delegation past its end is ended as well: there is nothing left to end.
  return { kind: 'court-delegation', courtId: row.courtId, ended: row.endedAt !== null || row.endsAt.getTime() <= now.getTime() };
}

export type DelegationOutcome<T> = ({ ok: true } & T) | { ok: false; status: number; code: ErrorCode };

const refuse = (status: number, code: ErrorCode): { ok: false; status: number; code: ErrorCode } => ({ ok: false, status, code });

/** The secret of the president, checked before the transaction (as the filing does, art. 76). */
async function secretRefusal(userId: string, secret: string | null): Promise<{ ok: false; status: number; code: ErrorCode } | null> {
  if (!secret) return refuse(422, 'SIGNING_SECRET_INVALID');
  const checked = await checkSigningSecret(userId, secret);
  if (checked === 'LOCKED') return refuse(423, 'SIGNING_LOCKED');
  if (checked === 'NO_SECRET') return refuse(409, 'NO_SIGNING_SECRET');
  if (checked === 'INVALID_SECRET') return refuse(422, 'SIGNING_SECRET_INVALID');
  return null;
}

/** A judge of the court, by a standing role that may hold the delegation, other than the president. */
async function eligibleDeputy(db: Db, courtId: string, deputyUserId: string, presidentUserId: string): Promise<boolean> {
  if (deputyUserId === presidentUserId) return false;
  const role = await db.roleAssignment.findFirst({
    where: { userId: deputyUserId, courtId, role: { in: [...DEPUTY_ROLES] }, revokedAt: null, user: { disabledAt: null } },
    select: { id: true },
  });
  return role !== null;
}

export interface GrantInput {
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly deputyUserId: string;
  /** days in Morocco, YYYY-MM-DD: the delegation runs from the start of the first to the end of the last */
  readonly startsOn: string;
  readonly endsOn: string;
  readonly secret: string | null;
}

export async function grantDelegation(input: GrantInput): Promise<DelegationOutcome<{ delegationId: string }>> {
  const { subject, actor } = input;
  const courtId = subject.courtId;
  if (!courtId) return refuse(404, 'NOT_FOUND');
  const now = clock.now();
  const today = moroccoDay(now);
  if (input.startsOn < today || input.endsOn < input.startsOn) return refuse(422, 'DELEGATION_PERIOD_INVALID');
  // The days it runs, the first and the last counted: at most a year (review C-1).
  const days = Math.round((startOfMoroccoDay(addDays(input.endsOn, 1)).getTime() - startOfMoroccoDay(input.startsOn).getTime()) / 86_400_000);
  if (days > SECURITY_POLICY.delegation.maxDays) return refuse(422, 'DELEGATION_PERIOD_INVALID');
  if (!(await eligibleDeputy(getDb(), courtId, input.deputyUserId, subject.userId))) return refuse(422, 'DEPUTY_NOT_ELIGIBLE');
  const secret = await secretRefusal(subject.userId, input.secret);
  if (secret) return secret;

  const startsAt = startOfMoroccoDay(input.startsOn);
  const endsAt = startOfMoroccoDay(addDays(input.endsOn, 1));
  const legalBasis = basisOf('court.delegation.grant', now, { kind: 'court', courtId, presidentDeputyUserIds: [] });
  return eventTransaction(async (tx) => {
    // Read again inside the transaction: the judge's role may have been revoked meanwhile.
    if (!(await eligibleDeputy(tx, courtId, input.deputyUserId, subject.userId))) return refuse(422, 'DEPUTY_NOT_ELIGIBLE');
    const row = await tx.courtDelegation.create({
      data: {
        courtId,
        grantedByUserId: subject.userId,
        grantedByRoleAssignmentId: subject.roleAssignmentId,
        deputyUserId: input.deputyUserId,
        startsAt,
        endsAt,
        createdAt: now,
      },
      select: { id: true },
    });
    await appendEvent(tx, {
      action: 'court.delegation.granted',
      details: { delegationId: row.id, courtId, deputyUserId: input.deputyUserId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      actor,
      legalBasis,
    });
    await createNotification(tx, {
      userId: input.deputyUserId,
      kind: 'INFORMATION',
      templateKey: 'notifications.court.delegation.granted',
      // The days in the calendar's words, as the other notices write them (review L5).
      params: { startsOn: formatMoroccoDate(startsAt), endsOn: formatMoroccoDate(new Date(endsAt.getTime() - 1)) },
    });
    return { ok: true as const, delegationId: row.id };
  });
}

export interface EndInput {
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly delegationId: string;
  readonly secret: string | null;
}

export async function endDelegation(input: EndInput): Promise<DelegationOutcome<{ readonly ended: true }>> {
  const { subject, actor, delegationId } = input;
  const secret = await secretRefusal(subject.userId, input.secret);
  if (secret) return secret;
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const locked = await tx.$queryRaw<{ courtId: string; deputyUserId: string; endsAt: Date; endedAt: Date | null }[]>`
      SELECT "courtId", "deputyUserId", "endsAt", "endedAt" FROM "CourtDelegation" WHERE id = ${delegationId}::uuid FOR UPDATE`;
    const row = locked[0];
    // Of the president's court: the core decided on it, and a delegation never changes court.
    if (row?.courtId !== subject.courtId) return refuse(404, 'NOT_FOUND');
    if (row.endedAt !== null || row.endsAt.getTime() <= now.getTime()) return refuse(409, 'DELEGATION_ENDED');
    await tx.courtDelegation.update({ where: { id: delegationId }, data: { endedAt: now, endedByUserId: subject.userId } });
    await appendEvent(tx, {
      action: 'court.delegation.ended',
      details: { delegationId, courtId: row.courtId, deputyUserId: row.deputyUserId },
      actor,
      legalBasis: basisOf('court.delegation.end', now, { kind: 'court-delegation', courtId: row.courtId, ended: false }),
    });
    await createNotification(tx, { userId: row.deputyUserId, kind: 'INFORMATION', templateKey: 'notifications.court.delegation.ended' });
    return { ok: true as const, ended: true as const };
  });
}
