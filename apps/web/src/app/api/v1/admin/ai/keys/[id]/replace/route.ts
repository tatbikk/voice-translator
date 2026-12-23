import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { ReplaceKeyBody } from '@/server/ai/schemas';
import { replaceKey } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// «إعدادات الذكاء الاصطناعي», «استبدال المفتاح» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.key.replace',
  method: 'POST',
  path: '/api/v1/admin/ai/keys/:id/replace',
  access: { kind: 'action', action: 'admin.ai.key.replace' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: ReplaceKeyBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => replaceKey(params.id, body.key, admin)),
});
