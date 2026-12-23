import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { AddKeyBody } from '@/server/ai/schemas';
import { addKey } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», «إضافة مفتاح» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.key.add',
  method: 'POST',
  path: '/api/v1/admin/ai/keys',
  access: { kind: 'action', action: 'admin.ai.key.add' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  body: AddKeyBody,
  handler: ({ body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => addKey(body, admin)),
});
