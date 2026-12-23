import 'server-only';
import { SECURITY_POLICY, type CourtDegree, type UserSubject } from '@mahkama/core';
import type { Prisma, RoleAssignment, Session, User } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { clock } from '../clock';
import { getDb } from '../db';
import { delegatingLawyersOf } from '../office/service';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { COOKIES, clearCookie, readCookie, serializeCookie } from '../http/cookies';
import { isBackgroundRefresh } from '../http/request-info';
import { USABLE_ROLE, usable } from '../accounts/usable';
import { randomToken, sha256Hex } from './tokens';

// Sessions (contract §5). The cookie holds an opaque random token; the database
// keeps only its SHA-256. Every request re-reads the session, the user and the
// selected role: a disabled user or a revoked role ends the session at once.

export type SessionState = 'PENDING_SECOND_FACTOR' | 'PENDING_ROLE' | 'ACTIVE';
type Tx = Prisma.TransactionClient;

export interface SessionContext {
  readonly session: Session;
  readonly user: User;
  readonly roleAssignment: RoleAssignment | null;
  readonly roleCount: number;
  /** degree of the court of the selected role (the first president is «الرئيس الأول») */
  readonly courtDegree: CourtDegree | null;
  /** present only for an ACTIVE session with a selected role */
  readonly subject: UserSubject | null;
  readonly actor: EventActor;
}

const TOUCH_EVERY_MS = 15_000;

export function sessionCookie(token: string): string {
  // Browser-session cookie: no Max-Age, it ends with the browser.
  return serializeCookie(COOKIES.session, token);
}

export function clearSessionCookie(): string {
  return clearCookie(COOKIES.session);
}

export async function createSession(
  tx: Tx,
  input: {
    userId: string;
    state: SessionState;
    roleAssignmentId?: string | null;
    origin?: 'LOGIN' | 'DEMO_SWITCH';
    previousLoginAt?: Date | null;
    clientIdHash: string;
  },
): Promise<{ token: string; session: Session }> {
  const now = clock.systemNow();
  const token = randomToken(32);
  const pending = input.state !== 'ACTIVE';
  const session = await tx.session.create({
    data: {
      tokenHash: sha256Hex(token),
      userId: input.userId,
      state: input.state,
      origin: input.origin ?? 'LOGIN',
      roleAssignmentId: input.roleAssignmentId ?? null,
      createdAt: now,
      lastSeenAt: now,
      absoluteExpiresAt: new Date(now.getTime() + SECURITY_POLICY.session.absoluteMs),
      pendingExpiresAt: pending ? new Date(now.getTime() + SECURITY_POLICY.secondFactor.pendingSessionMs) : null,
      previousLoginAt: input.previousLoginAt ?? null,
      clientIdHash: input.clientIdHash,
    },
  });
  return { token, session };
}

/** Gives the session a new token (fixation defence) and applies the changes. */
export async function rotateSession(
  tx: Tx,
  sessionId: string,
  changes: Prisma.SessionUpdateInput = {},
): Promise<{ token: string; session: Session }> {
  const token = randomToken(32);
  const now = clock.systemNow();
  const session = await tx.session.update({
    where: { id: sessionId },
    data: { ...changes, tokenHash: sha256Hex(token), lastSeenAt: now },
  });
  return { token, session };
}

export type RevokeCause =
  | 'USER_DISABLED'
  | 'ROLE_REVOKED'
  | 'NEW_LOGIN'
  | 'DEMO_SWITCH'
  | 'REAUTH_LOCK'
  | 'SECOND_FACTOR_LOCK'
  | 'LOGOUT'
  | 'BAR_STANDING'
  | 'CONTACT_CHANGED';

/**
 * Ends a session and writes it to the event log in the same transaction, once:
 * a session already ended is left as it is. Logout and expiry are recorded by
 * their own, more specific events (auth.logout, auth.session.expired).
 */
export async function revokeSession(tx: Tx, sessionId: string, cause: RevokeCause | 'EXPIRED'): Promise<boolean> {
  const session = await tx.session.findUnique({ where: { id: sessionId }, include: { roleAssignment: true } });
  if (!session || session.revokedAt) return false;
  const updated = await tx.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: clock.systemNow(), revokeReason: cause },
  });
  if (updated.count !== 1) return false;
  if (cause !== 'LOGOUT' && cause !== 'EXPIRED') {
    await appendEvent(tx, { action: 'auth.session.revoked', details: { cause }, actor: actorOf(session, session.roleAssignment) });
  }
  return true;
}

