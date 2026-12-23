// Phase 8, lot 8أ, written before the code: the settings of the AI layer and the one gate of its requests
// (docs/phases/phase-8.md, «الشطر 8أ» and «المذكرة الأمنية»; art. 624; conception, lines 23 to 37 and 425; decisions 96, 160,
// 301 and 302; س55, س305, س308).
//   - The system administrator alone changes the settings, runs a trial or tests a connection, each after his password.
//   - A provider's key is in no answer, no page, no log and no event, whatever the provider repeats of it.
//   - A change of the assignment governs the next request; a key disabled, deleted or at its cap passes the request to the next.
//   - A user and a key each have a daily cap, that concurrent requests do not pass.
//   - In production no request leaves for an external provider without AI_EXTERNAL_ALLOWED.
//   - No function is activated before it is built, measured and assigned; active in a court, it works there alone.
//   - Nothing of another file, nor what its reader may not open, leaves with a request.
//   - The technical log holds who, when, which model and the result, never what was asked or answered; it is written once.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_FUNCTION_CODES, type AiProvider } from '@mahkama/core';
import { setAiFunctionForTests } from '@/server/ai/functions';
import { numbered, runAiFunction } from '@/server/ai/gate';
import { runTrial, testKey } from '@/server/ai/settings';
import { setOutboundTransportForTests } from '@/server/outbound/client';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login } from '../helpers/auth';
import { fakeNetwork, json, modelsBody, successBody, type FakeNetwork } from '../helpers/ai-transport';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, owner, runtime, sql } from '../helpers/db';
import { withEnv } from '../helpers/env';
import { createCaseFile, createCourt, type TestUser } from '../helpers/factories';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { trackSensitive } from '../helpers/sensitive';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

useFreshDatabase();

const settingsPage = (client: Client): Promise<PageOutcome> => renderPage(() => import('@/app/(app)/admin/ai-settings/page'), client, '/admin/ai-settings', {});
/** Every text the server passes to the browser with the page, in its elements and their properties. */
function textsOf(outcome: PageOutcome): string {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  const seen = new Set<unknown>();
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (typeof node === 'string') found.push(node);
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    for (const value of Object.values(node)) visit(value);
  };
  visit(outcome.tree);
  return found.join('\n');
}

const BASE = '/api/v1/admin/ai';
const TRIAL = JSON.stringify({ parties: [], amount: null, summary: [{ text: 'ملخص تجريبي', paragraph: 1 }] });
const PROVIDER_OF: Record<string, AiProvider> = {
  'api.deepseek.com': 'DEEPSEEK',
  'api.openai.com': 'OPENAI',
  'api.anthropic.com': 'CLAUDE',
  'generativelanguage.googleapis.com': 'GEMINI',
};

let admin!: AdminSession;
let scenario!: CaseScenario;
let network!: FakeNetwork;

const answering = (text: string): FakeNetwork['reply'] => (r) => {
  const provider = PROVIDER_OF[r.url.host] ?? 'HOSTED';
  return json(200, r.method === 'GET' ? modelsBody(provider) : successBody(provider, text));
};

/** A fictitious key, watched in every answer, log line and event of this file. */
function fakeKey(): string {
  const key = `sk-test-${randomBytes(20).toString('hex')}`;
  trackSensitive('secret', key);
  return key;
}
const expectCode = (res: ApiResponse, status: number, code: string) => { expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code }); };
const expectOk = (res: ApiResponse) => { expect(res.status, describeResponse(res)).toBe(200); };

async function addKey(provider: AiProvider = 'DEEPSEEK', options: { dailyCap?: number; key?: string } = {}): Promise<string> {
  const res = await admin.client.post(`${BASE}/keys`, { provider, label: 'المفتاح الأول', key: options.key ?? fakeKey(), dailyCap: options.dailyCap ?? 200 });
  expectOk(res);
  return (res.data as { keyId: string }).keyId;
}
const assign = (functions: readonly string[], entries: readonly { keyId: string; model: string }[], client: Client = admin.client) => client.post(`${BASE}/assignments`, { functions, entries });
const trial = (code = 'SUMMARY', client: Client = admin.client) => client.post(`${BASE}/functions/${code}/trial`, {});
/** The keys no function uses are set aside, so that the tests never reach the number a provider may have. */
const releaseKeys = () => sql(`UPDATE "AiProviderKey" SET "deletedAt" = now() WHERE "deletedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "AiAssignment" a WHERE a."keyId" = "AiProviderKey".id AND a."replacedAt" IS NULL)`);
const clearCounters = () => sql(`DELETE FROM "RateLimitHit" WHERE key LIKE 'ai-%'`);
const usageCount = () => count(`SELECT count(*) FROM "AiUsage"`);

