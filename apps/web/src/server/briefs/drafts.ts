import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  BRIEF_KINDS,
  briefActOf,
  briefKindAllowed,
  canonicalJson,
  claimsAdmitted,
  claimsRequired,
  delegatingLawyers,
  isLawyerAssistantRole,
  SECURITY_POLICY,
  stripInvisible,
  type BriefClaim,
  type BriefKind,
  type Resource,
  type UserSubject,
} from '@mahkama/core';
import { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { caseSnapshot } from '../cases/snapshot';
import { createNotification } from '../notifications/service';
import { delegatingAssignment } from '../office/service';
import { claimsAdmittedIn, claimsFee, claimsOf, setBriefClaims, type ClaimsFee } from './claims';
import { lockBriefDraft } from './draft-lock';
import { docxParagraphs, inspectUpload, isArchiveRefusal, pastedParagraphs, uploadTitle } from '../uploads/inspect';

// «إيداع مذكرة» (Phase 4, lot 4ب; arts. 103, 628 and 631): a brief is drafted before it is filed, by whoever may file
// it in the file — counsel for the party he represents (ELECTRONIC), the registration clerk for a paper brief (PAPER) —
// and the draft is its author's alone (core: brief.draft.create, brief.draft.edit; the condition BRIEF_DRAFT_OWNED).
// Its text pasted or in Word is kept as numbered paragraphs; a PDF (and every paper scan) is kept as it is. Its
// exhibits each carry their type and their nature (art. 631). The bytes are stored under a generated name before any
// row points at them; what the draft holds is filed by the act (server/briefs/file.ts).

type Tx = Prisma.TransactionClient;

export const DOCUMENT_NATURES = ['ORIGINAL', 'CERTIFIED_COPY', 'PHOTOCOPY'] as const;

export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number; readonly code: ErrorCode };
const refuse = (status: number, code: ErrorCode): { ok: false; status: number; code: ErrorCode } => ({ ok: false, status, code });

export const CreateBody = z.strictObject({ partyId: z.uuid(), kind: z.enum(BRIEF_KINDS) });
export const TextBody = z.strictObject({ text: z.string().min(1).max(SECURITY_POLICY.applicationText.maxChars) });
export const MainQuery = z.strictObject({ name: z.string().min(1).max(255) });
export const ExhibitQuery = z.strictObject({
  name: z.string().min(1).max(255),
  title: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(SECURITY_POLICY.uploads.titleMaxChars)),
  nature: z.enum(DOCUMENT_NATURES),
});

const draftSelect = {
  id: true,
  caseFileId: true,
  partyId: true,
  ownerUserId: true,
  preparedByUserId: true,
  channel: true,
  kind: true,
  paragraphs: true,
  claims: true,
  mainStorageKey: true,
  mainSha256: true,
  mainByteSize: true,
  mainMediaType: true,
  createdAt: true,
  filedAt: true,
  exhibits: {
    where: { removedAt: null },
    orderBy: { position: 'asc' },
    select: { id: true, storageKey: true, sha256: true, byteSize: true, mediaType: true, title: true, declaredNature: true, position: true },
  },
} as const satisfies Prisma.BriefDraftSelect;
export type BriefDraftRow = Prisma.BriefDraftGetPayload<{ select: typeof draftSelect }>;

/** The draft as the core decides on it: its file as it is now, its author, its channel. Null for no such draft. */
export async function briefDraftResource(draftId: string, now: Date): Promise<Resource | null> {
  const draft = await getDb().briefDraft.findUnique({ where: { id: draftId }, select: { caseFileId: true, ownerUserId: true, preparedByUserId: true, channel: true, filedAt: true } });
  if (!draft) return null;
  const snapshot = await caseSnapshot(draft.caseFileId, now);
  return snapshot ? { kind: 'brief-draft', snapshot, ownerUserId: draft.ownerUserId, preparedByUserId: draft.preparedByUserId, channel: draft.channel, filed: draft.filedAt !== null } : null;
}

export async function loadBriefDraft(draftId: string): Promise<BriefDraftRow | null> {
  return getDb().briefDraft.findUnique({ where: { id: draftId }, select: draftSelect });
}

