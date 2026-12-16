import { z } from 'zod';
import { CreateBody, createBriefDraft } from '@/server/briefs/drafts';
import { answer, draftWrites } from '@/server/briefs/http';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail } from '@/server/http/responses';

// «إيداع مذكرة» (lot 4ب): a new draft of a brief in the file, by whoever may file one there now (brief.draft.create).
export const POST = defineEndpoint({
  id: 'brief-drafts.create',
  method: 'POST',
  path: '/api/v1/cases/:caseId/brief-drafts',
  access: { kind: 'action', action: 'brief.draft.create' },
  params: z.strictObject({ caseId: z.uuid() }),
  resource: (p) => caseResource(p.caseId, clock.now()),
  rateLimit: (_client, session) => draftWrites(session),
  body: CreateBody,
  handler: async ({ params, body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    return answer(await createBriefDraft(subject, session.actor, params.caseId, body, clock.now()));
  },
});
