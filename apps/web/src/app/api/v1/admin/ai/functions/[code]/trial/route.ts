import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { EmptyBody, FunctionParams } from '@/server/ai/schemas';
import { runTrial } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», «تجربة» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.trial.run',
  method: 'POST',
  path: '/api/v1/admin/ai/functions/:code/trial',
  access: { kind: 'action', action: 'admin.ai.trial.run' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: FunctionParams,
  body: EmptyBody,
  handler: ({ params, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => runTrial(params.code, admin)),
});
