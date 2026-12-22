import { SECURITY_POLICY } from '@mahkama/core';
import { clock } from '@/server/clock';
import { answerMain, draftWrites, MainQuery, reportDraftResource, UploadParams } from '@/server/expert/report-drafts';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// The expert's report as a file (lot 4هـ): in Word, its numbered paragraphs; in PDF, kept as it is. The bytes are read only
// once the request is authorized, within their limit, their type read from their content.
export const POST = defineEndpoint({
  id: 'report-drafts.main',
  method: 'POST',
  path: '/api/v1/report-drafts/:draftId/main',
  access: { kind: 'action', action: 'case.mission.report-draft.edit' },
  params: UploadParams,
  resource: (p) => reportDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.scanMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.scanMaxBytes },
  handler: async ({ params, session, bytes }) => {
    const query = MainQuery.safeParse({ name: params.name });
    return query.success ? answerMain(params.draftId, session, query.data.name, bytes ?? new Uint8Array()) : fail(422, 'INVALID_INPUT');
  },
});
