import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { CompositionBody, fixComposition } from '@/server/hearings/acts';
import { hearingResource } from '@/server/hearings/resource';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «تثبيت تشكيلة الهيئة» (arts. 108 to 110; decision 159; lot 5أ): the president of the hearing's panel fixes who sits in it, before
// any decision is taken in it. A version upon the one his page showed; its reason, from the second on.
export const POST = defineEndpoint({
  id: 'court.hearings.composition',
  method: 'POST',
  path: '/api/v1/court/hearings/:hearingId/composition',
  access: { kind: 'action', action: 'hearing.composition.fix' },
  params: z.strictObject({ hearingId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (p) => hearingResource(p.hearingId),
  conditionAnswer: () => ({ status: 409, code: 'HEARING_CLOSED' }),
  body: CompositionBody,
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const fixed = await fixComposition({ hearingId: params.hearingId, subject, actor: session.actor, value: body });
    return fixed.ok ? ok({ version: fixed.version }) : fail(fixed.status, fixed.code);
  },
});
