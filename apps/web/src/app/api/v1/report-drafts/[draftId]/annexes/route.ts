import { SECURITY_POLICY } from '@mahkama/core';
import { clock } from '@/server/clock';
import { AnnexQuery, answerAnnex, draftWrites, reportDraftResource, UploadParams } from '@/server/expert/report-drafts';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// An annex of the expert's report, with its title (lot 4هـ), its bytes read once the request is authorized.
export const POST = defineEndpoint({
  id: 'report-drafts.annexes.add',
  method: 'POST',
  path: '/api/v1/report-drafts/:draftId/annexes',
  access: { kind: 'action', action: 'case.mission.report-draft.edit' },
  params: UploadParams,
  resource: (p) => reportDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.scanMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.exhibitMaxBytes },
  handler: async ({ params, session, bytes }) => {
    const query = AnnexQuery.safeParse({ name: params.name, title: params.title });
    return query.success ? answerAnnex(params.draftId, session, query.data, bytes ?? new Uint8Array()) : fail(422, 'INVALID_INPUT');
  },
});
