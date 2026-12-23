import { z } from 'zod';
import { stripInvisible } from '../filing/card';
import { SUMMARY_SECTIONS, type SummaryBlock, type SummaryEntry, type SummaryOutput } from './summary-shape';
import { quotedIn } from './trial';

// «المذكرة التركيبية» (Phase 8, lot 8ب; conception, lines 45 and 57; ت-026): the summary of the application and of the briefs a judge
// chose, one block for each document, each entry with the paragraphs it comes from. What a model answers is a text nobody trusts:
// it is shown only once it fits the template and passes the checks a rule can make (the prompt, «فحص آلي»). A number written in
// words, a name the model did not declare and a meaning distorted escape them: the source stands beside each entry.

const MAX_TEXT = 1500;
const MAX_ENTRIES = 20;
const MAX_PARAGRAPHS = 8;

const text = z.string().transform((v) => stripInvisible(v).trim()).pipe(z.string().min(1).max(MAX_TEXT));
const name = z.string().transform((v) => stripInvisible(v).trim()).pipe(z.string().min(1).max(200));
const paragraphs = z.array(z.number().int().min(1)).min(1).max(MAX_PARAGRAPHS).refine((list) => new Set(list).size === list.length);
const sectionsOf = <T extends z.ZodType>(entry: T) => {
  const list = z.array(entry).max(MAX_ENTRIES);
  return { facts: list, grounds: list, exhibits: list, requests: list };
};
const Answer = z.strictObject({
  sources: z.array(z.strictObject({ source: z.number().int(), ...sectionsOf(z.strictObject({ text, paragraphs, names: z.array(name).max(20) })) })),
});
const Edit = z.strictObject({ sources: z.array(z.strictObject(sectionsOf(z.strictObject({ text, paragraphs })))) });

const object = (properties: Readonly<Record<string, unknown>>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const entries = { type: 'array', items: object({ text: { type: 'string' }, paragraphs: { type: 'array', items: { type: 'integer' } }, names: { type: 'array', items: { type: 'string' } } }) };

/** The template as the providers read it: every field required, nothing more. */
export const SUMMARY_SCHEMA: Readonly<Record<string, unknown>> = object({
  sources: { type: 'array', items: object({ source: { type: 'integer' }, facts: entries, grounds: entries, exhibits: entries, requests: entries }) },
});

const latinDigits = (value: string): string =>
  value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) % 16)).replace(/\u066B/g, ',').replace(/\u066C/g, '.');
/** What joins the thousands of an amount written with spaces, once read as one number. */
const THOUSANDS = '\u00A0';
/**
 * A text as the check compares it: the digits of the other scripts read as the Latin ones («٤٨٦» is «486»), every space one plain space,
 * and an amount whose thousands are parted by spaces held as one number, whatever space parts them (review R8B-2).
 */
const comparable = (value: string): string =>
  latinDigits(value)
    .replace(/\s+/gu, ' ')
    .replace(/(?<![\p{N}.,])\p{N}{1,3}(?: \p{N}{3})+(?!\p{N})/gu, (amount) => amount.replaceAll(' ', THOUSANDS));
/** Each number or reference of a comparable text, its separators and Latin letters included: «486.000», «1 250 000», «118/2026», «RC-1001». */
const numbersOf = (text: string): string[] => (text.match(/[A-Za-z\p{N}]+(?:[.,/:\u00A0-][A-Za-z\p{N}]+)*/gu) ?? []).filter((run) => /\p{N}/u.test(run));

const MAX_PARTS = 8;
/** The numbers a summary may write from a paragraph: each as it is written, and the parts of a reference or a date («118» of «118/2026»), never a part of an amount. */
function writableNumbers(paragraph: string): ReadonlySet<string> {
  const written = new Set<string>();
  for (const run of numbersOf(paragraph)) {
    written.add(run);
    const parts = run.split(/(?<=[/:-])/u);
    if (parts.length > MAX_PARTS) continue;
    for (let from = 0; from < parts.length; from += 1) {
      for (let to = from + 1; to <= parts.length; to += 1) written.add(parts.slice(from, to).join('').replace(/[/:-]$/u, ''));
    }
  }
  return written;
}

/** Distinct names one answer may declare: a document written to make the check slow is refused, not read for minutes. */
const MAX_NAMES = 200;

const entriesOf = (block: SummaryBlock): readonly SummaryEntry[] => SUMMARY_SECTIONS.flatMap((section) => block[section]);

/** The summary a model answered on these documents, or null when it fails any check. Its paragraph numbers run over all of them. */
export function checkSummaryOutput(answer: string, documents: readonly (readonly string[])[]): SummaryOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(answer);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(value);
  if (!parsed.success || parsed.data.sources.length !== documents.length) return null;
  const blocks: SummaryBlock[] = [];
  const names = new Set(parsed.data.sources.flatMap((b) => SUMMARY_SECTIONS.flatMap((section) => b[section].flatMap((e) => e.names))));
  if (names.size > MAX_NAMES) return null;
  let before = 0;
  for (const [i, document] of documents.entries()) {
    const block = parsed.data.sources[i];
    if (block?.source !== i + 1) return null;
    const offset = before;
    const texts = document.map((paragraph) => comparable(stripInvisible(paragraph)));
    const numbersAt = texts.map(writableNumbers);
    const own = (list: typeof block.facts): SummaryEntry[] | null => {
      const kept: SummaryEntry[] = [];
      for (const entry of list) {
        const numbers = entry.paragraphs.map((n) => n - offset);
        if (numbers.some((n) => n < 1 || n > document.length)) return null;
        if (!numbersOf(comparable(entry.text)).every((number) => numbers.some((n) => numbersAt[n - 1]?.has(number)))) return null;
        if (!entry.names.every((name) => quotedIn(entry.text, name) && numbers.some((n) => quotedIn(texts[n - 1] ?? '', comparable(name))))) return null;
        kept.push({ text: entry.text, paragraphs: numbers });
      }
      return kept;
    };
    const [facts, grounds, exhibits, requests] = [own(block.facts), own(block.grounds), own(block.exhibits), own(block.requests)];
    if (!facts || !grounds || !exhibits || !requests) return null;
    const summary = { facts, grounds, exhibits, requests };
    if (entriesOf(summary).length === 0) return null;
    blocks.push(summary);
    before += document.length;
  }
  return blocks.length > 0 ? { sources: blocks } : null;
}

/** What the judge wrote in place of a summary: his words, within the template and the paragraphs of each document; or null. */
export function parseSummaryEdit(value: unknown, paragraphCounts: readonly number[]): SummaryOutput | null {
  const parsed = Edit.safeParse(value);
  if (!parsed.success || parsed.data.sources.length !== paragraphCounts.length) return null;
  const { sources } = parsed.data;
  if (sources.every((block) => entriesOf(block).length === 0)) return null;
  return sources.every((block, i) => entriesOf(block).every((e) => e.paragraphs.every((n) => n <= (paragraphCounts[i] ?? 0)))) ? parsed.data : null;
}

export function sameSummary(a: SummaryOutput, b: SummaryOutput): boolean {
  const flat = (output: SummaryOutput) => JSON.stringify(output.sources.map((block) => SUMMARY_SECTIONS.map((section) => block[section].map((e) => [e.text, e.paragraphs]))));
  return flat(a) === flat(b);
}
