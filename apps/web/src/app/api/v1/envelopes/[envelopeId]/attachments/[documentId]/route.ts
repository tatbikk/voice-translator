import { z } from 'zod';
import { envelopeResource } from '@/server/cases/resources';
import { documentBytes } from '@/server/documents/service';
import { envelopeAttachment } from '@/server/envelopes/box';
import { appendStandaloneEvent } from '@/server/events/append';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound } from '@/server/http/responses';

// A document an envelope carries besides its order, to its bailiff alone (F4-08, lot 4د; art. 103, para. 2): the brief
// served and its exhibits, each bearing the hash its order recorded. Served by the application after the check, as an
// attachment, never rendered as a web page; nothing else of the file (conception, «فلا يطلع على باقي الملف»).
export const GET = defineEndpoint({
  id: 'envelopes.attachment',
  method: 'GET',
  path: '/api/v1/envelopes/:envelopeId/attachments/:documentId',
  access: { kind: 'action', action: 'envelope.view' },
  params: z.strictObject({ envelopeId: z.uuid(), documentId: z.uuid() }),
  resource: (params) => envelopeResource(params.envelopeId),
  handler: async ({ params, session }) => {
    const doc = await envelopeAttachment(params.envelopeId, params.documentId);
    if (!doc) return notFound();
    const stored = await documentBytes(doc);
    if (!stored) return fail(503, 'UNAVAILABLE');
    if (stored.sha256 !== doc.sha256) {
      await appendStandaloneEvent({ action: 'document.integrity.failed', details: { documentId: doc.id, currentSha256: stored.sha256 }, caseFileId: doc.caseFileId, actor: session?.actor ?? null });
      return fail(503, 'UNAVAILABLE');
    }
    await appendStandaloneEvent({ action: 'document.downloaded', details: { documentId: doc.id }, caseFileId: doc.caseFileId, actor: session?.actor ?? null });
    return new Response(Buffer.from(stored.bytes), {
      status: 200,
      headers: {
        'Content-Type': doc.mediaType === 'application/pdf' ? 'application/pdf' : 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${doc.id}${doc.mediaType === 'application/pdf' ? '.pdf' : ''}"`,
        'Content-Length': String(stored.bytes.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'no-store',
      },
    });
  },
});
