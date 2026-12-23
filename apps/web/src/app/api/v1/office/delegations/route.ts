import { SECURITY_POLICY } from '@mahkama/core';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound, ok } from '@/server/http/responses';
import { delegateAssistant, DelegateBody, officeAssistant } from '@/server/office/service';

// «تفويض مساعد» (art. 625; Phase 4, lot 4ي): a lawyer opens his files to an assistant of his own firm, after a recent
// re-authentication: it opens his clients' files to another.
export const POST = defineEndpoint({
  id: 'office.delegations.grant',
  method: 'POST',
  path: '/api/v1/office/delegations',
  access: { kind: 'action', action: 'office.assistant.delegate' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  resource: (_params, { rawBody }) => officeAssistant(typeof rawBody === 'object' && rawBody !== null ? (rawBody as Record<string, unknown>).assistantAssignmentId : null),
  body: DelegateBody,
  handler: async ({ body, session, subject, clientIdHash }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const outcome = await delegateAssistant(subject, body.assistantAssignmentId, session.actor, clientIdHash);
    if (outcome.ok) return ok({ delegationId: outcome.delegationId });
    return outcome.refusal === 'NOT_FOUND' ? notFound() : fail(409, 'NO_CHANGE');
  },
});
