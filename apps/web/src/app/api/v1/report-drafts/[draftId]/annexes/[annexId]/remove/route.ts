import { z } from 'zod';
import { clock } from '@/server/clock';
import { answerAnnexRemoval, draftWrites, reportDraftResource } from '@/server/expert/report-drafts';
import { defineEndpoint } from '@/server/http/endpoint';

// An annex taken out of the draft before the report is deposited: marked removed, its bytes kept (lot 4هـ).
export const POST = defineEndpoint({
  id: 'report-drafts.annexes.remove',
  method: 'POST',
  path: '/api/v1/report-drafts/:draftId/annexes/:annexId/remove',
  access: { kind: 'action', action: 'case.mission.report-draft.edit' },
  params: z.strictObject({ draftId: z.uuid(), annexId: z.uuid() }),
  resource: (p) => reportDraftResource(p.draftId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  body: z.strictObject({}),
  handler: ({ params, session }) => answerAnnexRemoval(params.draftId, session, params.annexId),
});
