import { z } from 'zod';
import { envelopeResource } from '@/server/cases/resources';
import { documentBytes } from '@/server/documents/service';
import { envelopeCopy } from '@/server/envelopes/box';
import { appendStandaloneEvent } from '@/server/events/append';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound } from '@/server/http/responses';

// The printed copy of the document of an envelope, to its bailiff alone (Phase 3, lot 6أ; conception, «فلا يطلع على باقي
// الملف»): the summons printed and signed by the clerk, or the service copy of the warning for the envelope's party.
// Served by the application after the check, as an attachment, never rendered as a web page; nothing else of the file.
export const GET = defineEndpoint({
  id: 'envelopes.document',
  method: 'GET',
  path: '/api/v1/envelopes/:envelopeId/document',
  access: { kind: 'action', action: 'envelope.view' },
  params: z.strictObject({ envelopeId: z.uuid() }),
  resource: (params) => envelopeResource(params.envelopeId),
  handler: async ({ params, session }) => {
    const doc = await envelopeCopy(params.envelopeId);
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
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${doc.id}.pdf"`,
        'Content-Length': String(stored.bytes.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'no-store',
      },
    });
  },
});
