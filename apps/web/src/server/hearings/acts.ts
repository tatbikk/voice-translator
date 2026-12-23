import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  authorize,
  compositionProblem,
  formatMoroccoDate,
  formatMoroccoTime,
  HEARING_MODES,
  PANEL_ROLES,
  sameComposition,
  statusesBetween,
  stripInvisible,
  type ActionCode,
  type HearingMode,
  type HearingSnapshot,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import type { ErrorCode } from '../http/responses';
import { createNotification } from '../notifications/service';
import { hearingSnapshot, LAST_MODE, modeOf } from './resource';

// What the president of a hearing decides of it outside any file (Phase 5, lot 5أ; decision 159): «تثبيت تشكيلة الهيئة» (arts.
// 108 to 110; س141) and «نمط انعقاد الجلسة» (art. 630; س62). Each locks the hearing, asks the core again on it as it stands then,
// writes one row that never changes, its event, and nothing of any file. The database refuses what the core would (the triggers of
// the two tables), whoever writes.

type Tx = Prisma.TransactionClient;

export const FIX_ACT = 'hearing.composition.fix';
export const MODE_ACT = 'hearing.mode.decide';

export const CompositionBody = z.strictObject({
  /** the version the page showed, 0 for none: a composition fixed since is shown to him first */
  expectedVersion: z.number().int().min(0),
  /** the two other judges, the most senior first (art. 110); none for a single-judge panel */
  memberUserIds: z.array(z.uuid()).max(2),
  clerkUserId: z.uuid(),
  /** why it changes: from the second version on */
  reason: z.string().transform(stripInvisible).pipe(z.string().trim().max(2000)).optional(),
});
export type CompositionInput = z.infer<typeof CompositionBody>;
export const ModeBody = z.strictObject({ mode: z.enum(HEARING_MODES) });

export type HearingActOutcome<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly status: number; readonly code: ErrorCode };
const refuse = (status: number, code: ErrorCode) => ({ ok: false, status, code }) as const;

/** The judges who may sit in the hearing beside its president, and its court's hearing clerks: their role and account standing. */
export async function eligibleFor(db: Pick<Tx, 'roleAssignment'>, hearing: Pick<HearingSnapshot, 'courtId' | 'panelId'>) {
  const person = { userId: true, role: true, user: { select: { fullName: true } } } as const;
  const [judges, clerks] = await Promise.all([
    db.roleAssignment.findMany({ where: { AND: [USABLE_ROLE, { courtId: hearing.courtId, panelId: hearing.panelId, role: { in: [...PANEL_ROLES] } }] }, orderBy: { user: { fullName: 'asc' } }, select: person }),
    db.roleAssignment.findMany({ where: { AND: [USABLE_ROLE, { courtId: hearing.courtId, role: 'CLERK_HEARING' }] }, orderBy: { user: { fullName: 'asc' } }, select: person }),
  ]);
  const once = (rows: typeof judges) => [...new Map(rows.map((r) => [r.userId, { userId: r.userId, fullName: r.user.fullName }])).values()];
  return { judges: once(judges), clerks: once(clerks) };
}

/** The hearing locked and read again, the act asked of the core on it: another act may have changed it since the request. */
export async function lockedHearing(tx: Tx, hearingId: string, subject: UserSubject, action: ActionCode, now: Date): Promise<HearingSnapshot | { readonly status: number; readonly code: ErrorCode }> {
  await tx.$queryRaw`SELECT id FROM "Hearing" WHERE id = ${hearingId}::uuid FOR UPDATE`;
  const snapshot = await hearingSnapshot(hearingId, tx);
  if (!snapshot) return { status: 404, code: 'NOT_FOUND' };
  const env = getEnv();
  const decision = authorize(subject, action, { kind: 'hearing', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now });
  if (decision.allowed) return snapshot;
  return decision.reason === 'CONDITION_NOT_MET' ? { status: 409, code: 'HEARING_CLOSED' } : { status: 404, code: 'NOT_FOUND' };
}

