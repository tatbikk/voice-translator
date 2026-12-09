import { z } from 'zod';
import { openCaseFile } from '@/server/cases/opening';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «فتح» in «ملفات جديدة»: the rapporteur opens a file assigned to him, which leaves the box (lot 4a).
export const POST = defineEndpoint({
  id: 'cases.open',
  method: 'POST',
  path: '/api/v1/cases/:caseId/open',
  access: { kind: 'action', action: 'case.file.open' },
  params: z.strictObject({ caseId: z.uuid() }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  body: z.strictObject({}),
  handler: async ({ params, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const opened = await openCaseFile({ subject, actor: session.actor, caseFileId: params.caseId });
    // Decided again under the lock: one no longer the file's rapporteur gets the refusal's 404.
    return opened ? ok(opened) : fail(404, 'NOT_FOUND');
  },
});
