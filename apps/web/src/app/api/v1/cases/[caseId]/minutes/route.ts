import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { executeCaseAction } from '@/server/cases/executors';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { RECORD_ACT } from '@/server/hearings/minutes';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «تحرير المحضر» (art. 91; lot 5ج): the act case.minutes.record, whose text may be longer than the route of the acts reads. It is decided and
// executed as every act is, and its executor validates its body.
export const POST = defineEndpoint({
  id: 'cases.minutes',
  method: 'POST',
  path: '/api/v1/cases/:caseId/minutes',
  access: { kind: 'action', action: 'case.minutes.record' },
  params: z.strictObject({ caseId: z.uuid() }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  bodyLimitBytes: SECURITY_POLICY.minutesBody.maxBytes,
  body: z.record(z.string(), z.unknown()),
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const done = await executeCaseAction(RECORD_ACT, params.caseId, subject, session.actor, { body, bytes: null, query: {} });
    return done.ok ? ok(done.data) : fail(done.status, done.code);
  },
});
