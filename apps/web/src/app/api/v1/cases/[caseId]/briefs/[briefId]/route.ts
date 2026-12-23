import { z } from 'zod';
import { briefOf } from '@/server/briefs/view';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// A brief of the file (lot 4ب), to whoever the core lets read it: until served, the court and the side that filed it
// (س74). For anyone else, the same 404 as a brief that does not exist.
export const GET = defineEndpoint({
  id: 'cases.briefs.read',
  method: 'GET',
  path: '/api/v1/cases/:caseId/briefs/:briefId',
  access: { kind: 'action', action: 'case.view' },
  params: z.strictObject({ caseId: z.uuid(), briefId: z.uuid() }),
  resource: (p) => caseResource(p.caseId, clock.now()),
  handler: async ({ params, subject, resource }) => {
    if (subject.kind !== 'user' || resource?.kind !== 'case') return fail(404, 'NOT_FOUND');
    const brief = await briefOf(subject, resource.snapshot, params.briefId);
    if (!brief) return fail(404, 'NOT_FOUND');
    // The amounts of its claims and of its fee are integers of cents: JSON writes no bigint.
    return ok({
      ...brief,
      filedAt: brief.filedAt.toISOString(),
      claims: brief.claims.map((c) => ({ ...c, amountCents: c.amountCents === null ? null : Number(c.amountCents) })),
      feePaid: brief.feePaid === null ? null : { ...brief.feePaid, amountCents: Number(brief.feePaid.amountCents) },
    });
  },
});
