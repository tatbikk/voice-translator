import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { sendChange } from '@/server/accounts/contact';
import { ChangeBody, REAUTH_MINUTES, contactRefusal, ownContact } from '@/server/accounts/contact-http';

// «تغيير العنوان أو الهاتف» (art. 627, paragraph 2): after a re-authentication, a code to the new value; nothing changes yet.
export const POST = defineEndpoint({
  id: 'litigant.contact.change',
  method: 'POST',
  path: '/api/v1/account/contact/change',
  access: { kind: 'action', action: 'litigant.change-contact' },
  recentAuthMinutes: REAUTH_MINUTES,
  resource: ownContact,
  body: ChangeBody,
  handler: async ({ body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await sendChange(session.user.id, body.channel, body.value, session.actor, clientIdHash, session.session.id);
    return outcome.ok ? ok({}) : contactRefusal(outcome.refusal);
  },
});
