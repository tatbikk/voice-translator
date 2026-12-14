import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { UnitBody, organizationRefusal } from '@/server/organizations/http';
import { createUnit, ownOrganization } from '@/server/organizations/space';

// A sub-account (unit) of the organisation, created by its supervisor (art. 626; conception, line 405; Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'organization.units.create',
  method: 'POST',
  path: '/api/v1/organization/units',
  access: { kind: 'action', action: 'organization.units.manage' },
  resource: ownOrganization,
  body: UnitBody,
  handler: async ({ body, session, clientIdHash, resource }) => {
    if (!session || resource?.kind !== 'organization') return fail(401, 'SESSION_REQUIRED');
    const outcome = await createUnit(resource.organizationId, body.name, body.kind, session.actor, clientIdHash);
    return outcome.ok ? ok({ id: outcome.id }) : organizationRefusal(outcome.refusal);
  },
});
