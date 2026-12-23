// Phase 8, lot 8أ, written before the code: the only way out of the platform, and the adapters behind one internal interface
// (docs/phases/phase-8.md, «الشطر 8أ»; the prompt, «الاتصالات الصادرة» and «طبقة الذكاء الاصطناعي»; decisions 96 and 302).
//   - A request leaves for a destination of the closed list alone: never an address of its caller's, never another host reached
//     through its path, never where a redirection leads; bounded in time and in size.
//   - Every adapter, the test adapter included, passes the same contract; it never throws, and never repeats a key nor what the
//     provider wrote in its error.
//   - Each provider is asked to store nothing, where it takes such an instruction, and is given no tool.
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_PROVIDERS, type AiProvider } from '@mahkama/core';
import { aiAdapter } from '@/server/ai/adapters';
import { AI_ADAPTER_CONTRACT } from '@/server/ai/adapters/contract';
import { resetEnvCache } from '@/server/config/env';
import { sendJson, setOutboundTransportForTests } from '@/server/outbound/client';
import { WRONG_KEY, createTestAdapter } from '../helpers/ai-test-adapter';
import { fakeNetwork, json, modelsBody, refusedBody, successBody, truncatedBody, type FakeNetwork } from '../helpers/ai-transport';

const HOSTED = 'https://models.demo.mahkama.example/v1';
const HOSTS: Record<AiProvider, string> = {
  DEEPSEEK: 'https://api.deepseek.com',
  OPENAI: 'https://api.openai.com',
  CLAUDE: 'https://api.anthropic.com',
  GEMINI: 'https://generativelanguage.googleapis.com',
  HOSTED: 'https://models.demo.mahkama.example',
};
const ENV: Record<string, string> = {
  APP_MODE: 'demo',
  DEMO_TOOLS: 'true',
  AI_EXTERNAL_ALLOWED: 'false',
  APP_URL: 'http://localhost:3100',
  DATABASE_URL: 'postgresql://unused.invalid/none',
  SESSION_SECRET: randomBytes(48).toString('base64'),
  SECRETS_MASTER_KEY: randomBytes(32).toString('base64'),
  ACCESS_CODE: randomBytes(16).toString('hex'),
  AI_HOSTED_BASE_URL: HOSTED,
};
const saved = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]));

const KEY = `test-${randomBytes(20).toString('hex')}`;
const REQUEST = { model: 'model-a', instructions: 'Fill the template.', input: '[1] text', schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false } };

let network!: FakeNetwork;

beforeEach(() => {
  Object.assign(process.env, ENV);
  resetEnvCache();
  network = fakeNetwork(() => json(500, {}));
  setOutboundTransportForTests(network.transport);
});
afterEach(() => {
  setOutboundTransportForTests(null);
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
  resetEnvCache();
});

