import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { raiseSession } from '@/server/hearings/acts';
import { hearingResource } from '@/server/hearings/resource';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «رفع الجلسة» (art. 91; lot 5ب): once every file of its roll was decided on, once.
export const POST = defineEndpoint({
  id: 'court.hearings.raise',
  method: 'POST',
  path: '/api/v1/court/hearings/:hearingId/raise',
  access: { kind: 'action', action: 'hearing.session.raise' },
  params: z.strictObject({ hearingId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (p) => hearingResource(p.hearingId),
  conditionAnswer: () => ({ status: 409, code: 'HEARING_CLOSED' }),
  body: z.strictObject({}),
  handler: async ({ params, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const done = await raiseSession({ hearingId: params.hearingId, subject, actor: session.actor });
    return done.ok ? ok({ heldAt: done.heldAt }) : fail(done.status, done.code);
  },
});
