// Every order a judge signs in a file is printed from its record (cases/order-print.ts): an act without its text there
// would be served with no document in the bailiff's hand (review of lot 4د, R4D-2). The acts are read from the sources; what an act is
// compared with in a condition is not one.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../../src/i18n/messages/ar/case.json';

const SERVER = join(import.meta.dirname, '..', '..', 'src', 'server');
const files = readdirSync(SERVER, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
const source = (file: string) => readFileSync(join(SERVER, file), 'utf8');

describe('the orders signed in a file', () => {
  const printed = source('cases/order-print.ts');
  const acts = new Set(
    files
      .map(source)
      .filter((text) => text.includes('fileSignedOrder(') || text.includes('fileRecord('))
      .flatMap((text) => [...text.matchAll(/\bact: ([^,\n]+),/g)].flatMap((m) => [...(m[1] ?? '').replace(/===\s*'[^']*'/g, '').matchAll(/'([A-Z][A-Z_]+)'/g)].map((n) => n[1] ?? ''))),
  );

  it('are found in the sources', () => {
    expect(acts.size).toBeGreaterThanOrEqual(10);
  });

  it('each have their text in the printed copy, and their title', () => {
    for (const act of acts) {
      expect(printed, act).toContain(`'${act}'`);
      expect(Object.keys(messages), act).toContain(`documents.title.order-copy.${act}`);
    }
  });
});