describe('the way out of the platform', () => {
  const send = (destination: string, path: string) => sendJson({ destination: destination as AiProvider, method: 'GET', path, headers: {}, timeoutMs: 1_000 });

  it('leads to the closed list alone', async () => {
    network.reply = () => json(200, {});
    for (const provider of AI_PROVIDERS) {
      expect((await send(provider, '/models')).ok, provider).toBe(true);
      expect(network.sent.at(-1)?.url.origin).toBe(HOSTS[provider]);
    }
    const before = network.sent.length;
    for (const unknown of ['', 'ELEVENLABS', 'https://evil.example', '__proto__', 'constructor', 'toString']) {
      expect(await send(unknown, '/models'), unknown).toEqual({ ok: false, error: 'DESTINATION_REFUSED' });
    }
    expect(network.sent.length).toBe(before);
  });

  it('is never turned to another host, nor out of its base, by a path', async () => {
    for (const provider of ['DEEPSEEK', 'HOSTED'] as const) {
      for (const path of ['//evil.example/x', '\\\\evil.example', '@evil.example/', 'https://evil.example/', '.evil.example/', '/../../admin', '/a/%2e%2e/%2e%2e/b', '/x?key=1', '/x#y', 'models', '']) {
        expect(await send(provider, path), path).toEqual({ ok: false, error: 'DESTINATION_REFUSED' });
      }
    }
    expect(network.sent).toEqual([]);
  });

  it('has no hosted destination until the deployment names one', async () => {
    Reflect.deleteProperty(process.env, 'AI_HOSTED_BASE_URL');
    resetEnvCache();
    expect(await send('HOSTED', '/models')).toEqual({ ok: false, error: 'DESTINATION_REFUSED' });
    expect(network.sent).toEqual([]);
  });

  it('never follows a redirection', async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      network.reply = () => new Response(null, { status, headers: { location: 'https://evil.example/' } });
      expect(await send('OPENAI', '/v1/models')).toEqual({ ok: false, error: 'REDIRECTED' });
    }
    expect(network.sent.every((r) => r.url.origin === HOSTS.OPENAI)).toBe(true);
  });

  it('is bounded in size, declared or not, and in time', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024);
    network.reply = () => new Response(big, { status: 200 });
    expect(await send('OPENAI', '/v1/models')).toEqual({ ok: false, error: 'TOO_LARGE' });
    network.reply = () => new Response('{}', { status: 200, headers: { 'content-length': String(big.length) } });
    expect(await send('OPENAI', '/v1/models')).toEqual({ ok: false, error: 'TOO_LARGE' });
    network.reply = () => new Promise<Response>(() => undefined);
    expect(await sendJson({ destination: 'OPENAI', method: 'GET', path: '/v1/models', headers: {}, timeoutMs: 30 })).toEqual({ ok: false, error: 'TIMEOUT' });
  });

  it('says a failure by its code, never by its text', async () => {
    network.reply = () => Promise.reject(new Error(`connect failed with ${KEY}`));
    expect(await send('OPENAI', '/v1/models')).toEqual({ ok: false, error: 'NETWORK' });
    network.reply = () => new Response(`<html>${KEY}</html>`, { status: 200 });
    expect(await send('OPENAI', '/v1/models')).toEqual({ ok: false, error: 'NOT_JSON' });
  });
});

describe('the real network (review R8A-2)', () => {
  const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => { resolve((server.address() as AddressInfo).port); }));

  it('a redirection to another host carries it neither the request nor the key', async () => {
    const reached: string[] = [];
    const elsewhere = createServer((req, res) => { reached.push(req.url ?? ''); res.end('{}'); });
    const target = await listen(elsewhere);
    const provider = createServer((_req, res) => { res.writeHead(307, { location: `http://127.0.0.1:${String(target)}/stolen` }).end(); });
    const port = await listen(provider);
    try {
      process.env.AI_HOSTED_BASE_URL = `http://127.0.0.1:${String(port)}/v1`;
      resetEnvCache();
      setOutboundTransportForTests(null);
      expect(await sendJson({ destination: 'HOSTED', method: 'POST', path: '/chat/completions', headers: { 'x-goog-api-key': KEY }, body: { a: 1 }, timeoutMs: 5_000 })).toEqual({ ok: false, error: 'REDIRECTED' });
      expect(reached).toEqual([]);
    } finally {
      provider.close();
      elsewhere.close();
    }
  });
});

describe('the address of the hosted model', () => {
  it.each(['http://models.example/v1', 'https://user:pass@models.example/v1', 'https://models.example/v1?x=1', 'https://models.example/v1#x', 'ftp://models.example'])('is refused: %s', async (value) => {
    process.env.AI_HOSTED_BASE_URL = value;
    resetEnvCache();
    const { getEnv } = await import('@/server/config/env');
    expect(() => getEnv()).toThrow(/AI_HOSTED_BASE_URL/);
  });

  it('may be plain http on this machine alone, in the demo alone', async () => {
    const { getEnv } = await import('@/server/config/env');
    process.env.AI_HOSTED_BASE_URL = 'http://localhost:3199/v1';
    resetEnvCache();
    expect(getEnv().aiHostedBaseUrl).toBe('http://localhost:3199/v1');
    process.env.APP_MODE = 'production';
    resetEnvCache();
    expect(() => getEnv()).toThrow(/AI_HOSTED_BASE_URL/);
  });
});

describe('the contract every adapter passes', () => {
  for (const provider of AI_PROVIDERS) {
    describe(provider, () => {
      for (const check of AI_ADAPTER_CONTRACT) {
        it(check.name, async () => {
          network.reply = (r) => {
            if (r.headers.get('authorization')?.includes(WRONG_KEY) === true || r.headers.get('x-goog-api-key') === WRONG_KEY) return json(401, { error: { message: `bad key ${WRONG_KEY}` } });
            return json(200, r.method === 'GET' ? modelsBody(provider) : successBody(provider, '{"a":"b"}'));
          };
          await check.run(aiAdapter(provider), { key: KEY, wrongKey: WRONG_KEY });
        });
      }
    });
  }
  describe('the test adapter', () => {
    for (const check of AI_ADAPTER_CONTRACT) {
      it(check.name, () => check.run(createTestAdapter('DEEPSEEK', '{"a":"b"}'), { key: KEY, wrongKey: WRONG_KEY }));
    }
  });
});

