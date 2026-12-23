import 'server-only';
import { randomUUID } from 'node:crypto';
import { SECURITY_POLICY, isAiProvider, providerPermitted, type AiCapability, type AiFunctionCode, type AiProvider } from '@mahkama/core';
import { clock, stopwatch } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { errorFields, log } from '../log';
import { getSecretForUse } from '../secrets/store';
import { consume } from '../security/rate-limit';
import { aiAdapter } from './adapters';
import type { ProviderFailure, TextRequest } from './adapters/adapter';

// A request through the models of its function, in their order (Phase 8, lot 8أ; the prompt, «إسناد النماذج إلى الوظائف»;
// decision 302). The assignment, the key and the permission of the provider are read at each request: a change governs the next
// one. A model that fails, whose key is disabled or at its cap, or whose answer breaks the template, passes the request to the
// next. Each request leaves a row of the technical log before it is sent and another with its result (lot 8ب, F8-03), without a word
// of its content: what cannot be recorded is not sent, and what was sent is known though the server stopped meanwhile.

export type ChainFailure = ProviderFailure | 'KEY_MISSING' | 'KEY_DISABLED' | 'KEY_CAP_REACHED' | 'EXTERNAL_NOT_ALLOWED' | 'NOT_ASSIGNED';

export interface Asker {
  readonly userId: string;
  readonly courtId: string | null;
  readonly caseFileId: string | null;
}

export interface ChainRequest<T> {
  readonly functionCode: AiFunctionCode;
  readonly capability: AiCapability;
  readonly purpose: 'FUNCTION' | 'TRIAL' | 'MEASUREMENT';
  /** one model alone, whose measurement this is, in place of the function's (lot 8ب) */
  readonly only?: { readonly keyId: string; readonly model: string };
  readonly asker: Asker;
  readonly instructionsVersion: string;
  readonly request: Pick<TextRequest, 'instructions' | 'input' | 'schema'>;
  /** the output once it passed the check of its template, or null */
  readonly check: (text: string) => T | null;
}

export type ChainResult<T> =
  | { readonly ok: true; readonly output: T; readonly provider: AiProvider; readonly model: string; readonly durationMs: number }
  | { readonly ok: false; readonly failure: ChainFailure };

/** The name of a key's value in the encrypted store. It holds the provider: a row moved to another provider opens no key. */
export const keySecretName = (provider: string, keyId: string) => `ai.${provider.toLowerCase()}.${keyId}`;

/** A key's value, or null when there is none or it cannot be read: a damaged one passes the request on, it stops none (review R8A-9). */
export async function openKey(provider: string, keyId: string): Promise<string | null> {
  try {
    return await getSecretForUse(keySecretName(provider, keyId));
  } catch (error) {
    log.error('ai key unreadable', { keyId, ...errorFields(error) });
    return null;
  }
}

export const keyCounter = (keyId: string) => `ai-key|${keyId}`;
const windowMs = SECURITY_POLICY.ai.capWindowMs;

/** Takes one of the user's requests of the day; false once his cap is reached (س305). */
export async function takeUserRequest(userId: string): Promise<boolean> {
  const settings = await getDb().aiLayerSetting.findUnique({ where: { id: 1 }, select: { userDailyCap: true } });
  const { limited } = await consume(`ai-user|${userId}`, { max: settings?.userDailyCap ?? SECURITY_POLICY.ai.userDailyCap, windowMs });
  return !limited;
}

export function permitted(provider: AiProvider, capability: AiCapability): boolean {
  const env = getEnv();
  return providerPermitted(provider, capability, { mode: env.mode, externalAllowed: env.aiExternalAllowed });
}

/** The models assigned to a function now, in their order. */
export async function currentChain(functionCode: string) {
  const rows = await getDb().aiAssignment.findMany({
    where: { functionCode, replacedAt: null },
    orderBy: { rank: 'asc' },
    select: { model: true, key: { select: { id: true, provider: true, dailyCap: true, disabledAt: true, deletedAt: true } } },
  });
  return rows.filter((r) => r.key.deletedAt === null);
}

export interface UsageRow {
  readonly purpose: 'FUNCTION' | 'TRIAL' | 'CONNECTION_TEST' | 'MEASUREMENT';
  /** what joins the row written before a request to the one with its result */
  readonly requestId: string | null;
  readonly functionCode: string | null;
  readonly asker: Asker;
  readonly keyId: string;
  readonly provider: string;
  readonly model: string | null;
  readonly instructionsVersion: string | null;
  readonly result: string;
  readonly durationMs: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}
/** «السجل التقني للاستعمال» (conception, line 35): a request the output of which is not recorded is not answered. */
export async function recordUsage({ asker, ...row }: UsageRow): Promise<void> {
  await getDb().aiUsage.create({ data: { id: randomUUID(), at: clock.now(), ...asker, ...row } });
}

export async function sendThroughChain<T>(input: ChainRequest<T>): Promise<ChainResult<T>> {
  const elapsed = stopwatch();
  let failure: ChainFailure = 'NOT_ASSIGNED';
  const models = input.only ? [input.only] : (await currentChain(input.functionCode)).map(({ model, key }) => ({ keyId: key.id, model }));
  for (const { model, keyId } of models) {
    // Read again before each model: the one before may have taken a minute, and the key been disabled meanwhile (review R8A-10).
    const key = await getDb().aiProviderKey.findUnique({ where: { id: keyId }, select: { id: true, provider: true, dailyCap: true, disabledAt: true, deletedAt: true } });
    if (!key || key.deletedAt !== null) continue;
    const { provider } = key;
    if (!isAiProvider(provider) || !permitted(provider, input.capability)) {
      failure = 'EXTERNAL_NOT_ALLOWED';
      continue;
    }
    if (key.disabledAt !== null) {
      failure = 'KEY_DISABLED';
      continue;
    }
    const timeoutMs = Math.min(SECURITY_POLICY.ai.requestTimeoutMs, SECURITY_POLICY.ai.chainBudgetMs - elapsed());
    if (timeoutMs <= 0) return { ok: false, failure: 'TIMEOUT' };
    const secret = await openKey(provider, key.id);
    if (secret === null) {
      failure = 'KEY_MISSING';
      continue;
    }
    if ((await consume(keyCounter(key.id), { max: key.dailyCap, windowMs })).limited) {
      failure = 'KEY_CAP_REACHED';
      continue;
    }
    const row = {
      purpose: input.purpose,
      requestId: randomUUID(),
      functionCode: input.functionCode,
      asker: input.asker,
      keyId: key.id,
      provider,
      model,
      instructionsVersion: input.instructionsVersion,
    };
    await recordUsage({ ...row, result: 'SENT', durationMs: 0, inputTokens: null, outputTokens: null });
    const took = stopwatch();
    const answer = await aiAdapter(provider).generateText({ ...input.request, model, timeoutMs }, secret);
    const durationMs = took();
    const output = answer.ok ? checked(input.check, answer.text) : null;
    const result = !answer.ok ? answer.error : output === null ? 'OUTPUT_INVALID' : 'OK';
    await recordUsage({
      ...row,
      result,
      durationMs,
      inputTokens: answer.ok ? answer.inputTokens : null,
      outputTokens: answer.ok ? answer.outputTokens : null,
    });
    if (output !== null) return { ok: true, output, provider, model, durationMs };
    failure = result === 'OK' ? 'OUTPUT_INVALID' : result;
  }
  return { ok: false, failure };
}

function checked<T>(check: (text: string) => T | null, text: string): T | null {
  try {
    return check(text);
  } catch {
    return null;
  }
}
