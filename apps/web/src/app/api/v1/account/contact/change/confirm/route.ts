import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { confirmChange } from '@/server/accounts/contact';
import { CodeBody, REAUTH_MINUTES, contactRefusal, ownContact } from '@/server/accounts/contact-http';

// The code of the new value confirmed: the change made, and its receipt with its instant (art. 627, paragraph 2).
export const POST = defineEndpoint({
  id: 'litigant.contact.change.confirm',
  method: 'POST',
  path: '/api/v1/account/contact/change/confirm',
  access: { kind: 'action', action: 'litigant.change-contact' },
  recentAuthMinutes: REAUTH_MINUTES,
  resource: ownContact,
  body: CodeBody,
  handler: async ({ body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    const outcome = await confirmChange(session.user.id, body.channel, body.code, session.actor, clientIdHash, session.session.id);
    return outcome.ok ? ok({ receipt: { changedAt: outcome.changedAt.toISOString() } }) : contactRefusal(outcome.refusal);
  },
});
