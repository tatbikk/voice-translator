import 'server-only';
import { randomUUID } from 'node:crypto';
import { addDays, extendForOutages, moroccoDay, startOfMoroccoDay, type Outage, type TimeLimitUncertainty } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { sha256Hex } from '../auth/tokens';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { asJson } from '../json';

// «سجل الأعطال» (Phase 3, lot «سجل الأعطال والشهادة الورقية»; decisions 110, 111 and 137; art. 639; conception,
// line 291). The system administrator records an outage of the platform, ends it and records the reference of
// its official bulletin, after re-authentication (the endpoints). Each write runs in the event log's transaction
// (one at a time), and in it every limit whose last day the outage met is computed again by the core
// (extendForOutages) from the last day it had before any outage: extended to the first day after the platform
// resumed, provisionally — «قيمة مؤقتة غير مؤكدة» — until the judge rapporteur confirms it in the file or the
// bulletin of every outage it relied on is recorded. A limit met or closed is not touched. The database keeps the
// register: never erased, each part written once, no overlap (migration 20261209180000_platform_outage).

type Tx = Prisma.TransactionClient;

export interface Administrator {
  readonly actor: EventActor;
  readonly clientIdHash: string;
}

export type OutageRefusal = 'INVALID_INPUT' | 'OUTAGE_OVERLAP' | 'NO_CHANGE' | 'OUTAGE_NOT_ENDED' | 'NOT_FOUND';
export type OutageOutcome<T = Record<string, never>> = ({ readonly ok: true } & T) | { readonly ok: false; readonly refusal: OutageRefusal; readonly field?: string };

const refuse = (refusal: OutageRefusal, field?: string) => ({ ok: false as const, refusal, ...(field ? { field } : {}) });

/** The register as the core reads it: an ongoing outage runs until the platform time (open question 95). */
export async function registeredOutages(db: Tx, now: Date): Promise<Outage[]> {
  const rows = await db.platformOutage.findMany({ select: { id: true, startedAt: true, endedAt: true, bulletinReference: true }, orderBy: { startedAt: 'asc' } });
  return rows.map((r) => ({ id: r.id, from: r.startedAt, to: r.endedAt ?? now, settled: r.bulletinReference !== null }));
}

/** The uncertainties a limit's computation keeps, its outage entry replaced by the one now in force. */
export function withOutageUncertainty(computation: unknown, outageIds: readonly string[], provisional: boolean): Prisma.InputJsonValue {
  const base = typeof computation === 'object' && computation !== null && !Array.isArray(computation) ? (computation as Record<string, unknown>) : {};
  const previous = Array.isArray(base.uncertainties) ? (base.uncertainties as TimeLimitUncertainty[]) : [];
  const kept = previous.filter((u) => u.kind !== 'OUTAGE');
  return asJson({ ...base, uncertainties: provisional ? [...kept, { kind: 'OUTAGE', outageIds }] : kept });
}

type LimitRow = {
  id: string;
  caseFileId: string;
  status: 'RUNNING' | 'MET' | 'ELAPSED' | 'CLOSED';
  lastDay: string;
  endsAt: Date;
  baseLastDay: string | null;
  baseEndsAt: Date | null;
  outageIds: string[];
  extensionConfirmedAt: Date | null;
  computation: Prisma.JsonValue;
};

const LIMIT_SELECT = {
  id: true,
  caseFileId: true,
  status: true,
  lastDay: true,
  endsAt: true,
  baseLastDay: true,
  baseEndsAt: true,
  outageIds: true,
  extensionConfirmedAt: true,
  computation: true,
} as const;

/**
 * Computes a limit again against the register, and writes it if anything changed. A limit in hours (whose end is
 * not the end of a day) is not extended (art. 639 extends a last day). Returns whether it was written.
 */
