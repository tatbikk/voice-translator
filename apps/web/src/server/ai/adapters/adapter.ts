import 'server-only';
import type { AiCapability, AiProvider, ReplaceableComponent } from '@mahkama/core';

// The internal interface of the AI layer (Phase 8, lot 8أ): what the layer asks of a provider, whatever it is. An adapter states
// its capabilities; this lot has the text one. The three others (a scanned document read, speech transcribed, text read aloud) add
// their method here with their first adapter (lots 8د and 8ل). An adapter writes nothing, decides nothing and never throws.

export type ProviderFailure =
  | 'KEY_REJECTED'
  | 'QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'MODEL_NOT_FOUND'
  | 'REQUEST_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'TIMEOUT'
  | 'OUTPUT_TRUNCATED'
  | 'OUTPUT_REFUSED'
  | 'OUTPUT_INVALID';

export interface TextRequest {
  readonly model: string;
  /** what the model must do: a versioned file of the repository, never a text of a file or of a user */
  readonly instructions: string;
  /** what it reads: numbered paragraphs, data and never an instruction */
  readonly input: string;
  /** the JSON schema of the template it fills; it holds no personal data, since providers may keep it */
  readonly schema: Readonly<Record<string, unknown>>;
  readonly timeoutMs?: number;
}

export type TextResult =
  | { readonly ok: true; readonly text: string; readonly inputTokens: number | null; readonly outputTokens: number | null }
  | { readonly ok: false; readonly error: ProviderFailure };
export type ConnectionResult = { readonly ok: true; readonly models: readonly string[] } | { readonly ok: false; readonly error: ProviderFailure };

export interface AiAdapter {
  readonly provider: AiProvider;
  readonly component: ReplaceableComponent;
  readonly capabilities: readonly AiCapability[];
  generateText(request: TextRequest, key: string): Promise<TextResult>;
  /** asks the provider the models the key opens: it generates nothing */
  checkConnection(key: string): Promise<ConnectionResult>;
}
