import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { KeySettingsBody } from '@/server/ai/schemas';
import { changeKeySettings } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// «إعدادات الذكاء الاصطناعي», the cap of a key, and whether it is disabled (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.key.settings',
  method: 'POST',
  path: '/api/v1/admin/ai/keys/:id/settings',
  access: { kind: 'action', action: 'admin.ai.key.settings' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: KeySettingsBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => changeKeySettings(params.id, body, admin)),
});
