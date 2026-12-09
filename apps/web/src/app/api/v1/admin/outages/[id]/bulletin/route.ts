import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { outageRefusal } from '@/server/outages/http';
import { recordBulletin } from '@/server/outages/register';
import { BulletinBody } from '@/server/outages/schemas';

// «تسجيل مرجع البلاغ» (decision 111; art. 639, third paragraph): after re-authentication; the reference in no event.
export const POST = defineEndpoint({
  id: 'admin.outages.bulletin',
  method: 'POST',
  path: '/api/v1/admin/outages/:id/bulletin',
  access: { kind: 'action', action: 'admin.outages.bulletin' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: BulletinBody,
  handler: async ({ params, body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await recordBulletin(params.id, body.reference, { actor: session.actor, clientIdHash });
    return outcome.ok ? ok({ limitsSettled: outcome.limitsSettled }) : outageRefusal(outcome);
  },
});
