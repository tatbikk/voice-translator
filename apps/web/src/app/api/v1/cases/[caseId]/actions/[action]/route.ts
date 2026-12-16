import { z } from 'zod';
import { ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { executeCaseAction, executorKind, replayedRequest, requestBodyHash } from '@/server/cases/executors';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { appendStandaloneEvent } from '@/server/events/append';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// The single route through which every action on a case file is requested. It
// runs the whole chain of checks, then the core decides on the file's snapshot:
// an action the state or the role does not allow is refused (and recorded),
// whoever sends it and however. An act whose executor is registered (Phase 2 on)
// is executed under the file's lock; an act that receives a document goes
// through the uploads route; any other is answered that it is not executed from
// this route (decision 46). A request may carry the key the browser generated for it (header Idempotency-Key,
// L4D-C7): the same key is answered with the first result, never executed twice.
const RequestKey = z.uuid();

export const POST = defineEndpoint({
  id: 'cases.action',
  method: 'POST',
  path: '/api/v1/cases/:caseId/actions/:action',
  access: { kind: 'named-action', prefix: 'case.' },
  params: z.strictObject({ caseId: z.uuid(), action: z.string().regex(/^[a-z][a-z0-9.-]{2,80}$/) }),
  // Only a procedural act is named here; an access (case.view…) is unknown on this route (review P1-A-14).
  actionFrom: (params) => (ACTIONS[params.action]?.procedure ? params.action : 'unknown'),
  resource: (params) => caseResource(params.caseId, clock.now()),
  // Each executor validates its own body; here only its size and that it is an object.
  // Every request of the session counts, a replay included, before the core is asked (F3-48).
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  body: z.record(z.string(), z.unknown()),
  // A retry of an act done, refused now that it is done, is answered with its first result to its author (F3-24).
  replay: async ({ req, params, rawBody, session, action }) => {
    const key = req.headers.get('idempotency-key');
    if (key === null || !RequestKey.safeParse(key).success || executorKind(action) !== 'json' || !session.subject) return null;
    const data = await replayedRequest({ key, code: action, caseFileId: params.caseId, userId: session.subject.userId, bodyHash: requestBodyHash(rawBody), actor: session.actor });
    return data ? ok(data) : null;
  },
  handler: async ({ req, params, body, session, subject, action }) => {
    const code = action ?? params.action;
    // The key of the request the browser generated (L4D-C7; lot 5د): a key, or none at all.
    const key = req.headers.get('idempotency-key');
    if (key !== null && !RequestKey.safeParse(key).success) return fail(400, 'INVALID_INPUT');
    if (executorKind(code) === 'json' && subject.kind === 'user' && session) {
      const result = await executeCaseAction(code, params.caseId, subject, session.actor, { body, bytes: null, query: {}, ...(key !== null ? { requestKey: key } : {}) });
      return result.ok ? ok(result.data) : fail(result.status, result.code);
    }
    await appendStandaloneEvent({
      action: 'case.action.not-executed',
      details: { action: code },
      caseFileId: params.caseId,
      actor: session?.actor ?? null,
    });
    return fail(409, 'ACTION_NOT_EXECUTABLE_HERE');
  },
});
