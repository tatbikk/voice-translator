import 'server-only';
import { onCourtSide, standsFor, type AdjournmentCall, type AdjournmentWarning, type CaseSnapshot, type HearingOutcome, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';

// «نتيجة الجلسة» (art. 630, para. 2: «تضمن نتيجة الجلسة فورا على النظام المعلوماتي»; conception, lines 253 and 401; Phase 5, lot 5ب): what
// was decided of a file, hearing after hearing, for whoever may open it. The page asked the core for the file already. A warning given
// to a party is read by the court and by whoever stands for that party.

export interface HearingResult {
  readonly id: string;
  /** the hearing it was decided in; null for a case reopened once reserved */
  readonly hearingAt: Date | null;
  readonly room: string | null;
  readonly decidedAt: Date;
  readonly outcome: HearingOutcome;
  readonly reasonCode: string | null;
  /** what the president wrote */
  readonly reason: string | null;
  /** the hearing it is adjourned to, or that pronounces its judgment */
  readonly nextAt: Date | null;
  readonly nextRoom: string | null;
  readonly warned: readonly { readonly party: string; readonly warnings: readonly AdjournmentWarning[] }[];
}

export async function hearingResultsOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<HearingResult[]> {
  const rows = await getDb().hearingDecision.findMany({
    where: { caseFileId: snapshot.caseFileId },
    orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      kind: true,
      reasonCode: true,
      reason: true,
      decidedAt: true,
      parties: true,
      listing: { select: { hearing: { select: { startsAt: true, room: true } } } },
      toHearing: { select: { startsAt: true, room: true } },
      caseFile: { select: { parties: { select: { id: true, displayName: true } } } },
    },
  });
  const court = onCourtSide(subject, snapshot);
  return rows.map((r) => ({
    id: r.id,
    hearingAt: r.listing?.hearing.startsAt ?? null,
    room: r.listing?.hearing.room ?? null,
    decidedAt: r.decidedAt,
    outcome: r.kind as HearingOutcome,
    reasonCode: r.reasonCode,
    reason: r.reason,
    nextAt: r.toHearing?.startsAt ?? null,
    nextRoom: r.toHearing?.room ?? null,
    warned: (r.parties as unknown as AdjournmentCall[])
      .filter((c) => c.warnings.length > 0 && (court || standsFor(subject, snapshot, c.partyId)))
      .map((c) => ({ party: r.caseFile.parties.find((p) => p.id === c.partyId)?.displayName ?? '', warnings: c.warnings })),
  }));
}
