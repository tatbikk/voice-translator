import { SECURITY_POLICY } from '@mahkama/core';
import { answerSettings } from '@/server/ai/http';
import { startMeasurement } from '@/server/ai/measurement';
import { FunctionParams, MeasurementBody } from '@/server/ai/schemas';
import { defineEndpoint } from '@/server/http/endpoint';

// «إعدادات الذكاء الاصطناعي», «قياس» of one model of a function (Phase 8, lot 8ب; art. 624; decision 303): after re-authentication.
export const POST = defineEndpoint({
  id: 'admin.ai.measurement.start',
  method: 'POST',
  path: '/api/v1/admin/ai/functions/:code/measurements',
  access: { kind: 'action', action: 'admin.ai.measurement.run' },
  recentAuthMinutes: SECURITY_POLICY.reauth.windowMs / 60_000,
  params: FunctionParams,
  body: MeasurementBody,
  handler: ({ params, body, session, clientIdHash }) => answerSettings(session, clientIdHash, (admin) => startMeasurement(params.code, body.rank, admin)),
});