/** «تثبيت تشكيلة الهيئة». */
export async function fixComposition(input: { hearingId: string; subject: UserSubject; actor: EventActor; value: CompositionInput }): Promise<HearingActOutcome<{ readonly version: number }>> {
  const { hearingId, subject, actor, value } = input;
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const hearing = await lockedHearing(tx, hearingId, subject, FIX_ACT, now);
    if ('code' in hearing) return refuse(hearing.status, hearing.code);
    const last = hearing.composition;
    if (value.expectedVersion !== (last?.version ?? 0)) return refuse(409, 'COMPOSITION_CHANGED');
    const composition = { presidentUserId: subject.userId, memberUserIds: value.memberUserIds, clerkUserId: value.clerkUserId };
    const eligible = await eligibleFor(tx, hearing);
    const problem = compositionProblem({
      ...composition,
      panelKind: hearing.panelKind,
      eligibleJudges: eligible.judges.map((j) => j.userId),
      eligibleClerks: eligible.clerks.map((c) => c.userId),
    });
    if (problem !== null) return refuse(422, 'COMPOSITION_INVALID');
    if (last && sameComposition(last, composition)) return refuse(409, 'NO_CHANGE');
    const reason = value.reason && value.reason !== '' ? value.reason : null;
    if (last && reason === null) return refuse(422, 'COMPOSITION_REASON_REQUIRED');

    const version = (last?.version ?? 0) + 1;
    await tx.hearingComposition.create({
      data: { id: randomUUID(), hearingId, version, ...composition, reason: last ? reason : null, fixedByRoleAssignmentId: subject.roleAssignmentId, fixedAt: now },
    });
    await appendEvent(tx, {
      action: 'hearing.composition.fixed',
      details: { hearingId, version, presidentUserId: subject.userId, firstMemberUserId: value.memberUserIds[0] ?? null, secondMemberUserId: value.memberUserIds[1] ?? null, clerkUserId: value.clerkUserId },
      actor,
      legalBasis: basisOf(FIX_ACT, now, { kind: 'hearing', snapshot: hearing }),
    });
    // Whoever sits in it now, and whoever no longer does, told where the roll is; never the reason of the change.
    const sitting = new Set([...value.memberUserIds, value.clerkUserId]);
    const left = last ? [...last.memberUserIds, last.clerkUserId].filter((u) => !sitting.has(u) && u !== subject.userId) : [];
    const params = { date: formatMoroccoDate(hearing.startsAt), time: formatMoroccoTime(hearing.startsAt) };
    const before = new Set(last ? [...last.memberUserIds, last.clerkUserId] : []);
    for (const userId of [...sitting].filter((u) => !before.has(u))) {
      await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.hearing.composition', params, targetPath: `/court/hearings/${hearingId}` });
    }
    for (const userId of left) await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.hearing.composition-left', params });
    return { ok: true as const, version };
  });
}

/** «نمط انعقاد الجلسة». */
export async function decideMode(input: { hearingId: string; subject: UserSubject; actor: EventActor; mode: HearingMode }): Promise<HearingActOutcome<{ readonly mode: HearingMode }>> {
  const { hearingId, subject, actor, mode } = input;
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const hearing = await lockedHearing(tx, hearingId, subject, MODE_ACT, now);
    if ('code' in hearing) return refuse(hearing.status, hearing.code);
    const last = await tx.hearingModeDecision.findMany({ where: { hearingId }, ...LAST_MODE });
    if (modeOf(last) === mode) return refuse(409, 'NO_CHANGE');
    await tx.hearingModeDecision.create({ data: { id: randomUUID(), hearingId, version: (last[0]?.version ?? 0) + 1, mode, decidedByUserId: subject.userId, decidedAt: now } });
    await appendEvent(tx, { action: 'hearing.mode.decided', details: { hearingId, mode }, actor, legalBasis: basisOf(MODE_ACT, now, { kind: 'hearing', snapshot: hearing }) });
    return { ok: true as const, mode };
  });
}

