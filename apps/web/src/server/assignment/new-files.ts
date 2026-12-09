import 'server-only';
import { authorize, holdsActionRole, type AuthorizationContext, type IndicativeDeadline, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { caseSnapshot } from '../cases/snapshot';
import { indicativeOf } from '../cases/indicative';
import { PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';

// «ملفات جديدة» (the conception, lines 341 and 345; Phase 3, lot 4b): the files assigned to the rapporteur
// by an act of station 3 that he has not opened since his latest assignment, each «لم يفتح بعد» with the
// day of its assignment and its indicative deadline, the longest assigned first, a page at a time. A file
// assigned before the assignment log existed is not new. The box is the rapporteur's alone: the roles
// that open a file from it (case.file.open), and each file of the page confirmed by the core.

export interface NewFileItem {
  readonly caseFileId: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly assignedAt: Date;
  readonly indicative: IndicativeDeadline | null;
}

/** The box, or null for a role that has none. */
export async function newFilesOf(subject: UserSubject, context: AuthorizationContext & { now: Date }, page = 1): Promise<Page<NewFileItem> | null> {
  if (!holdsActionRole(subject, 'case.file.open') || !subject.courtId) return null;
  const db = getDb();
  const now = context.now;
  const user = subject.userId;
  const court = subject.courtId;
  const read = await readPage(
    PAGE_SIZE.newFiles,
    page,
    async () =>
      Number(
        (
          await db.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM "CaseFile" f
             CROSS JOIN LATERAL (SELECT max(a."createdAt") AS at FROM "RapporteurAssignment" a WHERE a."caseFileId" = f.id AND a."assignedUserId" = ${user}::uuid) l
             WHERE f."rapporteurUserId" = ${user}::uuid AND f."courtId" = ${court}::uuid AND l.at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM "CaseOpening" o WHERE o."caseFileId" = f.id AND o."userId" = ${user}::uuid AND o."openedAt" >= l.at)`
        )[0]?.n ?? 0,
      ),
    (window) =>
      db.$queryRaw<{ id: string; number: number; code: number; year: number; caseType: string | null; registeredAt: Date | null; assignedAt: Date }[]>`
        SELECT f.id, f.number, f.code, f.year, f."caseType", f."registeredAt", l.at AS "assignedAt" FROM "CaseFile" f
         CROSS JOIN LATERAL (SELECT max(a."createdAt") AS at FROM "RapporteurAssignment" a WHERE a."caseFileId" = f.id AND a."assignedUserId" = ${user}::uuid) l
         WHERE f."rapporteurUserId" = ${user}::uuid AND f."courtId" = ${court}::uuid AND l.at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM "CaseOpening" o WHERE o."caseFileId" = f.id AND o."userId" = ${user}::uuid AND o."openedAt" >= l.at)
         ORDER BY l.at ASC, f.id ASC
         OFFSET ${window.skip} LIMIT ${window.take}`,
  );
  const rows: NewFileItem[] = [];
  for (const f of read.rows) {
    const snapshot = await caseSnapshot(f.id, now);
    if (!snapshot || !authorize(subject, 'case.file.open', { kind: 'case', snapshot }, context).allowed) continue;
    rows.push({ caseFileId: f.id, number: f.number, code: f.code, year: f.year, assignedAt: f.assignedAt, indicative: await indicativeOf(f, now) });
  }
  return withRows(read, rows);
}
