import { z } from 'zod';
import { ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { executeCaseAction, executorKind, replayedUpload, requestKeyKnown } from '@/server/cases/executors';
import { caseResource } from '@/server/cases/resources';
import { clock } from '@/server/clock';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';

/**
 * The fields of a paper certificate (art. 85; lot «سجل الأعطال والشهادة الورقية»): the name and identity number of
 * whoever received the summons are personal data, never in a URL that a proxy or a browser history keeps (review
 * M-3). They come in one header, base64url-encoded JSON of strings, read and validated by the act's executor.
 */
const CERTIFICATE_HEADER = 'x-certificate';
// With the visa of a territorial collectivity (art. 84) and the clerk's signing secret (F3-20), both of lot 6ب.
const CERTIFICATE_FIELDS = [
  'envelopeId',
  'occurredAt',
  'agentSigned',
  'recipientName',
  'recipientIdNumber',
  'identityRefused',
  'recipientCapacity',
  'recipientSignature',
  'ground',
  'localAuthorityVisa',
  'secret',
  // lot 4د: the day a measure of investigation was carried out, with its minutes
  'heldOn',
  // lot 4هـ: who attended the expertise, by the identifiers of the parties, and the outcome of the conciliation (art. 127)
  'conciliation',
  'attended',
  'attendedCounsel',
  // lot 4ح: the order a document is produced for, its declared nature (art. 631), and where the registry keeps the paper
  'orderId',
  'nature',
  'location',
  // lot 5أ: the briefs not served that the prosecution's conclusions mention (F4-22)
  'mentions',
] as const;
const CertificateHeader = z.partialRecord(z.enum(CERTIFICATE_FIELDS), z.string().max(2000));

function certificateFields(req: Request): Record<string, string> | null {
  const raw = req.headers.get(CERTIFICATE_HEADER);
  if (raw === null) return {};
  if (raw.length > 4096 || !/^[A-Za-z0-9_-]*$/.test(raw)) return null;
  try {
    const parsed = CertificateHeader.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const RequestKey = z.uuid();

/** What the act's executor reads beside the bytes: the header's fields, the name, the title. */
const queryOf = (certificate: Record<string, string>, params: { readonly name: string; readonly title?: string | undefined }): Record<string, string> => ({
  ...certificate,
  name: params.name,
  ...(params.title ? { title: params.title } : {}),
});

// The acts that file a document on a case (written conclusions of the
// prosecution, opinion of the royal commissioner): the same chain of checks as
// every act, the bytes read only once the act is authorized, within its limit,
// and their type read from their content (memo rows 7 to 10).
export const POST = defineEndpoint({
  id: 'cases.upload',
  method: 'POST',
  path: '/api/v1/cases/:caseId/uploads/:action',
  access: { kind: 'named-action', prefix: 'case.' },
  params: z.strictObject({
    caseId: z.uuid(),
    action: z.string().regex(/^[a-z][a-z0-9.-]{2,80}$/),
    name: z.string().min(1).max(255),
    title: z.string().trim().max(SECURITY_POLICY.uploads.titleMaxChars).optional(),
  }),
  // Only an act that files a document is named here; any other is unknown on this route.
  actionFrom: (params) => (ACTIONS[params.action]?.procedure?.files ? params.action : 'unknown'),
  resource: (params) => caseResource(params.caseId, clock.now()),
  rateLimit: (_client, session) => ({ key: `uploads:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.uploads.perSession }),
  binary: { absoluteMaxBytes: SECURITY_POLICY.uploads.conclusionsMaxBytes, maxBytes: () => SECURITY_POLICY.uploads.conclusionsMaxBytes },
  // A retry of a document filed, refused now that it is filed, is answered with its first result to its author alone,
  // for the same fields and the same bytes (F3-49).
  replayKeyKnown: (key, session, action) => (session.subject ? requestKeyKnown(key, session.subject.userId, action) : Promise.resolve(false)),
  replay: async ({ req, params, session, action, bytes }) => {
    const key = req.headers.get('idempotency-key');
    const certificate = certificateFields(req);
    if (key === null || !RequestKey.safeParse(key).success || bytes === null || certificate === null || executorKind(action) !== 'upload' || !session.subject) return null;
    const query = queryOf(certificate, params);
    const data = await replayedUpload({ key, code: action, target: { caseFileId: params.caseId }, userId: session.subject.userId, bytes, query, actor: session.actor });
    return data ? ok(data) : null;
  },
  handler: async ({ req, params, session, subject, action, bytes }) => {
    const code = action ?? params.action;
    if (executorKind(code) !== 'upload' || subject.kind !== 'user' || !session) return fail(409, 'ACTION_NOT_EXECUTABLE_HERE');
    // The key of the request the browser generated (L4D-C7): a key, or none at all (F3-49).
    const key = req.headers.get('idempotency-key');
    if (key !== null && !RequestKey.safeParse(key).success) return fail(400, 'INVALID_INPUT');
    const certificate = certificateFields(req);
    if (certificate === null) return fail(422, 'INVALID_INPUT');
    const query = queryOf(certificate, params);
    const result = await executeCaseAction(code, params.caseId, subject, session.actor, { body: null, bytes, query, ...(key !== null ? { requestKey: key } : {}) });
    return result.ok ? ok(result.data) : fail(result.status, result.code);
  },
});
