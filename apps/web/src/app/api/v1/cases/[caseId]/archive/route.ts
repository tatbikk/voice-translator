import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { archiveOf } from '@/server/archive/download';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound } from '@/server/http/responses';

// «تنزيل الملف» (arts. 102 and 621; Phase 4, lot 4ك): what the requester reads of the file, in one archive, streamed. A plain read,
// as the download of a document (decision 80), bounded for a session before the file is looked up.
export const GET = defineEndpoint({
  id: 'cases.archive',
  method: 'GET',
  path: '/api/v1/cases/:caseId/archive',
  access: { kind: 'action', action: 'case.file.download' },
  params: z.strictObject({ caseId: z.uuid() }),
  rateLimit: (_client, session) => ({ key: `archive:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.archive.perSession }),
  resource: (params) => caseResource(params.caseId, clock.now()),
  handler: async ({ session, subject, resource }) => {
    if (!session || subject.kind !== 'user' || resource?.kind !== 'case') return fail(401, 'SESSION_REQUIRED');
    const archive = await archiveOf(subject, resource.snapshot, session.actor, clock.now());
    if (!archive.ok && archive.reason === 'BUSY') return fail(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 60 });
    if (!archive.ok) return archive.reason === 'TOO_LARGE' ? fail(413, 'ARCHIVE_TOO_LARGE') : notFound();
    return new Response(archive.stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="file.zip"; filename*=UTF-8''${encodeURIComponent(archive.fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'no-store',
      },
    });
  },
});