export function paragraphsOf(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : [];
}

type BriefContent = Pick<BriefDraftRow, 'kind' | 'partyId' | 'paragraphs' | 'claims' | 'mainSha256'> & { readonly exhibits: readonly Pick<BriefDraftRow['exhibits'][number], 'id' | 'sha256' | 'title' | 'declaredNature' | 'position'>[] };

/** The digest of all a brief's draft would file: what its lawyer read is what he signs (lot 4ي, R4J-1). */
export function briefContentDigest(draft: BriefContent): string {
  const { kind, partyId, mainSha256 } = draft;
  const exhibits = draft.exhibits.map((e) => ({ id: e.id, sha256: e.sha256, title: e.title, nature: e.declaredNature, position: e.position }));
  return sha256Hex(Buffer.from(canonicalJson({ kind, partyId, paragraphs: paragraphsOf(draft.paragraphs), claims: claimsOf(draft.claims), mainSha256, exhibits }), 'utf8'));
}

export interface BriefDraftView {
  readonly id: string;
  /** what the lawyer sends back with his signature: the draft as he was shown it (lot 4ي) */
  readonly contentSha256: string;
  readonly caseFileId: string;
  readonly partyId: string;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly kind: BriefKind;
  /** prepared by an assistant for the lawyer who files it (lot 4ي) */
  readonly prepared: boolean;
  readonly paragraphs: readonly string[];
  /** the claims it states (lot 4ط) */
  readonly claims: readonly BriefClaim[];
  readonly main: { readonly mediaType: string; readonly sha256: string; readonly byteSize: number } | null;
  readonly exhibits: readonly { readonly id: string; readonly title: string; readonly declaredNature: string; readonly mediaType: string; readonly sha256: string; readonly byteSize: number }[];
}

export function briefDraftView(draft: BriefDraftRow): BriefDraftView {
  return {
    id: draft.id,
    contentSha256: briefContentDigest(draft),
    caseFileId: draft.caseFileId,
    partyId: draft.partyId,
    channel: draft.channel,
    kind: draft.kind,
    prepared: draft.preparedByUserId !== null,
    paragraphs: paragraphsOf(draft.paragraphs),
    claims: claimsOf(draft.claims),
    main: draft.mainStorageKey && draft.mainSha256 && draft.mainMediaType && draft.mainByteSize !== null ? { mediaType: draft.mainMediaType, sha256: draft.mainSha256, byteSize: draft.mainByteSize } : null,
    exhibits: draft.exhibits.map((e) => ({ id: e.id, title: e.title, declaredNature: e.declaredNature, mediaType: e.mediaType, sha256: e.sha256, byteSize: e.byteSize })),
  };
}

/** The draft with the court fee its claims call for now; null when it owes none. */
export async function briefDraftDetail(draft: BriefDraftRow, now: Date): Promise<BriefDraftView & { readonly fee: ClaimsFee | null }> {
  const view = briefDraftView(draft);
  return { ...view, fee: await claimsFee(view.claims, now) };
}

/** The claims of the draft replaced as a whole (lot 4ط); none may be stated where none may be filed (art. 106; س117). */
export async function replaceBriefClaims(draft: BriefDraftRow, actor: EventActor, claims: readonly BriefClaim[], now: Date): Promise<Outcome<BriefDraftRow>> {
  if (claims.length > 0 && !(await claimsAdmittedIn(draft.caseFileId))) return refuse(409, 'CLAIMS_NOT_ADMITTED');
  if (!(await setBriefClaims(draft, actor, claims, now))) return refuse(409, 'DRAFT_CHANGED');
  const fresh = await loadBriefDraft(draft.id);
  return fresh ? { ok: true, value: fresh } : refuse(404, 'NOT_FOUND');
}

/**
 * A new draft in the file, for a party: counsel's for a party he represents; the registration clerk's for any party
 * of his court's file. The core has decided the subject may file a brief there (brief.draft.create).
 */
