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

const WORD = /[\p{L}\p{N}\p{M}]/u;
/** The Arabic particles written with the word they precede («وشركة», «لشركة»): waw, fa, ba, lam, kaf. */
const PARTICLES: readonly number[] = [0x0648, 0x0641, 0x0628, 0x0644, 0x0643];

/**
 * Whether the quote is written in the paragraph as whole words and whole numbers (review R8A-7): «86.000» is not a quote of
 * «486.000», nor a letter one of a name. A single particle joined to its first word does not hide it.
 */
export function quotedIn(paragraph: string, quote: string): boolean {
  const startsWithDigit = /^\p{N}/u.test(quote);
  const endsWithDigit = /\p{N}$/u.test(quote);
  const opens = (before: string): boolean => {
    const last = before.at(-1) ?? '';
    if (startsWithDigit) return !WORD.test(last) && !/^\p{N}[.,\u066B\u066C]$/u.test(before.slice(-2));
    return !WORD.test(last) || (PARTICLES.includes(last.charCodeAt(0)) && !WORD.test(before.at(-2) ?? ''));
  };
  const closes = (after: string): boolean => !WORD.test(after.at(0) ?? '') && !(endsWithDigit && /^[.,\u066B\u066C]\p{N}/u.test(after));
  for (let at = paragraph.indexOf(quote); at !== -1; at = paragraph.indexOf(quote, at + 1)) {
    if (opens(paragraph.slice(0, at)) && closes(paragraph.slice(at + quote.length))) return true;
  }
  return false;
}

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
  if (!quotes.every((q) => quotedIn(paragraphs[q.paragraph - 1] ?? '', q.quote))) return null;
  return summary.every((s) => s.paragraph <= paragraphs.length) ? parsed.data : null;
}
