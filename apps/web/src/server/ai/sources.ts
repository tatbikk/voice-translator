import 'server-only';
import type { AiSource, CaseSnapshot } from '@mahkama/core';
import { documentResourcesOf } from '../cases/resources';
import { getDb } from '../db';

// What the layer reads of a file (Phase 8, lot 8ب; F8-01): the numbered paragraphs of its documents and of the briefs filed in it, by
// their identifiers. This module alone reads the tables of a file, and those four only: neither the judge's private notes, nor a
// draft, nor a judgment not signed has a way in (tests/architecture/ai-layer.test.ts). A source is described first, for the core
// to decide; its text is read once it did.

export interface AiSourceRef {
  readonly kind: 'document' | 'brief';
  readonly id: string;
  /** the paragraphs asked for, from 1; all of them when absent */
  readonly paragraphs?: readonly number[];
}

export interface LoadedSource {
  readonly kind: 'document' | 'brief';
  readonly id: string;
  /** APPLICATION, or the kind of the brief */
  readonly what: string;
  readonly side: string;
  readonly paragraphs: readonly { readonly number: number; readonly text: string }[];
}

const idsOf = (refs: readonly AiSourceRef[], kind: AiSourceRef['kind']) => refs.filter((r) => r.kind === kind).map((r) => r.id);

/** Each source as the core decides on it, in the order asked; null for what is no document nor brief of this file. */
export async function describeSources(snapshot: CaseSnapshot, refs: readonly AiSourceRef[]): Promise<readonly (AiSource | null)[]> {
  const [documents, briefs] = await Promise.all([
    documentResourcesOf(snapshot, idsOf(refs, 'document')),
    getDb().brief.findMany({ where: { id: { in: idsOf(refs, 'brief') } }, select: { id: true, caseFileId: true, partyId: true, servedAt: true } }),
  ]);
  return refs.map((ref) => {
    if (ref.kind === 'document') return documents.find((d) => d.documentId === ref.id) ?? null;
    const brief = briefs.find((b) => b.id === ref.id);
    return brief ? { kind: 'case-brief', ...brief } : null;
  });
}

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : []);

/** The paragraphs of each source, in the order asked; null when one has no text, or not the paragraphs asked for. */
export async function readSources(caseFileId: string, refs: readonly AiSourceRef[]): Promise<readonly LoadedSource[] | null> {
  const db = getDb();
  const [documents, briefs] = await Promise.all([
    db.document.findMany({
      where: { id: { in: idsOf(refs, 'document') }, caseFileId },
      select: { id: true, docType: true, depositedByPartyId: true, paragraphs: { orderBy: { position: 'asc' }, select: { position: true, text: true } } },
    }),
    db.brief.findMany({ where: { id: { in: idsOf(refs, 'brief') }, caseFileId }, select: { id: true, kind: true, partyId: true, paragraphs: true } }),
  ]);
  const partyIds = [...documents.map((d) => d.depositedByPartyId), ...briefs.map((b) => b.partyId)].filter((id): id is string => id !== null);
  const sides = new Map((await db.caseParty.findMany({ where: { id: { in: partyIds }, caseFileId }, select: { id: true, side: true } })).map((p) => [p.id, p.side]));
  const loaded: LoadedSource[] = [];
  for (const ref of refs) {
    const document = ref.kind === 'document' ? documents.find((d) => d.id === ref.id) : undefined;
    const brief = ref.kind === 'brief' ? briefs.find((b) => b.id === ref.id) : undefined;
    const all = document ? document.paragraphs.map((p) => ({ number: p.position, text: p.text })) : textsOf(brief?.paragraphs).map((text, i) => ({ number: i + 1, text }));
    const asked = ref.paragraphs === undefined ? all : ref.paragraphs.map((n) => all.find((p) => p.number === n));
    const paragraphs = asked.filter((p) => p !== undefined);
    if (paragraphs.length === 0 || paragraphs.length !== asked.length) return null;
    // An application is the claimant's; the printed copy of one filed on paper names no party.
    const side = sides.get(document?.depositedByPartyId ?? brief?.partyId ?? '') ?? 'PLAINTIFF';
    loaded.push({ kind: ref.kind, id: ref.id, what: brief?.kind ?? document?.docType ?? '', side, paragraphs });
  }
  return loaded;
}

export interface SummarySource {
  readonly kind: 'document' | 'brief';
  readonly id: string;
  readonly what: string;
  readonly partyName: string;
  readonly side: string;
  readonly filedAt: Date;
  /** 0 for a PDF or a scan, whose text is not read yet (lot 8د) */
  readonly paragraphs: number;
}

/** What a summary may read of the file: its application, then the briefs filed, in their order. */
export async function summarySources(caseFileId: string): Promise<readonly SummarySource[]> {
  const db = getDb();
  const [documents, briefs, parties] = await Promise.all([
    db.document.findMany({
      where: { caseFileId, docType: 'APPLICATION', withdrawnAt: null },
      orderBy: { depositedAt: 'asc' },
      select: { id: true, docType: true, depositedAt: true, depositedByPartyId: true, _count: { select: { paragraphs: true } } },
    }),
    db.brief.findMany({ where: { caseFileId }, orderBy: { filedAt: 'asc' }, select: { id: true, kind: true, partyId: true, filedAt: true, paragraphs: true } }),
    db.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true, side: true } }),
  ]);
  const party = (id: string | null) => parties.find((p) => p.id === id);
  return [
    ...documents.map((d) => ({ kind: 'document' as const, id: d.id, what: d.docType, filedAt: d.depositedAt, paragraphs: d._count.paragraphs, partyId: d.depositedByPartyId })),
    ...briefs.map((b) => ({ kind: 'brief' as const, id: b.id, what: b.kind, filedAt: b.filedAt, paragraphs: textsOf(b.paragraphs).length, partyId: b.partyId })),
  ].map(({ partyId, ...source }) => ({ ...source, partyName: party(partyId)?.displayName ?? '', side: party(partyId)?.side ?? 'PLAINTIFF' }));
}
