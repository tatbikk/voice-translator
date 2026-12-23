import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { assessItem } from '@/server/ai/measurement';
import { AssessmentBody } from '@/server/ai/schemas';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// What the administrator judges of an output of a report, once (Phase 8, lot 8ب; decision 303): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.measurement.assess',
  method: 'POST',
  path: '/api/v1/admin/ai/measurements/:id/assess',
  access: { kind: 'action', action: 'admin.ai.measurement.assess' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: AssessmentBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => assessItem(params.id, body.itemCode, body.verdict, admin)),
});
