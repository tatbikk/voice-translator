import { z } from 'zod';

// The template of «تجربة» (Phase 8, lot 8أ): a fixed fictitious application read into a small card, each entry with the number of
// the paragraph it comes from. What a model answers is a text nobody trusts: it is shown only once it fits the template, names
// paragraphs that exist, and quotes names and amounts as they are written there (the prompt, «فحص آلي»).

const paragraph = z.number().int().min(1);
const Trial = z.strictObject({
  parties: z.array(z.strictObject({ name: z.string().trim().min(1).max(200), paragraph })).max(10),
  amount: z.strictObject({ text: z.string().trim().min(1).max(100), paragraph }).nullable(),
  summary: z.array(z.strictObject({ text: z.string().trim().min(1).max(2000), paragraph })).min(1).max(10),
});
export type TrialOutput = z.infer<typeof Trial>;

const object = (properties: Readonly<Record<string, unknown>>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const quoted = (field: string) => object({ [field]: { type: 'string' }, paragraph: { type: 'integer' } });

/** The template as the providers read it: every field required, nothing more (docs of each, 23 December 2026). */
export const TRIAL_SCHEMA: Readonly<Record<string, unknown>> = object({
  parties: { type: 'array', items: quoted('name') },
  amount: { anyOf: [quoted('text'), { type: 'null' }] },
  summary: { type: 'array', items: quoted('text') },
});

/** The output of a trial, or null when it fails any check. */
export function checkTrialOutput(text: string, paragraphs: readonly string[]): TrialOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Trial.safeParse(value);
  if (!parsed.success) return null;
  const { parties, amount, summary } = parsed.data;
  const quotes = [...parties.map((p) => ({ quote: p.name, paragraph: p.paragraph })), ...(amount ? [{ quote: amount.text, paragraph: amount.paragraph }] : [])];
  if (!quotes.every((q) => paragraphs[q.paragraph - 1]?.includes(q.quote))) return null;
  return summary.every((s) => s.paragraph <= paragraphs.length) ? parsed.data : null;
}
