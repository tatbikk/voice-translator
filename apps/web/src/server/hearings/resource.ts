import 'server-only';
import { authorize, DEFAULT_HEARING_MODE, HEARING_MODES, LISTING_ENDS_UNDECIDED, type HearingMode, type HearingSnapshot, type Resource, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { getDb } from '../db';

// A hearing as the core decides on it (Phase 5, lot 5أ): its panel, its day, whether a decision was taken in it, and the last
// version of its composition. The deliberation (lot 5د) and the judgment (lots 5هـ and 5و) read the composition from here.

type Db = Pick<Prisma.TransactionClient, 'hearing' | 'hearingListing' | 'hearingModeDecision'>;

/** The listings a decision was taken on in their hearing: not one the file was moved or removed from. */
export const DECIDED_LISTING = { AND: [{ outcome: { not: null } }, { outcome: { notIn: [...LISTING_ENDS_UNDECIDED] } }] } satisfies Prisma.HearingListingWhereInput;

const HEARING = {
  id: true,
  courtId: true,
  panelId: true,
  kind: true,
  startsAt: true,
  openedAt: true,
  heldAt: true,
  panel: { select: { kind: true } },
  // The listings decided on, and those of a file reserved, whose judgment it is to pronounce.
  listings: { where: { OR: [DECIDED_LISTING, { outcome: null, caseFile: { is: { reservationId: { not: null } } } }] }, distinct: ['outcome'], select: { outcome: true } },
  compositions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, presidentUserId: true, memberUserIds: true, clerkUserId: true } },
  register: { select: { _count: { select: { signatures: true } } } },
} as const satisfies Prisma.HearingSelect;

const snapshotOf = (row: Prisma.HearingGetPayload<{ select: typeof HEARING }>): HearingSnapshot => ({
  hearingId: row.id,
  courtId: row.courtId,
  panelId: row.panelId,
  panelKind: row.panel.kind,
  kind: row.kind,
  startsAt: row.startsAt,
  openedAt: row.openedAt,
  heldAt: row.heldAt,
  decided: row.listings.some((l) => l.outcome !== null),
  pronounces: row.listings.some((l) => l.outcome === null),
  composition: row.compositions[0] ?? null,
  registerSignatures: row.register?._count.signatures ?? 0,
});

export async function hearingSnapshot(hearingId: string, db: Db = getDb()): Promise<HearingSnapshot | null> {
  const row = await db.hearing.findUnique({ where: { id: hearingId }, select: HEARING });
  return row ? snapshotOf(row) : null;
}

/** Of the hearings given, those whose roll the core lets the subject open (hearing.roll.view), read at once. */
export async function hearingsFollowedBy(subject: UserSubject, hearingIds: readonly string[], now: Date): Promise<ReadonlySet<string>> {
  const env = getEnv();
  const rows = await getDb().hearing.findMany({ where: { id: { in: [...hearingIds] } }, select: HEARING });
  const followed = rows.map(snapshotOf).filter((snapshot) => authorize(subject, 'hearing.roll.view', { kind: 'hearing', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed);
  return new Set(followed.map((h) => h.hearingId));
}

export async function hearingResource(hearingId: string): Promise<Resource | null> {
  const snapshot = await hearingSnapshot(hearingId);
  return snapshot ? { kind: 'hearing', snapshot } : null;
}

/** How a hearing is held, from its last decision; in person without one (art. 630; ت-168). */
export function modeOf(decisions: readonly { readonly mode: string }[]): HearingMode {
  return HEARING_MODES.find((m) => m === decisions[0]?.mode) ?? DEFAULT_HEARING_MODE;
}

/** The last decision of how a hearing is held, for a select of it. */
export const LAST_MODE = { orderBy: { version: 'desc' }, take: 1, select: { version: true, mode: true } } as const satisfies Prisma.Hearing$modeDecisionsArgs;
