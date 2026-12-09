import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { BarStanding, RoleCode } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { usable } from '../accounts/usable';

// The session of the request a transaction runs for (review of شطر 5ب, F3-R-05 and F3-R-06; decision 132).
//
// The endpoint resolves the session once, at its start, and the act's transaction runs later with the subject it
// built then. An administrator may disable the account, withdraw the capacity or record the lawyer no longer
// practising in between: the act would still write. So the endpoint runs its handler with its session here, and
// every transaction of the event log (eventTransaction) first reads that session again, after the log's lock and
// under a shared row lock on the session, its account and its role assignment: a session ended, an account
// disabled or a role no longer usable refuses the transaction, which writes nothing. The lifecycle acts update
// those very rows, so they wait for an act that read them first, and an act waits for them.

export interface RequestSession {
  readonly sessionId: string;
}

const store = new AsyncLocalStorage<RequestSession>();
/** Enters the request's context (named so that it is never taken for an executor's run, act-effects.test.ts). */
const enter = store.run.bind(store);

/** Runs `fn` as the request of this session: its transactions check the session first. */
export function withRequestSession<T>(session: RequestSession, fn: () => Promise<T>): Promise<T> {
  return enter(session, fn);
}

/** The session of the request ended, or its account or role may no longer be used: nothing was written. */
export class SessionNoLongerUsableError extends Error {
  constructor() {
    super('the session of the request may no longer act');
    this.name = 'SessionNoLongerUsableError';
  }
}

/** Inside a transaction: refuses it when the request's session may no longer act. Free outside a request. */
export async function assertRequestSessionUsable(tx: Prisma.TransactionClient): Promise<void> {
  const current = store.getStore();
  if (!current) return;
  const rows = await tx.$queryRaw<{ disabledAt: Date | null; role: RoleCode; revokedAt: Date | null; barStanding: BarStanding }[]>`
    SELECT u."disabledAt", r.role::text AS role, r."revokedAt", r."barStanding"::text AS "barStanding"
      FROM "Session" s
      JOIN "User" u ON u.id = s."userId"
      JOIN "RoleAssignment" r ON r.id = s."roleAssignmentId"
     WHERE s.id = ${current.sessionId}::uuid AND s."revokedAt" IS NULL AND s.state = 'ACTIVE'
       FOR SHARE OF s, u, r`;
  const row = rows[0];
  if (!row || !usable(row, row)) throw new SessionNoLongerUsableError();
}
