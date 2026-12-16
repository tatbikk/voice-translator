import 'server-only';
import { briefVisible, documentVisible, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { paragraphsOf } from './drafts';

// What a brief shows (Phase 4, lot 4ب): to whoever reads it by the core (briefVisible: the court and the side that filed
// it until it is served, س74), its kind, channel, date, numbered paragraphs or the document it was filed as, and its
// exhibits each as the core lets the reader see that document. A brief the reader may not read does not exist for him.

export interface BriefExhibitView {
  readonly documentId: string;
  readonly title: string | null;
  readonly declaredNature: string | null;
  readonly mediaType: string;
  readonly sha256: string;
}

export interface BriefView {
  readonly id: string;
  readonly partyId: string;
  readonly partyName: string;
  readonly kind: 'REPLY' | 'REJOINDER' | 'POST_EXPERTISE';
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly filedAt: Date;
  readonly served: boolean;
  readonly paragraphs: readonly string[];
  readonly documentId: string | null;
  /** the place of the original of a paper brief: the court's and the filer's to read */
  readonly paperOriginalLocation: string | null;
  readonly exhibits: readonly BriefExhibitView[];
}

const briefSelect = {
  id: true,
  partyId: true,
  kind: true,
  channel: true,
  filedAt: true,
  servedAt: true,
  paragraphs: true,
  documentId: true,
  paperOriginalLocation: true,
  exhibits: { orderBy: { depositedAt: 'asc' }, select: { id: true, title: true, declaredNature: true, mediaType: true, sha256: true, visibility: true, depositedByUserId: true, addresseePartyId: true, depositedByPartyId: true } },
} as const;

type BriefRow = Awaited<ReturnType<typeof readBriefs>>[number];
function readBriefs(caseFileId: string, briefId?: string) {
  return getDb().brief.findMany({ where: { caseFileId, ...(briefId ? { id: briefId } : {}) }, orderBy: { filedAt: 'asc' }, select: briefSelect });
}

function toView(subject: UserSubject, snapshot: CaseSnapshot, brief: BriefRow, names: ReadonlyMap<string, string>): BriefView {
  return {
    id: brief.id,
    partyId: brief.partyId,
    partyName: names.get(brief.partyId) ?? '',
    kind: brief.kind,
    channel: brief.channel,
    filedAt: brief.filedAt,
    served: brief.servedAt !== null,
    paragraphs: paragraphsOf(brief.paragraphs),
    documentId: brief.documentId,
    paperOriginalLocation: brief.paperOriginalLocation,
    exhibits: brief.exhibits
      .filter((d) => documentVisible(subject, snapshot, d.visibility, d.id, d.depositedByUserId, d.addresseePartyId, d.depositedByPartyId))
      .map((d) => ({ documentId: d.id, title: d.title, declaredNature: d.declaredNature, mediaType: d.mediaType, sha256: d.sha256 })),
  };
}

async function partyNames(caseFileId: string): Promise<Map<string, string>> {
  const parties = await getDb().caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } });
  return new Map(parties.map((p) => [p.id, p.displayName]));
}

/** The briefs of the file the subject reads, in the order they were filed. */
export async function briefsOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<readonly BriefView[]> {
  const briefs = (await readBriefs(snapshot.caseFileId)).filter((b) => briefVisible(subject, snapshot, { partyId: b.partyId, servedAt: b.servedAt }));
  if (briefs.length === 0) return [];
  const names = await partyNames(snapshot.caseFileId);
  return briefs.map((b) => toView(subject, snapshot, b, names));
}

/** One brief of the file, or null when it does not exist or the subject may not read it. */
export async function briefOf(subject: UserSubject, snapshot: CaseSnapshot, briefId: string): Promise<BriefView | null> {
  const [brief] = await readBriefs(snapshot.caseFileId, briefId);
  if (!brief || !briefVisible(subject, snapshot, { partyId: brief.partyId, servedAt: brief.servedAt })) return null;
  return toView(subject, snapshot, brief, await partyNames(snapshot.caseFileId));
}
