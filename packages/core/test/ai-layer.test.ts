// Phase 8, lot 8أ, written before the code: what the core decides of the AI layer (docs/phases/phase-8.md, «الشطر 8أ»; art. 624;
// conception, lines 23 to 37 and 425; decisions 96, 160, 301 and 302).
//   - A function not built can be neither used nor activated in a court, whatever the administrator assigned to it (the summary is
//     built since lot 8ب).
//   - A request is decided on the activation in the file's court, then on the subject's right, then on the isolation of the file;
//     a file its subject may not know is «not found», whether the function is active in its court or not.
//   - What is sent comes from the file asked about alone, and only from documents and briefs the subject may read in it; nothing is
//     asked while the file is in deliberation (lot 8ب, until lot 8ن).
//   - In production an external provider needs an explicit permission, and speech is never transcribed by one.
//   - The settings are the system administrator's alone; every change is a human decision that opens its confirmation window.
//   - What a provider answers is checked against the template and its paragraphs before anyone sees it.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  AI_CAPABILITIES,
  AI_FUNCTIONS,
  AI_FUNCTION_CODES,
  AI_PROVIDERS,
  ROLE_CODES,
  activationRefusal,
  authorize,
  checkTrialOutput,
  decideAiUse,
  isModelIdentifier,
  looksLikeSecret,
  providerPermitted,
  quotedIn,
  validateEventDetails,
  type AiFunctionDefinition,
  type AiSource,
  type CaseSnapshot,
  type Resource,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-24T09:00:00Z');
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };
const COURT = '10000000-0000-4000-8000-000000000001';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const user = (n: number, role: RoleCode, courtId: string | null = COURT): UserSubject => ({
  kind: 'user',
  userId: id(n),
  role,
  roleAssignmentId: id(100 + n),
  courtId,
  panelId: null,
  organizationId: null,
  isDemoAccount: true,
  roleCount: 1,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const snapshot = (n: number, rapporteur: number): CaseSnapshot => ({
  caseFileId: id(500 + n),
  kind: 'FIRST_INSTANCE',
  status: 'IN_PREPARATION',
  courtId: COURT,
  panelId: null,
  administrativeCourt: false,
  rapporteurUserId: id(rapporteur),
  expertUserId: null,
  facts: [],
  parties: [],
  deadlines: [],
  presidentDeputyUserIds: [],
  nextSignerUserIds: [],
  minutesNextSignerUserIds: [],
  garnisheeOrganizationIds: [],
  summonsHolderUserIds: [],
} as unknown as CaseSnapshot);
const file = (n: number, rapporteur: number): Resource => ({ kind: 'case', snapshot: snapshot(n, rapporteur) });
const document = (n: number, rapporteur: number, visibility: 'CASE' | 'PANEL' | 'DEPOSITOR_AND_COURT' = 'CASE'): Resource => ({
  kind: 'case-document',
  snapshot: snapshot(n, rapporteur),
  visibility,
  documentId: id(900 + n),
  depositorUserId: null,
});

/** A function as a later lot will build it, usable by whoever may open the file. */
const built: AiFunctionDefinition = { code: 'SUMMARY', capability: 'TEXT', action: 'case.view' };
const judge = user(1, 'JUDGE_RAPPORTEUR');
const UNBUILT = AI_FUNCTION_CODES.filter((code) => code !== 'SUMMARY');

describe('the functions of the layer (lots 8أ and 8ب)', () => {
  it('are each named once, with a known capability, and the summary alone is built', () => {
    expect(new Set(AI_FUNCTION_CODES).size).toBe(AI_FUNCTION_CODES.length);
    for (const code of AI_FUNCTION_CODES) {
      expect(AI_FUNCTIONS[code].code).toBe(code);
      expect(AI_CAPABILITIES).toContain(AI_FUNCTIONS[code].capability);
      expect(AI_FUNCTIONS[code].action, code).toBe(code === 'SUMMARY' ? 'case.ai.summary' : null);
    }
  });

  it('cannot be used while not built, even marked active', () => {
    for (const code of UNBUILT) {
      const decided = decideAiUse({ fn: AI_FUNCTIONS[code], active: true, subject: judge, resource: file(1, 1), sources: [document(1, 1)], context: CONTEXT });
      expect(decided, code).toEqual({ allowed: false, reason: 'FUNCTION_NOT_ACTIVE' });
    }
  });

  it('are not activated while not built, not measured or not assigned', () => {
    expect(activationRefusal({ fn: AI_FUNCTIONS.ASK_FILE, measured: true, assigned: true })).toBe('AI_FUNCTION_NOT_READY');
    expect(activationRefusal({ fn: built, measured: false, assigned: true })).toBe('AI_FUNCTION_NOT_MEASURED');
    expect(activationRefusal({ fn: built, measured: true, assigned: false })).toBe('AI_FUNCTION_NOT_ASSIGNED');
    expect(activationRefusal({ fn: built, measured: true, assigned: true })).toBeNull();
  });
});

describe('the gate of a request', () => {
  const ask = (input: Partial<Parameters<typeof decideAiUse>[0]>) =>
    decideAiUse({ fn: built, active: true, subject: judge, resource: file(1, 1), sources: [document(1, 1)], context: CONTEXT, ...input });

  it('lets through the judge of the file, on a document of the file', () => {
    expect(ask({})).toEqual({ allowed: true });
  });

  it('refuses a function not active in the court of the file', () => {
    expect(ask({ active: false })).toEqual({ allowed: false, reason: 'FUNCTION_NOT_ACTIVE' });
  });

  it('answers «not found» for the file of another, active or not', () => {
    for (const active of [true, false]) {
      expect(ask({ subject: user(2, 'JUDGE_RAPPORTEUR'), active })).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      expect(ask({ subject: user(3, 'SYSTEM_ADMIN', null), active })).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      expect(ask({ subject: { kind: 'anonymous' }, active }).allowed).toBe(false);
    }
  });

  it('refuses a passage of another file, even one the same judge may read', () => {
    expect(ask({ sources: [document(1, 1), document(2, 1)] })).toEqual({ allowed: false, reason: 'OUTSIDE_FILE' });
  });

  it('refuses a passage of a document the subject may not read in the file', () => {
    const clerk = user(4, 'CLERK_HEARING');
    expect(ask({ subject: clerk })).toEqual({ allowed: true });
    expect(ask({ subject: clerk, sources: [document(1, 1, 'PANEL')] })).toEqual({ allowed: false, reason: 'PASSAGE_NOT_READABLE' });
  });

  it('lets a brief through to whoever reads it, and refuses one not served to the other side (س74)', () => {
    const brief = (n: number, servedAt: Date | null = null): AiSource => ({ kind: 'case-brief', caseFileId: id(500 + n), id: id(800 + n), partyId: id(41), servedAt });
    expect(ask({ sources: [document(1, 1), brief(1)] })).toEqual({ allowed: true });
    expect(ask({ sources: [brief(2)] }), 'of another file').toEqual({ allowed: false, reason: 'OUTSIDE_FILE' });
    const counsel = user(5, 'LAWYER', null);
    const parties = [
      { partyId: id(41), side: 'PLAINTIFF', counselUserIds: [], litigantUserId: null, organizationId: null },
      { partyId: id(42), side: 'DEFENDANT', counselUserIds: [counsel.userId], litigantUserId: null, organizationId: null },
    ];
    const defended = { kind: 'case', snapshot: { ...snapshot(1, 1), parties } as unknown as CaseSnapshot } satisfies Resource;
    expect(ask({ subject: counsel, resource: defended, sources: [brief(1)] })).toEqual({ allowed: false, reason: 'PASSAGE_NOT_READABLE' });
    expect(ask({ subject: counsel, resource: defended, sources: [brief(1, NOW)] }), 'once served').toEqual({ allowed: true });
  });

  it('refuses every function while the file is in deliberation', () => {
    const deliberating = { ...snapshot(1, 1), status: 'IN_DELIBERATION' } as CaseSnapshot;
    expect(ask({ resource: { kind: 'case', snapshot: deliberating } })).toEqual({ allowed: false, reason: 'IN_DELIBERATION' });
    expect(ask({ subject: user(2, 'JUDGE_RAPPORTEUR'), resource: { kind: 'case', snapshot: deliberating } }), 'the file of another tells nothing').toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });

  it('refuses a passage that is no document of a file, and a request on anything but a file', () => {
    expect(ask({ sources: [file(1, 1)] })).toEqual({ allowed: false, reason: 'OUTSIDE_FILE' });
    expect(ask({ resource: { kind: 'new-filing' } }).allowed).toBe(false);
    expect(ask({ resource: undefined }).allowed).toBe(false);
  });
});

describe('the providers', () => {
  it('are a closed list; the hosted model alone is not external', () => {
    expect(AI_PROVIDERS).toEqual(['DEEPSEEK', 'OPENAI', 'CLAUDE', 'GEMINI', 'HOSTED']);
  });

  it('external ones need the explicit permission in production, never in the demo', () => {
    for (const provider of AI_PROVIDERS) {
      expect(providerPermitted(provider, 'TEXT', { mode: 'demo', externalAllowed: false }), provider).toBe(true);
      expect(providerPermitted(provider, 'TEXT', { mode: 'production', externalAllowed: false }), provider).toBe(provider === 'HOSTED');
      expect(providerPermitted(provider, 'TEXT', { mode: 'production', externalAllowed: true }), provider).toBe(true);
    }
  });

  it('never transcribe speech in production, unless hosted', () => {
    for (const provider of AI_PROVIDERS) {
      expect(providerPermitted(provider, 'TRANSCRIPTION', { mode: 'production', externalAllowed: true }), provider).toBe(provider === 'HOSTED');
    }
  });

  it('know a model by an identifier that is no key', () => {
    for (const ok of ['deepseek-flash', 'gpt-6-luna', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'gemini-3.5-flash-lite', 'Qwen/Qwen4-235B-Instruct', 'mistral:latest']) {
      expect(isModelIdentifier(ok), ok).toBe(true);
    }
    const run = 'a1B2'.repeat(10);
    for (const bad of ['', ' ', 'a b', 'x'.repeat(101), '../v1/files', 'a//b', 'm?key=1', 'm#x', 'نموذج', `sk-${run}`, `AIza${run}`, `sk-ant-${run}`, run]) {
      expect(isModelIdentifier(bad), bad.slice(0, 6)).toBe(false);
    }
  });

  it('a key written where a name is expected is recognised', () => {
    const run = 'a1B2'.repeat(10);
    for (const secret of [`sk-${run}`, `المفتاح ${run}`, `AIza${run}`, 'sk-short']) expect(looksLikeSecret(secret), secret.slice(0, 6)).toBe(true);
    for (const plain of ['المفتاح الأول', 'مفتاح التجربة 2', 'DeepSeek 1']) expect(looksLikeSecret(plain), plain).toBe(false);
  });
});

describe('the settings of the layer are the system administrator\'s alone', () => {
  const codes = Object.keys(ACTIONS).filter((c) => c.startsWith('admin.ai.'));

  it('each act is in the table', () => {
    expect(codes.sort()).toEqual(
      [
        'admin.ai.view',
        'admin.ai.key.add',
        'admin.ai.key.replace',
        'admin.ai.key.settings',
        'admin.ai.key.delete',
        'admin.ai.key.test',
        'admin.ai.assignment.set',
        'admin.ai.trial.run',
        'admin.ai.function.activate',
        'admin.ai.function.deactivate',
        'admin.ai.user-cap.set',
        // lot 8ب
        'admin.ai.measurement.run',
        'admin.ai.measurement.assess',
      ].sort(),
    );
  });

  it('no other role holds one; every act but the page asks its confirmation', () => {
    for (const code of codes) {
      for (const role of ROLE_CODES) expect(authorize(user(7, role), code, undefined, CONTEXT).allowed, `${code} ${role}`).toBe(role === 'SYSTEM_ADMIN');
      expect(authorize({ kind: 'anonymous' }, code, undefined, CONTEXT).allowed).toBe(false);
      expect(ACTIONS[code]?.confirm, code).toBe(code !== 'admin.ai.view');
    }
  });
});

describe('what the event log may hold of the settings', () => {
  it('never a key, a name nor a model identifier', () => {
    const keyId = id(1);
    expect(() => validateEventDetails('ai.key.added', { keyId, provider: 'DEEPSEEK', dailyCap: 200 })).not.toThrow();
    for (const extra of [{ label: 'x' }, { last4: 'abcd' }, { key: 'x' }, { model: 'x' }]) {
      expect(() => validateEventDetails('ai.key.added', { keyId, provider: 'DEEPSEEK', dailyCap: 200, ...extra })).toThrow();
    }
    expect(() => validateEventDetails('ai.assignment.changed', { functionCode: 'SUMMARY', count: 1, chainHash: 'a'.repeat(64) })).not.toThrow();
    expect(() => validateEventDetails('ai.assignment.changed', { functionCode: 'SUMMARY', count: 1, chainHash: 'deepseek-flash' })).toThrow();
  });
});

describe('a quote', () => {
  it('is looked for in time, whatever the paragraph (lot 8ب)', () => {
    const started = performance.now();
    expect(quotedIn('1,'.repeat(200_000), '1')).toBe(false);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe('the check of a trial\'s output', () => {
  const paragraphs = ['المدعية شركة ألف للتوريدات.', 'تطلب الحكم على شركة باء بأداء 486.000 درهم.'];
  const good = {
    parties: [{ name: 'شركة ألف للتوريدات', paragraph: 1 }],
    amount: { text: '486.000 درهم', paragraph: 2 },
    summary: [{ text: 'تطلب المدعية أداء مبلغ الدين.', paragraph: 2 }],
  };
  const check = (value: unknown) => checkTrialOutput(typeof value === 'string' ? value : JSON.stringify(value), paragraphs);

  it('accepts a template filled from the paragraphs it names', () => {
    expect(check(good)).toEqual(good);
    expect(check({ ...good, amount: null })).toEqual({ ...good, amount: null });
  });

  it('refuses what is no JSON, another shape, or more than the template', () => {
    for (const bad of ['', 'نص حر', '[]', 'null', '{"parties":[]}', `${JSON.stringify(good)} تم`]) expect(check(bad), bad.slice(0, 10)).toBeNull();
    expect(check({ ...good, action: 'delete' })).toBeNull();
    expect(check({ ...good, summary: [] })).toBeNull();
    expect(check({ ...good, summary: [{ text: 'x'.repeat(2001), paragraph: 1 }] })).toBeNull();
  });

  it('refuses a paragraph that does not exist, and a name or an amount not written in its paragraph', () => {
    for (const paragraph of [0, 3, -1, 1.5]) expect(check({ ...good, summary: [{ text: 'نص', paragraph }] }), String(paragraph)).toBeNull();
    expect(check({ ...good, parties: [{ name: 'شركة جيم', paragraph: 1 }] })).toBeNull();
    expect(check({ ...good, amount: { text: '500.000 درهم', paragraph: 2 } })).toBeNull();
  });

  it('refuses a part of a name or of an amount (review R8A-7), but reads a name behind its one-letter particle', () => {
    for (const text of ['86.000 درهم', '000 درهم', '0', '486']) expect(check({ ...good, amount: { text, paragraph: 2 } }), text).toBeNull();
    for (const name of ['ا', 'شركة أل', 'ركة ألف']) expect(check({ ...good, parties: [{ name, paragraph: 1 }] }), name).toBeNull();
    const joined = { ...good, parties: [{ name: 'شركة جيم', paragraph: 1 }] };
    expect(checkTrialOutput(JSON.stringify(joined), ['تعاقدت مع شركة باء وشركة جيم.', paragraphs[1]!])).toEqual(joined);
  });
});