function actorOf(session: Session, roleAssignment: RoleAssignment | null): EventActor {
  return {
    userId: session.userId,
    roleAssignmentId: roleAssignment?.id ?? null,
    role: roleAssignment?.role ?? null,
    viaDemoSwitch: session.origin === 'DEMO_SWITCH',
  };
}

export type SessionProblem = 'NONE' | 'EXPIRED' | 'REVOKED';

/**
 * Resolves the session of a request. Expired or invalidated sessions are closed
 * here and logged; the caller then treats the request as having no session.
 */
export async function resolveSession(req: Request): Promise<SessionContext | null> {
  const token = readCookie(req, COOKIES.session);
  if (!token || !/^[A-Za-z0-9_-]{20,128}$/.test(token)) return null;
  const db = getDb();
  const session = await db.session.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { user: true, roleAssignment: { include: { court: { select: { degree: true } } } } },
  });
  if (!session || session.revokedAt) return null;

  const now = clock.systemNow();
  const { user, roleAssignment } = session;
  const actor = actorOf(session, roleAssignment);
  const idleMs = getEnv().idleMinutes * 60_000;

  let expired: 'IDLE' | 'ABSOLUTE' | 'PENDING' | null = null;
  if (now.getTime() > session.absoluteExpiresAt.getTime()) expired = 'ABSOLUTE';
  else if (session.state !== 'ACTIVE' && session.pendingExpiresAt && now.getTime() > session.pendingExpiresAt.getTime())
    expired = 'PENDING';
  else if (now.getTime() - session.lastSeenAt.getTime() > idleMs) expired = 'IDLE';
  if (expired) {
    await db.$transaction((tx) => revokeSession(tx, session.id, 'EXPIRED'));
    await appendStandaloneEvent({ action: 'auth.session.expired', details: { kind: expired }, actor });
    return null;
  }

  let invalid: RevokeCause | null = null;
  if (user.disabledAt) invalid = 'USER_DISABLED';
  else if (roleAssignment?.revokedAt) invalid = 'ROLE_REVOKED';
  // A lawyer who no longer practises uses no role (شطر 5ب, decision 130; open question 91).
  else if (roleAssignment && !usable(roleAssignment, user)) invalid = 'BAR_STANDING';
  if (invalid) {
    // revokeSession writes auth.session.revoked with the cause.
    await eventTransaction((tx) => revokeSession(tx, session.id, invalid));
    return null;
  }

  const roleCount = await db.roleAssignment.count({ where: { userId: user.id, ...USABLE_ROLE } });

  if (!isBackgroundRefresh(req) && now.getTime() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
  }

  // Phase 4, lot 4ي: the lawyers an assistant stands for, read again for each request, so that a delegation ended opens nothing.
  const delegatingLawyerUserIds = session.state === 'ACTIVE' && roleAssignment ? await delegatingLawyersOf(roleAssignment, db) : [];
  const subject: UserSubject | null =
    session.state === 'ACTIVE' && roleAssignment
      ? {
          kind: 'user',
          userId: user.id,
          role: roleAssignment.role,
          roleAssignmentId: roleAssignment.id,
          courtId: roleAssignment.courtId,
          panelId: roleAssignment.panelId,
          organizationId: roleAssignment.organizationId,
          // Phase 3, lot 7: the unit and the deputy for service of an organisation's staff (core institution.ts).
          organizationUnitId: roleAssignment.organizationUnitId,
          serviceDeputy: roleAssignment.serviceDeputy,
          delegatingLawyerUserIds,
          firmManager: roleAssignment.firmManager,
          isDemoAccount: user.isDemo,
          roleCount,
          verificationStatus: roleAssignment.verificationStatus,
        }
      : null;

  return { session, user, roleAssignment, roleCount, courtDegree: roleAssignment?.court?.degree ?? null, subject, actor };
}

/** Re-authentication within the last minutes (sensitive actions). */
export function recentlyReauthenticated(session: Session, minutes: number): boolean {
  if (!session.reauthAt) return false;
  return clock.systemNow().getTime() - session.reauthAt.getTime() <= minutes * 60_000;
}
