import 'server-only';
import { SECURITY_POLICY, decideAiUse, stripInvisible, type AiFunctionCode, type AiUseRefusal, type Resource, type Subject } from '@mahkama/core';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import type { EventActor } from '../events/append';
import { recordRefusal } from '../security/refusals';
import type { TextRequest } from './adapters/adapter';
import { sendThroughChain, takeUserRequest, type ChainResult } from './chain';
import { aiFunction } from './functions';
import { lockedInstructions, type InstructionsRef } from './locked-instructions';

// The one gate of every request of a function on a file (Phase 8, lot 8أ; docs/phases/phase-8.md, «المذكرة الأمنية»): the core
// decides the activation in the file's court, the subject's right, and that nothing sent comes from another file nor from a
// document he may not open (decideAiUse); then his daily cap; then the models. Nothing else calls sendThroughChain for a file. A
// refusal is an event without the file: the log shown with a file never says that a judge asked a model (decision 301).

export interface AiPassage {
  /** the document the text comes from, loaded by the server for this request */
  readonly source: Resource;
  readonly text: string;
}

export interface AiRequest<T> {
  readonly functionCode: AiFunctionCode;
  readonly subject: Subject;
  readonly actor: EventActor | null;
  readonly clientIdHash: string;
  readonly sessionId: string | null;
  /** the file asked about, loaded by the server for this request; null when there is none */
  readonly file: Resource | null;
  readonly passages: readonly AiPassage[];
  /** a file of locked-instructions.ts, never a text */
  readonly instructions: InstructionsRef;
  readonly schema: TextRequest['schema'];
  readonly check: (text: string) => T | null;
}

export type AiRequestRefusal = AiUseRefusal | 'TOO_LARGE' | 'DAILY_CAP' | 'NO_ANSWER';
export type AiAnswer<T> = Extract<ChainResult<T>, { ok: true }> | { readonly ok: false; readonly reason: AiRequestRefusal };

/**
 * The passages as the model reads them: numbered paragraphs, the numbers its answer refers to. Each is one line without invisible
 * characters, and a number between brackets in its text is put between parentheses: a document cannot pass its words for another
 * paragraph's (review R8A-6).
 */
export const numbered = (paragraphs: readonly string[]): string =>
  paragraphs.map((text, i) => `[${String(i + 1)}] ${stripInvisible(text).replace(/\s+/gu, ' ').replace(/\[( ?\p{N}+ ?)\]/gu, '($1)').trim()}`).join('\n\n');

export async function runAiFunction<T>(input: AiRequest<T>): Promise<AiAnswer<T>> {
  const refuse = async (reason: AiRequestRefusal, step: 'AUTHZ' | 'RATE') => {
    await recordRefusal({ step, reason, target: `ai.function.${input.functionCode}`, clientIdHash: input.clientIdHash, sessionId: input.sessionId, actor: input.actor });
    return { ok: false as const, reason };
  };
  const fn = aiFunction(input.functionCode);
  const instructions = lockedInstructions(input.instructions);
  const env = getEnv();
  const file = input.file?.kind === 'case' ? input.file.snapshot : null;
  const active = file !== null && (await getDb().aiActivation.count({ where: { functionCode: fn.code, courtId: file.courtId, disabledAt: null } })) > 0;
  const decision = decideAiUse({
    fn,
    active,
    subject: input.subject,
    resource: input.file ?? undefined,
    passages: input.passages.map((p) => p.source),
    context: { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now: clock.now() },
  });
  if (!decision.allowed) return refuse(decision.reason, 'AUTHZ');
  if (file === null || input.subject.kind !== 'user') return refuse('NOT_FOUND', 'AUTHZ');
  const text = numbered(input.passages.map((p) => p.text));
  if (text.length > SECURITY_POLICY.ai.maxInputChars) return refuse('TOO_LARGE', 'AUTHZ');
  if (!(await takeUserRequest(input.subject.userId))) return refuse('DAILY_CAP', 'RATE');
  const result = await sendThroughChain({
    functionCode: fn.code,
    capability: fn.capability,
    purpose: 'FUNCTION',
    asker: { userId: input.subject.userId, courtId: file.courtId, caseFileId: file.caseFileId },
    instructionsVersion: instructions.version,
    request: { instructions: instructions.text, input: text, schema: input.schema },
    check: input.check,
  });
  return result.ok ? result : { ok: false, reason: 'NO_ANSWER' };
}
