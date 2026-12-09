import 'server-only';
import { indicativeDeadline, moroccoDay, type IndicativeDeadline } from '@mahkama/core';
import { indicativeDeadlineRules, NoRuleInForceError } from '../rules/store';

// The indicative deadline of a file (decision 109): from the table in force today, from the day of its
// registration. None for a file not registered, of a case type the table does not hold, or on a day no
// table is in force: it has no legal effect, so its absence stops nothing.
export async function indicativeOf(file: { readonly caseType: string | null; readonly registeredAt: Date | null }, now: Date): Promise<IndicativeDeadline | null> {
  if (!file.registeredAt) return null;
  let rules: Awaited<ReturnType<typeof indicativeDeadlineRules>>;
  try {
    rules = await indicativeDeadlineRules(now);
  } catch (error) {
    if (error instanceof NoRuleInForceError) return null;
    throw error;
  }
  return indicativeDeadline({ rules, caseType: file.caseType, registeredDay: moroccoDay(file.registeredAt), today: moroccoDay(now) });
}
