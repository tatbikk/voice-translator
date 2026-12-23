// The providers of the AI layer (Phase 8, lot 8أ; decisions 96 and 302): a closed list. The last one is the open model hosted
// within the national territory, which the layer is built for; the others are external, for the demo environment, whose data is
// fictitious. In production an external one is used only by an explicit setting of the deployment, AI_EXTERNAL_ALLOWED.

export const AI_PROVIDERS = ['DEEPSEEK', 'OPENAI', 'CLAUDE', 'GEMINI', 'HOSTED'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** The four capabilities of the internal interface: text in a template, a scanned document read, speech transcribed, text read aloud. */
export const AI_CAPABILITIES = ['TEXT', 'DOCUMENT_READING', 'TRANSCRIPTION', 'SPEECH'] as const;
export type AiCapability = (typeof AI_CAPABILITIES)[number];

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Whether a request may go to the provider in this deployment, asked again at each request. Speech is transcribed in production by
 * a hosted model alone, whatever the setting (conception, «الإملاء الصوتي»; decision 96).
 */
export function providerPermitted(provider: AiProvider, capability: AiCapability, context: { readonly mode: 'demo' | 'production'; readonly externalAllowed: boolean }): boolean {
  if (provider === 'HOSTED' || context.mode === 'demo') return true;
  return context.externalAllowed && capability !== 'TRANSCRIPTION';
}

/**
 * Whether a text holds what looks like a key: the prefixes of the providers' keys, or a long unbroken run of letters and digits.
 * A key pasted by mistake where a name or a model is expected would be shown on the page: it is refused.
 */
export function looksLikeSecret(value: string): boolean {
  return /(?:^|[^A-Za-z0-9])(?:sk|pk|rk|xi)[-_]/i.test(value) || value.includes('AIza') || /(?=[A-Za-z0-9_]*[0-9])[A-Za-z0-9_]{28,}/.test(value);
}

/** A model identifier as the providers write them; typed by the administrator, sent in the body of a request, never in its address. */
export function isModelIdentifier(value: string): boolean {
  return value.length <= 100 && /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)?$/.test(value) && !looksLikeSecret(value);
}
