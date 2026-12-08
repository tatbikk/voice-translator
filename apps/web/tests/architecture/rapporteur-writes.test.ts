// Phase 3, lot 3 (decision 113; plan of lot 3, tests of 3c): the rapporteur of a
// file and its panel are written by the three acts of station 3 alone — «تعيين»,
// «تغيير» and «تغيير القاضي المقرر» — through one module of the server
// (server/assignment/assign.ts), which also writes the assignment log. Nothing
// else in the server or the worker writes them; the demo seeder in src/cli
// writes the demo history apart. Writes whose fields cannot be read from the
// source are refused elsewhere (act-effects.test.ts).
import { describe, expect, it } from 'vitest';
import { sourceFiles, where, type SourceFile } from '../helpers/source';

const ASSIGNER = 'server/assignment/assign.ts';
const writers = sourceFiles((rel) => rel.startsWith('server/') || rel.startsWith('worker/'));

/** The text between the parenthesis or brace at `open` and its match, in the string-free view. */
function balanced(text: string, open: number): string {
  const pair: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const stack: string[] = [];
  for (let i = open; i < text.length; i += 1) {
    const c = text[i]!;
    if (c in pair) stack.push(pair[c]!);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

/** The writes of a file's rapporteur or panel: a caseFile write whose data names either field. */
function rapporteurWrites(file: SourceFile): string[] {
  const out: string[] = [];
  const pattern = /\bcaseFile\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/g;
  for (const match of file.bare.matchAll(pattern)) {
    const args = balanced(file.bare, match.index + match[0].length - 1);
    for (const data of args.matchAll(/\b(?:data|create|update)\s*:\s*\{/g)) {
      const body = balanced(args, data.index + data[0].length - 1);
      if (/\b(?:rapporteurUserId|panelId|rapporteur|panel)\s*[:,}]/.test(body)) out.push(where(file, match.index));
    }
  }
  // Raw SQL naming either column in an UPDATE or an INSERT of CaseFile.
  for (const match of file.text.matchAll(/(?:UPDATE|INSERT\s+INTO)\s+"?CaseFile"?[^;`]*?"(?:rapporteurUserId|panelId)"/gi)) out.push(where(file, match.index));
  return out;
}

describe('who writes the rapporteur of a file (decision 113)', () => {
  it('the assignment module alone, in the server and the worker', () => {
    const offenders = writers.filter((f) => f.rel !== ASSIGNER).flatMap(rapporteurWrites);
    expect(offenders).toEqual([]);
  });

  it('the assignment module does write them (the detector sees its writes)', () => {
    const assigner = writers.find((f) => f.rel === ASSIGNER);
    expect(assigner, `${ASSIGNER} exists`).toBeDefined();
    if (assigner) expect(rapporteurWrites(assigner).length).toBeGreaterThan(0);
  });
});
