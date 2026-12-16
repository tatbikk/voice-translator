import 'server-only';
import { lawArticles, moroccoDay } from '@mahkama/core';
import { getDb } from '../db';
import { appendEvent, eventTransaction } from '../events/append';
import { createNotification } from '../notifications/service';

// The month counter (art. 104, para. 3: «يتعين على القاضي المقرر أن يحيل القضية من جديد إلى الجلسة داخل أجل لا يتعدى شهرا
// واحدا، إذا لم تكن جاهزة»; Phase 4, lot 4ج; س105, provisional). At its lapse the worker tells the rapporteur of the file
// and the president of its court, once: its event, written under the lock of the limit, is the mark (the limit itself is
// written by the applier alone, review IR-10); the president sees it among his indicators. Nothing else:
// the law attaches no effect to the lapse, and the file is not closed.

const MONTH = 'RETURN_TO_HEARING';
const LAPSED = 'case.month-counter.lapsed';
/** The most counters one tick tells of: the rest wait for the next. */
const BATCH = 100;

/** Tells of every month counter run out and not told yet; returns how many. */
export async function runMonthCounterLapses(now: Date): Promise<number> {
  const due = await getDb().$queryRaw<{ id: string }[]>`
    SELECT t."id" FROM "TimeLimit" t
     WHERE t."ruleCode" = ${MONTH} AND t."status" = 'RUNNING' AND t."endsAt" <= ${now}
       AND EXISTS (SELECT 1 FROM "CaseFile" f WHERE f."id" = t."caseFileId" AND f."status"::text IN ('IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'))
       AND NOT EXISTS (SELECT 1 FROM "Event" e WHERE e."action" = ${LAPSED} AND e."details"->>'timeLimitId' = t."id"::text)
     ORDER BY t."endsAt" ASC LIMIT ${BATCH}`;
  let told = 0;
  for (const { id } of due) {
    const done = await eventTransaction(async (tx) => {
      // Locked and read again: two workers never tell twice.
      await tx.$queryRaw`SELECT id FROM "TimeLimit" WHERE id = ${id}::uuid FOR UPDATE`;
      const limit = await tx.timeLimit.findUnique({
        where: { id },
        select: {
          status: true,
          endsAt: true,
          caseFile: { select: { id: true, number: true, code: true, year: true, courtId: true, rapporteurUserId: true } },
        },
      });
      if (!limit || limit.status !== 'RUNNING' || limit.endsAt.getTime() > now.getTime()) return false;
      const told = await tx.event.findFirst({ where: { action: LAPSED, details: { path: ['timeLimitId'], equals: id } }, select: { seq: true } });
      if (told) return false;
      const file = limit.caseFile;
      await appendEvent(tx, { action: LAPSED, details: { caseFileId: file.id, timeLimitId: id }, caseFileId: file.id, actor: null, legalBasis: lawArticles(104) });
      const president = await tx.roleAssignment.findFirst({ where: { role: 'COURT_PRESIDENT', courtId: file.courtId, revokedAt: null }, orderBy: { createdAt: 'asc' }, select: { userId: true } });
      const params = { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, day: moroccoDay(limit.endsAt) };
      for (const userId of new Set([file.rapporteurUserId, president?.userId].filter((u): u is string => typeof u === 'string'))) {
        await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.case.month-lapsed', params, targetPath: `/cases/${file.id}`, caseFileId: file.id });
      }
      return true;
    });
    if (done) told += 1;
  }
  return told;
}

/** A file of the court whose month counter ran out, for the president's indicators (س105). */
export interface LapsedMonthCounter {
  readonly caseFileId: string;
  readonly number: string;
  readonly lastDay: string;
}

/** The files of the court in preparation whose month counter ran out (the case not declared ready), latest first. */
export async function lapsedMonthCounters(courtId: string, now: Date): Promise<readonly LapsedMonthCounter[]> {
  const rows = await getDb().timeLimit.findMany({
    // A file declared ready since (or further on) no longer waits for the rapporteur: a counter that lapsed stays elapsed,
    // the act meeting only a running one (review R4C-4). The latest lapses first.
    where: { ruleCode: MONTH, status: 'RUNNING', endsAt: { lte: now }, caseFile: { courtId, status: { in: ['IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'] } } },
    orderBy: { endsAt: 'desc' },
    take: BATCH,
    select: { lastDay: true, caseFile: { select: { id: true, number: true, code: true, year: true } } },
  });
  return rows.map((r) => ({ caseFileId: r.caseFile.id, number: `${String(r.caseFile.number)}/${String(r.caseFile.code)}/${String(r.caseFile.year)}`, lastDay: r.lastDay }));
}
