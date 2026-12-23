// Bundles the worker and the command-line tools into dist-server/*.mjs, and
// writes the build marker dist-server/build-info.json ({ "demoBuild": … },
// from DEMO_BUILD, like next.config.ts), which every process reads at boot
// (src/server/boot/build-info.ts, review A-15).
// ESM output (the generated Prisma client uses import.meta.url), installed
// packages kept external (pg uses dynamic require; @node-rs/argon2 is a native
// addon), the workspace core bundled, and "server-only" replaced by a shim because these entry points run in plain
// Node, not inside Next.js.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// Every installed package stays external, except the workspace core package,
// which is TypeScript source and must be bundled.
const manifests = ['../package.json', '../../../package.json'].map((p) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8')),
);
const external = [
  ...new Set(
    manifests.flatMap((m) => [...Object.keys(m.dependencies ?? {}), ...Object.keys(m.devDependencies ?? {})]),
  ),
]
  .filter((name) => name !== '@mahkama/core')
  .flatMap((name) => [name, `${name}/*`]);

const entryPoints = {
  worker: 'src/worker/main.ts',
  seed: 'src/cli/seed.ts',
  'verify-events': 'src/cli/verify-events.ts',
  'boot-check': 'src/cli/boot-check.ts',
  'db-roles': 'src/cli/db-roles.ts',
  release: 'src/cli/release.ts',
  'load-rules': 'src/cli/load-rules.ts',
  'load-courts': 'src/cli/load-courts.ts',
  'release-repairs': 'src/cli/release-repairs.ts',
};

await build({
  absWorkingDir: root,
  entryPoints,
  outdir: 'dist-server',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external,
  alias: {
    'server-only': './src/server/shims/server-only.ts',
    '@': './src',
  },
  sourcemap: true,
  logLevel: 'warning',
  legalComments: 'none',
});

// The document templates are files edited without programming; every process
// that generates documents (web, worker, seed) reads them from dist-server/templates.
cpSync(fileURLToPath(new URL('../src/server/documents/templates', import.meta.url)), fileURLToPath(new URL('../dist-server/templates', import.meta.url)), {
  recursive: true,
});

const outdir = fileURLToPath(new URL('../dist-server/', import.meta.url));
mkdirSync(outdir, { recursive: true });
writeFileSync(`${outdir}build-info.json`, `${JSON.stringify({ demoBuild: process.env.DEMO_BUILD === 'true' })}\n`);

// No process holds the test adapter of the AI layer either (review R8A-11; scripts/check-build.mjs searches the web build).
const AI_TEST_ADAPTER_MARKER = 'mahkama-ai-test-adapter-marker';
const withTestAdapter = readdirSync(outdir).filter((file) => file.endsWith('.mjs') && readFileSync(`${outdir}${file}`).includes(AI_TEST_ADAPTER_MARKER));
if (withTestAdapter.length > 0) {
  console.error(`bundle: the AI test adapter is present in ${withTestAdapter.join(', ')}`);
  process.exit(1);
}
