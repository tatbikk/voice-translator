import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { roleAssignmentResource, setBarStanding } from '@/server/accounts/lifecycle';
import { StandingBody } from '@/server/accounts/lifecycle-schemas';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';

// «تغيير وضعية المحامي» (Phase 3, شطر 5ب; decision 130): practising, suspended or struck off, on the bar's notice.
export const POST = defineEndpoint({
  id: 'admin.lawyers.standing',
  method: 'POST',
  path: '/api/v1/admin/roles/:id/standing',
  access: { kind: 'action', action: 'admin.lawyers.standing' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  resource: async ({ id }) => roleAssignmentResource(id),
  body: StandingBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const { standing, ...input } = body;
    const outcome = await setBarStanding(params.id, standing, input, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ sessionsEnded: outcome.sessionsEnded }) : fail(409, outcome.refusal);
  },
});
