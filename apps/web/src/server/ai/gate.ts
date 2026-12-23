import 'server-only';
import { AI_TEMPLATES, SECURITY_POLICY, canonicalJson, decideAiUse, stripInvisible, type AiFunctionCode, type AiSource, type AiUseRefusal, type Subject } from '@mahkama/core';
import { sha256Hex } from '../auth/tokens';
import { caseResource } from '../cases/resources';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import type { EventActor } from '../events/append';
import { recordRefusal } from '../security/refusals';
import { sendThroughChain, takeUserRequest, type ChainResult } from './chain';
import { aiFunction } from './functions';
import { lockedInstructions, type InstructionsRef } from './locked-instructions';
import { describeSources, readSources, type AiSourceRef, type LoadedSource } from './sources';

export type { AiSourceRef, LoadedSource } from './sources';

// The one gate of every request of a function on a file (Phase 8, lots 8أ and 8ب; docs/phases/phase-8.md, «المذكرة الأمنية»). It is
// given identifiers, never a text (F8-01): it loads the file and describes what is asked of it; the core decides the activation in
// the file's court, the subject's right, and that nothing sent comes from another file nor from a document or a brief he may not
// open (decideAiUse); then it reads the text, takes one of his requests of the day, and asks the models. Nothing else calls
// sendThroughChain for a file. A refusal is an event without the file: the log shown with a file never says that a judge asked a
// model (decision 301).

export interface AiRequest<T> {
  readonly functionCode: AiFunctionCode;
  readonly subject: Subject;
  readonly actor: EventActor | null;
  readonly clientIdHash: string;
  readonly sessionId: string | null;
  readonly caseFileId: string;
  readonly sources: readonly AiSourceRef[];
  /** a file of locked-instructions.ts, never a text */
  readonly instructions: InstructionsRef;
  /** the output once it passed the check of its template on what was sent, or null */
  readonly check: (answer: string, sources: readonly LoadedSource[]) => T | null;
}

export type AiRequestRefusal = AiUseRefusal | 'NO_TEXT' | 'TOO_LARGE' | 'DAILY_CAP' | 'NO_ANSWER';
export type AiAnswer<T> =
  | (Extract<ChainResult<T>, { ok: true }> & { readonly courtId: string; readonly instructionsVersion: string; readonly sources: readonly LoadedSource[]; readonly sourcesHash: string })
  | { readonly ok: false; readonly reason: AiRequestRefusal };

/**
 * The passages as the model reads them: numbered paragraphs, the numbers its answer refers to. Each is one line without invisible
 * characters, and a number between brackets in its text is put between parentheses: a document cannot pass its words for another
 * paragraph's (review R8A-6).
 */
export const numbered = (paragraphs: readonly string[], from = 1): string =>
  paragraphs.map((text, i) => `[${String(from + i)}] ${stripInvisible(text).replace(/\s+/gu, ' ').replace(/\[( ?\p{N}+ ?)\]/gu, '($1)').trim()}`).join('\n\n');

/** The documents of a request, each under its heading, their paragraphs numbered through. A paragraph, one line that opens with its number, forges no heading. */
export function modelInput(sources: readonly Pick<LoadedSource, 'what' | 'side' | 'paragraphs'>[], headingOf: (number: number, kind: string, side: string) => string): string {
  let from = 1;
  return sources
    .map((source, i) => {
      const text = numbered(source.paragraphs.map((p) => p.text), from);
      from += source.paragraphs.length;
      return `=== ${headingOf(i + 1, source.what, source.side)} ===\n${text}`;
    })
    .join('\n\n');
}

/** What a proposal was built on: the identifiers, the numbers and the words of its paragraphs. */
export const sourcesHashOf = (sources: readonly LoadedSource[]): string => sha256Hex(canonicalJson(sources.map((s) => [s.kind, s.id, s.paragraphs.map((p) => [p.number, p.text])])));

export async function runAiFunction<T>(input: AiRequest<T>): Promise<AiAnswer<T>> {
  const refuse = async (reason: AiRequestRefusal, step: 'AUTHZ' | 'RATE') => {
    await recordRefusal({ step, reason, target: `ai.function.${input.functionCode}`, clientIdHash: input.clientIdHash, sessionId: input.sessionId, actor: input.actor });
    return { ok: false as const, reason };
  };
  const fn = aiFunction(input.functionCode);
  const instructions = lockedInstructions(input.instructions);
  const schema = AI_TEMPLATES[fn.code];
  if (schema === undefined) throw new Error('ai: a function without a template');
  const env = getEnv();
  const now = clock.now();
  const resource = await caseResource(input.caseFileId, now);
  const file = resource?.kind === 'case' ? resource.snapshot : null;
  if (file === null || resource === null) return refuse('NOT_FOUND', 'AUTHZ');
  const active = (await getDb().aiActivation.count({ where: { functionCode: fn.code, courtId: file.courtId, disabledAt: null } })) > 0;
  const described = await describeSources(file, input.sources);
  const known = described.filter((s): s is AiSource => s !== null);
  const decision = decideAiUse({ fn, active, subject: input.subject, resource, sources: known, context: { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now } });
  if (!decision.allowed) return refuse(decision.reason, 'AUTHZ');
  if (known.length !== described.length) return refuse('OUTSIDE_FILE', 'AUTHZ');
  if (input.subject.kind !== 'user') return refuse('NOT_FOUND', 'AUTHZ');
  const sources = input.sources.length === 0 ? null : await readSources(file.caseFileId, input.sources);
  if (sources === null) return refuse('NO_TEXT', 'AUTHZ');
  const text = modelInput(sources, instructions.headingOf);
  if (text.length > SECURITY_POLICY.ai.maxInputChars) return refuse('TOO_LARGE', 'AUTHZ');
  if (!(await takeUserRequest(input.subject.userId))) return refuse('DAILY_CAP', 'RATE');
  const result = await sendThroughChain({
    functionCode: fn.code,
    capability: fn.capability,
    purpose: 'FUNCTION',
    asker: { userId: input.subject.userId, courtId: file.courtId, caseFileId: file.caseFileId },
    instructionsVersion: instructions.version,
    request: { instructions: instructions.text, input: text, schema },
    check: (answer) => input.check(answer, sources),
  });
  return result.ok ? { ...result, courtId: file.courtId, instructionsVersion: instructions.version, sources, sourcesHash: sourcesHashOf(sources) } : { ok: false, reason: 'NO_ANSWER' };
}
