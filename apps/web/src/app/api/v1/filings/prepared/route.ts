import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { callerOf } from '@/server/filings/http';
import { prepareDraftFor } from '@/server/filings/service';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';

// «إعداد مقال» (art. 625; Phase 4, lot 4ي): an assistant opens a draft for the lawyer who delegated him, who alone signs it,
// pays its fee and files it.
export const POST = defineEndpoint({
  id: 'filings.prepare',
  method: 'POST',
  path: '/api/v1/filings/prepared',
  access: { kind: 'action', action: 'filing.draft.prepare' },
  rateLimit: (_client, session) => ({ key: `filing-writes:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.filing.writesPerSession }),
  body: z.strictObject({ lawyerUserId: uuidSchema }),
  handler: async ({ body, session }) => {
    const caller = callerOf(session);
    if (!caller) return notFound();
    const created = await prepareDraftFor(caller.subject, body.lawyerUserId, caller.session.actor);
    return created.ok ? ok({ draftId: created.value }) : fail(created.status, created.code);
  },
});
