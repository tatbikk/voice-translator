import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { EmptyBody } from '@/server/ai/schemas';
import { testKey } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// «إعدادات الذكاء الاصطناعي», «اختبار الاتصال» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.key.test',
  method: 'POST',
  path: '/api/v1/admin/ai/keys/:id/test',
  access: { kind: 'action', action: 'admin.ai.key.test' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: EmptyBody,
  handler: ({ params, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => testKey(params.id, admin)),
});
