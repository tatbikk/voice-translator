import { z } from 'zod';
import { ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { envelopeExecutorKind, executeEnvelopeAction, replayedUpload, requestKeyKnown } from '@/server/cases/executors';
import { envelopeResource } from '@/server/cases/resources';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

// The bailiff files the scan of the certificate of delivery on his envelope (art. 85; Phase 3, lot 6ب-2; decision 142).
// The same chain of checks as every act on an envelope: the core decides on the envelope's snapshot (an envelope that is
// not his does not exist for him: 404), the bytes are read only once the act is authorized, within their limit, and
// their type read from their content. The date of his act, his note and his signing secret travel in one header,
// base64url-encoded JSON of strings, never in the URL (review M-3); the act's executor validates them.
const RequestKey = z.uuid();
const CERTIFICATE_HEADER = 'x-certificate';
const CertificateHeader = z.partialRecord(z.enum(['actAt', 'note', 'secret']), z.string().max(4000));

function certificateFields(req: Request): Record<string, string> | null {
  const raw = req.headers.get(CERTIFICATE_HEADER);
  if (raw === null) return {};
  if (raw.length > 8192 || !/^[A-Za-z0-9_-]*$/.test(raw)) return null;
  try {
    const parsed = CertificateHeader.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const POST = defineEndpoint({
  id: 'envelopes.upload',
  method: 'POST',
  path: '/api/v1/envelopes/:envelopeId/uploads/:action',
  access: { kind: 'named-action', prefix: 'envelope.' },
  params: z.strictObject({ envelopeId: z.uuid(), action: z.string().regex(/^[a-z][a-z0-9.-]{2,80}$/), name: z.string().min(1).max(255) }),
  // Only an act on an envelope that files a document is named here; any other is unknown on this route.
  actionFrom: (params) => {
    const procedure = ACTIONS[params.action]?.procedure;
    return procedure?.resource === 'envelope' && procedure.files ? params.action : 'unknown';
  },
  resource: (params) => envelopeResource(params.envelopeId),
  rateLimit: (_client, session) => ({ key: `uploads:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.uploads.perSession }),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.conclusionsMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.conclusionsMaxBytes },
  // A retry of a certificate filed, refused now that it is filed, is answered with its first result to its author alone,
  // for the same fields and the same bytes (F3-49).
  replayKeyKnown: (key, session, action) => (session.subject ? requestKeyKnown(key, session.subject.userId, action) : Promise.resolve(false)),
  replay: async ({ req, params, session, action, bytes }) => {
    const key = req.headers.get('idempotency-key');
    const fields = certificateFields(req);
    if (key === null || !RequestKey.safeParse(key).success || bytes === null || fields === null || envelopeExecutorKind(action) !== 'upload' || !session.subject) return null;
    const data = await replayedUpload({ key, code: action, target: { envelopeId: params.envelopeId }, userId: session.subject.userId, bytes, query: { ...fields, name: params.name }, actor: session.actor });
    return data ? ok(data) : null;
  },
  handler: async ({ req, params, session, subject, action, bytes }) => {
    const code = action ?? params.action;
    if (envelopeExecutorKind(code) !== 'upload' || subject.kind !== 'user' || !session) return fail(409, 'ACTION_NOT_EXECUTABLE_HERE');
    const key = req.headers.get('idempotency-key');
    if (key !== null && !RequestKey.safeParse(key).success) return fail(400, 'INVALID_INPUT');
    const fields = certificateFields(req);
    if (fields === null) return fail(422, 'INVALID_INPUT');
    const result = await executeEnvelopeAction(code, params.envelopeId, subject, session.actor, { body: null, bytes, query: { ...fields, name: params.name }, ...(key !== null ? { requestKey: key } : {}) });
    return result.ok ? ok(result.data) : fail(result.status, result.code);
  },
});
