import 'server-only';
import type { SessionContext } from '../auth/sessions';
import { fail, ok } from '../http/responses';
import type { Administrator, SettingsOutcome } from './settings';

/** Runs an act of the settings for the session's administrator and answers it: what it returns, or its refusal. */
export async function answerSettings(session: SessionContext | null, clientIdHash: string, act: (admin: Administrator) => Promise<SettingsOutcome>): Promise<Response> {
  if (!session) return fail(401, 'SESSION_REQUIRED');
  const outcome = await act({ actor: session.actor, clientIdHash, sessionId: session.session.id });
  if (outcome.ok) {
    const { ok: _ok, ...data } = outcome;
    return ok(data);
  }
  switch (outcome.refusal) {
    case 'NOT_FOUND':
      return fail(404, 'NOT_FOUND');
    case 'INVALID_INPUT':
      return fail(422, 'INVALID_INPUT', outcome.field ? { fields: { [outcome.field]: 'errors.field.invalid' } } : {});
    case 'AI_DAILY_CAP':
      return fail(429, 'AI_DAILY_CAP');
    default:
      return fail(409, outcome.refusal);
  }
}