export const OPEN_ACT = 'hearing.session.open';
export const RAISE_ACT = 'hearing.session.raise';
/**
 * The states of a file whose open listing keeps its hearing open: something is decided on it (core, case.hearing.adjourn), or its judgment
 * is pronounced there (arts. 108 and 109; lot 5و): raised without it, the hearing could not be opened again (R5B-9).
 */
const DECIDED_IN_HEARING = statusesBetween('RAPPORTEUR_ASSIGNED', 'IN_DELIBERATION');

/** «عقد الجلسة»: from now on, and until it is closed, the presences are marked and the files decided on (decision 163). */
export async function openSession(input: { hearingId: string; subject: UserSubject; actor: EventActor }): Promise<HearingActOutcome<{ readonly openedAt: string }>> {
  const { hearingId, subject, actor } = input;
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const hearing = await lockedHearing(tx, hearingId, subject, OPEN_ACT, now);
    if ('code' in hearing) return refuse(hearing.status, hearing.status === 409 ? 'HEARING_NOT_OPENABLE' : hearing.code);
    await tx.hearing.update({ where: { id: hearingId }, data: { openedAt: now } });
    await appendEvent(tx, { action: 'hearing.session.opened', details: { hearingId, compositionVersion: hearing.composition?.version ?? 0 }, actor, legalBasis: basisOf(OPEN_ACT, now, { kind: 'hearing', snapshot: hearing }) });
    return { ok: true as const, openedAt: now.toISOString() };
  });
}

/** «رفع الجلسة»: once every file of its roll was decided on, and every judgment due in it pronounced (lot 5و). */
export async function raiseSession(input: { hearingId: string; subject: UserSubject; actor: EventActor }): Promise<HearingActOutcome<{ readonly heldAt: string }>> {
  const { hearingId, subject, actor } = input;
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const hearing = await lockedHearing(tx, hearingId, subject, RAISE_ACT, now);
    if ('code' in hearing) return refuse(hearing.status, hearing.code);
    const undecided = await tx.hearingListing.count({ where: { hearingId, outcome: null, caseFile: { is: { status: { in: [...DECIDED_IN_HEARING] } } } } });
    if (undecided > 0) return refuse(409, 'HEARING_FILES_UNDECIDED');
    const decided = await tx.hearingDecision.count({ where: { listing: { is: { hearingId } } } });
    await tx.hearing.update({ where: { id: hearingId }, data: { heldAt: now } });
    await appendEvent(tx, { action: 'hearing.session.raised', details: { hearingId, decided }, actor, legalBasis: basisOf(RAISE_ACT, now, { kind: 'hearing', snapshot: hearing }) });
    return { ok: true as const, heldAt: now.toISOString() };
  });
}

/** Which of the two the subject may do now on the hearing: the button its page shows him. */
export function sessionAct(subject: UserSubject, hearing: HearingSnapshot, now: Date): typeof OPEN_ACT | typeof RAISE_ACT | null {
  const env = getEnv();
  const may = (code: ActionCode) => authorize(subject, code, { kind: 'hearing', snapshot: hearing }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed;
  return may(OPEN_ACT) ? OPEN_ACT : may(RAISE_ACT) ? RAISE_ACT : null;
}

/** How the hearing may be held otherwise than it is now, for whoever may decide it; none for anyone else, and once it is closed. */
export function modeChoice(subject: UserSubject, hearing: HearingSnapshot, now: Date): readonly HearingMode[] {
  const env = getEnv();
  return authorize(subject, MODE_ACT, { kind: 'hearing', snapshot: hearing }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed ? HEARING_MODES : [];
}

export type CompositionChoices = NonNullable<Awaited<ReturnType<typeof compositionChoices>>>;

/** Whom the president may name, read only when he may fix the composition; null for anyone else, and once it is closed. */
export async function compositionChoices(subject: UserSubject, hearing: HearingSnapshot, now: Date) {
  const env = getEnv();
  if (!authorize(subject, FIX_ACT, { kind: 'hearing', snapshot: hearing }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const { judges, clerks } = await eligibleFor(getDb(), hearing);
  return { judges: judges.filter((j) => j.userId !== subject.userId), clerks };
}
