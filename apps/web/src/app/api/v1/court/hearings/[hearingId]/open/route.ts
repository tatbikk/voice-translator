import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { openSession } from '@/server/hearings/acts';
import { hearingResource } from '@/server/hearings/resource';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «عقد الجلسة» (arts. 90 and 91; lot 5ب): by the president who fixed its composition, on its day and from its hour, once.
export const POST = defineEndpoint({
  id: 'court.hearings.open',
  method: 'POST',
  path: '/api/v1/court/hearings/:hearingId/open',
  access: { kind: 'action', action: 'hearing.session.open' },
  params: z.strictObject({ hearingId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (p) => hearingResource(p.hearingId),
  conditionAnswer: () => ({ status: 409, code: 'HEARING_NOT_OPENABLE' }),
  body: z.strictObject({}),
  handler: async ({ params, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const done = await openSession({ hearingId: params.hearingId, subject, actor: session.actor });
    return done.ok ? ok({ openedAt: done.openedAt }) : fail(done.status, done.code);
  },
});
