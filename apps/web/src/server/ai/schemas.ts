import { z } from 'zod';
import { AI_FUNCTION_CODES, AI_PROVIDERS, SECURITY_POLICY, isModelIdentifier, looksLikeSecret, stripInvisible } from '@mahkama/core';

// The bodies of «إعدادات الذكاء الاصطناعي» (Phase 8, lot 8أ). A key is visible ASCII without a space, so that it always fits a
// header; one pasted where a name or a model is expected is refused, since those are shown.
const P = SECURITY_POLICY.ai;
const key = z.string().min(P.keyMinChars).max(P.keyMaxChars).regex(/^[\x21-\x7E]+$/);
const dailyCap = z.number().int().min(1).max(P.maxDailyCap);
const label = z
  .string()
  .transform(stripInvisible)
  .pipe(z.string().trim().min(1).max(P.labelMaxChars).refine((v) => !looksLikeSecret(v)));
const distinct = (values: readonly unknown[]) => new Set(values.map((v) => JSON.stringify(v))).size === values.length;

export const AddKeyBody = z.strictObject({ provider: z.enum(AI_PROVIDERS), label, key, dailyCap });
export const ReplaceKeyBody = z.strictObject({ key });
export const KeySettingsBody = z.strictObject({ dailyCap, disabled: z.boolean() });
export const EmptyBody = z.strictObject({});
export const AssignmentsBody = z.strictObject({
  functions: z.array(z.enum(AI_FUNCTION_CODES)).min(1).max(AI_FUNCTION_CODES.length).refine(distinct),
  entries: z.array(z.strictObject({ keyId: z.uuid(), model: z.string().refine(isModelIdentifier) })).max(P.maxChain).refine(distinct),
});
export const ActivationBody = z.strictObject({ courtId: z.uuid() });
export const UserCapBody = z.strictObject({ dailyCap });
export const FunctionParams = z.object({ code: z.enum(AI_FUNCTION_CODES) });
