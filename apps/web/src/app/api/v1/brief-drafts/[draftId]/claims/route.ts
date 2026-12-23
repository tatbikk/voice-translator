import { briefDraftDetail, briefDraftResource, replaceBriefClaims } from '@/server/briefs/drafts';
import { ClaimsBody } from '@/server/briefs/claims';
import { answer, DraftParams, draftWrites, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { ok } from '@/server/http/responses';

// The claims a brief states, replaced as a whole by its author (lot 4ط); answered with the fee they call for now.
export const POST = defineEndpoint({
  id: 'brief-drafts.claims',
  method: 'POST',
  path: '/api/v1/brief-drafts/:draftId/claims',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: DraftParams,
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  body: ClaimsBody,
  handler: ({ params, body, session }) =>
    withBriefDraft(params.draftId, session, async (draft, s, now) => {
      const written = await replaceBriefClaims(draft, s.actor, body.claims, now);
      return written.ok ? ok(await briefDraftDetail(written.value, now)) : answer(written);
    }),
});
