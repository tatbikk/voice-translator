import 'server-only';
import { AI_PROVIDERS, SECURITY_POLICY, type AiProvider } from '@mahkama/core';
import type { AiAdapter } from './adapter';
import { asList, asObject, bearer, readChatCompletion, textAdapter, textBlocks } from './shared';

// The text adapters of the five providers (Phase 8, lot 8أ), written from the documentation of each as read on 23 December 2026
// (docs/phases/phase-8.md, «الشطر 8أ»). None is given a tool, a stream or a memory; those that store by default are told not to.
// Another provider is another entry here and in the closed list of the core.

const maxOutputTokens = SECURITY_POLICY.ai.maxOutputTokens;
const SCHEMA_NAME = 'template';
const chat = (instructions: string, input: string) => [
  { role: 'system', content: instructions },
  { role: 'user', content: input },
];

const ADAPTERS: Readonly<Record<AiProvider, AiAdapter>> = {
  // DeepSeek knows JSON but no schema: the template is written in the instructions, and checked on return like any other.
  DEEPSEEK: textAdapter({
    provider: 'DEEPSEEK',
    generatePath: '/chat/completions',
    modelsPath: '/models',
    headers: bearer,
    body: (r) => ({
      model: r.model,
      messages: chat(`${r.instructions}\n\nAnswer with one JSON object that follows this JSON schema, and nothing else:\n${JSON.stringify(r.schema)}`, r.input),
      max_tokens: maxOutputTokens,
      response_format: { type: 'json_object' },
      thinking: { type: 'disabled' },
    }),
    read: readChatCompletion,
  }),
  OPENAI: textAdapter({
    provider: 'OPENAI',
    generatePath: '/v1/responses',
    modelsPath: '/v1/models',
    headers: bearer,
    body: (r) => ({
      model: r.model,
      instructions: r.instructions,
      input: r.input,
      max_output_tokens: maxOutputTokens,
      reasoning: { effort: 'low' },
      text: { format: { type: 'json_schema', name: SCHEMA_NAME, schema: r.schema, strict: true } },
      store: false,
    }),
    read: (answer) => {
      if (answer.status === 'incomplete') return asObject(answer.incomplete_details).reason === 'content_filter' ? 'OUTPUT_REFUSED' : 'OUTPUT_TRUNCATED';
      if (answer.status !== 'completed') return 'OUTPUT_INVALID';
      const contents = asList(answer.output).filter((o) => o.type === 'message').flatMap((o) => asList(o.content));
      if (contents.some((c) => c.type === 'refusal')) return 'OUTPUT_REFUSED';
      const usage = asObject(answer.usage);
      return { text: textBlocks(contents, 'output_text'), inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
    },
  }),
  CLAUDE: textAdapter({
    provider: 'CLAUDE',
    generatePath: '/v1/messages',
    modelsPath: '/v1/models',
    headers: (key) => ({ ...bearer(key), 'anthropic-version': '2026-10-21' }),
    body: (r) => ({
      model: r.model,
      system: r.instructions,
      messages: [{ role: 'user', content: r.input }],
      max_tokens: maxOutputTokens,
      output_config: { format: { type: 'json_schema', schema: r.schema } },
    }),
    read: (answer) => {
      if (answer.stop_reason === 'max_tokens' || answer.stop_reason === 'model_context_window_exceeded') return 'OUTPUT_TRUNCATED';
      if (answer.stop_reason === 'refusal') return 'OUTPUT_REFUSED';
      if (answer.stop_reason !== 'end_turn') return 'OUTPUT_INVALID';
      const usage = asObject(answer.usage);
      return { text: textBlocks(answer.content, 'text'), inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
    },
  }),
  GEMINI: textAdapter({
    provider: 'GEMINI',
    generatePath: '/v1beta/interactions',
    modelsPath: '/v1beta/models',
    // In a header, never in the address, where it would be logged on its way.
    headers: (key) => ({ 'x-goog-api-key': key }),
    body: (r) => ({
      model: r.model,
      system_instruction: r.instructions,
      input: r.input,
      generation_config: { max_output_tokens: maxOutputTokens },
      response_format: { type: 'text', mime_type: 'application/json', schema: r.schema },
      store: false,
    }),
    read: (answer) => {
      if (answer.status === 'incomplete') return 'OUTPUT_TRUNCATED';
      if (answer.status === 'failed') return 'OUTPUT_REFUSED';
      if (answer.status !== 'completed') return 'OUTPUT_INVALID';
      const usage = asObject(answer.usage);
      const contents = asList(answer.steps).filter((s) => s.type === 'model_output').flatMap((s) => asList(s.content));
      return { text: textBlocks(contents, 'text'), inputTokens: usage.total_input_tokens, outputTokens: usage.total_output_tokens };
    },
  }),
  // A server of open models with the OpenAI-compatible interface (vLLM and its like), at the address the deployment names.
  HOSTED: textAdapter({
    provider: 'HOSTED',
    generatePath: '/chat/completions',
    modelsPath: '/models',
    headers: bearer,
    body: (r) => ({
      model: r.model,
      messages: chat(r.instructions, r.input),
      max_tokens: maxOutputTokens,
      response_format: { type: 'json_schema', json_schema: { name: SCHEMA_NAME, schema: r.schema } },
    }),
    read: readChatCompletion,
  }),
};

const replaced = new Map<AiProvider, AiAdapter>();

export function aiAdapter(provider: AiProvider): AiAdapter {
  return replaced.get(provider) ?? ADAPTERS[provider];
}

export function aiAdapters(): readonly AiAdapter[] {
  return AI_PROVIDERS.map(aiAdapter);
}

/** Tests replace the adapter of a provider through this function only; the boot check refuses one left in place (TEST_COMPONENT). */
export function setAiAdapterForTests(provider: AiProvider, adapter: AiAdapter | null): void {
  if (adapter) replaced.set(provider, adapter);
  else replaced.delete(provider);
}