async function reextend(tx: Tx, row: LimitRow, outages: readonly Outage[], now: Date, outageId: string | null, actor: EventActor | null): Promise<boolean> {
  const baseLastDay = row.baseLastDay ?? row.lastDay;
  const baseEndsAt = row.baseEndsAt ?? row.endsAt;
  if (baseEndsAt.getTime() !== startOfMoroccoDay(addDays(baseLastDay, 1)).getTime()) return false;
  const extension = extendForOutages(baseLastDay, outages);
  // A day once shown is never taken back (review H-1; open question 95): an ongoing outage counted until the
  // moment of its record, then ended earlier, leaves the limit on the later day. The days held beyond what the
  // register now gives rely on no outage: they stay provisional until the judge confirms them.
  const lastDay = extension.lastDay > row.lastDay ? extension.lastDay : row.lastDay;
  const held = lastDay > extension.lastDay;
  const outageIds = [...row.outageIds, ...extension.outageIds.filter((id) => !row.outageIds.includes(id))];
  // A confirmation holds for the day the judge confirmed (review M-2): a new last day needs a new confirmation.
  const confirmed = row.extensionConfirmedAt !== null && lastDay === row.lastDay;
  const provisional = (extension.provisional || held) && !confirmed;
  const wasProvisional = row.outageIds.length > 0 && Array.isArray((row.computation as { uncertainties?: unknown } | null)?.uncertainties)
    && ((row.computation as { uncertainties: TimeLimitUncertainty[] }).uncertainties).some((u) => u.kind === 'OUTAGE');
  const endsAt = outageIds.length > 0 ? startOfMoroccoDay(addDays(lastDay, 1)) : baseEndsAt;
  const sameIds = outageIds.length === row.outageIds.length && outageIds.every((id, i) => row.outageIds[i] === id);
  if (lastDay === row.lastDay && sameIds && provisional === wasProvisional) return false;
  await tx.timeLimit.update({
    where: { id: row.id },
    data: {
      lastDay,
      endsAt,
      baseLastDay,
      baseEndsAt,
      outageIds,
      // A limit that had elapsed on a day the outage met runs again until its new last day (art. 639).
      ...(row.status === 'ELAPSED' && endsAt.getTime() > now.getTime() ? { status: 'RUNNING' as const } : {}),
      ...(row.extensionConfirmedAt !== null && !confirmed ? { extensionConfirmedAt: null, extensionConfirmedByUserId: null } : {}),
      computation: withOutageUncertainty(row.computation, outageIds, provisional),
    },
  });
  await appendEvent(tx, {
    action: 'case.time-limit.extended',
    details: { caseFileId: row.caseFileId, timeLimitId: row.id, outageId, lastDay, provisional },
    caseFileId: row.caseFileId,
    actor,
  });
  return true;
}

/** The limits an outage may extend: running (or recorded elapsed) ones whose last day, before or after an extension, it met, or it already extended. */
async function candidates(tx: Tx, outageId: string, fromDay: string, toDay: string): Promise<LimitRow[]> {
  const within = { gte: fromDay, lte: toDay };
  return (await tx.timeLimit.findMany({
    where: {
      status: { in: ['RUNNING', 'ELAPSED'] },
      OR: [{ outageIds: { has: outageId } }, { lastDay: within }, { baseLastDay: within }],
    },
    select: LIMIT_SELECT,
    orderBy: { id: 'asc' },
  }));
}

async function extendFor(tx: Tx, outageId: string, from: Date, to: Date | null, now: Date, actor: EventActor | null): Promise<number> {
  const outages = await registeredOutages(tx, now);
  const rows = await candidates(tx, outageId, moroccoDay(from), moroccoDay(to ?? now));
  let extended = 0;
  for (const row of rows) if (await reextend(tx, row, outages, now, outageId, actor)) extended += 1;
  return extended;
}

async function overlaps(tx: Tx, startedAt: Date, endedAt: Date | null, except?: string): Promise<boolean> {
  const found = await tx.platformOutage.findFirst({
    where: {
      ...(except ? { id: { not: except } } : {}),
      ...(endedAt ? { startedAt: { lt: endedAt } } : {}),
      OR: [{ endedAt: null }, { endedAt: { gt: startedAt } }],
    },
    select: { id: true },
  });
  return found !== null;
}

/**
 * The worker, while an outage runs (F3-14; lot 5د): the register counts an ongoing outage until now, so every limit
 * whose last day came during it since the last write is computed again, one event per limit it moves. With no outage
 * running, nothing is read beyond that and nothing is written. Returns how many limits moved.
 */
export async function refreshRunningOutage(): Promise<number> {
  const running = await getDb().platformOutage.findFirst({ where: { endedAt: null }, select: { id: true } });
  if (!running) return 0;
  return eventTransaction(async (tx) => {
    const outage = await tx.platformOutage.findUnique({ where: { id: running.id }, select: { startedAt: true, endedAt: true } });
    if (!outage || outage.endedAt !== null) return 0;
    return extendFor(tx, running.id, outage.startedAt, null, clock.now(), null);
  });
}

