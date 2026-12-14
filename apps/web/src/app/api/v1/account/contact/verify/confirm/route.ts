import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { confirmVerification } from '@/server/accounts/contact';
import { CodeBody, contactRefusal, ownContact } from '@/server/accounts/contact-http';

// The code of the account's own e-mail or phone confirmed: it is verified (Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'litigant.contact.verify.confirm',
  method: 'POST',
  path: '/api/v1/account/contact/verify/confirm',
  access: { kind: 'action', action: 'litigant.verify-contact' },
  resource: ownContact,
  body: CodeBody,
  handler: async ({ body, session }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await confirmVerification(session.user.id, body.channel, body.code, session.actor);
    return outcome.ok ? ok({}) : contactRefusal(outcome.refusal);
  },
});
