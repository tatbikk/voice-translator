import { z } from 'zod';
import { briefDraftResource, removeBriefExhibit } from '@/server/briefs/drafts';
import { answer, draftWrites, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';

// An exhibit taken out of the draft before filing: marked removed, its bytes kept (lot 4ب).
export const POST = defineEndpoint({
  id: 'brief-drafts.exhibits.remove',
  method: 'POST',
  path: '/api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: z.strictObject({ draftId: z.uuid(), exhibitId: z.uuid() }),
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  body: z.strictObject({}),
  handler: ({ params, session }) => withBriefDraft(params.draftId, session, async (draft, s, now) => answer(await removeBriefExhibit(draft, s.actor, params.exhibitId, now))),
});
