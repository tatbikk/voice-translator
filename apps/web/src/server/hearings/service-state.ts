import 'server-only';
import { appearanceCheck, APPEARANCE_RULES, hearingService, moroccoDay, type CaseSnapshot, type HearingServiceState } from '@mahkama/core';
import { getDb } from '../db';
import { holidayCalendar, timeLimitRulesById } from '../rules/store';

// The service of each party of a file for one hearing (Phase 5, lot 5أ; arts. 6, 81, 85, 86, 88 and 106): the summonses that name
// that very hearing, and the notices that the case is ready sent since the file was listed in it. A service for an earlier
// hearing is never read as one for this one. The roll of the hearing and the sheet of the file read it from here.

export interface PartyService {
  readonly partyId: string;
  readonly state: HearingServiceState;
  /** when it was served, or deemed so */
  readonly at: Date | null;
  /** served, and the time to appear (arts. 88 and 89) does not leave the hearing its day */
  readonly appearanceShort: boolean;
}

export async function servicesFor(snapshot: CaseSnapshot, hearing: { readonly hearingId: string; readonly startsAt: Date }, listedAt: Date | null, now: Date): Promise<PartyService[]> {
  const db = getDb();
  const { caseFileId } = snapshot;
  const [envelopes, limits] = await Promise.all([
    db.envelope.findMany({
      where: { caseFileId, OR: [{ purpose: 'SUMMONS', hearingId: hearing.hearingId }, { purpose: 'READY_NOTICE', ...(listedAt ? { createdAt: { gte: listedAt } } : {}) }] },
      select: { partyId: true, status: true, createdAt: true, servedAt: true, deemedServedAt: true, supersededAt: true },
    }),
    db.timeLimit.findMany({
      where: { caseFileId, ruleCode: { in: Object.values(APPEARANCE_RULES) }, status: { not: 'CLOSED' }, partyId: { not: null } },
      orderBy: { startsAt: 'desc' },
      select: { partyId: true, ruleCode: true, ruleSetId: true, startsAt: true, lastDay: true, outageIds: true },
    }),
  ]);
  const hearingDay = moroccoDay(hearing.startsAt);
  const calendar = limits.length > 0 ? await holidayCalendar(now) : null;
  const short = async (partyId: string): Promise<boolean> => {
    const limit = limits.find((l) => l.partyId === partyId);
    if (!limit || !calendar) return false;
    // By the table the limit was opened with, and never before an outage that lengthened it ran out (art. 639).
    const table = await timeLimitRulesById(limit.ruleSetId);
    const rule = table?.rules.find((r) => r.code === limit.ruleCode);
    if (!table || !rule) return true;
    const check = appearanceCheck({ rule, settings: table.settings, servedDay: moroccoDay(limit.startsAt), hearingDay, calendar });
    return !check.respected || (limit.outageIds.length > 0 && hearingDay <= limit.lastDay);
  };
  return Promise.all(
    snapshot.parties.map(async (p) => {
      const service = hearingService(envelopes.filter((e) => e.partyId === p.partyId), p.facts.includes('SERVICE_EXHAUSTED'));
      const served = service.state === 'SERVED' || service.state === 'DEEMED_SERVED';
      return { partyId: p.partyId, ...service, appearanceShort: served && (await short(p.partyId)) };
    }),
  );
}
