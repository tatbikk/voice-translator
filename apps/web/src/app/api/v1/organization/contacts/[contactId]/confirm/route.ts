import { z } from 'zod';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { ContactCodeBody, organizationRefusal } from '@/server/organizations/http';
import { confirmContact, ownOrganization } from '@/server/organizations/space';

// The code of a contact of the organisation confirmed: it is verified (art. 626; Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'organization.contacts.confirm',
  method: 'POST',
  path: '/api/v1/organization/contacts/:contactId/confirm',
  access: { kind: 'action', action: 'organization.contacts.manage' },
  params: z.strictObject({ contactId: uuidSchema }),
  resource: ownOrganization,
  body: ContactCodeBody,
  handler: async ({ params, body, session, resource }) => {
    if (!session || resource?.kind !== 'organization') return fail(401, 'SESSION_REQUIRED');
    const outcome = await confirmContact(resource.organizationId, params.contactId, body.code, session.actor);
    return outcome.ok ? ok({}) : organizationRefusal(outcome.refusal);
  },
});
