import 'server-only';
import { standsFor, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';

// The legal aid of a party (art. 119: «ما لم يكن مستفيدا من المساعدة القضائية»; conception, line 413; س47, decision 147; Phase 4, lot
// 4ك): the decisions registered for the parties the subject stands for, told in their own space; an opponent never reads one here.
export interface LegalAid {
  readonly partyId: string;
  readonly partyName: string;
  readonly reference: string;
  /** YYYY-MM-DD */
  readonly grantedOn: string;
}

export async function legalAidOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<LegalAid[]> {
  const parties = snapshot.parties.map((p) => p.partyId).filter((id) => standsFor(subject, snapshot, id));
  if (parties.length === 0) return [];
  const rows = await getDb().legalAidGrant.findMany({
    where: { caseFileId: snapshot.caseFileId, partyId: { in: parties } },
    orderBy: [{ grantedOn: 'asc' }, { id: 'asc' }],
    select: { partyId: true, reference: true, grantedOn: true, party: { select: { displayName: true } } },
  });
  return rows.map((r) => ({ partyId: r.partyId, partyName: r.party.displayName, reference: r.reference, grantedOn: r.grantedOn.toISOString().slice(0, 10) }));
}
