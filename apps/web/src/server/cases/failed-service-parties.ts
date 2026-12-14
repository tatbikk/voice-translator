import 'server-only';
import { authorize, holdsCaseAct, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { partyMeets, type LookupResult } from './service-failure';

// «الأطراف الذين تعذر تبليغهم» (Phase 3, lot 6ج; art. 86; decision 105): the parties of the file for whom one of the three acts of
// impossible service is granted to the subject, each with the acts that party itself meets. A read: the acts go through their
// routes (case.address.lookup, case.service.failure-minutes, case.service.exhausted). The core decides first, on the act
// and on the file; then the party's own facts, as the server checks them again at the act.

export const FAILURE_ACTS = ['case.address.lookup', 'case.service.failure-minutes', 'case.service.exhausted'] as const;
export type FailureAct = (typeof FAILURE_ACTS)[number];

export interface FailedServiceParty {
  readonly partyId: string;
  readonly name: string;
  /** the acts the subject may take for this party now */
  readonly acts: readonly FailureAct[];
  /** what came of the look-up as recorded, null before it */
  readonly lookup: LookupResult | null;
  readonly minuted: boolean;
}

export async function failedServiceParties(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<FailedServiceParty[]> {
  const env = getEnv();
  const context = { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
  const granted = FAILURE_ACTS.filter((code) => authorize(subject, code, { kind: 'case', snapshot }, context).allowed);
  // The state of the procedures stays in view of those who take them on the file (the file's rapporteur, the
  // notification clerk of its court), as the core says, while a party is in them, though no act is theirs at that
  // moment (the look-up done, the minutes awaited): a display only, the acts above remain the core's.
  const takesPart = FAILURE_ACTS.some((code) => holdsCaseAct(subject, snapshot, code));
  if (granted.length === 0 && !takesPart) return [];
  const inProcedures = (facts: readonly string[]) =>
    ['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED'].some((f) => facts.includes(f)) && !['SERVED', 'DEEMED_SERVED', 'SERVICE_EXHAUSTED'].some((f) => facts.includes(f));
  const candidates = snapshot.parties
    .map((p) => ({ partyId: p.partyId, facts: p.facts, acts: granted.filter((code) => partyMeets(code, snapshot, p.partyId, now)) }))
    .filter((p) => p.acts.length > 0 || (takesPart && inProcedures(p.facts)));
  if (candidates.length === 0) return [];
  const rows = await getDb().caseParty.findMany({
    where: { caseFileId, id: { in: candidates.map((p) => p.partyId) } },
    select: { id: true, displayName: true, position: true },
    orderBy: { position: 'asc' },
  });
  const lookups = await getDb().event.findMany({
    where: { caseFileId, action: 'case.address.looked-up' },
    orderBy: { seq: 'asc' },
    select: { details: true },
  });
  const lookupOf = new Map<string, LookupResult>();
  for (const e of lookups) {
    const details = (e.details ?? {}) as { partyId?: unknown; result?: unknown };
    if (typeof details.partyId === 'string' && (details.result === 'FOUND' || details.result === 'NOT_FOUND' || details.result === 'NO_CARD')) lookupOf.set(details.partyId, details.result);
  }
  return rows.flatMap((row) => {
    const candidate = candidates.find((p) => p.partyId === row.id);
    if (!candidate) return [];
    return [
      {
        partyId: row.id,
        name: row.displayName,
        acts: candidate.acts,
        lookup: candidate.facts.includes('ADDRESS_LOOKED_UP') ? (lookupOf.get(row.id) ?? 'NOT_FOUND') : null,
        minuted: candidate.facts.includes('SERVICE_MINUTED'),
      },
    ];
  });
}
