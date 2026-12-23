import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isLawyerAssistantRole, LAW_FIRM_KINDS, lawArticles, SECURITY_POLICY, stripInvisible, type LawFirmKind, type Resource, type RoleCode, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { usable, USABLE_ROLE } from '../accounts/usable';
import { sha256Hex } from '../auth/tokens';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { uuidSchema } from '../http/schemas';
import { createNotification } from '../notifications/service';

// «حساب المكتب» (art. 625; conception, line 173; study, «واجهة المحامي»; Phase 4, lot 4ي; س28 and س120): a lawyer's office or a
// professional civil company, its lawyers, its assistants, and the delegations its lawyers give them. The core decides who
// may act (actions.ts, conditions.ts) and what a delegation opens (law-firm.ts); this module writes what was decided, each
// act with its event, and reads for each request which lawyers an assistant stands for now. It names no file.

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'assistantDelegation'>;
const LEGAL_BASIS = lawArticles(625);

/** The delegations that open something now: running, between capacities that stand, both still in the firm they were given in. */
const runningWhere = (assistantAssignmentId: string, organizationId: string): Prisma.AssistantDelegationWhereInput => ({
  assistantAssignmentId,
  organizationId,
  endedAt: null,
  lawyerAssignment: { is: { AND: [USABLE_ROLE, { role: 'LAWYER', organizationId }] } },
});

/** The lawyers an assistant stands for now, read again for each request; none for any other role. */
export async function delegatingLawyersOf(assignment: { readonly id: string; readonly role: RoleCode; readonly organizationId: string | null }, db: Db = getDb()): Promise<string[]> {
  if (!isLawyerAssistantRole(assignment.role) || !assignment.organizationId) return [];
  const rows = await db.assistantDelegation.findMany({ where: runningWhere(assignment.id, assignment.organizationId), orderBy: [{ grantedAt: 'asc' }, { id: 'asc' }], select: { lawyerUserId: true } });
  return [...new Set(rows.map((r) => r.lawyerUserId))];
}

/** The lawyer an assistant prepares a draft for, by the role assignment that will own it; null when he is not delegated by him now. */
export async function delegatingAssignment(db: Db, subject: UserSubject, lawyerUserId: string): Promise<string | null> {
  if (!isLawyerAssistantRole(subject.role) || !subject.organizationId) return null;
  const row = await db.assistantDelegation.findFirst({ where: { ...runningWhere(subject.roleAssignmentId, subject.organizationId), lawyerUserId }, select: { lawyerAssignmentId: true } });
  return row?.lawyerAssignmentId ?? null;
}

/**
 * Whether the actor still writes this draft, asked inside the transaction that writes (R4J-3): the lawyer or clerk it belongs
 * to, or the assistant who prepares it, while the delegation he prepares it under runs.
 */
export async function stillWrites(tx: Tx, draft: { readonly ownerUserId: string; readonly preparedByUserId: string | null }, actor: EventActor): Promise<boolean> {
  if (actor.userId === draft.ownerUserId) return true;
  if (draft.preparedByUserId !== actor.userId || !actor.roleAssignmentId) return false;
  const assistant = await tx.roleAssignment.findFirst({ where: { AND: [USABLE_ROLE, { id: actor.roleAssignmentId, userId: actor.userId }] }, select: { id: true, role: true, organizationId: true } });
  return assistant !== null && (await delegatingLawyersOf(assistant, tx)).includes(draft.ownerUserId);
}

// ---------------------------------------------------------------------------
// The resources the core decides on

export async function officeAssistant(roleAssignmentId: unknown): Promise<Resource | null> {
  const id = uuidSchema.safeParse(roleAssignmentId);
  if (!id.success) return null;
  const row = await getDb().roleAssignment.findUnique({ where: { id: id.data }, include: { user: { select: { disabledAt: true } } } });
  return row ? { kind: 'office-assistant', organizationId: row.organizationId, role: row.role, usable: usable(row, row.user) } : null;
}

