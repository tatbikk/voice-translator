import { z } from 'zod';
import { AI_FUNCTION_CODES, AI_PROVIDERS, MEASURE_VERDICTS, SECURITY_POLICY, isModelIdentifier, looksLikeSecret, stripInvisible } from '@mahkama/core';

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

// Lot 8ب: the measurement of a function, and the summary of a file. A request names documents and briefs; it carries no text.
export const MeasurementBody = z.strictObject({ rank: z.number().int().min(0).max(P.maxChain - 1) });
export const AssessmentBody = z.strictObject({ itemCode: z.string().regex(/^[a-z0-9-]{1,40}$/), verdict: z.enum(MEASURE_VERDICTS) });
export const SummaryBody = z.strictObject({
  sources: z.array(z.strictObject({ kind: z.enum(['document', 'brief']), id: z.uuid() })).min(1).max(P.maxSources).refine(distinct),
});
/** «اعتماد», «تعديل» or «رفض»: the words written in place of a proposal come with an edit alone, and are read by its function. */
export const DecisionBody = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('ACCEPT') }),
  z.strictObject({ decision: z.literal('REJECT') }),
  z.strictObject({ decision: z.literal('EDIT'), output: z.record(z.string(), z.unknown()) }),
]);
