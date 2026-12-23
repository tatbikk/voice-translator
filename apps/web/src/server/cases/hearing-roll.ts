import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { lawArticles, moroccoDay, startOfMoroccoDay, type HearingMode, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { appendEvent } from '../events/append';
import { LAST_MODE, modeOf } from '../hearings/resource';

// «جدول الجلسة» (art. 90; Phase 3, lot 4هـ, plan decision 4): the roll of a hearing is the ordered
// list of the files listed in it, not a document of one file. Each «تعيين الجلسة» that changes it
// leaves a new version, written once with its sha256 by the automatic transition auto.hearing.roll,
// which the applier verifies (effects.ts): after it, the latest version of the roll of every hearing
// the file is or was listed in is the hearing's list. The roll carries file numbers, never a party.

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'hearingListing' | 'hearingRoll'>;

/** The listings of a file in hearings still to come: not held, and not begun (review of lot 4هـ, S-1 and C-3). */
const toCome = (caseFileId: string, now: Date) => ({ caseFileId, hearing: { heldAt: null, startsAt: { gt: now } } });

/** The fingerprint of a roll version: the sha256 of its hearing, version and ordered files, as canonical JSON. */
export function rollSha256(hearingId: string, version: number, caseFileIds: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify({ hearingId, version, caseFileIds })).digest('hex');
}

