import { z } from 'zod';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { endDelegation, officeDelegation } from '@/server/office/service';

// «إنهاء التفويض» (Phase 4, lot 4ي): by the lawyer who gave it, or the manager of the firm. It only takes away, at once: no
// re-authentication stands before it.
export const POST = defineEndpoint({
  id: 'office.delegations.end',
  method: 'POST',
  path: '/api/v1/office/delegations/:delegationId/end',
  access: { kind: 'action', action: 'office.delegation.end' },
  params: z.strictObject({ delegationId: uuidSchema }),
  resource: (p) => officeDelegation(p.delegationId),
  body: z.strictObject({}),
  handler: async ({ params, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const outcome = await endDelegation(subject, params.delegationId, session.actor);
    return outcome.ok ? ok({}) : fail(409, outcome.refusal);
  },
});
