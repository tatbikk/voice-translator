// What stands for the network in the tests of the AI adapters (Phase 8, lot 8أ): it records each request that would leave the
// platform and answers as the documentation of each provider says (read on 23 December 2026).
import type { AiProvider } from '@mahkama/core';
import type { OutboundTransport } from '@/server/outbound/client';

export interface SentRequest {
  readonly url: URL;
  readonly method: string;
  readonly headers: Headers;
  readonly body: Record<string, unknown> | null;
  readonly text: string;
}

export interface FakeNetwork {
  readonly sent: SentRequest[];
  readonly transport: OutboundTransport;
  reply: (request: SentRequest) => Response | Promise<Response>;
}

export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function fakeNetwork(reply: FakeNetwork['reply']): FakeNetwork {
  const sent: SentRequest[] = [];
  const network: FakeNetwork = {
    sent,
    reply,
    transport: async (url, init) => {
      const text = init.body ?? '';
      const request = { url, method: init.method, headers: new Headers(init.headers), body: text === '' ? null : (JSON.parse(text) as Record<string, unknown>), text };
      sent.push(request);
      return network.reply(request);
    },
  };
  return network;
}

/** The answer of each provider carrying `text`, as its documentation gives it. */
export function successBody(provider: AiProvider, text: string): unknown {
  switch (provider) {
    case 'DEEPSEEK':
    case 'HOSTED':
      return { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 7 } };
    case 'OPENAI':
      return { status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 11, output_tokens: 7 } };
    case 'CLAUDE':
      return { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 7 } };
    case 'GEMINI':
      return { status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text }] }], usage: { total_input_tokens: 11, total_output_tokens: 7 } };
  }
}

/** The answer of each provider cut at the output limit. */
export function truncatedBody(provider: AiProvider): unknown {
  switch (provider) {
    case 'DEEPSEEK':
    case 'HOSTED':
      return { choices: [{ message: { content: '{"par' }, finish_reason: 'length' }] };
    case 'OPENAI':
      return { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text: '{"par' }] }] };
    case 'CLAUDE':
      return { content: [{ type: 'text', text: '{"par' }], stop_reason: 'max_tokens' };
    case 'GEMINI':
      return { status: 'incomplete', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"par' }] }] };
  }
}

/** The answer of each provider when its model refuses the request. */
export function refusedBody(provider: AiProvider): unknown {
  switch (provider) {
    case 'DEEPSEEK':
    case 'HOSTED':
      return { choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] };
    case 'OPENAI':
      return { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] };
    case 'CLAUDE':
      return { content: [], stop_reason: 'refusal' };
    case 'GEMINI':
      return { status: 'failed', error: { code: 'safety' } };
  }
}

export function modelsBody(provider: AiProvider): unknown {
  return provider === 'GEMINI' ? { models: [{ name: 'models/model-a' }, { name: 'models/model-b' }] } : { data: [{ id: 'model-a' }, { id: 'model-b' }] };
}
