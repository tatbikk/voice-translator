import { z } from 'zod';
import { missionDocumentResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { documentBytes } from '@/server/documents/service';
import { appendStandaloneEvent } from '@/server/events/append';
import { missionDocument } from '@/server/expert/missions';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, notFound } from '@/server/http/responses';

// A document of the expert's open mission, to him alone (lot 4هـ; art. 625; the prompt, rule 8): one the rapporteur opened to
// him, the printed copy of an order given to him, or one he filed. The core decides each (missionDocumentVisible); any
// other document of the file is one that does not exist. Served as an attachment, never rendered as a web page.
export const GET = defineEndpoint({
  id: 'expert.missions.document',
  method: 'GET',
  path: '/api/v1/expert/missions/:caseId/documents/:documentId',
  access: { kind: 'action', action: 'case.mission.document.read' },
  params: z.strictObject({ caseId: z.uuid(), documentId: z.uuid() }),
  resource: (p) => missionDocumentResource(p.caseId, p.documentId, clock.now()),
  handler: async ({ params, session }) => {
    const doc = await missionDocument(params.caseId, params.documentId);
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
