import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { ActivationBody, FunctionParams } from '@/server/ai/schemas';
import { deactivateFunction } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», the end of an activation (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.function.deactivate',
  method: 'POST',
  path: '/api/v1/admin/ai/functions/:code/deactivate',
  access: { kind: 'action', action: 'admin.ai.function.deactivate' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: FunctionParams,
  body: ActivationBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => deactivateFunction(params.code, body.courtId, admin)),
});
