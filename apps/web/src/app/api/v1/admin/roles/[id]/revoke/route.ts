import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { revokeRole, roleAssignmentResource } from '@/server/accounts/lifecycle';
import { RevokeBody } from '@/server/accounts/lifecycle-schemas';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';

// «سحب الصفة» (Phase 3, شطر 5ب; decision 130): one role assignment of an account, its sessions ended.
export const POST = defineEndpoint({
  id: 'admin.roles.revoke',
  method: 'POST',
  path: '/api/v1/admin/roles/:id/revoke',
  access: { kind: 'action', action: 'admin.roles.revoke' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  resource: async ({ id }) => roleAssignmentResource(id),
  body: RevokeBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await revokeRole(params.id, body, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ sessionsEnded: outcome.sessionsEnded }) : fail(409, outcome.refusal);
  },
});
