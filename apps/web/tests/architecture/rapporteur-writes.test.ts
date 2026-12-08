// Phase 3, lot 3 (decision 113; plan of lot 3, tests of 3c): the rapporteur of a
// file and its panel are written by the three acts of station 3 alone — «تعيين»,
// «تغيير» and «تغيير القاضي المقرر» — through one module of the server
// (server/assignment/assign.ts), which also writes the assignment log. Nothing
// else in src writes them: not the server, the worker, the pages or the demo
// tools. The demo seeder in src/cli writes the demo history apart. Writes whose
// fields cannot be read from the source are refused elsewhere (act-effects.test.ts).
//
// The forms found: a caseFile write whose data (an object or an array of them)
// names either field or its relation, as a property or a shorthand; a nested
// write through the reverse relations (Panel.caseFiles, User.rapporteurOf); raw
// SQL that updates or inserts CaseFile naming either column, schema-qualified or
// not, its quotes escaped or not.
import { describe, expect, it } from 'vitest';
import { sourceFiles, where, type SourceFile } from '../helpers/source';

const ASSIGNER = 'server/assignment/assign.ts';
/** Every source file but the demo seeder (src/cli) and the generated client. */
const writers = sourceFiles((rel) => !rel.startsWith('cli/'));

/** The text between the parenthesis, brace or bracket at `open` and its match. */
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

const FIELDS = /(?:\b(?:rapporteurUserId|panelId|rapporteur|panel)\s*:|[{,]\s*(?:rapporteurUserId|panelId|rapporteur|panel)\s*(?=[,}]))/;
const WRITE = 'create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert';
const NESTED = /\b(?:caseFiles|rapporteurOf)\s*:\s*\{\s*(?:connect|connectOrCreate|set|disconnect|create|createMany|update|updateMany|upsert)\b/g;
const RAW = /(?:UPDATE|INSERT\s+INTO)\s+(?:\\?"?\w+\\?"?\s*\.\s*)?\\?"?CaseFile\\?"?[^;`]*?\\?"(?:rapporteurUserId|panelId)\\?"/gi;

/** The writes of a file's rapporteur or panel in a source file. */
function rapporteurWrites(file: SourceFile): string[] {
  const out: string[] = [];
  for (const match of file.bare.matchAll(new RegExp(`\\bcaseFile\\s*\\.\\s*(?:${WRITE})\\s*\\(`, 'g'))) {
    const args = balanced(file.bare, match.index + match[0].length - 1);
    for (const data of args.matchAll(/\b(?:data|create|update)\s*:\s*[{[]/g)) {
      const body = balanced(args, data.index + data[0].length - 1);
      if (FIELDS.test(body)) out.push(where(file, match.index));
    }
  }
  for (const match of file.bare.matchAll(NESTED)) out.push(where(file, match.index));
  for (const match of file.text.matchAll(RAW)) out.push(where(file, match.index));
  return out;
}

/** A source file made of the given code, for the detector's own tests. */
function sample(code: string): SourceFile {
  return { path: '/sample.ts', rel: 'server/sample.ts', text: code, code, bare: code };
}

describe('who writes the rapporteur of a file (decision 113)', () => {
  it('the assignment module alone, anywhere in src but the demo seeder', () => {
    const offenders = writers.filter((f) => f.rel !== ASSIGNER).flatMap(rapporteurWrites);
    expect(offenders).toEqual([]);
  });

  it('the assignment module does write them (the detector sees its writes)', () => {
    const assigner = writers.find((f) => f.rel === ASSIGNER);
    expect(assigner, `${ASSIGNER} exists`).toBeDefined();
    if (assigner) expect(rapporteurWrites(assigner).length).toBeGreaterThan(0);
  });

  it('detects every form of the write (the detector itself)', () => {
    const forms = [
      'tx.caseFile.update({ where: { id }, data: { rapporteurUserId: judge } })',
      'tx.caseFile.update({ where: { id }, data: { panelId, status } })',
      'tx.caseFile.updateMany({ where: {}, data: { rapporteur: { connect: { id } } } })',
      'tx.caseFile.createMany({ data: [{ id, rapporteurUserId }] })',
      'tx.caseFile.upsert({ where: { id }, create: { id }, update: { panel: { disconnect: true } } })',
      'tx.panel.update({ where: { id }, data: { caseFiles: { connect: { id: fileId } } } })',
      'tx.user.update({ where: { id }, data: { rapporteurOf: { set: [] } } })',
      'tx.$executeRaw`UPDATE "CaseFile" SET "rapporteurUserId" = ${judge} WHERE id = ${id}`',
      'tx.$executeRawUnsafe("UPDATE public.\\"CaseFile\\" SET \\"panelId\\" = $1")',
      "tx.$executeRawUnsafe('insert into \"CaseFile\" (id, \"panelId\") values ($1, $2)')",
    ];
    for (const form of forms) expect(rapporteurWrites(sample(form)), form).not.toEqual([]);
  });

  it('does not take a read for a write (the detector itself)', () => {
    const reads = [
      'tx.caseFile.findMany({ where: { rapporteurUserId: userId }, select: { panelId: true } })',
      'tx.caseFile.update({ where: { id, rapporteurUserId: null }, data: { subject } })',
      'tx.$queryRaw`SELECT "rapporteurUserId", "panelId" FROM "CaseFile" WHERE id = ${id}`',
    ];
    for (const read of reads) expect(rapporteurWrites(sample(read)), read).toEqual([]);
  });
});
