import 'server-only';
import { isAiProvider, isModelIdentifier } from '@mahkama/core';
import type { AiAdapter } from './adapter';

// The contract every adapter of the AI layer passes, the test adapter included (tests/unit/ai-adapters.test.ts): what the gate
// relies on whatever the provider. A new adapter is used only once it passes it.

export interface ContractKeys {
  readonly key: string;
  /** a key the provider refuses */
  readonly wrongKey: string;
}
export interface AdapterCheck {
  readonly name: string;
  readonly run: (adapter: AiAdapter, keys: ContractKeys) => Promise<void>;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`ai adapter contract: ${message}`);
}

const REQUEST = { model: 'contract-model', instructions: 'Fill the template.', input: '[1] probe', schema: { type: 'object', properties: {}, required: [], additionalProperties: false } };

export const AI_ADAPTER_CONTRACT: readonly AdapterCheck[] = [
  {
    name: 'describes itself: its provider, its component, and the text capability',
    run: async (adapter) => {
      await Promise.resolve();
      assert(isAiProvider(adapter.provider), 'a provider of the closed list');
      assert(adapter.component.id === `ai-${adapter.provider.toLowerCase()}`, 'component id');
      assert(adapter.capabilities.includes('TEXT'), 'the text capability');
    },
  },
  {
    name: 'answers a request with a text and its token counts',
    run: async (adapter, { key }) => {
      const result = await adapter.generateText(REQUEST, key);
      assert(result.ok && result.text.trim() !== '', 'a text');
      assert([result.inputTokens, result.outputTokens].every((n) => n === null || Number.isInteger(n)), 'whole token counts');
    },
  },
  {
    name: 'lists the models a key opens, as identifiers',
    run: async (adapter, { key }) => {
      const result = await adapter.checkConnection(key);
      assert(result.ok && result.models.length > 0 && result.models.every(isModelIdentifier), 'model identifiers');
    },
  },
  {
    name: 'answers a refused key by its code, without throwing and without repeating it',
    run: async (adapter, { wrongKey }) => {
      for (const result of [await adapter.generateText(REQUEST, wrongKey), await adapter.checkConnection(wrongKey)]) {
        assert(!result.ok && result.error === 'KEY_REJECTED', 'KEY_REJECTED');
        assert(!JSON.stringify(result).includes(wrongKey), 'the key is not repeated');
      }
    },
  },
];
