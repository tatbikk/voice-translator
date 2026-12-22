import 'server-only';
import { lastServiceDayCheck, moroccoDay } from '@mahkama/core';
import { holidayCalendar, NoRuleInForceError, timeLimitRules } from '../rules/store';

// The five whole days between the service of an expert's summons and the expertise (art. 127, para. 2; art. 602; Phase 4,
// lot 4هـ; س66): a script, from the rule EXPERT_SUMMONS_NOTICE of the table in force and the calendar of holidays, as the
// time to appear before a hearing is counted. Never a limit that runs: a distance checked when the parties are summoned
// and when the minutes are filed.

const NOTICE = 'EXPERT_SUMMONS_NOTICE';

export interface NoticeCheck {
  /** the last day a summons may be served and still leave the whole notice before the meeting; null: none does */
  readonly lastServiceDay: string | null;
  /** it relies on what is not settled (an estimated holiday, a day beyond the calendar) */
  readonly uncertain: boolean;
}

/** The last day of service before a meeting held on `meetingDay`; undefined when no rule is in force (a declared refusal). */
export async function noticeBefore(meetingDay: string, now: Date): Promise<NoticeCheck | undefined> {
  try {
    const rules = await timeLimitRules(now);
    const rule = rules.rules.find((r) => r.code === NOTICE);
    if (!rule) return undefined;
    const check = lastServiceDayCheck({ rule, settings: rules.settings, hearingDay: meetingDay, calendar: await holidayCalendar(now) });
    return { lastServiceDay: check.day, uncertain: check.uncertainties.length > 0 };
  } catch (error) {
    if (error instanceof NoRuleInForceError) return undefined;
    throw error;
  }
}

/**
 * Whether a counsel who stands for the party now stood for it when the parties were summoned (art. 127; review R4E-1): the
 * envelope sent then to its counsel's office tells nothing to one who came after, and he is summoned or attends.
 */
export function counselSummoned(representations: readonly { readonly startedAt: Date }[], summonedAt: Date): boolean {
  return representations.some((r) => r.startedAt.getTime() <= summonedAt.getTime());
}

/** Whether a summons served at `servedAt` leaves the notice of the meeting: the five days, or, authorized shorter, its service before it. */
export function servedInTime(servedAt: Date | null, meetingAt: Date, notice: NoticeCheck, shortNotice: boolean): boolean {
  if (servedAt === null) return false;
  if (shortNotice) return servedAt.getTime() < meetingAt.getTime();
  return notice.lastServiceDay !== null && moroccoDay(servedAt) <= notice.lastServiceDay;
}
