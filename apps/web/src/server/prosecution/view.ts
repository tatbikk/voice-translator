import 'server-only';
import { incompetenceVisible, presentationVisible, type CaseSnapshot, type PleaKnown, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { reviewLimitOf } from './acts';

// What the file shows of its presentation to the prosecution, and of the plea of incompetence (Phase 4, lot 4ز; ت-266, ت-316).
// The presentation and her time: to the court's side and to her (core presentationVisible). The track of the plea, one for the
// file with its counter: to whoever may know of it (core incompetenceVisible): never an opponent before the brief it was made
// in is served on him (س74). null for anyone else, as when there is none.

export interface LimitView {
  readonly lastDay: string;
  readonly endsAt: Date;
  readonly state: 'RUNNING' | 'LAPSED' | 'MET' | 'CLOSED';
}

export interface PresentationView {
  readonly presentedAt: Date;
  readonly briefs: number;
  readonly receivedAt: Date | null;
  readonly requestedAt: Date | null;
  readonly requestedDays: number | null;
  readonly grantedDays: number | null;
  /** her time to read the file, from her receipt (art. 20), once fixed */
  readonly limit: LimitView | null;
  readonly concludedAt: Date | null;
  readonly conclusionsDocumentId: string | null;
  /** her conclusions on this presentation came after her time: marked (art. 20) */
  readonly late: boolean;
  /** every written conclusions she filed in the file, each late or not by its own moment (R4G-4) */
  readonly conclusions: readonly { readonly documentId: string; readonly filedAt: Date; readonly late: boolean }[];
}

export interface IncompetenceTrack {
  readonly mode: 'PLEA' | 'EX_OFFICIO';
  /** the day it was raised, YYYY-MM-DD */
  readonly raisedOn: string;
  readonly confirmedAt: Date;
  /** the brief it was made in, to whoever reads it, and who filed it */
  readonly brief: { readonly id: string; readonly partyName: string; readonly served: boolean } | null;
  /** the eight days of the court (art. 27, para. 3) */
  readonly limit: LimitView | null;
  readonly judgment: { readonly date: string; readonly competent: boolean; readonly operative: string; /** its printed copy, once the worker printed it */ readonly copyDocumentId: string | null } | null;
}

function limitView(limit: { lastDay: string; endsAt: Date; status: string } | null, now: Date): LimitView | null {
  if (!limit) return null;
  const state = limit.status === 'MET' || limit.status === 'CLOSED' ? limit.status : limit.status === 'RUNNING' && limit.endsAt.getTime() > now.getTime() ? 'RUNNING' : 'LAPSED';
  return { lastDay: limit.lastDay, endsAt: limit.endsAt, state };
}

/** The presentation in force of the file to the prosecution; null for whoever does not follow it, and when there is none. */
export async function presentationOf(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<PresentationView | null> {
  if (!presentationVisible(subject, snapshot)) return null;
  const db = getDb();
  const { caseFileId } = snapshot;
  const all = await db.prosecutionPresentation.findMany({ where: { caseFileId }, orderBy: { presentedAt: 'desc' } });
  const p = all.find((x) => x.supersededAt === null);
  if (!p) return null;
  // Late or not is read from the limit as it stands, so that an outage recorded since counts (art. 639), and from the
  // presentation in force when each was filed.
  const limits = new Map(await Promise.all(all.map(async (x) => [x.id, await reviewLimitOf(db, caseFileId, x)] as const)));
  const lateAt = (moment: Date): boolean => {
    const then = all.find((x) => x.presentedAt.getTime() <= moment.getTime() && (x.supersededAt === null || x.supersededAt.getTime() > moment.getTime()));
    const limit = then ? limits.get(then.id) : undefined;
    return Boolean(limit) && (limit?.endsAt.getTime() ?? 0) <= moment.getTime();
  };
  const filed = await db.document.findMany({ where: { caseFileId, docType: 'PROSECUTION_CONCLUSIONS', generated: false, withdrawnAt: null }, orderBy: { depositedAt: 'asc' }, select: { id: true, depositedAt: true } });
  const late = p.concludedAt !== null && lateAt(p.concludedAt);
  const limit = limitView(limits.get(p.id) ?? null, now);
  return {
    presentedAt: p.presentedAt,
    briefs: p.briefIds.length,
    receivedAt: p.receivedAt,
    requestedAt: p.requestedAt,
    requestedDays: p.requestedDays,
    grantedDays: p.grantedDays,
    // Met by her conclusions, even when an outage recorded since lengthened it.
    limit: limit && p.concludedAt !== null && !late ? { ...limit, state: 'MET' } : limit,
    concludedAt: p.concludedAt,
    conclusionsDocumentId: p.conclusionsDocumentId,
    late,
    conclusions: filed.map((d) => ({ documentId: d.id, filedAt: d.depositedAt, late: lateAt(d.depositedAt) })),
  };
}

type PleaRow = NonNullable<Awaited<ReturnType<typeof pleaRow>>>;
const pleaRow = (caseFileId: string) =>
  getDb().incompetencePlea.findUnique({ where: { caseFileId }, include: { brief: { select: { id: true, partyId: true, servedAt: true, party: { select: { displayName: true } } } } } });
const knownOf = (plea: PleaRow): PleaKnown => ({ brief: plea.brief, judged: plea.judgedAt !== null });

/** Whether the subject may know of the plea of the file, and so read its limit; false when there is none. */
export async function pleaKnownTo(subject: UserSubject, snapshot: CaseSnapshot): Promise<boolean> {
  const plea = await pleaRow(snapshot.caseFileId);
  return plea !== null && incompetenceVisible(subject, snapshot, knownOf(plea));
}

/** «مسار الدفع بعدم الاختصاص النوعي» of the file (conception, line 447). */
export async function incompetenceTrackOf(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<IncompetenceTrack | null> {
  const plea = await pleaRow(snapshot.caseFileId);
  if (!plea || !incompetenceVisible(subject, snapshot, knownOf(plea))) return null;
  const ruling = limitView(await getDb().timeLimit.findFirst({ where: { caseFileId: snapshot.caseFileId, ruleCode: 'INCOMPETENCE_RULING' }, select: { lastDay: true, endsAt: true, status: true } }), now);
  // Met or not by the date of the judgment, whenever it was entered (R4G-5).
  const judgedOn = plea.judgmentDate?.toISOString().slice(0, 10);
  const limit: LimitView | null = ruling && judgedOn !== undefined ? { ...ruling, state: judgedOn <= ruling.lastDay ? 'MET' : 'LAPSED' } : ruling;
  const copy = plea.judgmentDocumentId === null ? null : await getDb().document.findFirst({ where: { caseFileId: snapshot.caseFileId, attestsDocumentId: plea.judgmentDocumentId, docType: 'ORDER_COPY', withdrawnAt: null }, select: { id: true } });
  // Ruled on before the brief was served, the plea is known, the brief still not: its author and itself stay unnamed.
  const readsBrief = plea.brief !== null && incompetenceVisible(subject, snapshot, { brief: plea.brief, judged: false });
  return {
    mode: plea.mode,
    raisedOn: plea.raisedOn.toISOString().slice(0, 10),
    confirmedAt: plea.confirmedAt,
    brief: plea.brief && readsBrief ? { id: plea.brief.id, partyName: plea.brief.party.displayName, served: plea.brief.servedAt !== null } : null,
    limit,
    judgment:
      plea.judgmentDate !== null && plea.competent !== null && plea.operative !== null
        ? { date: plea.judgmentDate.toISOString().slice(0, 10), competent: plea.competent, operative: plea.operative, copyDocumentId: copy?.id ?? null }
        : null,
  };
}
