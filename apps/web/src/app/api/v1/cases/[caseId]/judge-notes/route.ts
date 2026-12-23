import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { JudgeNotesBody, saveJudgeNotes } from '@/server/notes/judge-notes';

// «ملاحظاتي الخاصة» (conception, line 353; س67; Phase 4, lot 4ك): a judge of the file writes his own. No parameter names a judge:
// whose they are is the session's. They are read on the page of the file alone, for him.
export const POST = defineEndpoint({
  id: 'cases.judge-notes',
  method: 'POST',
  path: '/api/v1/cases/:caseId/judge-notes',
  access: { kind: 'action', action: 'case.judge-notes.write' },
  params: z.strictObject({ caseId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `actions:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.actions.perSession }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  bodyLimitBytes: SECURITY_POLICY.judgeNotes.bodyBytes,
  body: JudgeNotesBody,
  handler: async ({ body, session, subject, resource }) => {
    if (!session || subject.kind !== 'user' || resource?.kind !== 'case') return fail(401, 'SESSION_REQUIRED');
    const saved = await saveJudgeNotes(subject, resource.snapshot, body, session.actor);
    return saved ? ok(saved) : fail(409, 'NOTES_CHANGED');
  },
});
