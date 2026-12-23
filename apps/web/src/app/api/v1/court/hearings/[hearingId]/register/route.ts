import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { RegisterBody, signRegister } from '@/server/hearings/register';
import { hearingResource } from '@/server/hearings/resource';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «توقيع سجل الجلسة» (arts. 91 and 112; lot 5ج): its clerk, then its president, once it is closed and its minutes are signed.
export const POST = defineEndpoint({
  id: 'court.hearings.register',
  method: 'POST',
  path: '/api/v1/court/hearings/:hearingId/register',
  access: { kind: 'action', action: 'hearing.register.sign' },
  params: z.strictObject({ hearingId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (p) => hearingResource(p.hearingId),
  conditionAnswer: () => ({ status: 409, code: 'REGISTER_NOT_NOW' }),
  body: RegisterBody,
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const done = await signRegister({ hearingId: params.hearingId, subject, actor: session.actor, sha256: body.sha256, secret: body.secret });
    return done.ok ? ok({ position: done.position }) : fail(done.status, done.code);
  },
});
