import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { sha256Schema } from '@/server/http/schemas';
import { draftResource } from '@/server/filings/drafts';
import { withDraft } from '@/server/filings/http';
import { submitDraft } from '@/server/filings/registration';
import { signDraft } from '@/server/filings/signing';

// «التوقيع والإيداع». On the electronic channel the lawyer signs the fixed copy
// with the signing secret before «أداء الرسوم القضائية», and the payment that
// succeeds registers the file; a draft whose fee is paid already is registered
// in the transaction of its signature (decision 120). On paper,
// «المصادقة على البطاقة وتسليم الوصل» after the counter payment registers the
// file, with no electronic signature (decisions 59 and 60).
export const POST = defineEndpoint({
  id: 'filings.submit',
  method: 'POST',
  path: '/api/v1/filings/:draftId/submit',
  access: { kind: 'action', action: 'filing.draft.submit' },
  params: z.strictObject({ draftId: z.uuid() }),
  resource: (p) => draftResource(p.draftId),
  rateLimit: (_client, session) => ({ key: `filing-writes:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.filing.writesPerSession }),
  // A litigant who files for himself declares, with his signature, that he accepts electronic service
  // (art. 627; decision 120): the box he ticks himself sends it; the service refuses his signature without it.
  // The digest of the draft as the page showed it, required for one an assistant prepared (lot 4ي).
  body: z.strictObject({ secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(), eServiceAccepted: z.boolean().optional(), contentSha256: sha256Schema.optional() }),
  handler: ({ params: p, body, session }) =>
    withDraft(p.draftId, session, async (draft, caller) => {
      if (draft.channel === 'ELECTRONIC') {
        const signed = await signDraft(draft.id, caller.subject, body.secret ?? null, caller.session.actor, { eServiceAccepted: body.eServiceAccepted === true, contentSha256: body.contentSha256 ?? null });
        if (!signed.ok) return fail(signed.status, signed.code);
        return ok({ signatureId: signed.signatureId, registered: signed.registered });
      }
      const filed = await submitDraft(draft.id, caller.session.actor);
      if (!filed.ok) return fail(filed.status, filed.code);
      return ok({ caseFileId: filed.caseFileId, number: filed.number, code: filed.code, year: filed.year, nationalRef: filed.nationalRef });
    }),
});
