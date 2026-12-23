import 'server-only';
import {
  hasServiceAccount,
  holdsRapporteurRole,
  servedInAccount,
  type BarStanding,
  type LIFECYCLE_REASONS,
  type LifecycleAct,
  type Resource,
  type RoleCode,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { revokeSession, type RevokeCause } from '../auth/sessions';
import { sha256Hex } from '../auth/tokens';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { releaseUnavailableBailiff } from '../envelopes/designation';
import { createNotification } from '../notifications/service';
import { endDelegations } from '../office/service';
import { roleInUse, USABLE_ROLE, withServiceableAccounts } from './usable';

// The account's lifecycle (Phase 3, شطر 5ب; decisions 130 and 131): «تعطيل الحساب», «إعادة تفعيل الحساب», «سحب الصفة»
// and «تغيير وضعية المحامي». The administrator's decision, authorized by the core on the resource read here,
// after re-authentication (the endpoint), with a reason of the core's closed list and the reference of the
// documented request, logged as its hash. Each act writes once: its update is conditioned on the state it
// changes, so that two acts at once write one, and the second answers NO_CHANGE.
//
// Effects, in the act's transaction: the sessions that may no longer be used end (auth.session.revoked, with the
// cause); a disabled account's pending activation links are voided. Nothing is erased and no file moves: the
// court's president is told how many files of his court wait for a new rapporteur, and the rapporteur of each
// file where a lawyer is no longer served in his account is told so (decision 131). The administrator sees no
// file, and the events name none.

type Tx = Prisma.TransactionClient;

export interface Administrator {
  readonly actor: EventActor;
  readonly clientIdHash: string;
}

export interface LifecycleInput<A extends LifecycleAct> {
  readonly reason: (typeof LIFECYCLE_REASONS)[A][number];
  readonly requestReference: string;
}

export type LifecycleRefusal = 'NO_CHANGE' | 'LAST_ADMINISTRATOR';
export type LifecycleOutcome = { readonly ok: true; readonly sessionsEnded: number } | { readonly ok: false; readonly refusal: LifecycleRefusal };

const NO_CHANGE = { ok: false, refusal: 'NO_CHANGE' } as const;

/** Rolls back an act that would leave the platform without a usable administrator (review of شطر 5ب, F3-R-06). */
class LastAdministrator extends Error {}

/**
 * Throws when no usable administrator would remain, counted under a lock on the administrators' role assignments.
 * The acting administrator's own session, account and role were read again under a lock at the transaction's start
 * (request-session.ts), so two administrators acting on each other at once never both succeed.
 */
async function keepAnAdministrator(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE role = 'SYSTEM_ADMIN' FOR SHARE`;
  if ((await tx.roleAssignment.count({ where: { role: 'SYSTEM_ADMIN', ...USABLE_ROLE } })) === 0) throw new LastAdministrator();
}

async function act(fn: () => Promise<LifecycleOutcome>): Promise<LifecycleOutcome> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof LastAdministrator) return { ok: false, refusal: 'LAST_ADMINISTRATOR' };
    throw error;
  }
}

/** The authorization resource of a role assignment; null for an unknown one. */
export async function roleAssignmentResource(roleAssignmentId: string): Promise<Resource | null> {
  const row = await getDb().roleAssignment.findUnique({
    where: { id: roleAssignmentId },
    select: { id: true, userId: true, role: true, revokedAt: true, barStanding: true, user: { select: { isDemo: true, lifecycleDemo: true } } },
  });
  if (!row) return null;
  return {
    kind: 'role-assignment',
    roleAssignmentId: row.id,
    userId: row.userId,
    role: row.role,
    revoked: row.revokedAt !== null,
    barStanding: row.barStanding,
    isDemo: row.user.isDemo,
    lifecycleDemo: row.user.lifecycleDemo,
  };
}

/** Ends the live sessions given, each logged with its cause; returns how many it ended. */
async function endSessions(tx: Tx, where: Prisma.SessionWhereInput, cause: RevokeCause): Promise<number> {
  const live = await tx.session.findMany({ where: { ...where, revokedAt: null }, select: { id: true } });
  let ended = 0;
  for (const session of live) if (await revokeSession(tx, session.id, cause)) ended += 1;
  return ended;
}

// ---------------------------------------------------------------------------
// The files the act leaves waiting.

/**
 * Tells the president of each court how many of its running files have a rapporteur who no longer holds a
 * rapporteur's role there, after the act (art. 628: «تغيير القاضي أو المستشار المقرر»).
 */
async function tellPresidents(tx: Tx, userId: string): Promise<void> {
  const remaining = await tx.roleAssignment.findMany({ where: { userId, ...USABLE_ROLE }, select: { role: true, courtId: true } });
  const stillRapporteurIn = new Set(remaining.filter((r) => holdsRapporteurRole(r.role) && r.courtId !== null).map((r) => r.courtId));
  const files = await tx.caseFile.groupBy({
    by: ['courtId'],
    where: { rapporteurUserId: userId, status: { not: 'CLOSED' } },
    _count: { _all: true },
  });
  for (const group of files) {
    if (stillRapporteurIn.has(group.courtId)) continue;
    const presidents = await tx.roleAssignment.findMany({ where: { role: 'COURT_PRESIDENT', courtId: group.courtId, ...USABLE_ROLE }, select: { userId: true } });
    for (const userIdOfPresident of new Set(presidents.map((p) => p.userId))) {
      await createNotification(tx, {
        userId: userIdOfPresident,
        kind: 'INFORMATION',
        templateKey: 'notifications.rapporteurUnavailable',
        params: { files: group._count._all },
        targetPath: '/court/files',
      });
    }
  }
}

/**
 * Tells the rapporteur of each running file where the lawyer represents a party that the party is left without an
 * account to be served in: not when another counsel, its own account or its institution still serves it, and once
 * per party (review of شطر 5ب, F3-R-09).
 */
async function tellRapporteurs(tx: Tx, userId: string): Promise<void> {
  const assignments = await tx.roleAssignment.findMany({ where: { userId }, select: { role: true, revokedAt: true, barStanding: true, user: { select: { disabledAt: true } } } });
  if (servedInAccount('COUNSEL', assignments.map((a) => roleInUse(a, a.user)))) return;
  const parties = await tx.caseParty.findMany({
    where: { representations: { some: { lawyerUserId: userId, endedAt: null } }, caseFile: { status: { not: 'CLOSED' }, rapporteurUserId: { not: null } } },
    select: {
      id: true,
      litigantUserId: true,
      eServiceAcceptedAt: true,
      organizationId: true,
      publicEntityKind: true,
      representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
      caseFile: { select: { id: true, number: true, code: true, year: true, rapporteurUserId: true } },
    },
    take: 500,
  });
  for (const party of parties) {
    const file = party.caseFile;
    if (!file.rapporteurUserId) continue;
    const served = await withServiceableAccounts(tx, {
      counselUserIds: party.representations.map((r) => r.lawyerUserId),
      litigantUserId: party.litigantUserId,
      eServiceAccepted: party.eServiceAcceptedAt !== null,
      organizationId: party.organizationId,
      publicEntityKind: party.publicEntityKind,
    });
    if (hasServiceAccount(served)) continue;
    const told = await tx.notification.count({
      where: { userId: file.rapporteurUserId, caseFileId: file.id, templateKey: 'notifications.counselUnavailable', params: { path: ['partyId'], equals: party.id } },
    });
    if (told > 0) continue;
    await createNotification(tx, {
      userId: file.rapporteurUserId,
      kind: 'INFORMATION',
      templateKey: 'notifications.counselUnavailable',
      params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, partyId: party.id },
      targetPath: `/cases/${file.id}`,
      caseFileId: file.id,
    });
  }
}

// ---------------------------------------------------------------------------
// The four acts.

/** «تعطيل الحساب». */
export async function disableAccount(userId: string, input: LifecycleInput<'disable'>, admin: Administrator): Promise<LifecycleOutcome> {
  return act(() => eventTransaction(async (tx) => {
    const now = clock.now();
    const changed = await tx.user.updateMany({ where: { id: userId, disabledAt: null }, data: { disabledAt: now, disabledReason: input.reason } });
    if (changed.count !== 1) return NO_CHANGE;
    await keepAnAdministrator(tx);
    const sessionsEnded = await endSessions(tx, { userId }, 'USER_DISABLED');
    await tx.activationToken.updateMany({ where: { userId, usedAt: null, voidedAt: null }, data: { voidedAt: now } });
    await appendEvent(tx, {
      action: 'admin.account.disabled',
      details: { userId, reason: input.reason, requestReferenceHash: sha256Hex(input.requestReference.trim()), sessionsEnded },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    await tellPresidents(tx, userId);
    await tellRapporteurs(tx, userId);
    // The delegations of a lawyer or of an assistant end with the account (lot 4ي): enabled again, he is delegated again.
    await endDelegations(tx, { OR: [{ lawyerUserId: userId }, { assistantUserId: userId }] }, 'CAPACITY_LOST', admin.actor, now);
    // A bailiff loses the envelopes he has not accepted (F3-25; lot 6ب).
    await releaseUnavailableBailiff(tx, { userId, courtId: null, reason: 'ACCOUNT_DISABLED', actor: admin.actor, now });
    return { ok: true, sessionsEnded };
  }));
}

/** «إعادة تفعيل الحساب»: the capacities withdrawn stay withdrawn (open question 93). */
export async function enableAccount(userId: string, input: LifecycleInput<'enable'>, admin: Administrator): Promise<LifecycleOutcome> {
  return eventTransaction(async (tx) => {
    const changed = await tx.user.updateMany({ where: { id: userId, disabledAt: { not: null } }, data: { disabledAt: null, disabledReason: null } });
    if (changed.count !== 1) return NO_CHANGE;
    await appendEvent(tx, {
      action: 'admin.account.enabled',
      details: { userId, reason: input.reason, requestReferenceHash: sha256Hex(input.requestReference.trim()) },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    return { ok: true, sessionsEnded: 0 };
  });
}

/** «سحب الصفة». */
export async function revokeRole(roleAssignmentId: string, input: LifecycleInput<'revoke'>, admin: Administrator): Promise<LifecycleOutcome> {
  return act(() => eventTransaction(async (tx) => {
    const row = await tx.roleAssignment.findUniqueOrThrow({ where: { id: roleAssignmentId }, select: { userId: true, role: true, courtId: true } });
    const changed = await tx.roleAssignment.updateMany({ where: { id: roleAssignmentId, revokedAt: null }, data: { revokedAt: clock.now(), revokedReason: input.reason } });
    if (changed.count !== 1) return NO_CHANGE;
    await keepAnAdministrator(tx);
    const sessionsEnded = await endSessions(tx, { roleAssignmentId }, 'ROLE_REVOKED');
    await appendEvent(tx, {
      action: 'admin.role.revoked',
      details: { userId: row.userId, roleAssignmentId, role: row.role, reason: input.reason, requestReferenceHash: sha256Hex(input.requestReference.trim()), sessionsEnded },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    await endDelegations(tx, { OR: [{ lawyerAssignmentId: roleAssignmentId }, { assistantAssignmentId: roleAssignmentId }] }, 'CAPACITY_LOST', admin.actor, clock.now());
    await tellPresidents(tx, row.userId);
    await tellRapporteurs(tx, row.userId);
    // A bailiff withdrawn from a court loses there the envelopes he has not accepted (F3-25; lot 6ب): whoever holds no
    // envelope as its bailiff has none to release, and one who still stands there keeps his.
    if (row.courtId) await releaseUnavailableBailiff(tx, { userId: row.userId, courtId: row.courtId, reason: 'ROLE_REVOKED', actor: admin.actor, now: clock.now() });
    return { ok: true, sessionsEnded };
  }));
}

/** «تغيير وضعية المحامي»: a lawyer who does not practise uses his role no more (open question 91). */
export async function setBarStanding(roleAssignmentId: string, to: BarStanding, input: LifecycleInput<'standing'>, admin: Administrator): Promise<LifecycleOutcome> {
  return eventTransaction(async (tx) => {
    const row = await tx.roleAssignment.findUniqueOrThrow({ where: { id: roleAssignmentId }, select: { userId: true, role: true, barStanding: true } });
    const from = row.barStanding;
    if (from === to) return NO_CHANGE;
    const changed = await tx.roleAssignment.updateMany({
      where: { id: roleAssignmentId, revokedAt: null, barStanding: from },
      data: { barStanding: to, barStandingSince: clock.now() },
    });
    if (changed.count !== 1) return NO_CHANGE;
    const sessionsEnded = to === 'PRACTISING' ? 0 : await endSessions(tx, { roleAssignmentId }, 'BAR_STANDING');
    await appendEvent(tx, {
      action: 'admin.lawyer.standing-changed',
      details: { userId: row.userId, roleAssignmentId, from, to, reason: input.reason, requestReferenceHash: sha256Hex(input.requestReference.trim()), sessionsEnded },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    // Suspended or struck off, he gives no assistant his files: practising again, he delegates anew (lot 4ي, R4J-8).
    if (to !== 'PRACTISING') await endDelegations(tx, { lawyerAssignmentId: roleAssignmentId }, 'CAPACITY_LOST', admin.actor, clock.now());
    if (from === 'PRACTISING') await tellRapporteurs(tx, row.userId);
    return { ok: true, sessionsEnded };
  });
}

// ---------------------------------------------------------------------------
// The account as the administrator's screen shows it: its capacities and their standing, and counts alone of
// what it holds in files (the administrator sees no file, study: «يرى الأعداد والأحداث التقنية»).

export interface AccountDetail {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly isDemo: boolean;
  readonly lifecycleDemo: boolean;
  readonly activated: boolean;
  readonly disabled: boolean;
  readonly disabledReason: string | null;
  readonly roles: readonly {
    readonly id: string;
    readonly role: RoleCode;
    readonly courtName: string | null;
    readonly courtDegree: 'FIRST_INSTANCE' | 'APPEAL' | null;
    readonly revoked: boolean;
    readonly revokedReason: string | null;
    readonly barStanding: BarStanding;
    readonly firmId: string | null;
    readonly firmName: string | null;
    readonly firmManager: boolean;
  }[];
  /** running files where the account is the rapporteur, and where it represents a party */
  readonly rapporteurFiles: number;
  readonly representedFiles: number;
}

export async function accountDetail(userId: string): Promise<AccountDetail | null> {
  const db = getDb();
  const user = await db.user.findUnique({
    where: { id: userId },
    include: { roles: { include: { court: { select: { name: true, degree: true } }, organization: { select: { name: true, kind: true } } }, orderBy: { createdAt: 'asc' } } },
  });
  if (!user) return null;
  const [rapporteurFiles, representedFiles] = await Promise.all([
    db.caseFile.count({ where: { rapporteurUserId: userId, status: { not: 'CLOSED' } } }),
    db.caseFile.count({ where: { status: { not: 'CLOSED' }, parties: { some: { representations: { some: { lawyerUserId: userId, endedAt: null } } } } } }),
  ]);
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    isDemo: user.isDemo,
    lifecycleDemo: user.lifecycleDemo,
    activated: user.passwordHash !== null,
    disabled: user.disabledAt !== null,
    disabledReason: user.disabledReason,
    roles: user.roles.map((r) => ({
      id: r.id,
      role: r.role,
      courtName: r.court?.name ?? null,
      courtDegree: r.court?.degree ?? null,
      revoked: r.revokedAt !== null,
      revokedReason: r.revokedReason,
      barStanding: r.barStanding,
      // The law firm of a lawyer and whether he manages it (lot 4ي).
      firmId: r.organization?.kind === 'LAW_FIRM' ? r.organizationId : null,
      firmName: r.organization?.kind === 'LAW_FIRM' ? r.organization.name : null,
      firmManager: r.firmManager,
    })),
    rapporteurFiles,
    representedFiles,
  };
}
