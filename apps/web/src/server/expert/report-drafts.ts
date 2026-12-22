import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SECURITY_POLICY, stripInvisible, type Resource, type UserSubject } from '@mahkama/core';
import { Prisma } from '@/generated/prisma/client';
import type { SessionContext } from '../auth/sessions';
import { paragraphsOf, TextBody, type Outcome } from '../briefs/drafts';
import { caseSnapshot } from '../cases/snapshot';
import { clock } from '../clock';
import { getDb } from '../db';
import { sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { fail, ok, type ErrorCode } from '../http/responses';
import { docxParagraphs, inspectUpload, isArchiveRefusal, pastedParagraphs, uploadTitle } from '../uploads/inspect';

// The expert's report before he deposits it (Phase 4, lot 4هـ; arts. 124 and 631; ت-227: «بلصق نصه أو بتحميله ملف Word»):
// a draft of his own, on his open mission (core: case.mission.report-draft.create and .edit), read by nobody else. Its text
// pasted or in Word is kept as numbered paragraphs, or its PDF as it is, with its annexes; the bytes are stored under a
// generated name before any row points at them, within the limits of a brief's draft (review R4B-4).

type Tx = Prisma.TransactionClient;
const refuse = (status: number, code: ErrorCode): { ok: false; status: number; code: ErrorCode } => ({ ok: false, status, code });

export { TextBody };
export const MainQuery = z.strictObject({ name: z.string().min(1).max(255) });
export const AnnexQuery = z.strictObject({
  name: z.string().min(1).max(255),
  title: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(SECURITY_POLICY.uploads.titleMaxChars)),
});
export const DraftParams = z.strictObject({ draftId: z.uuid() });
/** The query of an upload, its fields checked by the handler, so that a field missing is a 422, not a 404. */
export const UploadParams = z.strictObject({ draftId: z.uuid(), name: z.string().max(400).optional(), title: z.string().max(400).optional() });
export const draftWrites = (session: SessionContext | null) => ({ key: `report-drafts:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.briefs.writesPerSession });

const draftSelect = {
  id: true,
  caseFileId: true,
  investigationId: true,
  ownerUserId: true,
  paragraphs: true,
  mainStorageKey: true,
  mainSha256: true,
  mainByteSize: true,
  mainMediaType: true,
  filedAt: true,
  annexes: { where: { removedAt: null }, orderBy: { position: 'asc' }, select: { id: true, sha256: true, byteSize: true, mediaType: true, title: true } },
} as const satisfies Prisma.ExpertReportDraftSelect;
type DraftRow = Prisma.ExpertReportDraftGetPayload<{ select: typeof draftSelect }>;

/** The draft as the core decides on it: its file as it is now, its author; null for a draft of a mission no longer the file's. */
export async function reportDraftResource(draftId: string, now: Date): Promise<Resource | null> {
  const db = getDb();
  const draft = await db.expertReportDraft.findUnique({ where: { id: draftId }, select: { caseFileId: true, investigationId: true, ownerUserId: true, filedAt: true } });
  if (!draft) return null;
  const latest = await db.investigation.findFirst({ where: { caseFileId: draft.caseFileId, latest: true }, select: { id: true } });
  if (latest?.id !== draft.investigationId) return null;
  const snapshot = await caseSnapshot(draft.caseFileId, now);
  return snapshot ? { kind: 'report-draft', snapshot, ownerUserId: draft.ownerUserId, filed: draft.filedAt !== null } : null;
}

export interface ReportDraftView {
  readonly id: string;
  readonly paragraphs: readonly string[];
  readonly main: { readonly mediaType: string; readonly sha256: string; readonly byteSize: number } | null;
  readonly annexes: readonly { readonly id: string; readonly title: string; readonly mediaType: string; readonly sha256: string; readonly byteSize: number }[];
}

function toView(draft: DraftRow): ReportDraftView {
  return {
    id: draft.id,
    paragraphs: paragraphsOf(draft.paragraphs),
    main: draft.mainStorageKey && draft.mainSha256 && draft.mainMediaType && draft.mainByteSize !== null ? { mediaType: draft.mainMediaType, sha256: draft.mainSha256, byteSize: draft.mainByteSize } : null,
    annexes: draft.annexes.map((a) => ({ id: a.id, title: a.title, mediaType: a.mediaType, sha256: a.sha256, byteSize: a.byteSize })),
  };
}

const load = (draftId: string) => getDb().expertReportDraft.findUnique({ where: { id: draftId }, select: draftSelect });

/** The open draft of the expert on his mission, for his page. */
export async function openReportDraft(subject: UserSubject, investigationId: string): Promise<ReportDraftView | null> {
  const draft = await getDb().expertReportDraft.findFirst({ where: { investigationId, ownerUserId: subject.userId, filedAt: null }, orderBy: { createdAt: 'asc' }, select: draftSelect });
  return draft ? toView(draft) : null;
}

/** The draft of the report of the mission: the one already open, or a new one. The core has decided the expert may draft it. */
export async function createReportDraft(subject: UserSubject, actor: EventActor, caseFileId: string, now: Date): Promise<Outcome<{ draftId: string }>> {
  return eventTransaction(async (tx) => {
    // The measure is locked: two requests at once open one draft.
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Investigation" WHERE "caseFileId" = ${caseFileId}::uuid AND latest AND "expertUserId" = ${subject.userId}::uuid
      AND ("reportDepositedAt" IS NULL OR EXISTS (SELECT 1 FROM "ExpertReportReturn" r WHERE r."investigationId" = "Investigation".id AND r."supplementedAt" IS NULL)) FOR UPDATE`;
    const investigationId = rows[0]?.id;
    if (!investigationId) return refuse(404, 'NOT_FOUND');
    const open = await tx.expertReportDraft.findFirst({ where: { investigationId, ownerUserId: subject.userId, filedAt: null }, select: { id: true } });
    if (open) return { ok: true, value: { draftId: open.id } } as const;
    const draftId = randomUUID();
    await tx.expertReportDraft.create({ data: { id: draftId, caseFileId, investigationId, ownerUserId: subject.userId, createdAt: now, updatedAt: now } });
    await appendEvent(tx, { action: 'expert.report-draft.created', details: { caseFileId, draftId }, caseFileId, actor });
    return { ok: true, value: { draftId } } as const;
  });
}

