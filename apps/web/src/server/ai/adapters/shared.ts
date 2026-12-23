import 'server-only';
import { SECURITY_POLICY, isModelIdentifier, type AiProvider } from '@mahkama/core';
import { sendJson, type OutboundFailure } from '../../outbound/client';
import type { AiAdapter, ConnectionResult, ProviderFailure, TextRequest, TextResult } from './adapter';

// What the adapters have in common: how a refusal reads, how the models are listed, and how an adapter is made of what differs
// between the providers (its headers, its paths, its body and the reading of its answer).

type Json = Readonly<Record<string, unknown>>;
export const asObject = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {});
export const asList = (value: unknown): readonly Json[] => (Array.isArray(value) ? value.map(asObject) : []);
const tokens = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? value : null);

const FAILURE: Readonly<Record<OutboundFailure, ProviderFailure>> = {
  DESTINATION_REFUSED: 'PROVIDER_UNAVAILABLE',
  TIMEOUT: 'TIMEOUT',
  NETWORK: 'PROVIDER_UNAVAILABLE',
  REDIRECTED: 'PROVIDER_UNAVAILABLE',
  TOO_LARGE: 'OUTPUT_INVALID',
  NOT_JSON: 'OUTPUT_INVALID',
};

/** The meaning of a refusal: its status, then the codes the providers document. Its text is never read. */
function refusalOf(status: number, body: unknown): ProviderFailure {
  const error = asObject(asObject(body).error);
  if (status === 401 || status === 403 || asList(error.details).some((d) => d.reason === 'API_KEY_INVALID')) return 'KEY_REJECTED';
  if (status === 402 || error.code === 'credit_balance_exhausted' || error.code === 'insufficient_quota') return 'QUOTA_EXHAUSTED';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 404) return 'MODEL_NOT_FOUND';
  return status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'REQUEST_REJECTED';
}

/** What an adapter reads in an answer of status 200: the text, or why there is none. */
export type AnswerReading = { readonly text: string; readonly inputTokens: unknown; readonly outputTokens: unknown } | ProviderFailure;

export interface ProviderShape {
  readonly provider: AiProvider;
  readonly generatePath: string;
  readonly modelsPath: string;
  readonly headers: (key: string) => Readonly<Record<string, string>>;
  readonly body: (request: TextRequest) => Json;
  readonly read: (answer: Json) => AnswerReading;
}

export function textAdapter(shape: ProviderShape): AiAdapter {
  const { provider } = shape;
  return {
    provider,
    capabilities: ['TEXT'],
    component: {
      id: `ai-${provider.toLowerCase()}`,
      nameKey: `ai.provider.${provider}`,
      descriptionKey: provider === 'HOSTED' ? 'ai.provider.hosted' : 'ai.provider.external',
      replacementKey: 'ai.provider.hosted',
      implementation: 'real',
    },
    async generateText(request, key): Promise<TextResult> {
      const sent = await sendJson({ destination: provider, method: 'POST', path: shape.generatePath, headers: shape.headers(key), body: shape.body(request), timeoutMs: request.timeoutMs ?? SECURITY_POLICY.ai.requestTimeoutMs });
      if (!sent.ok) return { ok: false, error: FAILURE[sent.error] };
      if (sent.status !== 200) return { ok: false, error: refusalOf(sent.status, sent.json) };
      const read = shape.read(asObject(sent.json));
      if (typeof read === 'string') return { ok: false, error: read };
      if (read.text.trim() === '') return { ok: false, error: 'OUTPUT_INVALID' };
      return { ok: true, text: read.text, inputTokens: tokens(read.inputTokens), outputTokens: tokens(read.outputTokens) };
    },
    async checkConnection(key): Promise<ConnectionResult> {
      const sent = await sendJson({ destination: provider, method: 'GET', path: shape.modelsPath, headers: shape.headers(key), timeoutMs: SECURITY_POLICY.ai.connectionTimeoutMs });
      if (!sent.ok) return { ok: false, error: FAILURE[sent.error] };
      if (sent.status !== 200) return { ok: false, error: refusalOf(sent.status, sent.json) };
      const answer = asObject(sent.json);
      const names = [...asList(answer.data).map((m) => m.id), ...asList(answer.models).map((m) => (typeof m.name === 'string' ? m.name.replace(/^models\//, '') : null))];
      return { ok: true, models: names.filter((n): n is string => typeof n === 'string' && isModelIdentifier(n)).slice(0, 200) };
    },
  };
}

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The answer of the chat-completions format, shared by DeepSeek and the servers of open models. */
export function readChatCompletion(answer: Json): AnswerReading {
  const choice = asList(answer.choices)[0];
  if (!choice) return 'OUTPUT_INVALID';
  if (choice.finish_reason === 'length') return 'OUTPUT_TRUNCATED';
  if (choice.finish_reason === 'content_filter') return 'OUTPUT_REFUSED';
  if (choice.finish_reason !== 'stop') return 'OUTPUT_INVALID';
  const usage = asObject(answer.usage);
  return { text: textOf(asObject(choice.message).content), inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
}

/** The text blocks of a list of contents, joined. */
export const textBlocks = (content: unknown, type: string): string =>
  asList(content)
    .filter((c) => c.type === type)
    .map((c) => textOf(c.text))
    .join('');
