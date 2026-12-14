import 'server-only';
import { z } from 'zod';
import { SECURITY_POLICY, type Resource } from '@mahkama/core';
import type { SessionContext } from '../auth/sessions';
import { codeSchema, emailSchema, phoneSchema } from '../http/schemas';
import { fail } from '../http/responses';

// The HTTP side of the litigant's space (Phase 3, lot 7): bodies, the resource, and the refusals' answers.

export const REAUTH_MINUTES = SECURITY_POLICY.reauth.windowMs / 60_000;
export const ChannelBody = z.strictObject({ channel: z.enum(['EMAIL', 'PHONE']) });
export const CodeBody = z.strictObject({ channel: z.enum(['EMAIL', 'PHONE']), code: codeSchema });
export const ChangeBody = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('EMAIL'), value: emailSchema }),
  z.strictObject({ channel: z.literal('PHONE'), value: phoneSchema }),
]);
export const AcceptBody = z.strictObject({ accept: z.boolean() });

/** The subject's own contact details: the resource of the litigant's acts outside a file. */
export const ownContact = (_params: unknown, { session }: { session: SessionContext | null }): Promise<Resource | null> =>
  Promise.resolve(session ? { kind: 'own-contact', userId: session.user.id } : null);

export function contactRefusal(refusal: string): Response {
  switch (refusal) {
    case 'TOO_MANY_CODES':
      return fail(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 3600 });
    case 'CONTACT_CODE_INVALID':
      return fail(422, 'CONTACT_CODE_INVALID');
    case 'CONTACT_NOT_VERIFIED':
      return fail(409, 'CONTACT_NOT_VERIFIED');
    case 'E_SERVICE_ALREADY_ACCEPTED':
      return fail(409, 'E_SERVICE_ALREADY_ACCEPTED');
    case 'EMAIL_TAKEN':
      return fail(409, 'EMAIL_TAKEN');
    default:
      return fail(500, 'INTERNAL');
  }
}
