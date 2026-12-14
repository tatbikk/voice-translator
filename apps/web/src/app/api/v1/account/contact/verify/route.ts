import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { sendVerification } from '@/server/accounts/contact';
import { ChannelBody, contactRefusal, ownContact } from '@/server/accounts/contact-http';

// The confirmation code sent to the account's own e-mail or phone (conception, line 399; Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'litigant.contact.verify',
  method: 'POST',
  path: '/api/v1/account/contact/verify',
  access: { kind: 'action', action: 'litigant.verify-contact' },
  resource: ownContact,
  body: ChannelBody,
  handler: async ({ body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await sendVerification(session.user.id, body.channel, session.actor, clientIdHash, session.session.id);
    return outcome.ok ? ok({}) : contactRefusal(outcome.refusal);
  },
});
