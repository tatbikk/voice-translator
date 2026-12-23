import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { ActivationBody, FunctionParams } from '@/server/ai/schemas';
import { activateFunction } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», the activation of a function in a court (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.function.activate',
  method: 'POST',
  path: '/api/v1/admin/ai/functions/:code/activate',
  access: { kind: 'action', action: 'admin.ai.function.activate' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: FunctionParams,
  body: ActivationBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => activateFunction(params.code, body.courtId, admin)),
});
