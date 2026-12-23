import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { refuseRequest } from '@/server/ai/http';
import { SummaryBody } from '@/server/ai/schemas';
import { askSummary } from '@/server/ai/summary';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «المذكرة التركيبية» (Phase 8, lot 8ب; conception, line 45; ت-026): the rapporteur asks the summary of documents of his file, by their
// identifiers. The gate of the layer decides each of them again. The proposal is read on its page alone.
export const POST = defineEndpoint({
  id: 'cases.ai.summary.request',
  method: 'POST',
  path: '/api/v1/cases/:caseId/ai/summary',
  access: { kind: 'action', action: 'case.ai.summary' },
  params: z.strictObject({ caseId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  body: SummaryBody,
  handler: async ({ body, session, subject, resource, clientIdHash }) => {
    if (!session || subject.kind !== 'user' || resource?.kind !== 'case') return fail(401, 'SESSION_REQUIRED');
    const asked = await askSummary({ subject, actor: session.actor, snapshot: resource.snapshot, clientIdHash, sessionId: session.session.id }, body.sources);
    return asked.ok ? ok({ proposalId: asked.proposalId }) : refuseRequest(asked.reason);
  },
});
