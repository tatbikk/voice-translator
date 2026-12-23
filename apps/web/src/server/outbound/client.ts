import 'server-only';
import { SECURITY_POLICY, isAiProvider, type AiProvider } from '@mahkama/core';
import { getEnv } from '../config/env';

// The only way out of the platform toward a provider (Phase 8, lot 8أ; the prompt, «الاتصالات الصادرة»; decision 302). A caller
// names a destination of the closed list and a fixed path, never an address: no setting, no page and no document can lead the
// server elsewhere. A redirection is not followed, and an answer is bounded in time and in size. A failure is a code: neither its
// text nor the provider's, which may repeat a key or a part of a file, goes any further.

const ORIGINS: Readonly<Record<Exclude<AiProvider, 'HOSTED'>, string>> = {
  DEEPSEEK: 'https://api.deepseek.com',
  OPENAI: 'https://api.openai.com',
  CLAUDE: 'https://api.anthropic.com',
  GEMINI: 'https://generativelanguage.googleapis.com',
};

/** Plain segments alone: no dot segment, no escape, no query, no second slash that would name a host. */
const PATH = /^(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/;

export type OutboundFailure = 'DESTINATION_REFUSED' | 'TIMEOUT' | 'NETWORK' | 'REDIRECTED' | 'TOO_LARGE' | 'NOT_JSON';

export interface OutboundRequest {
  readonly destination: AiProvider;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly timeoutMs: number;
}
export type OutboundResult =
  /** the provider answered; `json` is null when the body of a refusal is no JSON */
  | { readonly ok: true; readonly status: number; readonly json: unknown }
  | { readonly ok: false; readonly error: OutboundFailure };

export interface TransportInit {
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
}
export type OutboundTransport = (url: URL, init: TransportInit) => Promise<Response>;

const network: OutboundTransport = (url, init) => fetch(url, { ...init, redirect: 'manual', cache: 'no-store', credentials: 'omit' });
let transport: OutboundTransport = network;

/** Tests stand for the network through this function only. */
export function setOutboundTransportForTests(next: OutboundTransport | null): void {
  transport = next ?? network;
}

function addressOf(destination: AiProvider, path: string): URL | null {
  if (!isAiProvider(destination) || !PATH.test(path)) return null;
  const base = destination === 'HOSTED' ? getEnv().aiHostedBaseUrl : ORIGINS[destination];
  if (base === null) return null;
  const url = new URL(`${base}${path}`);
  return url.origin === new URL(base).origin ? url : null;
}

class TooLargeError extends Error {}

async function boundedText(response: Response, max: number): Promise<string> {
  const cancel = async () => {
    await response.body?.cancel().catch(() => undefined);
    throw new TooLargeError();
  };
  if (Number(response.headers.get('content-length') ?? '0') > max) await cancel();
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function exchange(url: URL, request: OutboundRequest, signal: AbortSignal): Promise<OutboundResult> {
  const response = await transport(url, {
    method: request.method,
    headers: request.body === undefined ? request.headers : { ...request.headers, 'content-type': 'application/json' },
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    signal,
  });
  if (response.status >= 300 && response.status < 400) return { ok: false, error: 'REDIRECTED' };
  const text = await boundedText(response, SECURITY_POLICY.ai.responseMaxBytes);
  try {
    return { ok: true, status: response.status, json: JSON.parse(text) as unknown };
  } catch {
    return response.ok ? { ok: false, error: 'NOT_JSON' } : { ok: true, status: response.status, json: null };
  }
}

export async function sendJson(request: OutboundRequest): Promise<OutboundResult> {
  const url = addressOf(request.destination, request.path);
  if (!url) return { ok: false, error: 'DESTINATION_REFUSED' };
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<OutboundResult>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, error: 'TIMEOUT' });
      controller.abort();
    }, request.timeoutMs);
  });
  const answered = exchange(url, request, controller.signal).catch((error: unknown): OutboundResult => ({ ok: false, error: error instanceof TooLargeError ? 'TOO_LARGE' : 'NETWORK' }));
  try {
    return await Promise.race([answered, expired]);
  } finally {
    clearTimeout(timer);
  }
}
