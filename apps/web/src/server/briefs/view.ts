import 'server-only';
import { briefVisible, documentVisible, onCourtSide, type BriefKind, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import { serviceChannelsOf } from '../cases/summons';
import { paragraphsOf } from './drafts';
import { textSha256 } from './text-hash';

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
  readonly kind: BriefKind;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly filedAt: Date;
  readonly served: boolean;
  /** when the rapporteur served it (lot 4ج) */
  readonly servedAt: Date | null;
  /** filed once the case was declared ready: marked, never served (art. 106, paras. 2 and 3) */
  readonly afterReady: boolean;
  /** the hash of its numbered paragraphs (F4-07), when it has a text */
  readonly textSha256: string | null;
  /** how each party ticked was served, for the court's side alone: its channel and the state of its envelope */
  readonly service: readonly BriefServiceView[];
  readonly paragraphs: readonly string[];
  readonly documentId: string | null;
  /** the place of the original of a paper brief: the court's and the filer's to read */
  readonly paperOriginalLocation: string | null;
  readonly exhibits: readonly BriefExhibitView[];
  /** what it claims, one by one, and the court fee paid with it (lot 4ط) */
  readonly claims: readonly { readonly id: string; readonly category: string; readonly nature: string; readonly amountCents: bigint | null; readonly description: string | null }[];
  readonly feePaid: { readonly amountCents: bigint; readonly operationRef: string; readonly paidAt: Date } | null;
}

export interface BriefServiceView {
  readonly partyId: string;
  readonly partyName: string;
  readonly channel: string;
  /** READY (for «تنفيذ»), DISPATCHED, SERVED…: the envelope's status */
  readonly status: string;
  readonly servedAt: Date | null;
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
  filedAfterReady: true,
  serviceDocumentId: true,
  claims: { orderBy: { amountCents: { sort: 'desc', nulls: 'last' } }, select: { id: true, category: true, nature: true, amountCents: true, basis: true } },
  feePayment: { select: { amountCents: true, operationRef: true, paidAt: true } },
  exhibits: { orderBy: { depositedAt: 'asc' }, select: { id: true, title: true, declaredNature: true, mediaType: true, sha256: true, visibility: true, depositedByUserId: true, addresseePartyId: true, depositedByPartyId: true } },
} as const;

type BriefRow = Awaited<ReturnType<typeof readBriefs>>[number];
function readBriefs(caseFileId: string, briefId?: string) {
  return getDb().brief.findMany({ where: { caseFileId, ...(briefId ? { id: briefId } : {}) }, orderBy: { filedAt: 'asc' }, select: briefSelect });
}

function toView(subject: UserSubject, snapshot: CaseSnapshot, brief: BriefRow, names: ReadonlyMap<string, string>, envelopes: readonly EnvelopeRow[]): BriefView {
  const paragraphs = paragraphsOf(brief.paragraphs);
  return {
    id: brief.id,
    partyId: brief.partyId,
    partyName: names.get(brief.partyId) ?? '',
    kind: brief.kind,
    channel: brief.channel,
    filedAt: brief.filedAt,
    served: brief.servedAt !== null,
    servedAt: brief.servedAt,
    afterReady: brief.filedAfterReady,
    textSha256: paragraphs.length > 0 ? textSha256(paragraphs) : null,
    service: onCourtSide(subject, snapshot)
      ? envelopes
          .filter((e) => brief.serviceDocumentId !== null && e.documentId === brief.serviceDocumentId)
          .map((e) => ({ partyId: e.partyId, partyName: names.get(e.partyId) ?? '', channel: e.channel, status: e.status, servedAt: e.servedAt ?? e.deemedServedAt }))
      : [],
    paragraphs,
    documentId: brief.documentId,
    paperOriginalLocation: brief.paperOriginalLocation,
    exhibits: brief.exhibits
      .filter((d) => documentVisible(subject, snapshot, d.visibility, d.id, d.depositedByUserId, d.addresseePartyId, d.depositedByPartyId))
      .map((d) => ({ documentId: d.id, title: d.title, declaredNature: d.declaredNature, mediaType: d.mediaType, sha256: d.sha256 })),
    claims: brief.claims.map((c) => ({ id: c.id, category: c.category, nature: c.nature, amountCents: c.amountCents, description: c.basis })),
    feePaid: brief.feePayment,
  };
}

type EnvelopeRow = Awaited<ReturnType<typeof readEnvelopes>>[number];
/** The envelopes of the briefs served in the file (lot 4ج). */
function readEnvelopes(caseFileId: string) {
  return getDb().envelope.findMany({
    where: { caseFileId, purpose: 'BRIEF' },
    orderBy: { createdAt: 'asc' },
    select: { partyId: true, documentId: true, channel: true, status: true, servedAt: true, deemedServedAt: true },
  });
}

async function partyNames(caseFileId: string): Promise<Map<string, string>> {
  const parties = await getDb().caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } });
  return new Map(parties.map((p) => [p.id, p.displayName]));
}

/** The briefs of the file the subject reads, in the order they were filed. */
export async function briefsOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<readonly BriefView[]> {
  const briefs = (await readBriefs(snapshot.caseFileId)).filter((b) => briefVisible(subject, snapshot, { id: b.id, partyId: b.partyId, servedAt: b.servedAt }));
  if (briefs.length === 0) return [];
  const [names, envelopes] = await Promise.all([partyNames(snapshot.caseFileId), readEnvelopes(snapshot.caseFileId)]);
  return briefs.map((b) => toView(subject, snapshot, b, names, envelopes));
}

/** One brief of the file, or null when it does not exist or the subject may not read it. */
export async function briefOf(subject: UserSubject, snapshot: CaseSnapshot, briefId: string): Promise<BriefView | null> {
  const [brief] = await readBriefs(snapshot.caseFileId, briefId);
  if (!brief || !briefVisible(subject, snapshot, { id: brief.id, partyId: brief.partyId, servedAt: brief.servedAt })) return null;
  return toView(subject, snapshot, brief, await partyNames(snapshot.caseFileId), await readEnvelopes(snapshot.caseFileId));
}

/** A party the rapporteur may tick in «تبليغ المذكرة» or name in «منح أجل للتعقيب» (lot 4ج). */
export interface ExchangeParty {
  readonly id: string;
  readonly name: string;
  readonly side: string;
  /** served in an account now: at once, by the act (conception, line 268: «مميزا بلون ظاهر») */
  readonly electronic: boolean;
}

/** The parties of the file with how each is served now, for the court's side alone; null for anyone else. */
export async function exchangePartiesOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<readonly ExchangeParty[] | null> {
  if (!onCourtSide(subject, snapshot)) return null;
  const db = getDb();
  const rows = await db.caseParty.findMany({ where: { caseFileId: snapshot.caseFileId }, orderBy: { position: 'asc' }, select: { id: true, displayName: true, side: true } });
  const channels = await serviceChannelsOf(db, snapshot.caseFileId, snapshot, rows.map((r) => r.id));
  return rows.map((r) => ({ id: r.id, name: r.displayName, side: r.side, electronic: channels.get(r.id) === 'ELECTRONIC' }));
}
