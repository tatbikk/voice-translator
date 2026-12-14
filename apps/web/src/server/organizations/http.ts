import 'server-only';
import { z } from 'zod';
import { SECURITY_POLICY } from '@mahkama/core';
import { codeSchema, emailSchema, phoneSchema, uuidSchema } from '../http/schemas';
import { fail, notFound } from '../http/responses';

// The HTTP side of the space of public-law persons (Phase 3, lot 7).

export const REAUTH_MINUTES = SECURITY_POLICY.reauth.windowMs / 60_000;
export const UnitBody = z.strictObject({ name: z.string().trim().min(2).max(120), kind: z.enum(['LEGAL_SERVICE', 'REGIONAL_DIRECTORATE']) });
export const StaffBody = z.strictObject({ unitId: uuidSchema.nullable(), serviceDeputy: z.boolean() });
export const AllocationBody = z.strictObject({ caseFileId: uuidSchema, unitId: uuidSchema.nullable() });
export const ContactBody = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('EMAIL'), value: emailSchema }),
  z.strictObject({ channel: z.literal('PHONE'), value: phoneSchema }),
]);
export const ContactCodeBody = z.strictObject({ code: codeSchema });

export function organizationRefusal(refusal: string): Response {
  switch (refusal) {
    case 'NOT_FOUND':
      return notFound();
    case 'CONTACT_CODE_INVALID':
      return fail(422, 'CONTACT_CODE_INVALID');
    case 'TOO_MANY_CODES':
      return fail(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 3600 });
    case 'TOO_MANY_UNITS':
      return fail(409, 'NO_CHANGE');
    default:
      return fail(500, 'INTERNAL');
  }
}
