// Phase 8, lot 8أ, written before the code: the place of the AI layer in the architecture (docs/phases/phase-8.md, «المذكرة
// الأمنية» and «الشطر 8أ»; the prompt: «طبقة الذكاء الاصطناعي لا تكتب في الملف»).
//   - Its adapters are reached from the layer alone, and the way out of the platform from its adapters alone.
//   - It writes in its own tables, never in a file's; only its settings, its measurements and the end of a proposal write to the
//     event log. Of a file it reads the documents and the briefs filed, by one module; no other module reads the proposals (lot 8ب).
//   - No instruction is written in the code, and a version of the instructions, once shipped, is never changed.
//   - The test adapter is in no build, and nothing in the application calls what is there for the tests.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, SRC_ROOT, WEB_ROOT } from '../helpers/env';
import { AI_TEST_ADAPTER_MARKER } from '../helpers/ai-test-adapter';
import { findAll, resolveImport, sourceFiles, specifiers, where } from '../helpers/source';

const all = sourceFiles();
const relOf = (path: string) => relative(SRC_ROOT, path).split(sep).join('/');
const importers = (into: (rel: string) => boolean, from: (rel: string) => boolean) =>
  all
    .filter((f) => !from(f.rel))
    .flatMap((f) => specifiers(f).filter((s) => { const t = resolveImport(f, s.value); return t !== null && into(relOf(t)); }).map((s) => `${where(f, s.index)}: ${s.value}`));

const layer = all.filter((f) => f.rel.startsWith('server/ai/'));

