import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { runNextItem } from '@/server/ai/measurement';
import { EmptyBody } from '@/server/ai/schemas';
import { defineEndpoint } from '@/server/http/endpoint';
import { uuidSchema } from '@/server/http/schemas';

// The next document of a report under way, sent to its model (Phase 8, lot 8ب; decision 303): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.measurement.next',
  method: 'POST',
  path: '/api/v1/admin/ai/measurements/:id/next',
  access: { kind: 'action', action: 'admin.ai.measurement.run' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: z.object({ id: uuidSchema }),
  body: EmptyBody,
  handler: ({ params, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => runNextItem(params.id, admin)),
});
