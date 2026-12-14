import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { ContactBody, REAUTH_MINUTES, organizationRefusal } from '@/server/organizations/http';
import { addContact, ownOrganization } from '@/server/organizations/space';

// An electronic address or a phone of the organisation (art. 626), recorded by its supervisor after a
// re-authentication, and verified by the code sent to it (Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'organization.contacts.add',
  method: 'POST',
  path: '/api/v1/organization/contacts',
  access: { kind: 'action', action: 'organization.contacts.manage' },
  recentAuthMinutes: REAUTH_MINUTES,
  resource: ownOrganization,
  body: ContactBody,
  handler: async ({ body, session, clientIdHash, resource }) => {
    if (!session || resource?.kind !== 'organization') return fail(401, 'SESSION_REQUIRED');
    const outcome = await addContact(resource.organizationId, body.channel, body.value, session.actor, clientIdHash, session.session.id);
    return outcome.ok ? ok({ id: outcome.id }) : organizationRefusal(outcome.refusal);
  },
});
