import 'server-only';
import { briefVisible, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';

// The briefs the prosecution may declare that her conclusions mention (F4-22; س69; Phase 5, lot 5أ): those of the file not served
// yet that she may read. The act checks each again (cases/executors.ts, declareMentions).

export interface MentionableBrief {
  readonly id: string;
  readonly kind: string;
  readonly partyName: string;
  readonly filedAt: Date;
}

export async function mentionableBriefs(subject: UserSubject, snapshot: CaseSnapshot): Promise<MentionableBrief[]> {
  const briefs = await getDb().brief.findMany({
    where: { caseFileId: snapshot.caseFileId, servedAt: null },
    orderBy: { filedAt: 'asc' },
    select: { id: true, kind: true, filedAt: true, servedAt: true, partyId: true, party: { select: { displayName: true } } },
  });
  return briefs.filter((b) => briefVisible(subject, snapshot, b)).map((b) => ({ id: b.id, kind: b.kind, partyName: b.party.displayName, filedAt: b.filedAt }));
}
