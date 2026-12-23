import 'server-only';
import { appearanceCheck, APPEARANCE_RULES, hearingService, limitRuleFor, moroccoDay, type AdjournmentCall, type CaseSnapshot, type HearingServiceState } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { appearanceOf } from '../cases/deposit';
import { getDb } from '../db';
import { holidayCalendar, timeLimitRules, timeLimitRulesById } from '../rules/store';

// The service of each party of a file for one hearing (Phase 5, lot 5أ; arts. 6, 81, 85, 86, 88 and 106): the summonses that name
// that very hearing, and the notices that the case is ready sent since the file was listed in it. A service for an earlier
// hearing is never read as one for this one: a party served in time for the one that adjourned the case to it is lawfully called (art. 88, para. 3), and
// one told orally there needs no summons (art. 90, para. 3), each said as such (lot 5ب). The roll of the hearing and the sheet of the file read it from here.

export interface PartyService {
  readonly partyId: string;
  readonly state: HearingServiceState;
  /** when it was served, or deemed so */
  readonly at: Date | null;
  /** served, and the time to appear (arts. 88 and 89) does not leave the hearing its day */
  readonly appearanceShort: boolean;
}

export async function servicesFor(snapshot: CaseSnapshot, hearing: { readonly hearingId: string; readonly startsAt: Date }, listedAt: Date | null, now: Date, db: Pick<Prisma.TransactionClient, 'envelope' | 'timeLimit' | 'hearingDecision' | 'hearingListing' | 'partyAddress'> = getDb()): Promise<PartyService[]> {
  const { caseFileId } = snapshot;
  const [envelopes, limits, informed, earlier] = await Promise.all([
    db.envelope.findMany({
      where: { caseFileId, OR: [{ purpose: 'SUMMONS', hearingId: hearing.hearingId }, { purpose: 'READY_NOTICE', ...(listedAt ? { createdAt: { gte: listedAt } } : {}) }] },
      select: { partyId: true, purpose: true, status: true, createdAt: true, servedAt: true, deemedServedAt: true, supersededAt: true },
    }),
    db.timeLimit.findMany({
      where: { caseFileId, ruleCode: { in: Object.values(APPEARANCE_RULES) }, status: { not: 'CLOSED' }, partyId: { not: null } },
      orderBy: { startsAt: 'desc' },
      select: { partyId: true, ruleCode: true, ruleSetId: true, startsAt: true, lastDay: true, outageIds: true },
    }),
    db.hearingDecision.findFirst({ where: { caseFileId, kind: 'ADJOURNED', toHearingId: hearing.hearingId }, orderBy: { decidedAt: 'desc' }, select: { decidedAt: true, parties: true } }),
    servedForTheOneBefore(db, caseFileId, hearing.hearingId),
  ]);
  const told = ((informed?.parties ?? []) as unknown as AdjournmentCall[]).filter((c) => c.how === 'ORAL').map((c) => c.partyId);
  const hearingDay = moroccoDay(hearing.startsAt);
  const calendar = limits.length > 0 ? await holidayCalendar(now) : null;
  const short = async (partyId: string, at: Date): Promise<boolean> => {
    const limit = limits.find((l) => l.partyId === partyId);
    if (!limit || !calendar) {
      // A summons whose certificate came once the hour of the hearing had come opened no time to appear (F4-03): counted from its service.
      const summons = envelopes.find((e) => e.partyId === partyId && e.purpose === 'SUMMONS' && e.supersededAt === null && (e.servedAt ?? e.deemedServedAt)?.getTime() === at.getTime());
      return summons !== undefined && !(await inTimeFor(db, { partyId, createdAt: summons.createdAt, at, hearingAt: hearing.startsAt }));
    }
    // By the table the limit was opened with, and never before an outage that lengthened it ran out (art. 639).
    const table = await timeLimitRulesById(limit.ruleSetId);
    const rule = table?.rules.find((r) => r.code === limit.ruleCode);
    if (!table || !rule) return true;
    const check = appearanceCheck({ rule, settings: table.settings, servedDay: moroccoDay(limit.startsAt), hearingDay, calendar });
    return !check.respected || (limit.outageIds.length > 0 && hearingDay <= limit.lastDay);
  };
  return Promise.all(
    snapshot.parties.map(async (p) => {
      const service = hearingService(envelopes.filter((e) => e.partyId === p.partyId), p.facts.includes('SERVICE_EXHAUSTED'), {
        informedAt: informed && told.includes(p.partyId) ? informed.decidedAt : null,
        servedAt: earlier.get(p.partyId) ?? null,
      });
      const served = service.state === 'SERVED' || service.state === 'DEEMED_SERVED';
      return { partyId: p.partyId, ...service, appearanceShort: served && service.at !== null && (await short(p.partyId, service.at)) };
    }),
  );
}

/**
 * The parties lawfully called to the hearing that sat and adjourned the case to this very one, by a summons that left them their time to
 * appear, whenever its certificate came (art. 88, para. 3: «في الجلسة الموالية»; س128). Never from another hearing: one that did not sit, or
 * that the file left otherwise, told nobody of this one, and the party is summoned to it (arts. 6 and 106; review R5B-1).
 */
async function servedForTheOneBefore(db: Pick<Prisma.TransactionClient, 'envelope' | 'hearingDecision' | 'partyAddress'>, caseFileId: string, hearingId: string): Promise<ReadonlyMap<string, Date>> {
  const adjourned = await db.hearingDecision.findFirst({ where: { caseFileId, kind: 'ADJOURNED', toHearingId: hearingId }, orderBy: { decidedAt: 'desc' }, select: { listing: { select: { hearingId: true } } } });
  if (!adjourned?.listing) return new Map();
  const rows = await db.envelope.findMany({
    where: { caseFileId, purpose: 'SUMMONS', supersededAt: null, hearingId: adjourned.listing.hearingId, OR: [{ servedAt: { not: null } }, { deemedServedAt: { not: null } }] },
    orderBy: { createdAt: 'asc' },
    select: { partyId: true, createdAt: true, servedAt: true, deemedServedAt: true, hearing: { select: { startsAt: true } } },
  });
  const out = new Map<string, Date>();
  for (const row of rows) {
    const at = row.servedAt ?? row.deemedServedAt;
    if (at && row.hearing && (await inTimeFor(db, { partyId: row.partyId, createdAt: row.createdAt, at, hearingAt: row.hearing.startsAt }))) out.set(row.partyId, at);
  }
  return out;
}

/** Whether a service done then left the party its time to appear before the hearing (arts. 88 and 89), by the rules in force on it. */
async function inTimeFor(db: Pick<Prisma.TransactionClient, 'partyAddress'>, service: { readonly partyId: string; readonly createdAt: Date; readonly at: Date; readonly hearingAt: Date }): Promise<boolean> {
  if (service.at.getTime() >= service.hearingAt.getTime()) return false;
  const [{ code }, table, calendar] = await Promise.all([appearanceOf(db, service.partyId, service.createdAt), timeLimitRules(service.at), holidayCalendar(service.hearingAt)]);
  const found = limitRuleFor(code, moroccoDay(service.at), table, table);
  return found !== null && appearanceCheck({ rule: found.rule, settings: found.set.settings, servedDay: moroccoDay(service.at), hearingDay: moroccoDay(service.hearingAt), calendar }).respected;
}
