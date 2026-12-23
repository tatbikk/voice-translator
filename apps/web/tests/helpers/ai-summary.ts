// What stands for a model that summarises well (Phase 8, lot 8ب): it reads what was sent, the documents under their headings and
// their numbered paragraphs, and fills the template from them, each entry repeating the paragraph it names.
import type { AiProvider } from '@mahkama/core';
import { json, modelsBody, successBody, type SentRequest } from './ai-transport';

export interface SentDocument {
  readonly heading: string;
  readonly paragraphs: readonly { readonly number: number; readonly text: string }[];
}

const HEADING = /^=== (.+) ===$/;

/** The documents of a request as the model received them. */
export function sentDocuments(request: SentRequest): SentDocument[] {
  const texts: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') texts.push(value);
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(request.body);
  const input = texts.find((t) => t.split('\n').some((line) => HEADING.test(line))) ?? '';
  const documents: { heading: string; paragraphs: { number: number; text: string }[] }[] = [];
  for (const line of input.split('\n')) {
    const heading = HEADING.exec(line)?.[1];
    if (heading !== undefined) documents.push({ heading, paragraphs: [] });
    const paragraph = /^\[(\d+)\] (.*)$/.exec(line);
    if (paragraph) documents.at(-1)?.paragraphs.push({ number: Number(paragraph[1]), text: paragraph[2] ?? '' });
  }
  return documents;
}

/** A summary that passes the check: the first paragraph of each document as its facts, the last as its request. */
export function goodSummary(request: SentRequest): string {
  const entry = (p: { number: number; text: string } | undefined) => (p ? [{ text: p.text, paragraphs: [p.number], names: [] }] : []);
  return JSON.stringify({
    sources: sentDocuments(request).map((d, i) => ({ source: i + 1, facts: entry(d.paragraphs[0]), grounds: [], exhibits: [], requests: entry(d.paragraphs.at(-1)) })),
  });
}

/** A provider answering every request, by its own format, with what `text` makes of it. */
export const modelAnswering = (provider: AiProvider, text: (request: SentRequest) => string) => (request: SentRequest) =>
  json(200, request.method === 'GET' ? modelsBody(provider) : successBody(provider, text(request)));
