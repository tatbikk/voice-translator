import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { roleAssignmentResource } from '@/server/accounts/lifecycle';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { FirmBody, setLawyerFirm } from '@/server/office/service';

// «إلحاق المحامي بمكتب أو شركة» (art. 625; س120; Phase 4, lot 4ي): the firm of a lawyer, and whether he manages it.
export const POST = defineEndpoint({
  id: 'admin.lawyers.firm',
  method: 'POST',
  path: '/api/v1/admin/roles/:id/firm',
  access: { kind: 'action', action: 'admin.lawyers.firm' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  resource: async ({ id }) => roleAssignmentResource(id),
  body: FirmBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await setLawyerFirm(params.id, body, { actor: session.actor, clientIdHash });
    if (outcome.ok) return ok({ organizationId: outcome.organizationId });
    return outcome.refusal === 'INVALID_INPUT' ? fail(422, 'INVALID_INPUT') : fail(409, 'NO_CHANGE');
  },
});