export async function officeDelegation(delegationId: string): Promise<Resource | null> {
  const row = await getDb().assistantDelegation.findUnique({ where: { id: delegationId }, select: { organizationId: true, lawyerUserId: true, endedAt: true } });
  return row ? { kind: 'office-delegation', organizationId: row.organizationId, lawyerUserId: row.lawyerUserId, ended: row.endedAt !== null } : null;
}

// ---------------------------------------------------------------------------
// The acts

export const DelegateBody = z.strictObject({ assistantAssignmentId: uuidSchema });

export type DelegateOutcome = { readonly ok: true; readonly delegationId: string } | { readonly ok: false; readonly refusal: 'NOT_FOUND' | 'NO_CHANGE' };

/** «تفويض مساعد»: opens the lawyer's files to an assistant of his firm, once. */
export async function delegateAssistant(subject: UserSubject, assistantAssignmentId: string, actor: EventActor, clientIdHash: string): Promise<DelegateOutcome> {
  return eventTransaction(async (tx): Promise<DelegateOutcome> => {
    // Both capacities, read again under a lock: the core decided on them as they were read before.
    await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE id IN (${subject.roleAssignmentId}::uuid, ${assistantAssignmentId}::uuid) ORDER BY id FOR UPDATE`;
    const lawyer = await tx.roleAssignment.findFirst({ where: { AND: [USABLE_ROLE, { id: subject.roleAssignmentId }] }, select: { organizationId: true } });
    const assistant = await tx.roleAssignment.findFirst({ where: { AND: [USABLE_ROLE, { id: assistantAssignmentId }] }, select: { userId: true, role: true, organizationId: true } });
    const organizationId = lawyer?.organizationId ?? null;
    if (!organizationId || !assistant || !isLawyerAssistantRole(assistant.role) || assistant.organizationId !== organizationId) return { ok: false, refusal: 'NOT_FOUND' };
    if ((await tx.assistantDelegation.count({ where: { lawyerAssignmentId: subject.roleAssignmentId, assistantAssignmentId, endedAt: null } })) > 0) return { ok: false, refusal: 'NO_CHANGE' };
    const delegationId = randomUUID();
    await tx.assistantDelegation.create({
      data: { id: delegationId, organizationId, lawyerAssignmentId: subject.roleAssignmentId, lawyerUserId: subject.userId, assistantAssignmentId, assistantUserId: assistant.userId, grantedAt: clock.now() },
    });
    await appendEvent(tx, { action: 'office.assistant.delegated', details: { organizationId, delegationId, assistantUserId: assistant.userId }, actor, clientIdHash, legalBasis: LEGAL_BASIS });
    await createNotification(tx, { userId: assistant.userId, kind: 'INFORMATION', templateKey: 'notifications.office.delegated', params: {}, targetPath: '/office' });
    return { ok: true, delegationId };
  });
}

type EndReason = 'LAWYER' | 'FIRM_MANAGER' | 'CAPACITY_LOST' | 'FIRM_CHANGED';

/** Ends the running delegations given, each with its event; whoever loses one and did not end it himself is told. */
export async function endDelegations(tx: Tx, where: Prisma.AssistantDelegationWhereInput, reason: EndReason, actor: EventActor, now: Date): Promise<number> {
  const running = await tx.assistantDelegation.findMany({ where: { AND: [where, { endedAt: null }] }, orderBy: { id: 'asc' }, select: { id: true, organizationId: true, lawyerUserId: true, assistantUserId: true } });
  for (const row of running) {
    await tx.assistantDelegation.update({ where: { id: row.id }, data: { endedAt: now, endedByUserId: actor.userId, endReason: reason } });
    await appendEvent(tx, {
      action: 'office.delegation.ended',
      details: { organizationId: row.organizationId, delegationId: row.id, lawyerUserId: row.lawyerUserId, assistantUserId: row.assistantUserId, reason },
      actor,
      legalBasis: LEGAL_BASIS,
    });
    for (const userId of [row.lawyerUserId, row.assistantUserId]) {
      if (userId !== actor.userId) await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.office.delegation-ended', params: {}, targetPath: '/office' });
    }
  }
  return running.length;
}

/** «إنهاء التفويض»: by the lawyer who gave it, or the manager of the firm. */
export async function endDelegation(subject: UserSubject, delegationId: string, actor: EventActor): Promise<{ ok: true } | { ok: false; refusal: 'NO_CHANGE' }> {
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "AssistantDelegation" WHERE id = ${delegationId}::uuid FOR UPDATE`;
    const row = await tx.assistantDelegation.findUniqueOrThrow({ where: { id: delegationId }, select: { lawyerUserId: true } });
    const ended = await endDelegations(tx, { id: delegationId }, row.lawyerUserId === subject.userId ? 'LAWYER' : 'FIRM_MANAGER', actor, clock.now());
    return ended === 1 ? { ok: true } : { ok: false, refusal: 'NO_CHANGE' };
  });
}

