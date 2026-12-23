import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { UserCapBody } from '@/server/ai/schemas';
import { setUserCap } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», the daily cap of each user (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.user-cap.set',
  method: 'POST',
  path: '/api/v1/admin/ai/user-cap',
  access: { kind: 'action', action: 'admin.ai.user-cap.set' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  body: UserCapBody,
  handler: ({ body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => setUserCap(body.dailyCap, admin)),
});
