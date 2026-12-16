import { SECURITY_POLICY } from '@mahkama/core';
import { AppearanceBody, fileAppearance } from '@/server/appearances/service';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// «الإدلاء بالنيابة» (decision 100; lot 4ب): from the lawyer's own space, for a file he does not know yet. Every attempt
// of the lawyer counts against his limit before anything else is read (SECURITY_POLICY.appearance); the answer is one
// for whatever does not match (server/appearances/service.ts).
export const POST = defineEndpoint({
  id: 'appearances.file',
  method: 'POST',
  path: '/api/v1/appearances',
  access: { kind: 'action', action: 'counsel.appearance.file' },
  rateLimit: (_client, session) => ({ key: `appearances:user:${session?.user.id ?? 'none'}`, rule: SECURITY_POLICY.appearance.perUser }),
  bodyLimitBytes: 128 * 1024,
  body: AppearanceBody,
  handler: async ({ body, session, subject }) => {
    if (!session || subject.kind !== 'user') return fail(401, 'SESSION_REQUIRED');
    const outcome = await fileAppearance(subject, session.actor, body, clock.now());
    if (!outcome.ok) return fail(outcome.status, outcome.code);
    return ok({ caseFileId: outcome.caseFileId, representationId: outcome.representationId, filedAt: outcome.filedAt.toISOString(), textSha256: outcome.textSha256 });
  },
});
