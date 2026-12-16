import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { DocumentVisibility, LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { documentStore } from './store';

// Storing and reading the documents of a file. The bytes go to the store under
// a generated key; the table keeps the hash, which never changes afterwards
// (a database trigger refuses it), and a document is never deleted.

export interface StoreDocumentInput {
  readonly caseFileId: string;
  readonly bytes: Uint8Array;
  readonly mediaType: 'application/pdf';
  readonly docType: string;
  readonly title?: string | null;
  readonly visibility: DocumentVisibility;
  /** the party a document of visibility ADDRESSEE is addressed to (lot 5د) */
  readonly addresseePartyId?: string | null;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly declaredNature: 'ORIGINAL' | 'CERTIFIED_COPY' | 'PHOTOCOPY' | null;
  readonly generated: boolean;
  readonly simulated?: boolean;
  readonly depositedByUserId: string | null;
  readonly depositedByPartyId: string | null;
  readonly actor?: EventActor | null;
}

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** A document of a file, its bytes already in the store under `storageKey`. */
export interface CaseDocumentRow {
  readonly id: string;
  readonly caseFileId: string;
  readonly storageKey: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly mediaType: string;
  readonly docType: string;
  readonly title: string | null;
  readonly declaredNature: 'ORIGINAL' | 'CERTIFIED_COPY' | 'PHOTOCOPY' | null;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly paperOriginalLocation?: string | null;
  readonly pageCount?: number | null;
  readonly depositedByUserId: string | null;
  readonly depositedByPartyId: string | null;
  readonly depositedAt: Date;
  readonly generated: boolean;
  readonly simulated: boolean;
  readonly visibility: DocumentVisibility;
  readonly attestsDocumentId?: string | null;
  /** the party a document of visibility ADDRESSEE is addressed to (lot 5د) */
  readonly addresseePartyId?: string | null;
  /** the brief this document is an exhibit of (lot 4ب) */
  readonly briefId?: string | null;
}

/**
 * The one place a document joins a file (review P2-A-11): its row and its
 * document.stored event, in the caller's transaction. The bytes are in the
 * store first: a row never points at a missing object.
 */
export async function createCaseDocument(
  tx: Prisma.TransactionClient,
  row: CaseDocumentRow,
  event: { readonly actor?: EventActor | null; readonly legalBasis?: LegalBasis | null },
): Promise<void> {
  await tx.document.create({
    data: {
      id: row.id,
      caseFileId: row.caseFileId,
      storageKey: row.storageKey,
      sha256: row.sha256,
      byteSize: row.byteSize,
      mediaType: row.mediaType,
      docType: row.docType,
      title: row.title,
      declaredNature: row.declaredNature,
      channel: row.channel,
      paperOriginalLocation: row.paperOriginalLocation ?? null,
      pageCount: row.pageCount ?? null,
      depositedByUserId: row.depositedByUserId,
      depositedByPartyId: row.depositedByPartyId,
      depositedAt: row.depositedAt,
      generated: row.generated,
      simulated: row.simulated,
      visibility: row.visibility,
      attestsDocumentId: row.attestsDocumentId ?? null,
      addresseePartyId: row.addresseePartyId ?? null,
      briefId: row.briefId ?? null,
    },
  });
  await appendEvent(tx, {
    action: 'document.stored',
    details: { documentId: row.id, sha256: row.sha256, byteSize: row.byteSize, generated: row.generated, docType: row.docType },
    caseFileId: row.caseFileId,
    actor: event.actor ?? null,
    legalBasis: event.legalBasis ?? null,
  });
}

export async function storeDocument(input: StoreDocumentInput): Promise<{ id: string; sha256: string }> {
  const id = randomUUID();
  const sha256 = sha256Hex(input.bytes);
  const storageKey = `cases/${input.caseFileId}/${id}`;
  // The bytes first: a row never points at a missing object. An object without
  // its row is unreachable, since the store is never listed.
  await documentStore().put(storageKey, input.bytes, input.mediaType);
  await eventTransaction((tx) =>
    createCaseDocument(
      tx,
      {
        id,
        caseFileId: input.caseFileId,
        storageKey,
        sha256,
        byteSize: input.bytes.byteLength,
        mediaType: input.mediaType,
        docType: input.docType,
        title: input.title ?? null,
        declaredNature: input.declaredNature,
        channel: input.channel,
        depositedByUserId: input.depositedByUserId,
        depositedByPartyId: input.depositedByPartyId,
        depositedAt: clock.now(),
        generated: input.generated,
        simulated: input.simulated ?? false,
        visibility: input.visibility,
        addresseePartyId: input.addresseePartyId ?? null,
      },
      { actor: input.actor ?? null },
    ),
  );
  return { id, sha256 };
}

export interface StoredDocument {
  readonly id: string;
  readonly caseFileId: string;
  readonly sha256: string;
  readonly mediaType: string;
  readonly docType: string;
  readonly visibility: DocumentVisibility;
  readonly storageKey: string;
}

export async function documentRow(caseFileId: string, documentId: string): Promise<StoredDocument | null> {
  const row = await getDb().document.findFirst({
    where: { id: documentId, caseFileId },
    select: { id: true, caseFileId: true, sha256: true, mediaType: true, docType: true, visibility: true, storageKey: true },
  });
  return row;
}

/** The current bytes of a document and their hash (which may differ from the stored hash if the object was altered). */
export async function documentBytes(doc: Pick<StoredDocument, 'storageKey'>): Promise<{ bytes: Uint8Array; sha256: string } | null> {
  const bytes = await documentStore().get(doc.storageKey);
  return bytes ? { bytes, sha256: sha256Hex(bytes) } : null;
}
