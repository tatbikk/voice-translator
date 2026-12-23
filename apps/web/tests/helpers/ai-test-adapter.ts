// The test adapter of the AI layer (Phase 8, lot 8أ): fixed answers, no connection, no key. It lives with the tests alone:
// scripts/check-build.mjs searches every build for its marker and fails if it finds it (architecture/ai-layer.test.ts).
import type { AiAdapter, TextRequest } from '@/server/ai/adapters/adapter';
import type { AiProvider } from '@mahkama/core';

export const AI_TEST_ADAPTER_MARKER = 'mahkama-ai-test-adapter-marker';

export const WRONG_KEY = 'wrong-key-of-the-contract-0000';

export interface TestAdapter extends AiAdapter {
  /** what it was asked, in order, with the key it was given */
  readonly calls: { readonly request: TextRequest; readonly key: string }[];
  answer: (request: TextRequest, key: string) => Awaited<ReturnType<AiAdapter['generateText']>> | Promise<Awaited<ReturnType<AiAdapter['generateText']>>>;
}

export const answerOf = (text: string) => ({ ok: true as const, text, inputTokens: 10, outputTokens: 5 });

export function createTestAdapter(provider: AiProvider, text = '{}'): TestAdapter {
  const calls: TestAdapter['calls'] = [];
  const adapter: TestAdapter = {
    provider,
    capabilities: ['TEXT'],
    component: { id: `ai-${provider.toLowerCase()}`, nameKey: AI_TEST_ADAPTER_MARKER, descriptionKey: AI_TEST_ADAPTER_MARKER, replacementKey: AI_TEST_ADAPTER_MARKER, implementation: 'test' },
    calls,
    answer: (_request, key) => (key === WRONG_KEY ? { ok: false, error: 'KEY_REJECTED' } : answerOf(text)),
    async generateText(request, key) {
      calls.push({ request, key });
      return adapter.answer(request, key);
    },
    async checkConnection(key) {
      await Promise.resolve();
      return key === WRONG_KEY ? { ok: false, error: 'KEY_REJECTED' } : { ok: true, models: ['test-model'] };
    },
  };
  return adapter;
}
