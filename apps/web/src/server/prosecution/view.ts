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
  /** her conclusions came after her time: marked (art. 20) */
  readonly late: boolean;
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
  readonly judgment: { readonly date: string; readonly competent: boolean; readonly operative: string; readonly documentId: string } | null;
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
  const p = await db.prosecutionPresentation.findFirst({ where: { caseFileId: snapshot.caseFileId, supersededAt: null } });
  if (!p) return null;
  return {
    presentedAt: p.presentedAt,
    briefs: p.briefIds.length,
    receivedAt: p.receivedAt,
    requestedAt: p.requestedAt,
    requestedDays: p.requestedDays,
    grantedDays: p.grantedDays,
    limit: p.grantedAt !== null ? limitView(await reviewLimitOf(db, snapshot.caseFileId), now) : null,
    concludedAt: p.concludedAt,
    conclusionsDocumentId: p.conclusionsDocumentId,
    late: p.concludedLate === true,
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
  const limit = await getDb().timeLimit.findFirst({ where: { caseFileId: snapshot.caseFileId, ruleCode: 'INCOMPETENCE_RULING' }, select: { lastDay: true, endsAt: true, status: true } });
  // Ruled on before the brief was served, the plea is known, the brief still not: its author and itself stay unnamed.
  const readsBrief = plea.brief !== null && incompetenceVisible(subject, snapshot, { brief: plea.brief, judged: false });
  return {
    mode: plea.mode,
    raisedOn: plea.raisedOn.toISOString().slice(0, 10),
    confirmedAt: plea.confirmedAt,
    brief: plea.brief && readsBrief ? { id: plea.brief.id, partyName: plea.brief.party.displayName, served: plea.brief.servedAt !== null } : null,
    limit: limitView(limit, now),
    judgment:
      plea.judgmentDate !== null && plea.competent !== null && plea.operative !== null && plea.judgmentDocumentId !== null
        ? { date: plea.judgmentDate.toISOString().slice(0, 10), competent: plea.competent, operative: plea.operative, documentId: plea.judgmentDocumentId }
        : null,
  };
}
