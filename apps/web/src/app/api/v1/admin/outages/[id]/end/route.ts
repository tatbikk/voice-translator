import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { outageRefusal } from '@/server/outages/http';
import { endOutage } from '@/server/outages/register';
import { EndOutageBody } from '@/server/outages/schemas';

// «إنهاء العطب» (decision 111; art. 639): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.outages.end',
  method: 'POST',
  path: '/api/v1/admin/outages/:id/end',
  access: { kind: 'action', action: 'admin.outages.end' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: EndOutageBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await endOutage(params.id, body.endedAt, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ limitsExtended: outcome.limitsExtended }) : outageRefusal(outcome);
  },
});
