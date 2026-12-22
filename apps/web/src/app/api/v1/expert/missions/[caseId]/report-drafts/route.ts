import { z } from 'zod';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { createReportDraft, draftWrites } from '@/server/expert/report-drafts';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «إيداع التقرير» (lot 4هـ; arts. 124 and 631): the draft of the report of the expert's open mission, one per mission.
export const POST = defineEndpoint({
  id: 'expert.report-drafts.create',
  method: 'POST',
  path: '/api/v1/expert/missions/:caseId/report-drafts',
  access: { kind: 'action', action: 'case.mission.report-draft.create' },
  params: z.strictObject({ caseId: z.uuid() }),
  resource: (p) => caseResource(p.caseId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  body: z.strictObject({}),
  handler: async ({ params, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const created = await createReportDraft(subject, session.actor, params.caseId, clock.now());
    return created.ok ? ok(created.value) : fail(created.status, created.code);
  },
});
