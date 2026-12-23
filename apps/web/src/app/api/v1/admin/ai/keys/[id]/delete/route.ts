import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { EmptyBody } from '@/server/ai/schemas';
import { deleteKey } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// «إعدادات الذكاء الاصطناعي», «حذف المفتاح» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.key.delete',
  method: 'POST',
  path: '/api/v1/admin/ai/keys/:id/delete',
  access: { kind: 'action', action: 'admin.ai.key.delete' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: EmptyBody,
  handler: ({ params, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => deleteKey(params.id, admin)),
});