/** Writes in the draft while it is not deposited, and records it; false once it is. */
async function write(
  draft: DraftRow,
  actor: EventActor,
  part: 'TEXT' | 'MAIN' | 'ANNEX_ADDED' | 'ANNEX_REMOVED',
  paragraphs: number,
  now: Date,
  sha256: string | null,
  change: (tx: Tx) => Promise<unknown>,
): Promise<Outcome<ReportDraftView>> {
  const written = await eventTransaction(async (tx) => {
    // Locked against the deposit of the same draft: what the report signed is what the draft held.
    const [row] = await tx.$queryRaw<{ filedAt: Date | null }[]>`SELECT "filedAt" FROM "ExpertReportDraft" WHERE id = ${draft.id}::uuid FOR UPDATE`;
    if (!row || row.filedAt !== null) return false;
    await change(tx);
    await tx.expertReportDraft.update({ where: { id: draft.id }, data: { updatedAt: now } });
    await appendEvent(tx, {
      action: 'expert.report-draft.updated',
      details: { caseFileId: draft.caseFileId, draftId: draft.id, part, paragraphs, ...(sha256 !== null ? { sha256 } : {}) },
      caseFileId: draft.caseFileId,
      actor,
    });
    return true;
  });
  const fresh = written ? await load(draft.id) : null;
  return fresh ? { ok: true, value: toView(fresh) } : refuse(404, 'NOT_FOUND');
}

/** The report pasted as text: one numbered paragraph per line; it replaces a file uploaded. */
async function pasteText(draft: DraftRow, actor: EventActor, text: string, now: Date): Promise<Outcome<ReportDraftView>> {
  const paragraphs = pastedParagraphs(text);
  if (paragraphs.length === 0 || paragraphs.length > SECURITY_POLICY.applicationText.maxParagraphs) return refuse(422, 'INVALID_INPUT');
  return write(draft, actor, 'TEXT', paragraphs.length, now, null, (tx) =>
    tx.expertReportDraft.update({ where: { id: draft.id }, data: { paragraphs, mainStorageKey: null, mainSha256: null, mainByteSize: null, mainMediaType: null } }),
  );
}

/** The same write for the demo data (seed-expert.ts), which has no session: the text of the draft of this author. */
export async function pasteReportText(draftId: string, actor: EventActor, text: string, now: Date): Promise<Outcome<ReportDraftView>> {
  const draft = await load(draftId);
  return draft && draft.ownerUserId === actor.userId ? pasteText(draft, actor, text, now) : refuse(404, 'NOT_FOUND');
}

/** Reserves what an upload stores in the draft, in one statement, before any byte is stored (as a brief's: review R4B-4). */
async function reserve(draftId: string, byteSize: number, annex: boolean): Promise<boolean> {
  const annexes = annex ? 1 : 0;
  const { maxStoredBytesPerDraft, maxExhibitsPerDraft } = SECURITY_POLICY.briefs;
  const updated = await getDb().$executeRaw`
    UPDATE "ExpertReportDraft" SET "storedBytes" = "storedBytes" + ${byteSize}, "storedAnnexes" = "storedAnnexes" + ${annexes}
    WHERE id = ${draftId}::uuid AND "filedAt" IS NULL
      AND "storedBytes" + ${byteSize} <= ${maxStoredBytesPerDraft} AND "storedAnnexes" + ${annexes} <= ${maxExhibitsPerDraft}`;
  return updated === 1;
}

