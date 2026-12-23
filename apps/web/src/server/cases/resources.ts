import 'server-only';
import type { CaseSnapshot, Resource } from '@mahkama/core';
import { getDb } from '../db';
import { envelopeSnapshot } from '../envelopes/snapshot';
import { caseSnapshot } from './snapshot';

// Resource loaders of the case routes: what authorize() decides on. A file or a
// document that does not exist answers null, which the endpoint turns into the
// same 404 as a refusal.

export async function caseResource(caseFileId: string, now: Date): Promise<Resource | null> {
  const snapshot = await caseSnapshot(caseFileId, now);
  return snapshot ? { kind: 'case', snapshot } : null;
}

const DOCUMENT_ACCESS = { id: true, visibility: true, depositedByUserId: true, addresseePartyId: true, depositedByPartyId: true } as const;

/**
 * The documents of the file among those named, as the core decides who reads each. The depositor with the visibility: the
 * application as uploaded in Word is his and the court's (decision 71); and the party a summons or a warning's copy is addressed to
 * (lot 5د); the party that filed a brief not yet served (lot 4ب).
 */
export async function documentResourcesOf(snapshot: CaseSnapshot, documentIds: readonly string[]): Promise<Extract<Resource, { kind: 'case-document' }>[]> {
  const rows = await getDb().document.findMany({ where: { id: { in: [...documentIds] }, caseFileId: snapshot.caseFileId }, select: DOCUMENT_ACCESS });
  return rows.map((doc) => ({
    kind: 'case-document',
    snapshot,
    visibility: doc.visibility,
    documentId: doc.id,
    depositorUserId: doc.depositedByUserId,
    addresseePartyId: doc.addresseePartyId,
    depositorPartyId: doc.depositedByPartyId,
  }));
}

export async function documentResource(caseFileId: string, documentId: string, now: Date): Promise<Resource | null> {
  if ((await getDb().document.count({ where: { id: documentId, caseFileId } })) === 0) return null;
  const snapshot = await caseSnapshot(caseFileId, now);
  return snapshot ? ((await documentResourcesOf(snapshot, [documentId]))[0] ?? null) : null;
}

/** A document asked for by the expert of the file's mission (lot 4هـ): the core decides it on the mission in the snapshot. */
export async function missionDocumentResource(caseFileId: string, documentId: string, now: Date): Promise<Resource | null> {
  const snapshot = await caseSnapshot(caseFileId, now);
  return snapshot ? { kind: 'mission-document', snapshot, documentId } : null;
}

/** An envelope, as the core reads it to decide the bailiff's access and acts (lot 6أ). */
export async function envelopeResource(envelopeId: string): Promise<Resource | null> {
  const snapshot = await envelopeSnapshot(envelopeId);
  return snapshot ? { kind: 'envelope', snapshot } : null;
}
