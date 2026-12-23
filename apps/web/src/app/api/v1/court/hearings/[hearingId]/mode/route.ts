import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { decideMode, ModeBody } from '@/server/hearings/acts';
import { hearingResource } from '@/server/hearings/resource';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «نمط انعقاد الجلسة» (art. 630; conception, line 253; lot 5أ): in person or electronic, decided by the president of the hearing
// before it begins. It stands for nobody's consent (art. 90, para. 4).
export const POST = defineEndpoint({
  id: 'court.hearings.mode',
  method: 'POST',
  path: '/api/v1/court/hearings/:hearingId/mode',
  access: { kind: 'action', action: 'hearing.mode.decide' },
  params: z.strictObject({ hearingId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (p) => hearingResource(p.hearingId),
  conditionAnswer: () => ({ status: 409, code: 'HEARING_CLOSED' }),
  body: ModeBody,
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const decided = await decideMode({ hearingId: params.hearingId, subject, actor: session.actor, mode: body.mode });
    return decided.ok ? ok({ mode: decided.mode }) : fail(decided.status, decided.code);
  },
});