/** The files listed in a hearing now: its open listings, in the order they were listed. */
async function listOf(db: Db, hearingId: string): Promise<string[]> {
  const rows = await db.hearingListing.findMany({
    where: { hearingId, outcome: null },
    orderBy: [{ listedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    select: { caseFileId: true },
  });
  return rows.map((r) => r.caseFileId);
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A hearing whose latest roll is not its list: what auto.hearing.roll must record. */
export interface StaleRoll {
  readonly hearingId: string;
  readonly caseFileIds: readonly string[];
  readonly nextVersion: number;
}

/**
 * The hearings still to come the file is or was listed in whose latest roll version differs from their
 * list now (a hearing never rolled and with no file has nothing to record). A hearing held, or whose
 * time has come, keeps the roll it sat with (art. 90): it is never rewritten after the fact. Read only:
 * the applier asks it to verify the transition, which asks it to know what to record.
 */
export async function staleRolls(db: Db, caseFileId: string, now: Date): Promise<StaleRoll[]> {
  const listed = await db.hearingListing.findMany({ where: toCome(caseFileId, now), distinct: ['hearingId'], select: { hearingId: true }, orderBy: { hearingId: 'asc' } });
  const out: StaleRoll[] = [];
  for (const { hearingId } of listed) {
    const list = await listOf(db, hearingId);
    const latest = await db.hearingRoll.findFirst({ where: { hearingId }, orderBy: { version: 'desc' }, select: { version: true, caseFileIds: true } });
    if (latest ? !same(latest.caseFileIds, list) : list.length > 0) out.push({ hearingId, caseFileIds: list, nextVersion: (latest?.version ?? 0) + 1 });
  }
  return out;
}

export interface RecordedRoll {
  readonly rollId: string;
  readonly hearingId: string;
  readonly version: number;
  readonly files: number;
}

/**
 * Records a new version of the roll of each hearing the act changed, with its event. The hearings are
 * locked first, in a fixed order, so that two acts listing files in the same hearing cannot both take
 * the same version (the second reads the first's listing once it holds the lock).
 */
export async function recordHearingRolls(tx: Tx, caseFileId: string, now: Date, legalBasis: LegalBasis): Promise<RecordedRoll[]> {
  const listed = await tx.hearingListing.findMany({ where: toCome(caseFileId, now), distinct: ['hearingId'], select: { hearingId: true }, orderBy: { hearingId: 'asc' } });
  for (const { hearingId } of listed) await tx.$queryRaw`SELECT id FROM "Hearing" WHERE id = ${hearingId}::uuid FOR UPDATE`;
  const recorded: RecordedRoll[] = [];
  for (const stale of await staleRolls(tx, caseFileId, now)) {
    const rollId = randomUUID();
    const sha256 = rollSha256(stale.hearingId, stale.nextVersion, stale.caseFileIds);
    await tx.hearingRoll.create({
      data: { id: rollId, hearingId: stale.hearingId, version: stale.nextVersion, caseFileIds: [...stale.caseFileIds], sha256, recordedAt: now, causeCaseFileId: caseFileId },
    });
    await appendEvent(tx, {
      action: 'case.hearing.roll.recorded',
      details: { caseFileId, hearingId: stale.hearingId, rollId, version: stale.nextVersion, files: stale.caseFileIds.length, sha256 },
      caseFileId,
      actor: null,
      legalBasis,
    });
    recorded.push({ rollId, hearingId: stale.hearingId, version: stale.nextVersion, files: stale.caseFileIds.length });
  }
  return recorded;
}

// ---------------------------------------------------------------------------
// One source for the next hearing (review of lot 4هـ, C-2): a file named in a hearing before this lot
// (the seed, a database migrated from an earlier version) has a next hearing and no listing. The
// release, and the seed after it creates its files, restore its open listing, one event per file, and
// record the roll of that hearing; from then on the database keeps the next hearing the hearing of the
// open listing (trigger CaseFile_next_hearing_listing_check). A restored listing has no author nor
// moment: who listed the file and when is not known, and nothing is invented. The roll recorded is
// told to nobody: it states what the hearing already held, and the next act that changes it is told
// to the prosecution as every roll is.

/** The basis of a restored listing and of the roll it completes: the roll of art. 90. */
const ROLL_BASIS = lawArticles(90);

export async function restoreOpenListings(tx: Tx, now: Date): Promise<{ readonly restored: number; readonly rolls: number }> {
  const files = await tx.$queryRaw<{ id: string; nextHearingId: string }[]>`
    SELECT f.id, f."nextHearingId" FROM "CaseFile" f
     WHERE f."nextHearingId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."caseFileId" = f.id AND l.outcome IS NULL)
     ORDER BY f.id FOR UPDATE OF f`;
  let rolls = 0;
  for (const file of files) {
    await restoreListing(tx, file.id, file.nextHearingId);
    rolls += (await recordHearingRolls(tx, file.id, now, ROLL_BASIS)).length;
  }
  return { restored: files.length, rolls };
}

/**
 * The open listing of one file in the hearing it is named in, with its event: by the repair above, and
 * by «تعيين الجلسة» on a file not yet repaired, so that its move keeps the trace of the hearing it leaves
 * (IR-46). The caller holds the file's lock and has found it with no open listing.
 */
export async function restoreListing(tx: Tx, caseFileId: string, hearingId: string): Promise<string> {
  const listingId = randomUUID();
  await tx.hearingListing.create({ data: { id: listingId, hearingId, caseFileId } });
  await appendEvent(tx, {
    action: 'case.hearing.listing.restored',
    details: { caseFileId, hearingId, listingId },
    caseFileId,
    actor: null,
    legalBasis: ROLL_BASIS,
  });
  return listingId;
}

// ---------------------------------------------------------------------------
// «جدول الجلسة», the screen: the page is authorized first (court.hearing-roll.view, on the subject's
// own court); this reads that court only, and writes nothing.

export interface RollFileView {
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
}

export interface HearingRollView {
  readonly hearingId: string;
  readonly startsAt: Date;
  readonly room: string;
  readonly panelName: string;
  readonly mode: HearingMode;
  /** the latest version of the roll, none before the first file is listed */
  readonly version: number | null;
  readonly recordedAt: Date | null;
  readonly sha256: string | null;
  /** the files of that version, in its order: numbers only, no party */
  readonly files: readonly RollFileView[];
}

/** How many hearings the screen shows, from today on. */
export const ROLL_HEARINGS_SHOWN = 60;

/** The court's hearings from today on, those raised today with them, and one still sitting past its day, each with the latest version of its roll. */
export async function courtRolls(courtId: string, now: Date): Promise<{ readonly hearings: HearingRollView[]; readonly cut: boolean }> {
  const db = getDb();
  const rows = await db.hearing.findMany({
    where: { courtId, OR: [{ startsAt: { gte: startOfMoroccoDay(moroccoDay(now)) } }, { openedAt: { not: null }, heldAt: null }] },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: ROLL_HEARINGS_SHOWN + 1,
    select: {
      id: true,
      startsAt: true,
      room: true,
      panel: { select: { name: true } },
      modeDecisions: LAST_MODE,
      rolls: { orderBy: { version: 'desc' }, take: 1, select: { version: true, recordedAt: true, sha256: true, caseFileIds: true } },
    },
  });
  const shown = rows.slice(0, ROLL_HEARINGS_SHOWN);
  const ids = [...new Set(shown.flatMap((h) => h.rolls[0]?.caseFileIds ?? []))];
  const files = ids.length
    ? await db.caseFile.findMany({ where: { id: { in: ids }, courtId }, select: { id: true, number: true, code: true, year: true } })
    : [];
  const byId = new Map(files.map((f) => [f.id, { number: f.number, code: f.code, year: f.year }]));
  return {
    cut: rows.length > ROLL_HEARINGS_SHOWN,
    hearings: shown.map((h) => {
      const roll = h.rolls[0];
      return {
        hearingId: h.id,
        startsAt: h.startsAt,
        room: h.room,
        panelName: h.panel.name,
        mode: modeOf(h.modeDecisions),
        version: roll?.version ?? null,
        recordedAt: roll?.recordedAt ?? null,
        sha256: roll?.sha256 ?? null,
        files: (roll?.caseFileIds ?? []).flatMap((id) => {
          const number = byId.get(id);
          return number ? [{ caseFileId: id, number }] : [];
        }),
      };
    }),
  };
}
