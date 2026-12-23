import 'server-only';
import type { SessionContext } from '../auth/sessions';
import { fail, ok } from '../http/responses';
import type { AiRequestRefusal } from './gate';
import type { ClosingRefusal } from './proposals';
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

/** The answer to a refused request on a file (lot 8ب). What is not his to know is «not found», whatever the reason in the log. */
export function refuseRequest(reason: AiRequestRefusal): Response {
  switch (reason) {
    case 'NOT_FOUND':
    case 'FORBIDDEN':
    case 'OUTSIDE_FILE':
    case 'PASSAGE_NOT_READABLE':
      return fail(404, 'NOT_FOUND');
    case 'FUNCTION_NOT_ACTIVE':
      return fail(409, 'AI_FUNCTION_NOT_ACTIVE');
    case 'IN_DELIBERATION':
      return fail(409, 'AI_IN_DELIBERATION');
    case 'NO_TEXT':
      return fail(409, 'AI_NO_TEXT');
    case 'TOO_LARGE':
      return fail(409, 'AI_TOO_LARGE');
    case 'DAILY_CAP':
      return fail(429, 'AI_DAILY_CAP');
    case 'NO_ANSWER':
      return fail(503, 'AI_UNAVAILABLE');
  }
}

export function answerClosing(refusal: ClosingRefusal | null): Response {
  switch (refusal) {
    case null:
      return ok({});
    case 'NOT_FOUND':
      return fail(404, 'NOT_FOUND');
    case 'CLOSED':
      return fail(409, 'AI_PROPOSAL_CLOSED');
    case 'SOURCE_CHANGED':
      return fail(409, 'AI_SOURCE_CHANGED');
    case 'INVALID_INPUT':
      return fail(422, 'INVALID_INPUT', { fields: { output: 'errors.field.invalid' } });
  }
}
