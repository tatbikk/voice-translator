import 'server-only';
import type { CaseSnapshot } from '@mahkama/core';
import { getDb } from '../db';

// «اعتبار القضية جاهزة» (art. 106) names a hearing of the file's panel, not held, to come: the ones the window offers, and the one
// already set (lot 4ج). The server checks the choice again under the file's lock.

const SHOWN = 12;

export interface ReadyHearing {
  readonly id: string;
  readonly startsAt: Date;
  readonly room: string;
  readonly current: boolean;
}

export async function readyHearingsOf(snapshot: CaseSnapshot, now: Date): Promise<readonly ReadyHearing[]> {
  if (snapshot.panelId === null) return [];
  const db = getDb();
  const [file, rows] = await Promise.all([
    db.caseFile.findUnique({ where: { id: snapshot.caseFileId }, select: { nextHearingId: true } }),
    db.hearing.findMany({
      where: { courtId: snapshot.courtId, panelId: snapshot.panelId, heldAt: null, startsAt: { gt: now } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: SHOWN,
      select: { id: true, startsAt: true, room: true },
    }),
  ]);
  const current = file?.nextHearingId ?? null;
  return rows.map((h) => ({ ...h, current: h.id === current }));
}
