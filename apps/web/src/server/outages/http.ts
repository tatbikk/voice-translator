import 'server-only';
import { fail } from '../http/responses';
import type { OutageOutcome } from './register';

/** The answer of a refusal of the register (lot «سجل الأعطال والشهادة الورقية»). */
export function outageRefusal(outcome: Extract<OutageOutcome, { ok: false }>): Response {
  switch (outcome.refusal) {
    case 'INVALID_INPUT':
      return fail(422, 'INVALID_INPUT', outcome.field ? { fields: { [outcome.field]: 'invalid' } } : {});
    case 'NOT_FOUND':
      return fail(404, 'NOT_FOUND');
    default:
      return fail(409, outcome.refusal);
  }
}