// ---------------------------------------------------------------------------
// «إلحاق المحامي بمكتب أو شركة», by the system administrator (س120)

const requestReference = z.string().trim().min(SECURITY_POLICY.fields.requestReferenceMin).max(SECURITY_POLICY.fields.requestReferenceMax);
export const FirmBody = z
  .strictObject({
    /** an existing firm, a new one, or none */
    firm: z.union([
      z.strictObject({ organizationId: uuidSchema }),
      z.strictObject({ name: z.string().transform(stripInvisible).pipe(z.string().trim().min(2).max(200)), kind: z.enum(LAW_FIRM_KINDS) }),
      z.null(),
    ]),
    manager: z.boolean(),
    requestReference,
  })
  .refine((v) => v.firm !== null || !v.manager);
export type FirmInput = z.infer<typeof FirmBody>;

export async function setLawyerFirm(
  roleAssignmentId: string,
  input: FirmInput,
  admin: { readonly actor: EventActor; readonly clientIdHash: string },
): Promise<{ ok: true; organizationId: string | null } | { ok: false; refusal: 'INVALID_INPUT' | 'NO_CHANGE' }> {
  return eventTransaction(async (tx) => {
    const now = clock.now();
    await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE id = ${roleAssignmentId}::uuid FOR UPDATE`;
    const row = await tx.roleAssignment.findUniqueOrThrow({ where: { id: roleAssignmentId }, select: { userId: true, organizationId: true, firmManager: true, revokedAt: true, user: { select: { isDemo: true } } } });
    if (row.revokedAt) return { ok: false, refusal: 'NO_CHANGE' };
    let organizationId: string | null = null;
    if (input.firm && 'organizationId' in input.firm) {
      const firm = await tx.organization.findFirst({ where: { id: input.firm.organizationId, kind: 'LAW_FIRM' }, select: { id: true, isDemo: true } });
      // A firm of the demo keeps the managers it was seeded with, and takes no lawyer from outside the demo (R4J-13).
      if (!firm || (firm.isDemo && ((input.manager && !(row.firmManager && row.organizationId === firm.id)) || !row.user.isDemo))) return { ok: false, refusal: 'INVALID_INPUT' };
      organizationId = firm.id;
    } else if (input.firm) {
      organizationId = (await tx.organization.create({ data: { kind: 'LAW_FIRM', firmKind: input.firm.kind, name: input.firm.name, createdAt: now }, select: { id: true } })).id;
    }
    if (organizationId === row.organizationId && input.manager === row.firmManager) return { ok: false, refusal: 'NO_CHANGE' };
    // The assistants of the firm he leaves read his files no more.
    if (organizationId !== row.organizationId) await endDelegations(tx, { lawyerAssignmentId: roleAssignmentId }, 'FIRM_CHANGED', admin.actor, now);
    await tx.roleAssignment.update({ where: { id: roleAssignmentId }, data: { organizationId, firmManager: input.manager } });
    await appendEvent(tx, {
      action: 'admin.lawyer.firm-set',
      details: { userId: row.userId, roleAssignmentId, organizationId, manager: input.manager, requestReferenceHash: sha256Hex(input.requestReference) },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
      legalBasis: LEGAL_BASIS,
    });
    await createNotification(tx, { userId: row.userId, kind: 'INFORMATION', templateKey: 'notifications.office.firm-set', params: {}, targetPath: '/office' });
    return { ok: true, organizationId };
  });
}

/** The law firms the administrator chooses from. */
export async function lawFirms(): Promise<{ id: string; name: string; kind: LawFirmKind }[]> {
  const rows = await getDb().organization.findMany({ where: { kind: 'LAW_FIRM' }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 500, select: { id: true, name: true, firmKind: true } });
  return rows.map((r) => ({ id: r.id, name: r.name, kind: r.firmKind ?? 'OFFICE' }));
}

// ---------------------------------------------------------------------------
// What the page shows

export interface OfficeView {
  readonly firm: { readonly name: string; readonly kind: LawFirmKind } | null;
  readonly manager: boolean;
  /** the lawyers of the firm; the number of running files each represents in, for the manager alone, never the files (س120) */
  readonly members: readonly { readonly name: string; readonly self: boolean; readonly manager: boolean; readonly practising: boolean; readonly files: number | null }[];
  /** for a lawyer, the assistants of the firm, and his own delegation of each; for the manager, every running one */
  readonly assistants: readonly {
    readonly roleAssignmentId: string;
    readonly name: string;
    readonly mine: { readonly delegationId: string; readonly grantedAt: Date } | null;
    readonly others: readonly { readonly delegationId: string; readonly lawyer: string }[];
  }[];
  /** for an assistant, the lawyers who delegated him now */
  readonly delegatedBy: readonly { readonly userId: string; readonly name: string }[];
}

const EMPTY: OfficeView = { firm: null, manager: false, members: [], assistants: [], delegatedBy: [] };

export async function officeView(subject: UserSubject): Promise<OfficeView> {
  const db = getDb();
  const { organizationId } = subject;
  if (!organizationId) return EMPTY;
  const firm = await db.organization.findFirst({ where: { id: organizationId, kind: 'LAW_FIRM' }, select: { name: true, firmKind: true } });
  if (!firm) return EMPTY;
  const head = { name: firm.name, kind: firm.firmKind ?? 'OFFICE' };
  if (isLawyerAssistantRole(subject.role)) {
    const ids = subject.delegatingLawyerUserIds ?? [];
    const lawyers = await db.user.findMany({ where: { id: { in: [...ids] } }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true } });
    return { ...EMPTY, firm: head, delegatedBy: lawyers.map((l) => ({ userId: l.id, name: l.fullName })) };
  }
  const manager = subject.firmManager === true;
  const staff = await db.roleAssignment.findMany({
    where: { organizationId, revokedAt: null, user: { disabledAt: null } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, userId: true, role: true, firmManager: true, barStanding: true, user: { select: { fullName: true } } },
  });
  const running = await db.assistantDelegation.findMany({ where: { organizationId, endedAt: null }, orderBy: { grantedAt: 'asc' }, select: { id: true, lawyerUserId: true, lawyerAssignmentId: true, assistantAssignmentId: true, grantedAt: true } });
  const lawyers = staff.filter((s) => !isLawyerAssistantRole(s.role));
  const nameOf = new Map(lawyers.map((l) => [l.id, l.user.fullName]));
  const files = new Map<string, number>();
  if (manager) {
    for (const l of lawyers) files.set(l.userId, await db.caseFile.count({ where: { status: { not: 'CLOSED' }, parties: { some: { representations: { some: { lawyerUserId: l.userId, endedAt: null } } } } } }));
  }
  return {
    firm: head,
    manager,
    members: lawyers.map((l) => ({ name: l.user.fullName, self: l.id === subject.roleAssignmentId, manager: l.firmManager, practising: l.barStanding === 'PRACTISING', files: files.get(l.userId) ?? null })),
    assistants: staff
      .filter((s) => isLawyerAssistantRole(s.role))
      .map((s) => {
        const of = running.filter((d) => d.assistantAssignmentId === s.id);
        const mine = of.find((d) => d.lawyerAssignmentId === subject.roleAssignmentId);
        return {
          roleAssignmentId: s.id,
          name: s.user.fullName,
          mine: mine ? { delegationId: mine.id, grantedAt: mine.grantedAt } : null,
          others: manager ? of.filter((d) => d !== mine).map((d) => ({ delegationId: d.id, lawyer: nameOf.get(d.lawyerAssignmentId) ?? '' })) : [],
        };
      }),
    delegatedBy: [],
  };
}
