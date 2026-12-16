import { SECURITY_POLICY } from '@mahkama/core';
import { briefDraftResource, pasteBriefText, TextBody } from '@/server/briefs/drafts';
import { answer, DraftParams, draftWrites, withBriefDraft } from '@/server/briefs/http';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';

// The brief pasted as text: its numbered paragraphs (lot 4ب).
export const POST = defineEndpoint({
  id: 'brief-drafts.text',
  method: 'POST',
  path: '/api/v1/brief-drafts/:draftId/text',
  access: { kind: 'action', action: 'brief.draft.edit' },
  params: DraftParams,
  resource: (p) => briefDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  bodyLimitBytes: SECURITY_POLICY.applicationText.maxBytes,
  body: TextBody,
  handler: ({ params, body, session }) => withBriefDraft(params.draftId, session, async (draft, s, now) => answer(await pasteBriefText(draft, s.actor, body.text, now))),
});