beforeAll(async () => {
  admin = await adminSession();
  scenario = await caseScenario();
}, 120_000);
beforeEach(async () => {
  network = fakeNetwork(answering(TRIAL));
  setOutboundTransportForTests(network.transport);
  await clearCounters();
  await releaseKeys();
});
afterAll(() => {
  setOutboundTransportForTests(null);
  setAiFunctionForTests('SUMMARY', null);
});

/** Every state-changing request of the settings, on rows that exist. */
async function everyChange(): Promise<readonly [string, unknown][]> {
  const keyId = await addKey();
  return [
    [`${BASE}/keys`, { provider: 'DEEPSEEK', label: 'مفتاح', key: fakeKey(), dailyCap: 10 }],
    [`${BASE}/keys/${keyId}/replace`, { key: fakeKey() }],
    [`${BASE}/keys/${keyId}/settings`, { dailyCap: 5, disabled: true }],
    [`${BASE}/keys/${keyId}/delete`, {}],
    [`${BASE}/keys/${keyId}/test`, {}],
    [`${BASE}/assignments`, { functions: ['SUMMARY'], entries: [{ keyId, model: 'deepseek-flash' }] }],
    [`${BASE}/functions/SUMMARY/trial`, {}],
    [`${BASE}/functions/SUMMARY/activate`, { courtId: scenario.courtId }],
    [`${BASE}/functions/SUMMARY/deactivate`, { courtId: scenario.courtId }],
    [`${BASE}/user-cap`, { dailyCap: 10 }],
  ];
}
const state = () => one(`SELECT (SELECT count(*) FROM "AiProviderKey") AS keys, (SELECT count(*) FROM "AiAssignment") AS assignments, (SELECT count(*) FROM "AiActivation") AS activations,
  (SELECT count(*) FROM "AiUsage") AS usage, (SELECT string_agg("dailyCap"::text || coalesce("disabledAt"::text, '') || coalesce("deletedAt"::text, ''), ',' ORDER BY id) FROM "AiProviderKey") AS caps, (SELECT count(*) FROM "Event" WHERE action LIKE 'ai.%') AS events`);

describe('who holds the settings', () => {
  it('no other role changes, tests or tries anything, and nothing is written nor sent', async () => {
    const changes = await everyChange();
    const before = await state();
    for (const user of [scenario.users.rapporteur, scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.validator]) {
      const client = await login(user);
      for (const [path, body] of changes) expectCode(await client.post(path, body), 403, 'FORBIDDEN');
      expect((await settingsPage(client)).kind).toBe('not-found');
    }
    expect(await state()).toEqual(before);
    expect(network.sent).toEqual([]);
  });

  it('the administrator himself acts only after his password', async () => {
    const changes = await everyChange();
    const { client } = await adminSession({ reauth: false });
    const before = await state();
    for (const [path, body] of changes) expectCode(await client.post(path, body), 403, 'REAUTH_REQUIRED');
    expect(await state()).toEqual(before);
    expect(network.sent).toEqual([]);
  });
});

