import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { AssignmentsBody } from '@/server/ai/schemas';
import { setAssignments } from '@/server/ai/settings';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», «إسناد النماذج إلى الوظائف» (Phase 8, lot 8أ; art. 624; decision 302): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.assignment.set',
  method: 'POST',
  path: '/api/v1/admin/ai/assignments',
  access: { kind: 'action', action: 'admin.ai.assignment.set' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  body: AssignmentsBody,
  handler: ({ body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => setAssignments(body.functions, body.entries, admin)),
});
