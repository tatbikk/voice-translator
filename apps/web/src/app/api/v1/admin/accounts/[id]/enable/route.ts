import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { enableAccount } from '@/server/accounts/lifecycle';
import { EnableBody } from '@/server/accounts/lifecycle-schemas';
import { accountResource } from '@/server/accounts/service';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';

// «إعادة تفعيل الحساب» (Phase 3, شطر 5ب; decision 130): the capacities withdrawn stay withdrawn.
export const POST = defineEndpoint({
  id: 'admin.accounts.enable',
  method: 'POST',
  path: '/api/v1/admin/accounts/:id/enable',
  access: { kind: 'action', action: 'admin.accounts.enable' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  resource: async ({ id }) => accountResource(id),
  body: EnableBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await enableAccount(params.id, body, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({}) : fail(409, outcome.refusal);
  },
});