export async function createBriefDraft(
  subject: UserSubject,
  actor: EventActor,
  caseFileId: string,
  input: z.infer<typeof CreateBody>,
  now: Date,
): Promise<Outcome<{ draftId: string; channel: 'ELECTRONIC' | 'PAPER' }>> {
  const act = briefActOf(subject.role);
  // An assistant drafts for the lawyer who delegated him (lot 4ي): the draft is that lawyer's, who alone files it.
  const assistant = isLawyerAssistantRole(subject.role);
  if (!act && !assistant) return refuse(403, 'FORBIDDEN');
  const channel = act === 'case.brief.file-paper' ? 'PAPER' : 'ELECTRONIC';
  const snapshot = await caseSnapshot(caseFileId, now);
  const party = snapshot?.parties.find((p) => p.partyId === input.partyId);
  if (!party) return refuse(422, 'INVALID_INPUT');
  // Counsel drafts for the party he represents, never for another of the file (art. 103; memo, lot 4ب).
  const ownerUserId = assistant ? delegatingLawyers(subject).find((id) => party.counselUserIds.includes(id)) : subject.userId;
  if (ownerUserId === undefined || (channel === 'ELECTRONIC' && !party.counselUserIds.includes(ownerUserId))) return refuse(403, 'FORBIDDEN');
  // A counter claim is the defence's, the additional and corrective applications the claimant's (lot 4ط).
  if (!briefKindAllowed(input.kind, party.side)) return refuse(422, 'BRIEF_KIND_NOT_OF_PARTY');
  if (snapshot && claimsRequired(input.kind) && !claimsAdmitted(snapshot.kind, snapshot.status)) return refuse(409, 'CLAIMS_NOT_ADMITTED');
  return eventTransaction(async (tx) => {
    if (assistant && (await delegatingAssignment(tx, subject, ownerUserId)) === null) return refuse(404, 'NOT_FOUND');
    // What an assistant prepares counts against him, never against the lawyer's own drafts.
    const open = await tx.briefDraft.count({ where: { ...(assistant ? { preparedByUserId: subject.userId } : { ownerUserId, preparedByUserId: null }), caseFileId, filedAt: null } });
    if (open >= SECURITY_POLICY.briefs.maxOpenDraftsPerCase) return refuse(409, 'DRAFT_LIMIT');
    const draftId = randomUUID();
    await tx.briefDraft.create({ data: { id: draftId, caseFileId, partyId: input.partyId, ownerUserId, preparedByUserId: assistant ? subject.userId : null, channel, kind: input.kind, createdAt: now, updatedAt: now } });
    await appendEvent(tx, { action: 'brief.draft.created', details: { caseFileId, draftId, channel, ...(assistant ? { preparedForUserId: ownerUserId } : {}) }, caseFileId, actor });
    if (assistant) await createNotification(tx, { userId: ownerUserId, kind: 'INFORMATION', templateKey: 'notifications.office.brief-prepared', params: {}, targetPath: `/cases/${caseFileId}/briefs/new`, caseFileId });
    return { ok: true, value: { draftId, channel } } as const;
  });
}

async function recordUpdate(
  tx: Tx,
  draft: BriefDraftRow,
  actor: EventActor,
  part: 'TEXT' | 'MAIN' | 'EXHIBIT_ADDED' | 'EXHIBIT_REMOVED',
  paragraphs: number,
  now: Date,
  sha256?: string,
): Promise<void> {
  await tx.briefDraft.update({ where: { id: draft.id }, data: { updatedAt: now } });
  await appendEvent(tx, {
    action: 'brief.draft.updated',
    details: { caseFileId: draft.caseFileId, draftId: draft.id, part, paragraphs, ...(sha256 ? { sha256 } : {}) },
    caseFileId: draft.caseFileId,
    actor,
  });
}

