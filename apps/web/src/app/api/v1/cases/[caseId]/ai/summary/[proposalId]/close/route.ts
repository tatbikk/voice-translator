import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerClosing } from '@/server/ai/http';
import { DecisionBody } from '@/server/ai/schemas';
import { closeSummary } from '@/server/ai/summary';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { getEnv } from '@/server/config/env';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// «اعتماد», «تعديل» or «رفض» of a summary, once, by the judge who asked for it (Phase 8, lot 8ب; conception, line 23): it writes nothing in
// the file.
export const POST = defineEndpoint({
  id: 'cases.ai.summary.close',
  method: 'POST',
  path: '/api/v1/cases/:caseId/ai/summary/:proposalId/close',
  access: { kind: 'action', action: 'case.ai.summary' },
  params: z.strictObject({ caseId: z.uuid(), proposalId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  bodyLimitBytes: SECURITY_POLICY.ai.editBodyBytes,
  body: DecisionBody,
  handler: async ({ params, body, session, subject, resource }) => {
    if (!session || subject.kind !== 'user' || resource?.kind !== 'case') return fail(401, 'SESSION_REQUIRED');
    const { mode, demoToolsEnabled } = getEnv();
    return answerClosing(await closeSummary({ subject, actor: session.actor, snapshot: resource.snapshot, context: { mode, demoToolsEnabled, now: clock.now() } }, params.proposalId, body));
  },
});
