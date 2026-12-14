import { z } from 'zod';
import { defineEndpoint } from '@/server/http/endpoint';
import { fail, ok } from '@/server/http/responses';
import { ownOrganization, unifiedList } from '@/server/organizations/space';

// «القائمة الموحدة» of the organisation's running files, for or against it, the nearest limit first, each within the
// reader's scope (conception, line 405; Phase 3, lot 7).
export const GET = defineEndpoint({
  id: 'organization.files.list',
  method: 'GET',
  path: '/api/v1/organization/files',
  access: { kind: 'action', action: 'organization.space.view' },
  resource: ownOrganization,
  handler: async ({ req, session }) => {
    if (!session?.subject) return fail(401, 'SESSION_REQUIRED');
    const page = z.coerce.number().int().min(1).max(10_000).catch(1).parse(new URL(req.url).searchParams.get('page') ?? 1);
    const list = await unifiedList(session.subject, page);
    return ok({ items: list.rows, total: list.total, cut: list.cut });
  },
});
