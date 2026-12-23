// Phase 8, lot 8أ, written before the code: the place of the AI layer in the architecture (docs/phases/phase-8.md, «المذكرة
// الأمنية» and «الشطر 8أ»; the prompt: «طبقة الذكاء الاصطناعي لا تكتب في الملف»).
//   - Its adapters are reached from the layer alone, and the way out of the platform from its adapters alone.
//   - It writes in its own tables, never in a file's; only its settings write to the event log.
//   - No instruction is written in the code, and a version of the instructions, once shipped, is never changed.
//   - The test adapter is in no build, and nothing in the application calls what is there for the tests.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SRC_ROOT, WEB_ROOT } from '../helpers/env';
import { AI_TEST_ADAPTER_MARKER } from '../helpers/ai-test-adapter';
import { findAll, resolveImport, sourceFiles, specifiers, where } from '../helpers/source';

const all = sourceFiles();
const relOf = (path: string) => relative(SRC_ROOT, path).split(sep).join('/');
const importers = (into: (rel: string) => boolean, from: (rel: string) => boolean) =>
  all
    .filter((f) => !from(f.rel))
    .flatMap((f) => specifiers(f).filter((s) => { const t = resolveImport(f, s.value); return t !== null && into(relOf(t)); }).map((s) => `${where(f, s.index)}: ${s.value}`));

const layer = all.filter((f) => f.rel.startsWith('server/ai/'));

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
    const OWN = new Set(['aiProviderKey', 'aiAssignment', 'aiActivation', 'aiUsage', 'aiLayerSetting']);
    const hits = layer.flatMap((f) =>
      [...f.code.matchAll(/\.\s*(\w+)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(/g)]
        .filter((m) => !OWN.has(m[1] ?? ''))
        .map((m) => `${where(f, m.index)}: ${m[1] ?? ''}`),
    );
    expect(hits).toEqual([]);
    expect(layer.flatMap((f) => findAll(f, 'bare', /\$(?:executeRaw|queryRaw)\b/g))).toEqual([]);
    expect(layer.filter((f) => f.rel !== 'server/ai/settings.ts').flatMap((f) => findAll(f, 'bare', /\b(?:appendEvent|eventTransaction|appendStandaloneEvent)\b/g))).toEqual([]);
  });

  it('imports no service that writes in a file', () => {
    const hits = layer.flatMap((f) =>
      specifiers(f)
        .map((s) => resolveImport(f, s.value))
        .filter((t): t is string => t !== null)
        .map(relOf)
        .filter((rel) => /^server\/(?:cases|briefs|filings|orders|expert|documents|notifications|envelopes|notes|hearings)\//.test(rel))
        .map((rel) => `${f.rel} imports ${rel}`),
    );
    expect(hits).toEqual([]);
  });

  it('nothing in the application calls what is there for the tests', () => {
    const hits = all.flatMap((f) => findAll(f, 'bare', /(?<!function\s)\b\w+ForTests\s*\(/g));
    expect(hits).toEqual([]);
  });

  it('the build check looks for the test adapter, and the source holds none', () => {
    expect(readFileSync(join(WEB_ROOT, 'scripts', 'check-build.mjs'), 'utf8')).toContain(AI_TEST_ADAPTER_MARKER);
    expect(all.filter((f) => f.text.includes(AI_TEST_ADAPTER_MARKER)).map((f) => f.rel)).toEqual([]);
  });

  it('every version of the instructions is locked by its hash', () => {
    const dir = join(SRC_ROOT, 'server', 'ai', 'instructions');
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir).filter((f) => f !== 'versions.json').sort();
    expect(files.length).toBeGreaterThan(0);
    const locked = JSON.parse(readFileSync(join(dir, 'versions.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(locked).sort()).toEqual(files);
    for (const file of files) {
      const text = readFileSync(join(dir, file));
      expect(createHash('sha256').update(text).digest('hex'), `${file}: a change of instructions is a new version`).toBe(locked[file]);
      const { id, version } = JSON.parse(text.toString('utf8')) as { id: string; version: number };
      expect(file).toBe(`${id}.v${String(version)}.json`);
    }
  });
});
