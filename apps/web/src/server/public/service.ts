import 'server-only';
import { SECURITY_POLICY, groupCourtsByCategory, moroccoCalendarDate, type CaseNumber, type CourtGroup, type HearingMode, type HearingOutcome, type Specialty, formatCaseNumber } from '@mahkama/core';
import { clock } from '../clock';
import { getDb } from '../db';
import { DECIDED_LISTING, LAST_MODE, modeOf } from '../hearings/resource';
import { consume } from '../security/rate-limit';

// The two public pages litigants and lawyers already know (prompt, «الأدوار
// والواجهات»): «تتبع الملف» answers with the procedural state and the next
// hearing only — no document, no party name — and «جدول الجلسات» with times,
// rooms, panels and case numbers. Both are limited per client and overall so
// that they cannot be used to inventory the files. The limits live here, in
// the service shared by the page and the API route.

export type CaseStatusCode =
  | 'FILED'
  | 'REGISTERED'
  | 'RAPPORTEUR_ASSIGNED'
  | 'IN_NOTIFICATION'
  | 'IN_PREPARATION'
  | 'IN_EXPERTISE'
  | 'READY'
  | 'IN_DELIBERATION'
  | 'JUDGMENT_ISSUED'
  | 'UNDER_APPEAL'
  | 'IN_ENFORCEMENT'
  | 'CLOSED';

export type LookupResult<T> = { kind: 'ok'; value: T } | { kind: 'not-found' } | { kind: 'throttled'; retryAfterSeconds: number };

/** Every court, grouped by category in the order of art. 1 of law 38.15 and sorted by name (decision 134). */
export async function publicCourts(): Promise<CourtGroup<{ id: string; name: string; degree: 'FIRST_INSTANCE' | 'APPEAL'; specialty: Specialty }>[]> {
  return groupCourtsByCategory(await getDb().court.findMany({ select: { id: true, name: true, degree: true, specialty: true } }));
}

export async function caseStatus(
  clientIdHash: string,
  courtId: string,
  number: CaseNumber,
): Promise<LookupResult<{ status: CaseStatusCode; nextHearingAt: Date | null; lastHearing: { outcome: HearingOutcome; at: Date } | null }>> {
  const perClient = await consume(`lookup:client:${clientIdHash}`, SECURITY_POLICY.caseLookup.perClient);
  if (perClient.limited) return { kind: 'throttled', retryAfterSeconds: perClient.retryAfterSeconds };
  const global = await consume('lookup:global', SECURITY_POLICY.caseLookup.global);
  if (global.limited) return { kind: 'throttled', retryAfterSeconds: global.retryAfterSeconds };

  const file = await getDb().caseFile.findUnique({
    where: { courtId_number_code_year: { courtId, number: number.number, code: number.code, year: number.year } },
    select: {
      status: true,
      nextHearing: { select: { startsAt: true } },
      // «نتيجة الجلسة» (art. 630; study, line 297; lot 5ب): what was decided last and when, never why nor of whom.
      hearingDecisions: { orderBy: { decidedAt: 'desc' }, take: 1, select: { kind: true, decidedAt: true } },
    },
  });
  if (!file) return { kind: 'not-found' };
  const [last] = file.hearingDecisions;
  return { kind: 'ok', value: { status: file.status, nextHearingAt: file.nextHearing?.startsAt ?? null, lastHearing: last ? { outcome: last.kind as HearingOutcome, at: last.decidedAt } : null } };
}

export interface HearingRow {
  readonly startsAt: Date;
  readonly room: string;
  readonly panelName: string;
  readonly mode: HearingMode;
  readonly caseNumbers: readonly string[];
}

const DAY = 24 * 60 * 60 * 1000;

/** Hearings of one court on one calendar day (Morocco time), within a fixed window around today. */
export async function hearingsOn(clientIdHash: string, courtId: string, date: string): Promise<LookupResult<HearingRow[]>> {
  const limit = await consume(`hearings:client:${clientIdHash}`, SECURITY_POLICY.hearings.perClient);
  if (limit.limited) return { kind: 'throttled', retryAfterSeconds: limit.retryAfterSeconds };

  const today = moroccoCalendarDate(clock.now());
  const offsetDays = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY;
  if (!Number.isFinite(offsetDays) || offsetDays < -SECURITY_POLICY.hearings.daysBefore || offsetDays > SECURITY_POLICY.hearings.daysAfter) {
    return { kind: 'not-found' };
  }
  // A Moroccan calendar day, whatever the offset of the day: take a wide UTC
  // range and keep the rows whose Morocco date is the requested one.
  const from = new Date(Date.parse(`${date}T00:00:00Z`) - DAY / 2);
  const to = new Date(Date.parse(`${date}T00:00:00Z`) + DAY * 1.5);
  const rows = await getDb().hearing.findMany({
    where: { courtId, startsAt: { gte: from, lt: to } },
    orderBy: { startsAt: 'asc' },
    include: {
      panel: { select: { name: true } },
      caseFiles: { select: { id: true, number: true, code: true, year: true }, orderBy: [{ year: 'asc' }, { code: 'asc' }, { number: 'asc' }] },
      // A file decided on in the hearing stays on the roll it sat with, wherever it is listed since (art. 90; lot 5ب).
      listings: { where: DECIDED_LISTING, select: { caseFile: { select: { id: true, number: true, code: true, year: true } } } },
      rolls: { orderBy: { version: 'desc' }, take: 1, select: { caseFileIds: true } },
      modeDecisions: LAST_MODE,
    },
  });
  // In the order of the latest version of the roll told to the prosecution (art. 90; review of lot 4هـ,
  // C-3); a file the roll does not hold yet (named in the hearing before listings existed) after them.
  const inRollOrder = <T extends { id: string }>(files: readonly T[], roll: readonly string[]): T[] => {
    const rank = (id: string) => {
      const i = roll.indexOf(id);
      return i === -1 ? roll.length : i;
    };
    return [...files].sort((a, b) => rank(a.id) - rank(b.id));
  };
  return {
    kind: 'ok',
    value: rows
      .filter((h) => moroccoCalendarDate(h.startsAt) === date)
      .map((h) => ({
        startsAt: h.startsAt,
        room: h.room,
        panelName: h.panel.name,
        mode: modeOf(h.modeDecisions),
        caseNumbers: inRollOrder([...new Map([...h.listings.map((l) => l.caseFile), ...h.caseFiles].map((f) => [f.id, f])).values()], h.rolls[0]?.caseFileIds ?? []).map((c) => formatCaseNumber({ number: c.number, code: c.code, year: c.year })),
      })),
  };
}
