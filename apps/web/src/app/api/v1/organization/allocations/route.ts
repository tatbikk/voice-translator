import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { AllocationBody, organizationRefusal } from '@/server/organizations/http';
import { allocateFile, ownOrganization } from '@/server/organizations/space';

// A file the organisation is a party to, allocated to one of its units by its supervisor or his deputy for service
// (study: «وتوزيعها الداخلي على المصلحة المعنية»; Phase 3, lot 7). Service is the deposit in the account, not this.
export const POST = defineEndpoint({
  id: 'organization.allocations.set',
  method: 'POST',
  path: '/api/v1/organization/allocations',
  access: { kind: 'action', action: 'organization.case.allocate' },
  resource: ownOrganization,
  body: AllocationBody,
  handler: async ({ body, session, clientIdHash, resource }) => {
    if (!session || resource?.kind !== 'organization') return fail(401, 'SESSION_REQUIRED');
    const outcome = await allocateFile(resource.organizationId, body.caseFileId, body.unitId, session.actor, clientIdHash);
    return outcome.ok ? ok({}) : organizationRefusal(outcome.refusal);
  },
});