/** «تسجيل عطب»: its start, and its end when known; neither in the future. */
export async function recordOutage(input: { startedAt: Date; endedAt: Date | null }, admin: Administrator): Promise<OutageOutcome<{ outageId: string; limitsExtended: number }>> {
  return eventTransaction(async (tx) => {
    const now = clock.now();
    if (input.startedAt.getTime() > now.getTime()) return refuse('INVALID_INPUT', 'startedAt');
    if (input.endedAt && input.endedAt.getTime() > now.getTime()) return refuse('INVALID_INPUT', 'endedAt');
    if (input.endedAt && input.endedAt.getTime() <= input.startedAt.getTime()) return refuse('INVALID_INPUT', 'endedAt');
    // The event log's lock serializes every write: what this reads stays true until it commits.
    if (await overlaps(tx, input.startedAt, input.endedAt)) return refuse('OUTAGE_OVERLAP');
    const outageId = randomUUID();
    await tx.platformOutage.create({
      data: {
        id: outageId,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        recordedByUserId: admin.actor.userId,
        recordedAt: now,
        ...(input.endedAt ? { endedByUserId: admin.actor.userId, endRecordedAt: now } : {}),
      },
    });
    const limitsExtended = await extendFor(tx, outageId, input.startedAt, input.endedAt, now, admin.actor);
    await appendEvent(tx, {
      action: 'platform.outage.recorded',
      details: { outageId, startedAt: input.startedAt.toISOString(), endedAt: input.endedAt?.toISOString() ?? null, limitsExtended },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    return { ok: true, outageId, limitsExtended };
  });
}

/** «إنهاء العطب»: once, after its start, not in the future; the limits it met are computed again. */
export async function endOutage(outageId: string, endedAt: Date, admin: Administrator): Promise<OutageOutcome<{ limitsExtended: number }>> {
  return eventTransaction(async (tx) => {
    const now = clock.now();
    const outage = await tx.platformOutage.findUnique({ where: { id: outageId }, select: { startedAt: true, endedAt: true } });
    if (!outage) return refuse('NOT_FOUND');
    if (outage.endedAt) return refuse('NO_CHANGE');
    if (endedAt.getTime() > now.getTime() || endedAt.getTime() <= outage.startedAt.getTime()) return refuse('INVALID_INPUT', 'endedAt');
    const changed = await tx.platformOutage.updateMany({
      where: { id: outageId, endedAt: null },
      data: { endedAt, endedByUserId: admin.actor.userId, endRecordedAt: now },
    });
    if (changed.count !== 1) return refuse('NO_CHANGE');
    const limitsExtended = await extendFor(tx, outageId, outage.startedAt, endedAt, now, admin.actor);
    await appendEvent(tx, {
      action: 'platform.outage.ended',
      details: { outageId, endedAt: endedAt.toISOString(), limitsExtended },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    return { ok: true, limitsExtended };
  });
}

/** «تسجيل مرجع البلاغ» (art. 639, third paragraph): once, after the outage ended; it settles the extensions it made. */
export async function recordBulletin(outageId: string, reference: string, admin: Administrator): Promise<OutageOutcome<{ limitsSettled: number }>> {
  return eventTransaction(async (tx) => {
    const now = clock.now();
    const outage = await tx.platformOutage.findUnique({ where: { id: outageId }, select: { endedAt: true, bulletinReference: true } });
    if (!outage) return refuse('NOT_FOUND');
    if (outage.bulletinReference !== null) return refuse('NO_CHANGE');
    if (!outage.endedAt) return refuse('OUTAGE_NOT_ENDED');
    const changed = await tx.platformOutage.updateMany({
      where: { id: outageId, bulletinReference: null },
      data: { bulletinReference: reference, bulletinByUserId: admin.actor.userId, bulletinRecordedAt: now },
    });
    if (changed.count !== 1) return refuse('NO_CHANGE');
    const outages = await registeredOutages(tx, now);
    const rows = (await tx.timeLimit.findMany({
      where: { status: { in: ['RUNNING', 'ELAPSED'] }, outageIds: { has: outageId } },
      select: LIMIT_SELECT,
      orderBy: { id: 'asc' },
    })) as LimitRow[];
    let limitsSettled = 0;
    for (const row of rows) if (await reextend(tx, row, outages, now, outageId, admin.actor)) limitsSettled += 1;
    await appendEvent(tx, {
      action: 'platform.outage.bulletin-recorded',
      details: { outageId, bulletinReferenceHash: sha256Hex(reference), limitsSettled },
      actor: admin.actor,
      clientIdHash: admin.clientIdHash,
    });
    return { ok: true, limitsSettled };
  });
}

export interface OutageRow {
  readonly id: string;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly bulletinReference: string | null;
  readonly bulletinRecordedAt: Date | null;
  /** limits of files this outage extends, for the administrator: a count, no file */
  readonly limits: number;
}

/** The register, newest first, for the administrator's page: he sees how many limits each extends, never a file. */
export async function outageRegister(db: Tx, take = 50): Promise<OutageRow[]> {
  const rows = await db.platformOutage.findMany({
    orderBy: { startedAt: 'desc' },
    take,
    select: { id: true, startedAt: true, endedAt: true, bulletinReference: true, bulletinRecordedAt: true },
  });
  const counts = await Promise.all(rows.map((r) => db.timeLimit.count({ where: { outageIds: { has: r.id } } })));
  return rows.map((r, i) => ({ ...r, limits: counts[i] ?? 0 }));
}