/** The brief pasted as text (electronic drafts only): one numbered paragraph per line; it replaces a file uploaded. */
export async function pasteBriefText(draft: BriefDraftRow, actor: EventActor, text: string, now: Date): Promise<Outcome<BriefDraftView>> {
  if (draft.channel !== 'ELECTRONIC') return refuse(422, 'INVALID_INPUT');
  const paragraphs = pastedParagraphs(text);
  if (paragraphs.length === 0 || paragraphs.length > SECURITY_POLICY.applicationText.maxParagraphs) return refuse(422, 'INVALID_INPUT');
  const written = await eventTransaction(async (tx) => {
    if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
    await tx.briefDraft.update({
      where: { id: draft.id },
      data: { paragraphs, mainStorageKey: null, mainSha256: null, mainByteSize: null, mainMediaType: null },
    });
    await recordUpdate(tx, draft, actor, 'TEXT', paragraphs.length, now);
    return true;
  });
  if (!written) return refuse(409, 'DRAFT_CHANGED');
  const fresh = await loadBriefDraft(draft.id);
  return fresh ? { ok: true, value: briefDraftView(fresh) } : refuse(404, 'NOT_FOUND');
}

/**
 * Reserves what an upload stores in the draft, in one statement, before any byte is stored (review R4B-4): every byte
 * and every exhibit the draft ever stored counts, removed and replaced ones included, so that adding and removing, or
 * replacing a file, never stores more than the limits; requests racing on the draft cannot pass them together.
 */
async function reserve(draftId: string, byteSize: number, exhibit: boolean): Promise<boolean> {
  const exhibits = exhibit ? 1 : 0;
  const { maxStoredBytesPerDraft, maxExhibitsPerDraft } = SECURITY_POLICY.briefs;
  const updated = await getDb().$executeRaw`
    UPDATE "BriefDraft" SET "storedBytes" = "storedBytes" + ${byteSize}, "storedExhibits" = "storedExhibits" + ${exhibits}
    WHERE id = ${draftId}::uuid AND "filedAt" IS NULL
      AND "storedBytes" + ${byteSize} <= ${maxStoredBytesPerDraft} AND "storedExhibits" + ${exhibits} <= ${maxExhibitsPerDraft}`;
  return updated === 1;
}

