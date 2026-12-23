import 'server-only';
import { createHash } from 'node:crypto';
import { canonicalJson } from '@mahkama/core';
import { getDb } from '../db';
import { claimsSha256 } from './claims';
import { paragraphsOf } from './drafts';

// F4-07 (review of lot 4ب, R4B-5): the text of a power and of a brief pasted or filed in Word lives in its row, outside
// the chained event log. Its hash is written in the event that filed it and in its receipt, so that a text changed in
// the database is found: events:verify recomputes each hash and compares it with the event's.

/** The hash of the numbered paragraphs of a brief: sha256 of their canonical JSON. */
export function textSha256(paragraphs: readonly string[]): string {
  return createHash('sha256').update(canonicalJson(paragraphs)).digest('hex');
}

/** The hash of the text of a power, as it was recorded. */
export function powerTextSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface TextReport {
  /** how many texts were compared with their event */
  readonly checked: number;
  /** the brief, appearance or expert's report whose text, or claims, no longer matches the hash of its event */
  readonly mismatches: readonly string[];
}

/** How many events are read at once, with the texts they name (F4-13). */
const PAGE = 200;

interface EventPage {
  readonly seq: bigint;
  readonly recordId: string | null;
  /** the hash the event carries */
  readonly recorded: string | null;
}

/** Reads the events of one action by pages, in their order, and hands each page over with what `read` joins to it. */
async function eachPage<T extends EventPage>(read: (after: bigint, take: number) => Promise<T[]>, take: number, use: (row: T & { readonly recordId: string; readonly recorded: string }) => void): Promise<void> {
  let after = 0n;
  for (;;) {
    const rows = await read(after, take);
    // An event without a hash (before F4-07) is not compared.
    for (const row of rows) if (row.recordId !== null && row.recorded !== null) use(row as T & { recordId: string; recorded: string });
    const last = rows.at(-1);
    if (!last || rows.length < take) return;
    after = last.seq;
  }
}

/**
 * Compares each text recorded with the hash its event carries. A text whose event carries no hash (filed before F4-07)
 * is not compared. Reads the events by pages, each with the texts it names alone, so that a large register never loads at
 * once (F4-13).
 */
export async function verifyRecordedTexts(options: { readonly pageSize?: number } = {}): Promise<TextReport> {
  const db = getDb();
  const take = options.pageSize ?? PAGE;
  const mismatches: string[] = [];
  let checked = 0;
  const compare = (recordId: string, recorded: string, now: string) => {
    checked += 1;
    if (now !== recorded) mismatches.push(recordId);
  };
  const paragraphsSha256 = (value: unknown) => textSha256(paragraphsOf(value as Parameters<typeof paragraphsOf>[0]));

  await eachPage(
    (after, limit) => db.$queryRaw<(EventPage & { paragraphs: unknown })[]>`
      SELECT e."seq", b."id" AS "recordId", b."paragraphs", e."details"->>'textSha256' AS "recorded"
        FROM (SELECT "seq", "details" FROM "Event" WHERE "action" = 'case.brief.filed' AND "seq" > ${after} ORDER BY "seq" LIMIT ${limit}) e
        LEFT JOIN "Brief" b ON b."id" = (e."details"->>'briefId')::uuid
       ORDER BY e."seq"`,
    take,
    (row) => { compare(row.recordId, row.recorded, paragraphsSha256(row.paragraphs)); },
  );
  await eachPage(
    (after, limit) => db.$queryRaw<(EventPage & { powerText: string })[]>`
      SELECT e."seq", a."id" AS "recordId", a."powerText", e."details"->>'textSha256' AS "recorded"
        FROM (SELECT "seq", "details" FROM "Event" WHERE "action" = 'case.counsel.appeared' AND "seq" > ${after} ORDER BY "seq" LIMIT ${limit}) e
        LEFT JOIN "CounselAppearance" a ON a."representationId" = (e."details"->>'representationId')::uuid
       ORDER BY e."seq"`,
    take,
    (row) => { compare(row.recordId, row.recorded, powerTextSha256(row.powerText)); },
  );
  // The report an expert deposited as a text (lot 4هـ).
  await eachPage(
    (after, limit) => db.$queryRaw<(EventPage & { paragraphs: unknown })[]>`
      SELECT e."seq", r."id" AS "recordId", r."paragraphs", e."details"->>'textSha256' AS "recorded"
        FROM (SELECT "seq", "details" FROM "Event" WHERE "action" = 'case.expert.report-deposited' AND "seq" > ${after} ORDER BY "seq" LIMIT ${limit}) e
        LEFT JOIN "ExpertReport" r ON r."id" = (e."details"->>'reportId')::uuid
       ORDER BY e."seq"`,
    take,
    (row) => { compare(row.recordId, row.recorded, paragraphsSha256(row.paragraphs)); },
  );
  // What a brief claims (lot 4ط; R4I-3): its rows as they are now, by the hash of the event that filed them.
  let after = 0n;
  for (;;) {
    const filed = await db.$queryRaw<{ seq: bigint; recordId: string; claimsSha256: string }[]>`
      SELECT "seq", "details"->>'briefId' AS "recordId", "details"->>'claimsSha256' AS "claimsSha256"
        FROM "Event" WHERE "action" = 'case.claims.filed' AND "seq" > ${after} ORDER BY "seq" LIMIT ${take}`;
    const rows = await db.claim.findMany({ where: { briefId: { in: filed.map((f) => f.recordId) } }, select: { briefId: true, nature: true, amountCents: true, basis: true } });
    for (const event of filed) {
      const stated = rows.filter((r) => r.briefId === event.recordId).map((r) => ({ nature: r.nature, amountCents: r.amountCents === null ? null : Number(r.amountCents), description: r.basis }));
      compare(event.recordId, event.claimsSha256, claimsSha256(stated));
    }
    const last = filed.at(-1);
    if (!last || filed.length < take) break;
    after = last.seq;
  }
  return { checked, mismatches };
}
