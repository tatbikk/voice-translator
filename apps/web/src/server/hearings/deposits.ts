import 'server-only';
import { briefVisible, documentVisible, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { DECIDED_LISTING } from './resource';

// «ما أودع منذ الجلسة السابقة» (study, line 489; Phase 5, lot 5أ): the briefs and the documents deposited in a file since its last
// hearing, else since it was registered, each as the core lets the reader see it. Kinds, names of parties and dates: no text.

export interface Deposit {
  readonly kind: 'BRIEF' | 'DOCUMENT';
  /** the kind of brief, or of document */
  readonly code: string;
  readonly partyName: string | null;
  readonly at: Date;
  /** a brief served (art. 6); null for a document */
  readonly served: boolean | null;
  /** a brief filed once the case was declared ready: the court takes no account of it (art. 106) */
  readonly afterReady: boolean;
}

/** The last hearing of the file a decision was taken in, before the one given: a file only moved had none there. */
export async function previousHearingOf(caseFileId: string, before: { readonly hearingId: string; readonly startsAt: Date }, db: Pick<Prisma.TransactionClient, 'hearingListing'> = getDb()): Promise<Date | null> {
  const last = await db.hearingListing.findFirst({
    where: { caseFileId, hearingId: { not: before.hearingId }, ...DECIDED_LISTING, hearing: { startsAt: { lt: before.startsAt } } },
    orderBy: { hearing: { startsAt: 'desc' } },
    select: { hearing: { select: { startsAt: true } } },
  });
  return last?.hearing.startsAt ?? null;
}

export async function depositsSince(subject: UserSubject, snapshot: CaseSnapshot, since: Date | null): Promise<Deposit[]> {
  const db = getDb();
  const { caseFileId } = snapshot;
  // Without a hearing before it: since the file was registered, the application itself left out.
  const from = since ?? (await db.caseFile.findUnique({ where: { id: caseFileId }, select: { registeredAt: true } }))?.registeredAt ?? new Date(0);
  const [briefs, documents, parties] = await Promise.all([
    db.brief.findMany({ where: { caseFileId, filedAt: { gt: from } }, select: { id: true, partyId: true, kind: true, filedAt: true, servedAt: true, filedAfterReady: true } }),
    db.document.findMany({
      // What a brief carries is told with it; a paper brief's scan is its document.
      where: { caseFileId, generated: false, withdrawnAt: null, depositedAt: { gt: from }, briefId: null, briefFiledAs: { is: null }, ...(since === null ? { docType: { not: 'APPLICATION' } } : {}) },
      select: { id: true, docType: true, visibility: true, depositedAt: true, depositedByUserId: true, addresseePartyId: true, depositedByPartyId: true },
    }),
    db.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } }),
  ]);
  const name = new Map(parties.map((p) => [p.id, p.displayName]));
  return [
    ...briefs.filter((b) => briefVisible(subject, snapshot, b)).map((b): Deposit => ({ kind: 'BRIEF', code: b.kind, partyName: name.get(b.partyId) ?? null, at: b.filedAt, served: b.servedAt !== null, afterReady: b.filedAfterReady })),
    ...documents
      .filter((d) => documentVisible(subject, snapshot, d.visibility, d.id, d.depositedByUserId, d.addresseePartyId, d.depositedByPartyId))
      .map((d): Deposit => ({ kind: 'DOCUMENT', code: d.docType, partyName: d.depositedByPartyId ? (name.get(d.depositedByPartyId) ?? null) : null, at: d.depositedAt, served: null, afterReady: false })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
}