function inspected(bytes: Uint8Array, name: string, accept: readonly ('pdf' | 'docx' | 'jpeg' | 'png')[]): Outcome<{ type: 'pdf' | 'docx' | 'jpeg' | 'png'; mediaType: string }> {
  if (bytes.byteLength === 0) return refuse(415, 'FILE_TYPE_MISMATCH');
  const result = inspectUpload(bytes, { declaredName: name, accept });
  if (result.ok) return { ok: true, value: { type: result.type, mediaType: result.mediaType } };
  if (result.reason === 'UNSAFE') return refuse(422, 'FILE_UNSAFE');
  return refuse(415, result.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED');
}

/** The report as a file: in Word, its numbered paragraphs, the file itself not kept; in PDF, kept as it is. */
async function uploadMain(draft: DraftRow, actor: EventActor, name: string, bytes: Uint8Array, now: Date): Promise<Outcome<ReportDraftView>> {
  const type = inspected(bytes, name, ['docx', 'pdf']);
  if (!type.ok) return type;
  if (type.value.type === 'docx') {
    let paragraphs: string[];
    try {
      paragraphs = docxParagraphs(bytes);
    } catch (error) {
      if (isArchiveRefusal(error)) return refuse(422, 'FILE_UNSAFE');
      throw error;
    }
    if (paragraphs.length === 0) return refuse(422, 'INVALID_INPUT');
    return write(draft, actor, 'MAIN', paragraphs.length, now, sha256Hex(bytes), (tx) =>
      tx.expertReportDraft.update({ where: { id: draft.id }, data: { paragraphs, mainStorageKey: null, mainSha256: null, mainByteSize: null, mainMediaType: null } }),
    );
  }
  if (!(await reserve(draft.id, bytes.byteLength, false))) return refuse(409, 'DRAFT_DOCUMENT_LIMIT');
  const storageKey = `report-drafts/${draft.id}/${randomUUID()}`;
  const sha256 = sha256Hex(bytes);
  await documentStore().put(storageKey, bytes, type.value.mediaType);
  return write(draft, actor, 'MAIN', 0, now, sha256, (tx) =>
    tx.expertReportDraft.update({
      where: { id: draft.id },
      data: { paragraphs: Prisma.DbNull, mainStorageKey: storageKey, mainSha256: sha256, mainByteSize: bytes.byteLength, mainMediaType: type.value.mediaType },
    }),
  );
}

/** An annex of the report: a PDF or a picture, with its title. */
async function addAnnex(draft: DraftRow, actor: EventActor, query: z.infer<typeof AnnexQuery>, bytes: Uint8Array, now: Date): Promise<Outcome<ReportDraftView>> {
  const type = inspected(bytes, query.name, ['pdf', 'jpeg', 'png']);
  if (!type.ok) return type;
  if (!(await reserve(draft.id, bytes.byteLength, true))) return refuse(409, 'DRAFT_DOCUMENT_LIMIT');
  const id = randomUUID();
  const storageKey = `report-drafts/${draft.id}/${id}`;
  const sha256 = sha256Hex(bytes);
  await documentStore().put(storageKey, bytes, type.value.mediaType);
  const title = query.title !== '' ? query.title : (uploadTitle(query.name) ?? query.name);
  return write(draft, actor, 'ANNEX_ADDED', paragraphsOf(draft.paragraphs).length, now, sha256, async (tx) => {
    const position = (await tx.expertReportAnnex.count({ where: { draftId: draft.id } })) + 1;
    await tx.expertReportAnnex.create({ data: { id, draftId: draft.id, storageKey, sha256, byteSize: bytes.byteLength, mediaType: type.value.mediaType, title, position, uploadedAt: now } });
  });
}

async function removeAnnex(draft: DraftRow, actor: EventActor, annexId: string, now: Date): Promise<Outcome<ReportDraftView>> {
  if (!draft.annexes.some((a) => a.id === annexId)) return refuse(404, 'NOT_FOUND');
  return write(draft, actor, 'ANNEX_REMOVED', paragraphsOf(draft.paragraphs).length, now, null, (tx) => tx.expertReportAnnex.update({ where: { id: annexId }, data: { removedAt: now } }));
}

// ---------------------------------------------------------------------------
// What the routes of a draft share: the draft the endpoint authorized, read again for its handler, and its answer.

async function withDraft(draftId: string, session: SessionContext | null, fn: (draft: DraftRow, actor: EventActor, now: Date) => Promise<Outcome<unknown>>): Promise<Response> {
  const draft = await load(draftId);
  if (!draft || !session?.subject || draft.ownerUserId !== session.subject.userId) return fail(404, 'NOT_FOUND');
  const outcome = await fn(draft, session.actor, clock.now());
  return outcome.ok ? ok(outcome.value) : fail(outcome.status, outcome.code);
}

export const answerText = (draftId: string, session: SessionContext | null, text: string) => withDraft(draftId, session, (draft, actor, now) => pasteText(draft, actor, text, now));
export const answerMain = (draftId: string, session: SessionContext | null, name: string, bytes: Uint8Array) => withDraft(draftId, session, (draft, actor, now) => uploadMain(draft, actor, name, bytes, now));
export const answerAnnex = (draftId: string, session: SessionContext | null, query: z.infer<typeof AnnexQuery>, bytes: Uint8Array) =>
  withDraft(draftId, session, (draft, actor, now) => addAnnex(draft, actor, query, bytes, now));
export const answerAnnexRemoval = (draftId: string, session: SessionContext | null, annexId: string) => withDraft(draftId, session, (draft, actor, now) => removeAnnex(draft, actor, annexId, now));
