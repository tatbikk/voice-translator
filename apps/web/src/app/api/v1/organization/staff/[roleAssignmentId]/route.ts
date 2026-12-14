import { z } from 'zod';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { uuidSchema } from '@/server/http/schemas';
import { StaffBody, organizationRefusal } from '@/server/organizations/http';
import { organizationStaff, setStaff } from '@/server/organizations/space';

// A staff member of the litigation service attached to a unit of his organisation, and named deputy for service or
// not, by its supervisor (study: «ويمنح الصلاحيات لموظفي مصلحة المنازعات»; Phase 3, lot 7).
export const POST = defineEndpoint({
  id: 'organization.staff.set',
  method: 'POST',
  path: '/api/v1/organization/staff/:roleAssignmentId',
  access: { kind: 'action', action: 'organization.staff.manage' },
  params: z.strictObject({ roleAssignmentId: uuidSchema }),
  resource: (params) => organizationStaff(params.roleAssignmentId),
  body: StaffBody,
  handler: async ({ params, body, session, clientIdHash, resource }) => {
    if (!session || resource?.kind !== 'organization-staff' || !resource.organizationId) return fail(401, 'SESSION_REQUIRED');
    const outcome = await setStaff(resource.organizationId, params.roleAssignmentId, body, session.actor, clientIdHash);
    return outcome.ok ? ok({}) : organizationRefusal(outcome.refusal);
  },
});
