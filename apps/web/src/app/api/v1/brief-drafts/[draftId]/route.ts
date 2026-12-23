import { briefDraftDetail, briefDraftResource } from '@/server/briefs/drafts';
import { DraftParams, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { ok } from '@/server/http/responses';

// A draft of a brief, to its author alone (brief.draft.edit; lot 4ب).
export const GET = defineEndpoint({
  id: 'brief-drafts.read',
  method: 'GET',
  path: '/api/v1/brief-drafts/:draftId',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: DraftParams,
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  handler: ({ params, session }) => withBriefDraft(params.draftId, session, async (draft, _session, now) => ok(await briefDraftDetail(draft, now))),
});
