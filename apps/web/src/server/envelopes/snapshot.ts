import 'server-only';
import { SERVICE_ENVELOPE_PURPOSES, type EnvelopeFact, type EnvelopeSnapshot } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';

// The snapshot of an envelope (packages/core, EnvelopeSnapshot): what the core needs to decide the bailiff's acts on it
// (Phase 3, lot 6أ). Built from the database for every request; the bailiff sees nothing else of the file.

type Db = Pick<Prisma.TransactionClient, 'envelope'>;

/** The envelope's status as the core reads it: a result of the certificate, or superseded while ready, is done. */
function coreStatus(status: string): EnvelopeSnapshot['status'] {
  if (status === 'READY' || status === 'DISPATCHED' || status === 'IN_PROGRESS') return status;
  return 'DONE';
}

export async function envelopeSnapshot(envelopeId: string, db: Db = getDb()): Promise<EnvelopeSnapshot | null> {
  const row = await db.envelope.findUnique({
    where: { id: envelopeId },
    select: { id: true, caseFileId: true, purpose: true, agentUserId: true, status: true, acceptedAt: true, caseFile: { select: { courtId: true } } },
  });
  if (!row) return null;
  const facts: EnvelopeFact[] = [];
  if (row.acceptedAt) facts.push('ACCEPTED');
  return {
    envelopeId: row.id,
    caseFileId: row.caseFileId,
    courtId: row.caseFile.courtId,
    purpose: (SERVICE_ENVELOPE_PURPOSES as readonly string[]).includes(row.purpose) ? 'SERVICE' : 'ENFORCEMENT',
    agentUserId: row.agentUserId,
    status: coreStatus(row.status),
    facts,
    deadlines: [],
  };
}
