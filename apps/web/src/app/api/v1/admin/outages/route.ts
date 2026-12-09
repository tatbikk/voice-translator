import { SECURITY_POLICY } from '@mahkama/core';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { outageRefusal } from '@/server/outages/http';
import { recordOutage } from '@/server/outages/register';
import { RecordOutageBody } from '@/server/outages/schemas';

// «تسجيل عطب» (decision 111; art. 639): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.outages.record',
  method: 'POST',
  path: '/api/v1/admin/outages',
  access: { kind: 'action', action: 'admin.outages.record' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  body: RecordOutageBody,
  handler: async ({ body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await recordOutage({ startedAt: body.startedAt, endedAt: body.endedAt ?? null }, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ outageId: outcome.outageId, limitsExtended: outcome.limitsExtended }) : outageRefusal(outcome);
  },
});