describe('each adapter', () => {
  it.each(AI_PROVIDERS)('%s: sends the key in a header alone, to its own host, with no tool', async (provider) => {
    network.reply = () => json(200, successBody(provider, '{"a":"b"}'));
    const result = await aiAdapter(provider).generateText(REQUEST, KEY);
    expect(result).toEqual({ ok: true, text: '{"a":"b"}', inputTokens: 11, outputTokens: 7 });
    const [request] = network.sent;
    expect(network.sent).toHaveLength(1);
    expect(request?.url.origin).toBe(HOSTS[provider]);
    expect(request?.url.href).not.toContain(KEY);
    expect(request?.text).not.toContain(KEY);
    expect(request?.body?.tools).toBeUndefined();
    expect(request?.body?.stream ?? false).toBe(false);
    expect(request?.body?.model).toBe('model-a');
  });

  it.each(['OPENAI', 'GEMINI'] as const)('%s: asks the provider to store nothing', async (provider) => {
    network.reply = () => json(200, successBody(provider, '{}'));
    await aiAdapter(provider).generateText(REQUEST, KEY);
    expect(network.sent[0]?.body?.store).toBe(false);
  });

  it.each(AI_PROVIDERS)('%s: a cut, refused, empty or unreadable answer is no answer', async (provider) => {
    const ask = async (body: unknown) => {
      network.reply = () => json(200, body);
      return aiAdapter(provider).generateText(REQUEST, KEY);
    };
    expect(await ask(truncatedBody(provider))).toEqual({ ok: false, error: 'OUTPUT_TRUNCATED' });
    expect(await ask(refusedBody(provider))).toEqual({ ok: false, error: 'OUTPUT_REFUSED' });
    expect(await ask(successBody(provider, '   '))).toEqual({ ok: false, error: 'OUTPUT_INVALID' });
    for (const odd of [{}, [], null, 'text', { choices: [] }, { output: 'x' }, { content: {} }, { steps: [null] }]) expect(await ask(odd)).toEqual({ ok: false, error: 'OUTPUT_INVALID' });
  });

  it.each(AI_PROVIDERS)('%s: a refusal is told by its code, whatever the provider wrote', async (provider) => {
    for (const [status, error] of [[401, 'KEY_REJECTED'], [403, 'KEY_REJECTED'], [402, 'QUOTA_EXHAUSTED'], [429, 'RATE_LIMITED'], [404, 'MODEL_NOT_FOUND'], [400, 'REQUEST_REJECTED'], [422, 'REQUEST_REJECTED'], [500, 'PROVIDER_UNAVAILABLE'], [503, 'PROVIDER_UNAVAILABLE'], [529, 'PROVIDER_UNAVAILABLE']] as const) {
      network.reply = () => json(status, { error: { message: `key ${KEY} on [1] text`, code: 'x' } });
      expect(await aiAdapter(provider).generateText(REQUEST, KEY), String(status)).toEqual({ ok: false, error });
    }
  });

  it('tells an exhausted balance from a rate, and a bad key of Gemini answered 400', async () => {
    network.reply = () => json(429, { error: { code: 'credit_balance_exhausted' } });
    expect(await aiAdapter('OPENAI').generateText(REQUEST, KEY)).toEqual({ ok: false, error: 'QUOTA_EXHAUSTED' });
    network.reply = () => json(400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } });
    expect(await aiAdapter('GEMINI').checkConnection(KEY)).toEqual({ ok: false, error: 'KEY_REJECTED' });
  });

  it('lists only what reads as a model identifier', async () => {
    network.reply = () => json(200, { data: [{ id: 'model-a' }, { id: '<b>x</b>' }, { id: 7 }, null, { id: `sk-${'a1'.repeat(20)}` }] });
    expect(await aiAdapter('OPENAI').checkConnection(KEY)).toEqual({ ok: true, models: ['model-a'] });
  });
});