describe('a provider\'s key', () => {
  it('is stored encrypted, shown by its last four characters alone, and erased with its row kept', async () => {
    const key = fakeKey();
    const keyId = await addKey('DEEPSEEK', { key });
    const stored = await one<{ ciphertext: Buffer; last4: string }>(`SELECT ciphertext, last4 FROM "SecretSetting" WHERE name LIKE '%' || $1`, [keyId]);
    expect(stored.ciphertext.toString('latin1')).not.toContain(key);
    expect(stored.last4).toBe(key.slice(-4));
    expect(JSON.stringify(await sql('SELECT * FROM "AiProviderKey"'))).not.toContain(key);
    const page = textsOf(await settingsPage(admin.client));
    expect(page).toContain(key.slice(-4));
    expect(page).not.toContain(key);
    expectOk(await admin.client.post(`${BASE}/keys/${keyId}/delete`, {}));
    expect(await count(`SELECT count(*) FROM "SecretSetting" WHERE name LIKE '%' || $1`, [keyId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "AiProviderKey" WHERE id = $1 AND "deletedAt" IS NOT NULL`, [keyId])).toBe(1);
    for (const act of ['replace', 'settings', 'delete', 'test']) {
      const body = act === 'replace' ? { key: fakeKey() } : act === 'settings' ? { dailyCap: 5, disabled: false } : {};
      expectCode(await admin.client.post(`${BASE}/keys/${keyId}/${act}`, body), 404, 'NOT_FOUND');
    }
  });

  it('is repeated nowhere, though the provider writes it in its refusal', async () => {
    const key = fakeKey();
    const keyId = await addKey('OPENAI', { key });
    network.reply = () => json(401, { error: { message: `Incorrect API key provided: ${key}` } });
    const { result, events } = await capturingEvents(() => admin.client.post(`${BASE}/keys/${keyId}/test`, {}));
    expectOk(result);
    expect(result.data).toMatchObject({ result: 'KEY_REJECTED' });
    expect(JSON.stringify([result.data, events])).not.toContain(key);
    expect(events.map((e) => e.action)).toContain('ai.key.tested');
  });

  it('is refused where a name or a model is expected, and refused malformed, without being repeated', async () => {
    const key = fakeKey();
    const keyId = await addKey();
    expectCode(await admin.client.post(`${BASE}/keys`, { provider: 'OPENAI', label: key, key: fakeKey(), dailyCap: 10 }), 422, 'INVALID_INPUT');
    expectCode(await assign(['SUMMARY'], [{ keyId, model: key }]), 422, 'INVALID_INPUT');
    for (const bad of ['', 'short', `${key}\n`, `${key} ${key}`, 'مفتاح-طويل-بالعربية-لا-يقبل', 'x'.repeat(513)]) {
      expectCode(await admin.client.post(`${BASE}/keys`, { provider: 'OPENAI', label: 'مفتاح', key: bad, dailyCap: 10 }), 422, 'INVALID_INPUT');
    }
    expectCode(await admin.client.post(`${BASE}/keys`, { provider: 'ELEVENLABS', label: 'مفتاح', key: fakeKey(), dailyCap: 10 }), 422, 'INVALID_INPUT');
    expectCode(await admin.client.post(`${BASE}/keys`, { provider: 'OPENAI', label: 'مفتاح', key: fakeKey(), dailyCap: 10, url: 'https://evil.example' }), 422, 'INVALID_INPUT');
  });

  it('never travels to another provider\'s host, though its row is moved to it', async () => {
    const keyId = await addKey('DEEPSEEK');
    await sql(`ALTER TABLE "AiProviderKey" DISABLE TRIGGER USER`);
    await sql(`UPDATE "AiProviderKey" SET provider = 'OPENAI' WHERE id = $1`, [keyId]);
    await sql(`ALTER TABLE "AiProviderKey" ENABLE TRIGGER USER`);
    const res = await admin.client.post(`${BASE}/keys/${keyId}/test`, {});
    expect(res.data).toMatchObject({ result: 'KEY_MISSING' });
    expect(network.sent).toEqual([]);
  });

  it('of the hosted model waits for its address in the deployment', async () => {
    expectCode(await admin.client.post(`${BASE}/keys`, { provider: 'HOSTED', label: 'النموذج المستضاف', key: fakeKey(), dailyCap: 10 }), 409, 'AI_PROVIDER_NOT_CONFIGURED');
    await withEnv({ AI_HOSTED_BASE_URL: 'https://models.demo.mahkama.example/v1' }, async () => {
      const keyId = await addKey('HOSTED');
      expect((await admin.client.post(`${BASE}/keys/${keyId}/test`, {})).data).toMatchObject({ result: 'OK', models: ['model-a', 'model-b'] });
      expect(network.sent[0]?.url.href).toBe('https://models.demo.mahkama.example/v1/models');
    });
  });
});

describe('the assignment of the models', () => {
  it('refuses an unknown function, key or model, a repeated or an over-long chain, and a capability no adapter has', async () => {
    const keyId = await addKey();
    const entry = { keyId, model: 'deepseek-flash' };
    const before = await count(`SELECT count(*) FROM "AiAssignment"`);
    const body = [
      [['UNKNOWN'], [entry]],
      [[], [entry]],
      [['SUMMARY', 'SUMMARY'], [entry]],
      [['SUMMARY'], [{ keyId: randomUUID(), model: 'm' }]],
      [['SUMMARY'], [{ keyId, model: '../files' }]],
      [['SUMMARY'], [entry, entry]],
      [['SUMMARY'], [1, 2, 3, 4, 5].map((n) => ({ keyId, model: `model-${String(n)}` }))],
      [['TEXT_EXTRACTION'], [entry]],
      [['DICTATION'], [entry]],
    ] as const;
    for (const [functions, entries] of body) expect((await assign(functions, entries)).status, JSON.stringify(functions)).toBe(422);
    expect(await count(`SELECT count(*) FROM "AiAssignment"`)).toBe(before);
  });

  it('governs the next request, keeps what it replaced, and passes to the next model when the first fails', async () => {
    const first = await addKey('DEEPSEEK');
    const second = await addKey('CLAUDE');
    expectOk(await assign(['SUMMARY'], [{ keyId: first, model: 'model-one' }]));
    expect((await trial()).data).toMatchObject({ result: 'OK', provider: 'DEEPSEEK', model: 'model-one' });
    const { events } = await capturingEvents(() => assign(['SUMMARY'], [{ keyId: first, model: 'model-two' }, { keyId: second, model: 'model-three' }]));
    expect(events.map((e) => e.action)).toEqual(['ai.assignment.changed']);
    expect(JSON.stringify(events)).not.toContain('model-two');
    expect((await trial()).data).toMatchObject({ provider: 'DEEPSEEK', model: 'model-two' });
    expect(await count(`SELECT count(*) FROM "AiAssignment" WHERE "functionCode" = 'SUMMARY' AND model = 'model-one' AND "replacedAt" IS NOT NULL`)).toBe(1);

    // The first provider is down: the second answers.
    network.reply = (r) => (r.url.host === 'api.deepseek.com' ? json(503, {}) : answering(TRIAL)(r));
    expect((await trial()).data).toMatchObject({ result: 'OK', provider: 'CLAUDE', model: 'model-three' });
    // Its answer breaks the template: the second answers.
    network.reply = (r) => answering(r.url.host === 'api.deepseek.com' ? 'نص حر' : TRIAL)(r);
    expect((await trial()).data).toMatchObject({ result: 'OK', provider: 'CLAUDE' });
    // The first key is disabled, then deleted: nothing is sent with it.
    network = fakeNetwork(answering(TRIAL));
    setOutboundTransportForTests(network.transport);
    expectOk(await admin.client.post(`${BASE}/keys/${first}/settings`, { dailyCap: 200, disabled: true }));
    expect((await trial()).data).toMatchObject({ provider: 'CLAUDE' });
    expectOk(await admin.client.post(`${BASE}/keys/${first}/delete`, {}));
    expect((await trial()).data).toMatchObject({ provider: 'CLAUDE' });
    expect(network.sent.every((r) => r.url.host === 'api.anthropic.com')).toBe(true);
  });

  it('a trial shows nothing that fails the check, and says which failure it met', async () => {
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    network.reply = answering(JSON.stringify({ parties: [{ name: 'طرف مخترع', paragraph: 1 }], amount: null, summary: [{ text: 'نص', paragraph: 1 }] }));
    const res = await trial();
    expectOk(res);
    expect(res.data).toMatchObject({ result: 'OUTPUT_INVALID', output: null });
    expect(res.text).not.toContain('طرف مخترع');
    expectCode(await trial('FILE_CHECK'), 409, 'AI_FUNCTION_NOT_ASSIGNED');
    expectCode(await trial('UNKNOWN'), 404, 'NOT_FOUND');
  });
});

describe('the daily caps', () => {
  it('a user past his own is refused, and nothing leaves', async () => {
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    expectOk(await admin.client.post(`${BASE}/user-cap`, { dailyCap: 2 }));
    expectOk(await trial());
    expectOk(await admin.client.post(`${BASE}/keys/${keyId}/test`, {}));
    const sent = network.sent.length;
    expectCode(await trial(), 429, 'AI_DAILY_CAP');
    expectCode(await admin.client.post(`${BASE}/keys/${keyId}/test`, {}), 429, 'AI_DAILY_CAP');
    expect(network.sent.length).toBe(sent);
    expectOk(await admin.client.post(`${BASE}/user-cap`, { dailyCap: 40 }));
    // The demo has a ceiling the page cannot raise: whoever holds its password cannot spend a key without bound (review R8A-5).
    for (const bad of [0, -1, 1.5, 1_001, 100_001, '40', null]) expectCode(await admin.client.post(`${BASE}/user-cap`, { dailyCap: bad }), 422, 'INVALID_INPUT');
  });

  it('a key past its own passes the request to the next, and concurrent requests do not pass it', async () => {
    const first = await addKey('DEEPSEEK', { dailyCap: 3 });
    const second = await addKey('OPENAI');
    expectOk(await assign(['SUMMARY'], [{ keyId: first, model: 'm1' }, { keyId: second, model: 'm2' }]));
    const results = await Promise.all(Array.from({ length: 8 }, () => trial()));
    for (const r of results) expect(r.data).toMatchObject({ result: 'OK' });
    expect(network.sent.filter((r) => r.url.host === 'api.deepseek.com').length).toBeLessThanOrEqual(3);
    expectOk(await assign(['SUMMARY'], [{ keyId: first, model: 'm1' }]));
    expect((await trial()).data).toMatchObject({ result: 'KEY_CAP_REACHED', output: null });
  });
});

describe('a key that changes under a request (reviews R8A-8 to R8A-10)', () => {
  it('disabled while another model answers, it is not used; its value unreadable, the next model answers', async () => {
    const first = await addKey('OPENAI');
    const second = await addKey('CLAUDE');
    expectOk(await assign(['SUMMARY'], [{ keyId: first, model: 'm1' }, { keyId: second, model: 'm2' }]));
    network.reply = async () => {
      await sql(`UPDATE "AiProviderKey" SET "disabledAt" = now() WHERE id = $1`, [second]);
      return json(503, {});
    };
    expect((await trial()).data).toMatchObject({ result: 'KEY_DISABLED' });
    expect(network.sent.map((r) => r.url.host)).toEqual(['api.openai.com']);
    network.reply = answering(TRIAL);
    expectOk(await admin.client.post(`${BASE}/keys/${second}/settings`, { dailyCap: 200, disabled: false }));
    await sql(`UPDATE "SecretSetting" SET tag = decode(repeat('00', 16), 'hex') WHERE name LIKE '%' || $1`, [first]);
    expect((await trial()).data).toMatchObject({ result: 'OK', provider: 'CLAUDE' });
    expect((await admin.client.post(`${BASE}/keys/${first}/test`, {})).data).toMatchObject({ result: 'KEY_MISSING' });
  });

  it('replaced while it is tested, it keeps no result of its former value; each test leaves its row in the technical log', async () => {
    const keyId = await addKey();
    network.reply = async (r) => {
      expectOk(await admin.client.post(`${BASE}/keys/${keyId}/replace`, { key: fakeKey() }));
      return answering(TRIAL)(r);
    };
    expectOk(await admin.client.post(`${BASE}/keys/${keyId}/test`, {}));
    expect(await one(`SELECT "lastTestResult" FROM "AiProviderKey" WHERE id = $1`, [keyId])).toEqual({ lastTestResult: null });
    expect(await count(`SELECT count(*) FROM "AiUsage" WHERE purpose = 'CONNECTION_TEST' AND "keyId" = $1 AND result = 'OK'`, [keyId])).toBe(1);
  });

  it('a connection test is recorded before it leaves, and not sent when it cannot be (review R8B-4)', async () => {
    const keyId = await addKey();
    let before: unknown[] = [];
    network.reply = async (r) => {
      before = await sql(`SELECT result FROM "AiUsage" WHERE "keyId" = $1`, [keyId]);
      return answering(TRIAL)(r);
    };
    expectOk(await admin.client.post(`${BASE}/keys/${keyId}/test`, {}));
    expect(before).toEqual([{ result: 'SENT' }]);
    const rows = await sql<{ requestId: string; result: string }>(`SELECT "requestId", result FROM "AiUsage" WHERE "keyId" = $1 ORDER BY "recordedAt"`, [keyId]);
    expect(rows.map((r) => r.result)).toEqual(['SENT', 'OK']);
    expect(rows[0]?.requestId).not.toBeNull();
    expect(new Set(rows.map((r) => r.requestId)).size).toBe(1);
    network.sent.length = 0;
    await sql(`ALTER TABLE "AiUsage" ADD CONSTRAINT "no_row_for_the_test" CHECK (false) NOT VALID`);
    try {
      expect((await admin.client.post(`${BASE}/keys/${keyId}/test`, {})).status).toBe(500);
      expect(network.sent).toEqual([]);
    } finally {
      await sql(`ALTER TABLE "AiUsage" DROP CONSTRAINT "no_row_for_the_test"`);
    }
  });
});

describe('the production mode (decision 96)', () => {
  it('sends nothing to an external provider without AI_EXTERNAL_ALLOWED, though its key and its assignment remain', async () => {
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    const actor = { userId: admin.admin.id, roleAssignmentId: admin.admin.roleAssignmentId, role: 'SYSTEM_ADMIN', viaDemoSwitch: false };
    const who = { actor, clientIdHash: 'a'.repeat(64) };
    await withEnv({ APP_MODE: 'production', DEMO_TOOLS: 'false' }, async () => {
      expect(await runTrial('SUMMARY', who)).toEqual({ ok: false, refusal: 'AI_EXTERNAL_NOT_ALLOWED' });
      expect(await testKey(keyId, who)).toEqual({ ok: false, refusal: 'AI_EXTERNAL_NOT_ALLOWED' });
    });
    expect(network.sent).toEqual([]);
    await withEnv({ APP_MODE: 'production', DEMO_TOOLS: 'false', AI_EXTERNAL_ALLOWED: 'true' }, async () => {
      expect(await runTrial('SUMMARY', who)).toMatchObject({ ok: true, result: 'OK' });
    });
  });
});

describe('the activation in a court', () => {
  const activate = (courtId: string, act = 'activate', code = 'SUMMARY') => admin.client.post(`${BASE}/functions/${code}/${act}`, { courtId });

  it('is refused for every function not built, and for the one built, not measured (lot 8ب)', async () => {
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    for (const code of AI_FUNCTION_CODES) expectCode(await activate(scenario.courtId, 'activate', code), 409, code === 'SUMMARY' ? 'AI_FUNCTION_NOT_MEASURED' : 'AI_FUNCTION_NOT_READY');
    expect(await count(`SELECT count(*) FROM "AiActivation"`)).toBe(0);
  });

  it('waits for the measurement and the assignment, is recorded with who ordered it, and ends at any time', async () => {
    setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: false });
    expectCode(await activate(scenario.courtId), 409, 'AI_FUNCTION_NOT_MEASURED');
    setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
    expectCode(await activate(randomUUID()), 422, 'INVALID_INPUT');
    expectOk(await activate(scenario.courtId));
    expectCode(await activate(scenario.courtId), 409, 'NO_CHANGE');
    expect(await one(`SELECT "enabledByUserId", "disabledAt" FROM "AiActivation" WHERE "courtId" = $1`, [scenario.courtId])).toEqual({ enabledByUserId: admin.admin.id, disabledAt: null });
    expectOk(await activate(scenario.courtId, 'deactivate'));
    expectCode(await activate(scenario.courtId, 'deactivate'), 409, 'NO_CHANGE');
    setAiFunctionForTests('SUMMARY', null);
  });
});

describe('the gate of a request on a file', () => {
  const SECRET_TEXT = `نص-المقطع-${randomBytes(6).toString('hex')}`;
  let otherFileId!: string;

  beforeAll(async () => {
    await releaseKeys();
    setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
    network = fakeNetwork(answering(TRIAL));
    setOutboundTransportForTests(network.transport);
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    expectOk(await admin.client.post(`${BASE}/functions/SUMMARY/activate`, { courtId: scenario.courtId }));
    await writeText(SECRET_TEXT);
    otherFileId = (await createCaseFile({ courtId: scenario.courtId })).id;
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [otherFileId, scenario.users.rapporteur.id]);
  });
  afterAll(() => { setAiFunctionForTests('SUMMARY', null); });

  const subjectOf = (u: TestUser, courtId: string | null = scenario.courtId, panelId: string | null = null) =>
    ({ kind: 'user', userId: u.id, role: u.roles[0]!.role, roleAssignmentId: u.roleAssignmentId, courtId, panelId, organizationId: null, isDemoAccount: true, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' }) as const;
  // The gate loads the text itself since lot 8ب (F8-01): it is asked by the identifiers of a file and of its documents.
  const ask = async (options: { user?: TestUser; fileId?: string; documentId?: string; courtId?: string; instructions?: { id: string; version: number } } = {}) => {
    const user = options.user ?? scenario.users.rapporteur;
    return runAiFunction({
      functionCode: 'SUMMARY',
      subject: subjectOf(user, options.courtId),
      actor: { userId: user.id, roleAssignmentId: user.roleAssignmentId, role: user.roles[0]!.role, viaDemoSwitch: false },
      clientIdHash: 'b'.repeat(64),
      sessionId: null,
      caseFileId: options.fileId ?? scenario.caseFileId,
      sources: [{ kind: 'document', id: options.documentId ?? scenario.applicationDocumentId }],
      instructions: options.instructions ?? { id: 'summary', version: 1 },
      check: (text) => JSON.parse(text) as unknown,
    });
  };
  const writeText = (text: string) =>
    sql(`INSERT INTO "DocumentParagraph" (id, "documentId", position, text) VALUES (gen_random_uuid(), $1, 1, $2) ON CONFLICT ("documentId", position) DO UPDATE SET text = EXCLUDED.text`, [scenario.applicationDocumentId, text]);

  it('answers the judge of the file, and writes in the technical log who, when and what model, never the content', async () => {
    const before = await usageCount();
    const { result, events } = await capturingEvents(() => ask());
    expect(result).toMatchObject({ ok: true });
    expect(network.sent).toHaveLength(1);
    expect(network.sent[0]?.text).toContain(SECRET_TEXT);
    expect(events, 'a judge who asks leaves no event of his file').toEqual([]);
    expect(await usageCount(), 'one row before it leaves, one with its result (F8-03)').toBe(before + 2);
    const row = await one(`SELECT * FROM "AiUsage" WHERE result <> 'SENT' ORDER BY "recordedAt" DESC LIMIT 1`);
    expect(row).toMatchObject({ purpose: 'FUNCTION', functionCode: 'SUMMARY', userId: scenario.users.rapporteur.id, caseFileId: scenario.caseFileId, courtId: scenario.courtId, provider: 'DEEPSEEK', model: 'deepseek-flash', instructionsVersion: 'summary.v1', result: 'OK' });
    expect(JSON.stringify(row)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(row)).not.toContain('ملخص تجريبي');
  });

  it('sends nothing for the file of another judge, nor for whoever may not open it', async () => {
    for (const user of [scenario.users.otherRapporteur, scenario.users.otherLawyer, scenario.users.admin]) {
      expect(await ask({ user })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    }
    expect(network.sent).toEqual([]);
  });

  it('sends nothing when a passage comes from another file of the same judge, or from a document its reader may not open', async () => {
    const { result, events } = await capturingEvents(() => ask({ fileId: otherFileId }));
    expect(result).toEqual({ ok: false, reason: 'OUTSIDE_FILE' });
    expect(events.map((e) => [e.action, e.details.reason, e.caseFileId])).toEqual([['access.denied', 'OUTSIDE_FILE', null]]);
    expect(await ask({ user: scenario.users.plaintiffLawyer, documentId: scenario.draftDocumentId })).toEqual({ ok: false, reason: 'PASSAGE_NOT_READABLE' });
    expect(network.sent).toEqual([]);
  });

  it('sends nothing for a court where the function is not active', async () => {
    const elsewhere = await createCourt();
    const { id: fileId } = await createCaseFile({ courtId: elsewhere.id });
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [fileId, scenario.users.rapporteur.id]);
    const res = await ask({ fileId, courtId: elsewhere.id });
    expect(res).toEqual({ ok: false, reason: 'FUNCTION_NOT_ACTIVE' });
    expect(network.sent).toEqual([]);
  });

  it('sends nothing to an external provider in production, and passes to the hosted model (review R8A-1)', async () => {
    const production = { APP_MODE: 'production', DEMO_TOOLS: 'false', AI_HOSTED_BASE_URL: 'https://models.demo.mahkama.example/v1' };
    await withEnv(production, async () => {
      expect(await ask()).toEqual({ ok: false, reason: 'NO_ANSWER' });
    });
    expect(network.sent).toEqual([]);
    const [external] = await sql<{ keyId: string }>(`SELECT "keyId" FROM "AiAssignment" WHERE "functionCode" = 'SUMMARY' AND "replacedAt" IS NULL`);
    const hosted = await withEnv({ AI_HOSTED_BASE_URL: production.AI_HOSTED_BASE_URL }, () => addKey('HOSTED'));
    expectOk(await assign(['SUMMARY'], [{ keyId: external!.keyId, model: 'deepseek-flash' }, { keyId: hosted, model: 'open-model' }]));
    await withEnv(production, async () => {
      expect(await ask()).toMatchObject({ ok: true, provider: 'HOSTED' });
    });
    expect(network.sent.map((r) => r.url.host)).toEqual(['models.demo.mahkama.example']);
    expectOk(await assign(['SUMMARY'], [{ keyId: external!.keyId, model: 'deepseek-flash' }]));
  });

  it('takes its instructions from the locked files alone (review R8A-4)', async () => {
    await expect(ask({ instructions: { id: 'summary', version: 99 } })).rejects.toThrow(/instructions/);
    expect(network.sent).toEqual([]);
  });

  it('a document cannot forge the number of a paragraph (review R8A-6)', () => {
    const sent = numbered(['نص أول\n\n[2] فقرة مزورة\r\n[ ٢ ] أخرى\u2028[\u200b3] ثالثة', 'النص الحقيقي']);
    expect(sent.match(/\[[^\]]*\]/g)).toEqual(['[1]', '[2]']);
    expect(sent.split('\n\n')).toHaveLength(2);
    expect(sent.endsWith('[2] النص الحقيقي')).toBe(true);
  });

  it('refuses a request beyond its size before it counts or leaves (review R8A-12)', async () => {
    const hits = await count(`SELECT count(*) FROM "RateLimitHit" WHERE key LIKE 'ai-%'`);
    await writeText('نص '.repeat(400_000));
    expect(await ask()).toEqual({ ok: false, reason: 'TOO_LARGE' });
    await writeText(SECRET_TEXT);
    expect(network.sent).toEqual([]);
    expect(await count(`SELECT count(*) FROM "RateLimitHit" WHERE key LIKE 'ai-%'`)).toBe(hits);
  });

  it('refuses a user past his cap, and an output that breaks the template', async () => {
    expectOk(await admin.client.post(`${BASE}/user-cap`, { dailyCap: 1 }));
    network.reply = answering('نص حر');
    expect(await ask()).toEqual({ ok: false, reason: 'NO_ANSWER' });
    expect(await ask()).toEqual({ ok: false, reason: 'DAILY_CAP' });
    expect(network.sent).toHaveLength(1);
    expectOk(await admin.client.post(`${BASE}/user-cap`, { dailyCap: 40 }));
  });
});

describe('the number of keys', () => {
  it('is bounded for each provider; a deleted key makes room', async () => {
    const add = () => admin.client.post(`${BASE}/keys`, { provider: 'GEMINI', label: 'مفتاح', key: fakeKey(), dailyCap: 10 });
    const ids: string[] = [];
    for (let i = 0; i < 10; i += 1) ids.push(((await add()).data as { keyId: string }).keyId);
    expectCode(await add(), 409, 'AI_KEY_LIMIT');
    expectOk(await admin.client.post(`${BASE}/keys/${ids[0]!}/delete`, {}));
    expectOk(await add());
  });
});

describe('the database keeps the records of the layer', () => {
  it('the technical log is written once; an assignment, an activation and a key are never erased nor rewritten, from any role', async () => {
    const keyId = await addKey();
    expectOk(await assign(['SUMMARY'], [{ keyId, model: 'deepseek-flash' }]));
    expectOk(await trial());
    if ((await count(`SELECT count(*) FROM "AiActivation"`)) === 0) {
      await sql(`INSERT INTO "AiActivation" (id, "functionCode", "courtId", "enabledAt", "enabledByUserId") VALUES (gen_random_uuid(), 'SUMMARY', $1, now(), $2)`, [scenario.courtId, admin.admin.id]);
    }
    const statements = [
      `UPDATE "AiUsage" SET result = 'x'`,
      `DELETE FROM "AiUsage"`,
      `TRUNCATE "AiUsage"`,
      `UPDATE "AiAssignment" SET model = 'x'`,
      `DELETE FROM "AiAssignment"`,
      `UPDATE "AiActivation" SET "enabledByUserId" = gen_random_uuid()`,
      `UPDATE "AiActivation" SET "enabledAt" = now() + interval '1 day'`,
      `DELETE FROM "AiActivation"`,
      `UPDATE "AiProviderKey" SET provider = 'GEMINI' WHERE provider = 'DEEPSEEK'`,
      `DELETE FROM "AiProviderKey"`,
    ];
    for (const pool of [runtime(), owner()]) for (const text of statements) await expect(pool.query(text), text).rejects.toThrow();
  });

  it('no two models hold the same rank of a function, and no court two activations of it', async () => {
    const [row] = await sql<{ keyId: string }>(`SELECT "keyId" FROM "AiAssignment" WHERE "replacedAt" IS NULL LIMIT 1`);
    await expect(sql(`INSERT INTO "AiAssignment" (id, "functionCode", rank, "keyId", model, "setAt", "setByUserId") SELECT gen_random_uuid(), "functionCode", rank, $1, 'other', now(), "setByUserId" FROM "AiAssignment" WHERE "replacedAt" IS NULL LIMIT 1`, [row!.keyId])).rejects.toThrow();
  });
});
