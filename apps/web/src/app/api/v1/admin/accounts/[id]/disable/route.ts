import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { disableAccount } from '@/server/accounts/lifecycle';
import { DisableBody } from '@/server/accounts/lifecycle-schemas';
import { accountResource } from '@/server/accounts/service';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';

// «تعطيل الحساب» (Phase 3, شطر 5ب; decision 130): after re-authentication, with a reason and a documented reference.
export const POST = defineEndpoint({
  id: 'admin.accounts.disable',
  method: 'POST',
  path: '/api/v1/admin/accounts/:id/disable',
  access: { kind: 'action', action: 'admin.accounts.disable' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  resource: async ({ id }) => accountResource(id),
  body: DisableBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await disableAccount(params.id, body, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ sessionsEnded: outcome.sessionsEnded }) : fail(409, outcome.refusal);
  },
});