/** What the layer may read outside its own tables, by module; a lot that needs more says so here. */
const MAY_READ: Readonly<Record<string, readonly string[]>> = {
  'server/ai/sources.ts': ['document', 'documentParagraph', 'brief', 'caseParty'],
  'server/ai/settings.ts': ['court', 'secretSetting'],
  'server/ai/view.ts': ['court'],
};
const MODELS = [...readFileSync(join(WEB_ROOT, 'prisma', 'schema.prisma'), 'utf8').matchAll(/^model (\w+) \{/gm)].map((m) => `${(m[1] ?? '').charAt(0).toLowerCase()}${(m[1] ?? '').slice(1)}`);
/** What is never read by the layer, by its table or by a relation of a table it reads: the judge's notes and orders, and every draft. */
const NEVER = /\b(?:judgeNotes?|caseNotes?|writtenOrders?|signatureCircles?|\w*[dD]rafts?)\b/g;

function foreignReads(rel: string, code: string): string[] {
  const reads = [...code.matchAll(/\.\s*(\w+)\s*\.\s*(?:find\w+|count|aggregate|groupBy)\s*\(/g)].map((m) => m[1] ?? '');
  const foreign = reads.filter((model) => MODELS.includes(model) && !model.startsWith('ai') && !(MAY_READ[rel] ?? []).includes(model));
  return [...foreign, ...[...code.matchAll(NEVER)].map((m) => m[0])];
}
const proposalReads = (code: string): string[] => [...code.matchAll(/\b[aA]iProposals?\b/g)].map((m) => m[0]);

describe('the AI layer in the architecture', () => {
  it('exists', () => {
    expect(layer.length).toBeGreaterThan(5);
    expect(all.some((f) => f.rel.startsWith('server/outbound/'))).toBe(true);
  });

  it('its adapters are imported from the layer alone, save the registry of the components', () => {
    expect(importers((rel) => rel.startsWith('server/ai/adapters/'), (rel) => rel.startsWith('server/ai/') || rel === 'server/components/registry.ts')).toEqual([]);
  });

  it('the way out of the platform is imported from its adapters alone', () => {
    expect(importers((rel) => rel.startsWith('server/outbound/'), (rel) => rel.startsWith('server/ai/adapters/') || rel.startsWith('server/outbound/'))).toEqual([]);
  });

  it('writes in its own tables alone', () => {
    const OWN = new Set(['aiProviderKey', 'aiAssignment', 'aiActivation', 'aiUsage', 'aiLayerSetting', 'aiProposal', 'aiMeasurement', 'aiMeasurementItem']);
    const hits = layer.flatMap((f) =>
      [...f.code.matchAll(/\.\s*(\w+)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(/g)]
        .filter((m) => !OWN.has(m[1] ?? ''))
        .map((m) => `${where(f, m.index)}: ${m[1] ?? ''}`),
    );
    expect(hits).toEqual([]);
    expect(layer.flatMap((f) => findAll(f, 'bare', /\$(?:executeRaw|queryRaw)\b/g))).toEqual([]);
    expect(layer.filter((f) => !['server/ai/settings.ts', 'server/ai/measurement.ts', 'server/ai/proposals.ts'].includes(f.rel)).flatMap((f) => findAll(f, 'bare', /\b(?:appendEvent|eventTransaction|appendStandaloneEvent)\b/g))).toEqual([]);
  });

  it('takes no text to send: the gate loads it, and one module reads a file, from its documents and its briefs alone (F8-01)', () => {
    expect(layer.flatMap((f) => foreignReads(f.rel, f.code).map((read) => `${f.rel} reads ${read}`))).toEqual([]);
    expect(layer.find((f) => f.rel === 'server/ai/sources.ts')).toBeDefined();
    const gate = layer.find((f) => f.rel === 'server/ai/gate.ts');
    const request = /export interface AiRequest<T> \{([\s\S]*?)\n\}/.exec(gate?.code ?? '')?.[1] ?? '';
    expect(request).toMatch(/\bcaseFileId: string;/);
    expect(request).toMatch(/\bsources: readonly AiSourceRef\[\];/);
    expect(request, 'no field of a request holds a text, a resource or a template of its own (review R8B-3)').not.toMatch(/\b(?:text|input|paragraphs|passages|file|schema)\??:/);
  });

  it('the proposals are read by the layer alone, never by the file, its archive nor its timeline (س300)', () => {
    // The grants of the runtime role name the table; they read nothing of it.
    expect(all.filter((f) => !f.rel.startsWith('server/ai/') && f.rel !== 'cli/db-roles.ts').flatMap((f) => proposalReads(f.code).map((read) => `${f.rel}: ${read}`))).toEqual([]);
  });

  it('these two checks see a read under another name or by a relation (review R8B-3)', () => {
    expect(foreignReads('server/ai/sources.ts', `const store = getDb(); await store.judgeNote.findMany({});`)).not.toEqual([]);
    expect(foreignReads('server/ai/sources.ts', `db.document.findMany({ select: { caseFile: { select: { judgeNotes: true } } } })`)).not.toEqual([]);
    expect(foreignReads('server/ai/sources.ts', `db.brief.findMany({ select: { draft: { select: { paragraphs: true } } } })`)).not.toEqual([]);
    expect(foreignReads('server/ai/proposals.ts', `store.brief.findMany({})`)).not.toEqual([]);
    expect(foreignReads('server/ai/sources.ts', `db.brief.findMany({ select: { paragraphs: true } })`)).toEqual([]);
    expect(proposalReads(`db.caseFile.findMany({ select: { aiProposals: true } })`)).not.toEqual([]);
    expect(proposalReads(`db.aiProposal.count({})`)).not.toEqual([]);
  });

  it('imports from the server only what it is listed to need (review R8A-3)', () => {
    const MAY = new Set(['server/auth/sessions.ts', 'server/auth/tokens.ts', 'server/cases/resources.ts', 'server/clock.ts', 'server/config/env.ts', 'server/db.ts', 'server/events/append.ts', 'server/http/responses.ts', 'server/keys.ts', 'server/log.ts', 'server/secrets/store.ts', 'server/security/rate-limit.ts', 'server/security/refusals.ts']);
    const hits = layer.flatMap((f) =>
      specifiers(f)
        .map((s) => resolveImport(f, s.value))
        .filter((t): t is string => t !== null)
        .map(relOf)
        .filter((rel) => rel.startsWith('server/') && !rel.startsWith('server/ai/') && !MAY.has(rel) && !(rel === 'server/outbound/client.ts' && f.rel.startsWith('server/ai/adapters/')))
        .map((rel) => `${f.rel} imports ${rel}`),
    );
    expect(hits).toEqual([]);
  });

  it('a request passes by the gate, by the settings or by a measurement alone; these two read no file (review R8A-3; lot 8ب)', () => {
    const only = (name: RegExp, files: readonly string[]) => all.filter((f) => !files.includes(f.rel)).flatMap((f) => findAll(f, 'bare', name));
    expect(only(/\b(?:sendThroughChain|takeUserRequest)\b/g, ['server/ai/chain.ts', 'server/ai/gate.ts', 'server/ai/settings.ts', 'server/ai/measurement.ts'])).toEqual([]);
    const withoutFile = layer.filter((f) => ['server/ai/settings.ts', 'server/ai/measurement.ts'].includes(f.rel));
    expect(withoutFile.flatMap((f) => findAll(f, 'bare', /\b(?:readSources|describeSources|summarySources|runAiFunction|askSummary|caseResource|documentResourcesOf)\b/g))).toEqual([]);
    expect(only(/\baiAdapter\b/g, ['server/ai/adapters/index.ts', 'server/ai/chain.ts', 'server/ai/settings.ts'])).toEqual([]);
    expect(only(/\.\s*(?:generateText|checkConnection)\b/g, ['server/ai/adapters/contract.ts', 'server/ai/chain.ts', 'server/ai/settings.ts'])).toEqual([]);
  });

  it('nothing of the application imports what is there for the tests (review R8A-11)', () => {
    const tests = join(WEB_ROOT, 'tests');
    const hits = all.flatMap((f) => specifiers(f).filter((s) => (resolveImport(f, s.value) ?? '').startsWith(tests) || /(?:^|\/)tests\//.test(s.value)).map((s) => `${where(f, s.index)}: ${s.value}`));
    expect(hits).toEqual([]);
    expect(readFileSync(join(REPO_ROOT, 'apps', 'web', 'scripts', 'bundle.mjs'), 'utf8')).toContain(AI_TEST_ADAPTER_MARKER);
  });

  it('nothing in the application calls what is there for the tests', () => {
    const hits = all.flatMap((f) => findAll(f, 'bare', /(?<!function\s)\b\w+ForTests\s*\(/g));
    expect(hits).toEqual([]);
  });

  it('the build check looks for the test adapter, and the source holds none', () => {
    expect(readFileSync(join(WEB_ROOT, 'scripts', 'check-build.mjs'), 'utf8')).toContain(AI_TEST_ADAPTER_MARKER);
    expect(all.filter((f) => f.text.includes(AI_TEST_ADAPTER_MARKER)).map((f) => f.rel)).toEqual([]);
  });

  it.each(['instructions', 'measurement-sets'])('every version of the %s is locked by its hash', (folder) => {
    const dir = join(SRC_ROOT, 'server', 'ai', folder);
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir).filter((f) => f !== 'versions.json').sort();
    expect(files.length).toBeGreaterThan(0);
    const locked = JSON.parse(readFileSync(join(dir, 'versions.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(locked).sort()).toEqual(files);
    for (const file of files) {
      const text = readFileSync(join(dir, file));
      expect(createHash('sha256').update(text).digest('hex'), `${file}: a change is a new version`).toBe(locked[file]);
      const { id, version } = JSON.parse(text.toString('utf8')) as { id: string; version: number };
      expect(file).toBe(`${id}.v${String(version)}.json`);
    }
  });
});
