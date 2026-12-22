import { SECURITY_POLICY } from '@mahkama/core';
import { clock } from '@/server/clock';
import { answerText, DraftParams, draftWrites, reportDraftResource, TextBody } from '@/server/expert/report-drafts';
import { defineEndpoint } from '@/server/http/endpoint';

// The expert's report pasted as text: its numbered paragraphs (lot 4هـ).
export const POST = defineEndpoint({
  id: 'report-drafts.text',
  method: 'POST',
  path: '/api/v1/report-drafts/:draftId/text',
  access: { kind: 'action', action: 'case.mission.report-draft.edit' },
  params: DraftParams,
  resource: (p) => reportDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  bodyLimitBytes: SECURITY_POLICY.applicationText.maxBytes,
  body: TextBody,
  handler: ({ params, body, session }) => answerText(params.draftId, session, body.text),
});
