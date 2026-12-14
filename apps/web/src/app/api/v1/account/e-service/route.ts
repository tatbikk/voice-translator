import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { acceptElectronicService } from '@/server/accounts/contact';
import { AcceptBody, REAUTH_MINUTES, contactRefusal, ownContact } from '@/server/accounts/contact-http';

// «قبول التبليغ الإلكتروني» (art. 627): once, after both contacts are verified and a re-authentication, the declaration ticked.
export const POST = defineEndpoint({
  id: 'litigant.e-service.accept',
  method: 'POST',
  path: '/api/v1/account/e-service',
  access: { kind: 'action', action: 'litigant.accept-e-service' },
  recentAuthMinutes: REAUTH_MINUTES,
  resource: ownContact,
  body: AcceptBody,
  handler: async ({ body, session, clientIdHash }) => {
    if (!session) return fail(401, 'SESSION_REQUIRED');
    if (!body.accept) return fail(422, 'DECLARATION_REQUIRED');
    const outcome = await acceptElectronicService(session.user.id, session.actor, clientIdHash);
    return outcome.ok ? ok({ acceptedAt: outcome.acceptedAt.toISOString(), parties: outcome.parties }) : contactRefusal(outcome.refusal);
  },
});
