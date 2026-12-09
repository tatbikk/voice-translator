import 'server-only';
import { z } from 'zod';
import { BAR_STANDINGS, LIFECYCLE_REASONS, SECURITY_POLICY } from '@mahkama/core';

// The bodies of the account's lifecycle acts (Phase 3, شطر 5ب; decision 130): a reason of the act's closed list and
// the reference of the documented request, nothing else.

const requestReference = z.string().trim().min(SECURITY_POLICY.fields.requestReferenceMin).max(SECURITY_POLICY.fields.requestReferenceMax);

export const DisableBody = z.strictObject({ reason: z.enum(LIFECYCLE_REASONS.disable), requestReference });
export const EnableBody = z.strictObject({ reason: z.enum(LIFECYCLE_REASONS.enable), requestReference });
export const RevokeBody = z.strictObject({ reason: z.enum(LIFECYCLE_REASONS.revoke), requestReference });
export const StandingBody = z.strictObject({ standing: z.enum(BAR_STANDINGS), reason: z.enum(LIFECYCLE_REASONS.standing), requestReference });
