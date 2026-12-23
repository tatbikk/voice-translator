import 'server-only';
import { authorize, type AuthorizationContext, type CaseSnapshot, type TimeLimitRuleSet, type UserSubject } from '@mahkama/core';
import { limitsReadable } from '../cases/limits-read';
import { scopesWhere } from '../cases/scope';
import { caseSnapshot } from '../cases/snapshot';
import { limitView, type LimitView } from '../cases/view';
import { getDb } from '../db';
import { emptyPage, PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';
import { timeLimitRulesById } from '../rules/store';

// «تقويم الآجال» (conception, line 177; arts. 602 and 639; Phase 4, lot 4ك): the running limits of every file the lawyer may open, the
// nearest first, a page at a time, each explained. Which limits he may read is the rule of his file's page (limits-read.ts); the
// core decides each file of the page shown.

export interface CalendarRow extends LimitView {
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
}

export async function deadlineCalendar(subject: UserSubject, context: AuthorizationContext, page = 1): Promise<Page<CalendarRow>> {
  if (!authorize(subject, 'deadlines.calendar.view', undefined, context).allowed || !context.now) return emptyPage(PAGE_SIZE.calendar);
  const now = context.now;
  const db = getDb();
  const where = { status: 'RUNNING' as const, endsAt: { gt: now }, caseFile: scopesWhere(subject, now), AND: [await limitsReadable(subject)] };
  const limits = await readPage(PAGE_SIZE.calendar, page, () => db.timeLimit.count({ where }), (window) =>
    db.timeLimit.findMany({
      where,
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      ...window,
      include: { party: { select: { displayName: true } }, caseFile: { select: { number: true, code: true, year: true } } },
    }),
  );
  const snapshots = new Map<string, CaseSnapshot | null>();
  const tables = new Map<string, TimeLimitRuleSet | null>();
  const rows: CalendarRow[] = [];
  for (const limit of limits.rows) {
    if (!snapshots.has(limit.caseFileId)) snapshots.set(limit.caseFileId, await caseSnapshot(limit.caseFileId, now));
    const snapshot = snapshots.get(limit.caseFileId) ?? null;
    if (!snapshot || !authorize(subject, 'case.view', { kind: 'case', snapshot }, context).allowed) continue;
    if (!tables.has(limit.ruleSetId)) tables.set(limit.ruleSetId, await timeLimitRulesById(limit.ruleSetId));
    rows.push({ ...limitView(limit, limit.party?.displayName ?? null, tables.get(limit.ruleSetId) ?? null), caseFileId: limit.caseFileId, number: limit.caseFile });
  }
  return withRows(limits, rows);
}
