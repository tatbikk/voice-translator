import { SECURITY_POLICY } from '@mahkama/core';
import { addBriefExhibit, briefDraftResource, ExhibitQuery } from '@/server/briefs/drafts';
import { answer, draftWrites, UploadParams, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// An exhibit of the brief (lot 4ب; art. 631): its type named and its nature declared, its bytes read once authorized.
export const POST = defineEndpoint({
  id: 'brief-drafts.exhibits.add',
  method: 'POST',
  path: '/api/v1/brief-drafts/:draftId/exhibits',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: UploadParams,
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.scanMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.exhibitMaxBytes },
  handler: ({ params, session, bytes }) =>
    withBriefDraft(params.draftId, session, async (draft, s, now) => {
      const query = ExhibitQuery.safeParse({ name: params.name, title: params.title, nature: params.nature });
      if (!query.success) return fail(422, 'INVALID_INPUT');
      return answer(await addBriefExhibit(draft, s.actor, query.data, bytes ?? new Uint8Array(), now));
    }),
});
