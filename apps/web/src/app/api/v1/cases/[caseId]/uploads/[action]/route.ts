import { z } from 'zod';
import { ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { executeCaseAction, executorKind } from '@/server/cases/executors';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

const field = (max: number) => z.string().max(max).optional();
const CERTIFICATE_FIELDS = {
  envelopeId: field(64),
  occurredAt: field(64),
  agentSigned: field(8),
  recipientName: field(200),
  recipientIdNumber: field(40),
  identityRefused: field(8),
  recipientCapacity: field(40),
  recipientSignature: field(40),
  ground: field(40),
} as const;

// The acts that file a document on a case (written conclusions of the
// prosecution, opinion of the royal commissioner): the same chain of checks as
// every act, the bytes read only once the act is authorized, within its limit,
// and their type read from their content (memo rows 7 to 10).
export const POST = defineEndpoint({
  id: 'cases.upload',
  method: 'POST',
  path: '/api/v1/cases/:caseId/uploads/:action',
  access: { kind: 'named-action', prefix: 'case.' },
  params: z.strictObject({
    caseId: z.uuid(),
    action: z.string().regex(/^[a-z][a-z0-9.-]{2,80}$/),
    name: z.string().min(1).max(255),
    title: z.string().trim().max(SECURITY_POLICY.uploads.titleMaxChars).optional(),
    // The paper certificate (art. 85; lot «سجل الأعطال والشهادة الورقية»): read and validated by its executor.
    ...CERTIFICATE_FIELDS,
  }),
  // Only an act that files a document is named here; any other is unknown on this route.
  actionFrom: (params) => (ACTIONS[params.action]?.procedure?.files ? params.action : 'unknown'),
  resource: (params) => caseResource(params.caseId, clock.now()),
  rateLimit: (_client, session) => ({ key: `uploads:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.uploads.perSession }),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.conclusionsMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.conclusionsMaxBytes },
  handler: async ({ params, session, subject, action, bytes }) => {
    const code = action ?? params.action;
    if (executorKind(code) !== 'upload' || subject.kind !== 'user' || !session) return fail(409, 'ACTION_NOT_EXECUTABLE_HERE');
    const query: Record<string, string> = { name: params.name, ...(params.title ? { title: params.title } : {}) };
    for (const field of Object.keys(CERTIFICATE_FIELDS) as (keyof typeof CERTIFICATE_FIELDS)[]) {
      const value = params[field];
      if (value !== undefined) query[field] = value;
    }
    const result = await executeCaseAction(code, params.caseId, subject, session.actor, { body: null, bytes, query });
    return result.ok ? ok(result.data) : fail(result.status, result.code);
  },
});
