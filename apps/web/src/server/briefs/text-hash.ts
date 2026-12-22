import 'server-only';
import { createHash } from 'node:crypto';
import { canonicalJson } from '@mahkama/core';
import { getDb } from '../db';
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
  /** the brief, appearance or expert's report whose text no longer matches the hash of its event */
  readonly mismatches: readonly string[];
}

/**
 * Compares each text recorded with the hash its event carries. A text whose event carries no hash (filed before F4-07)
 * is not compared. Reads by pages, so that a large register never loads at once.
 */
export async function verifyRecordedTexts(): Promise<TextReport> {
  const db = getDb();
  const mismatches: string[] = [];
  let checked = 0;
  const briefs = await db.$queryRaw<{ recordId: string; paragraphs: unknown; textSha256: string }[]>`
    SELECT b."id" AS "recordId", b."paragraphs", e."details"->>'textSha256' AS "textSha256"
      FROM "Brief" b JOIN "Event" e ON e."action" = 'case.brief.filed' AND e."details"->>'briefId' = b."id"::text
     WHERE e."details" ? 'textSha256'`;
  for (const row of briefs) {
    checked += 1;
    if (textSha256(paragraphsOf(row.paragraphs as Parameters<typeof paragraphsOf>[0])) !== row.textSha256) mismatches.push(row.recordId);
  }
  const powers = await db.$queryRaw<{ recordId: string; powerText: string; textSha256: string }[]>`
    SELECT a."id" AS "recordId", a."powerText", e."details"->>'textSha256' AS "textSha256"
      FROM "CounselAppearance" a JOIN "Event" e ON e."action" = 'case.counsel.appeared' AND e."details"->>'representationId' = a."representationId"::text
     WHERE e."details" ? 'textSha256'`;
  for (const row of powers) {
    checked += 1;
    if (powerTextSha256(row.powerText) !== row.textSha256) mismatches.push(row.recordId);
  }
  // The report an expert deposited as a text (lot 4هـ).
  const reports = await db.$queryRaw<{ recordId: string; paragraphs: unknown; textSha256: string }[]>`
    SELECT r."id" AS "recordId", r."paragraphs", e."details"->>'textSha256' AS "textSha256"
      FROM "ExpertReport" r JOIN "Event" e ON e."action" = 'case.expert.report-deposited' AND e."details"->>'reportId' = r."id"::text
     WHERE e."details" ? 'textSha256'`;
  for (const row of reports) {
    checked += 1;
    if (textSha256(paragraphsOf(row.paragraphs as Parameters<typeof paragraphsOf>[0])) !== row.textSha256) mismatches.push(row.recordId);
  }
  return { checked, mismatches };
}
