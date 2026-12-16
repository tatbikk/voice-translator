import { SECURITY_POLICY } from '@mahkama/core';
import { briefDraftResource, MainQuery, uploadBriefMain } from '@/server/briefs/drafts';
import { answer, draftWrites, UploadParams, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// The brief as a file (lot 4ب): in Word, its numbered paragraphs; in PDF, kept as it is; on paper, its scan. The
// bytes are read only once the request is authorized, within their limit, their type read from their content.
export const POST = defineEndpoint({
  id: 'brief-drafts.main',
  method: 'POST',
  path: '/api/v1/brief-drafts/:draftId/main',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: UploadParams,
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.scanMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.scanMaxBytes },
  handler: ({ params, session, bytes }) =>
    withBriefDraft(params.draftId, session, async (draft, s, now) => {
      const query = MainQuery.safeParse({ name: params.name });
      if (!query.success) return fail(422, 'INVALID_INPUT');
      return answer(await uploadBriefMain(draft, s.actor, query.data.name, bytes ?? new Uint8Array(), now));
    }),
});
