import { z } from 'zod';
import { ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { envelopeExecutorKind, executeEnvelopeAction, replayedEnvelopeRequest } from '@/server/cases/executors';
import { envelopeResource } from '@/server/cases/resources';
import { appendStandaloneEvent } from '@/server/events/append';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// The single route through which the bailiff acts on his envelope (Phase 3, lot 6أ; decision 140). The core decides on
// the envelope's snapshot: an envelope that is not his does not exist for him (404), whoever sends the request and
// however. An act whose executor is registered is executed under the file's lock; any other is answered that it is not
// executed from this route. A request may carry the key the browser generated for it (header Idempotency-Key, L4D-C7).
const RequestKey = z.uuid();

export const POST = defineEndpoint({
  id: 'envelopes.action',
  method: 'POST',
  path: '/api/v1/envelopes/:envelopeId/actions/:action',
  access: { kind: 'named-action', prefix: 'envelope.' },
  params: z.strictObject({ envelopeId: z.uuid(), action: z.string().regex(/^[a-z][a-z0-9.-]{2,80}$/) }),
  // Only a procedural act on an envelope is named here; an access (envelope.view) is unknown on this route.
  actionFrom: (params) => (ACTIONS[params.action]?.procedure?.resource === 'envelope' ? params.action : 'unknown'),
  resource: (params) => envelopeResource(params.envelopeId),
  // Every request of the session counts, a replay included, before the core is asked (F3-48).
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  body: z.record(z.string(), z.unknown()),
  // A retry of an act done (the acceptance, «بدء الإنجاز», the excuse), refused now that it is done or that the envelope
  // is no longer his, is answered with its first result to its author alone (F3-24).
  replay: async ({ req, params, rawBody, session, action }) => {
    const key = req.headers.get('idempotency-key');
    if (key === null || !RequestKey.safeParse(key).success || envelopeExecutorKind(action) !== 'json' || !session.subject) return null;
    const data = await replayedEnvelopeRequest({ key, code: action, envelopeId: params.envelopeId, userId: session.subject.userId, body: rawBody, actor: session.actor });
    return data ? ok(data) : null;
  },
  handler: async ({ req, params, body, session, subject, action, resource }) => {
    const code = action ?? params.action;
    const key = req.headers.get('idempotency-key');
    if (key !== null && !RequestKey.safeParse(key).success) return fail(400, 'INVALID_INPUT');
    if (envelopeExecutorKind(code) === 'json' && subject.kind === 'user' && session) {
      const result = await executeEnvelopeAction(code, params.envelopeId, subject, session.actor, { body, bytes: null, query: {}, ...(key !== null ? { requestKey: key } : {}) });
      return result.ok ? ok(result.data) : fail(result.status, result.code);
    }
    await appendStandaloneEvent({
      action: 'case.action.not-executed',
      details: { action: code },
      caseFileId: resource?.kind === 'envelope' ? resource.snapshot.caseFileId : null,
      actor: session?.actor ?? null,
    });
    return fail(409, 'ACTION_NOT_EXECUTABLE_HERE');
  },
});
