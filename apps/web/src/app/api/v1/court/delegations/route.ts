import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { grantDelegation, subjectCourt } from '@/server/assignment/delegations';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «تفويض قاض بالتعيين»: the president names a judge of his court who assigns the
// rapporteur in his stead for a dated period, signed with his secret (decision 87).
export const POST = defineEndpoint({
  id: 'court.delegations.grant',
  method: 'POST',
  path: '/api/v1/court/delegations',
  access: { kind: 'action', action: 'court.delegation.grant' },
  resource: async (_params, { session }) => Promise.resolve(subjectCourt(session?.subject)),
  body: z.strictObject({
    deputyUserId: z.uuid(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
  }),
  handler: async ({ body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const granted = await grantDelegation({
      subject,
      actor: session.actor,
      deputyUserId: body.deputyUserId,
      startsOn: body.startsOn,
      endsOn: body.endsOn,
      secret: body.secret ?? null,
    });
    if (!granted.ok) return fail(granted.status, granted.code);
    return ok({ delegationId: granted.delegationId });
  },
});