function inspected(bytes: Uint8Array, name: string, accept: readonly ('pdf' | 'docx' | 'jpeg' | 'png')[]): Outcome<{ type: 'pdf' | 'docx' | 'jpeg' | 'png'; mediaType: string }> {
  if (bytes.byteLength === 0) return refuse(415, 'FILE_TYPE_MISMATCH');
  const result = inspectUpload(bytes, { declaredName: name, accept });
  if (result.ok) return { ok: true, value: { type: result.type, mediaType: result.mediaType } };
  if (result.reason === 'UNSAFE') return refuse(422, 'FILE_UNSAFE');
  return refuse(415, result.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED');
}

/**
 * The brief as a file: in Word (electronic), its numbered paragraphs, the file itself not kept; in PDF, kept as it is.
 * A paper brief is its scan, in PDF.
 */
export async function uploadBriefMain(draft: BriefDraftRow, actor: EventActor, name: string, bytes: Uint8Array, now: Date): Promise<Outcome<BriefDraftView>> {
  const type = inspected(bytes, name, draft.channel === 'ELECTRONIC' ? ['docx', 'pdf'] : ['pdf']);
  if (!type.ok) return type;
  let written: boolean;
  if (type.value.type === 'docx') {
    let paragraphs: string[];
    try {
      paragraphs = docxParagraphs(bytes);
    } catch (error) {
      if (isArchiveRefusal(error)) return refuse(422, 'FILE_UNSAFE');
      throw error;
    }
    if (paragraphs.length === 0) return refuse(422, 'INVALID_INPUT');
    written = await eventTransaction(async (tx) => {
      if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
      await tx.briefDraft.update({ where: { id: draft.id }, data: { paragraphs, mainStorageKey: null, mainSha256: null, mainByteSize: null, mainMediaType: null } });
      await recordUpdate(tx, draft, actor, 'MAIN', paragraphs.length, now, sha256Hex(bytes));
      return true;
    });
  } else {
    if (!(await reserve(draft.id, bytes.byteLength, false))) return refuse(409, 'DRAFT_DOCUMENT_LIMIT');
    const storageKey = `brief-drafts/${draft.id}/${randomUUID()}`;
    const sha256 = sha256Hex(bytes);
    // The bytes first: a row never points at a missing object.
    await documentStore().put(storageKey, bytes, type.value.mediaType);
    written = await eventTransaction(async (tx) => {
      if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
      await tx.briefDraft.update({
        where: { id: draft.id },
        data: { paragraphs: Prisma.DbNull, mainStorageKey: storageKey, mainSha256: sha256, mainByteSize: bytes.byteLength, mainMediaType: type.value.mediaType },
      });
      await recordUpdate(tx, draft, actor, 'MAIN', 0, now, sha256);
      return true;
    });
  }
  if (!written) return refuse(409, 'DRAFT_CHANGED');
  const fresh = await loadBriefDraft(draft.id);
  return fresh ? { ok: true, value: briefDraftView(fresh) } : refuse(404, 'NOT_FOUND');
}

/** An exhibit of the brief: a PDF or a picture, its type named and its nature declared (art. 631). */
export async function addBriefExhibit(
  draft: BriefDraftRow,
  actor: EventActor,
  query: z.infer<typeof ExhibitQuery>,
  bytes: Uint8Array,
  now: Date,
): Promise<Outcome<{ exhibitId: string }>> {
  const type = inspected(bytes, query.name, ['pdf', 'jpeg', 'png']);
  if (!type.ok) return type;
  if (!(await reserve(draft.id, bytes.byteLength, true))) return refuse(409, 'DRAFT_DOCUMENT_LIMIT');
  const exhibitId = randomUUID();
  const storageKey = `brief-drafts/${draft.id}/${exhibitId}`;
  const sha256 = sha256Hex(bytes);
  await documentStore().put(storageKey, bytes, type.value.mediaType);
  const title = query.title !== '' ? query.title : (uploadTitle(query.name) ?? query.name);
  const written = await eventTransaction(async (tx) => {
    if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
    const position = (await tx.briefDraftExhibit.count({ where: { draftId: draft.id } })) + 1;
    await tx.briefDraftExhibit.create({
      data: { id: exhibitId, draftId: draft.id, storageKey, sha256, byteSize: bytes.byteLength, mediaType: type.value.mediaType, title, declaredNature: query.nature, position, uploadedAt: now },
    });
    await recordUpdate(tx, draft, actor, 'EXHIBIT_ADDED', paragraphsOf(draft.paragraphs).length, now, sha256);
    return true;
  });
  if (!written) return refuse(409, 'DRAFT_CHANGED');
  return { ok: true, value: { exhibitId } };
}

export async function removeBriefExhibit(draft: BriefDraftRow, actor: EventActor, exhibitId: string, now: Date): Promise<Outcome<BriefDraftView>> {
  if (!draft.exhibits.some((e) => e.id === exhibitId)) return refuse(404, 'NOT_FOUND');
  const written = await eventTransaction(async (tx) => {
    if (!(await lockBriefDraft(tx, draft.id, actor))) return false;
    await tx.briefDraftExhibit.update({ where: { id: exhibitId }, data: { removedAt: now } });
    await recordUpdate(tx, draft, actor, 'EXHIBIT_REMOVED', paragraphsOf(draft.paragraphs).length, now);
    return true;
  });
  if (!written) return refuse(409, 'DRAFT_CHANGED');
  const fresh = await loadBriefDraft(draft.id);
  return fresh ? { ok: true, value: briefDraftView(fresh) } : refuse(404, 'NOT_FOUND');
}

/** The open drafts of the subject in the file, his own and those prepared for him, or those he prepares (lot 4ي), for the page that lists them. */
export async function openBriefDrafts(subject: UserSubject, caseFileId: string): Promise<readonly BriefDraftView[]> {
  const drafts = await getDb().briefDraft.findMany({ where: { ...(isLawyerAssistantRole(subject.role) ? { preparedByUserId: subject.userId, ownerUserId: { in: [...delegatingLawyers(subject)] } } : { ownerUserId: subject.userId }), caseFileId, filedAt: null }, orderBy: { createdAt: 'asc' }, select: draftSelect });
  return drafts.map(briefDraftView);
}
