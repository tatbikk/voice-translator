import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { delegationResource, endDelegation } from '@/server/assignment/delegations';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «إنهاء التفويض»: the president of the court ends a delegation at once, signed
// with his secret; an ended or past delegation is not ended again (decision 87).
export const POST = defineEndpoint({
  id: 'court.delegations.end',
  method: 'POST',
  path: '/api/v1/court/delegations/:delegationId/end',
  access: { kind: 'action', action: 'court.delegation.end' },
  params: z.strictObject({ delegationId: z.uuid() }),
  resource: (p) => delegationResource(p.delegationId),
  conditionAnswer: () => ({ status: 409, code: 'DELEGATION_ENDED' }),
  body: z.strictObject({ secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional() }),
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const ended = await endDelegation({ subject, actor: session.actor, delegationId: params.delegationId, secret: body.secret ?? null });
    if (!ended.ok) return fail(ended.status, ended.code);
    return ok({});
  },
});
