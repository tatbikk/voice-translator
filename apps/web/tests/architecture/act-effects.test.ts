// Independent review IR-10 (decision 73), structural part: what the core's
// declarative table says an act does is applied in one place, the applier
// (src/server/cases/effects.ts). Checked on the source tree:
//   - the executors of the procedural acts are registered only through the
//     applier's registry (actExecutors), in one module, and an executor is
//     run only by the applier, which applies the declaration after it;
//   - nothing else in src/server writes what a declaration declares: the
//     status of a file, its stored facts, the moment of its stamp, or a time
//     limit (the demo seeder in src/cli writes the demo history apart);
//   - review of the fix: nor writes a file with fields built elsewhere, which
//     the detector could not read (arguments or a data object that is not
//     written out where it is called, or that spreads such a value).
//   - V-08, before the first transition of Phase 3: the worker (src/worker) is
//     read as src/server is; inside the applier's own module only the body of
//     applyDeclaredEffects may write; and the other forms of a write are found:
//     updateManyAndReturn and the create forms, nested writes through another
//     model, a conditional spread of a value built elsewhere, computed keys, an
//     alias or bracket access to the delegate, raw SQL in any case, quoted or
//     not, schema-qualified, and a file created in another status than
//     «مقيد» or with facts. The facts of a party (CaseParty.facts), which
//     Phase 3 declares, are the applier's too.
import { describe, expect, it } from 'vitest';
import { findAll, sourceFiles, where, type SourceFile } from '../helpers/source';

const APPLIER = 'server/cases/effects.ts';
const server = sourceFiles((rel) => rel.startsWith('server/'));
const all = sourceFiles();
/** What may write the procedure's state: the server and the worker (V-08). */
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

/** What a `caseFile.update(...)` or `caseFile.updateMany(...)` call writes: its `data` object. */
function caseFileWrites(file: SourceFile): { at: string; data: string }[] {
  const out: { at: string; data: string }[] = [];
  for (const match of file.bare.matchAll(/\bcaseFile\s*\.\s*(?:update|updateMany|upsert)\s*\(/g)) {
    const args = balanced(file.bare, match.index + match[0].length - 1);
    const data = /\bdata\s*:\s*\{/.exec(args);
    if (data) out.push({ at: where(file, match.index), data: balanced(args, data.index + data[0].length - 1) });
  }
  return out;
}

/**
 * The `caseFile.update(...)` calls whose writes cannot be read from the source
 * (review of the IR-10 fix): arguments that are not an object literal, a `data`
 * that is not one (`data`, `data: next`), or a `data` literal that spreads a
 * value built elsewhere (`...fields`). Only the applier may write so.
 */
function opaqueCaseFileWrites(file: SourceFile): string[] {
  const out: string[] = [];
  for (const match of file.bare.matchAll(/\bcaseFile\s*\.\s*(?:update|updateMany|upsert)\s*\(/g)) {
    const at = where(file, match.index);
    const args = balanced(file.bare, match.index + match[0].length - 1).slice(1, -1).trim();
    if (!args.startsWith('{')) {
      out.push(`${at}: arguments built elsewhere`);
      continue;
    }
    const inline = /\bdata\s*:\s*\{/.exec(args);
    if (!inline) {
      out.push(`${at}: data built elsewhere`);
      continue;
    }
    const data = balanced(args, inline.index + inline[0].length - 1);
    if (/\.\.\.\s*[A-Za-z_$][\w$.]*\s*[,}(]/.test(data)) out.push(`${at}: data spreads a value built elsewhere`);
  }
  return out;
}

/**
 * The guarded fields a `data` object writes: as a property (`status: next`) or as a
 * shorthand property (`{ status, facts }`, review of the fix), never a value that
 * merely bears the name (`{ x: status }`).
 */
function guardedFields(data: string): string[] {
  const found = new Set<string>();
  for (const m of data.matchAll(/\b(status|facts|registrationStampedAt)\s*:/g)) found.add(m[1]!);
  for (const m of data.matchAll(/[{,]\s*(status|facts|registrationStampedAt)\s*(?=[,}])/g)) found.add(m[1]!);
  return [...found];
}

/** A view of the file with [start, end) blanked, newlines kept (so that lines still match). */
function blank(text: string, start: number, end: number): string {
  return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end);
}

/**
 * The file as the detectors read it (V-08): the applier's module with the body of
 * applyDeclaredEffects blanked, so that only that function may write there; every
 * other file as it is.
 */
function outsideApplier(file: SourceFile): SourceFile {
  if (file.rel !== APPLIER) return file;
  const start = file.bare.indexOf('export async function applyDeclaredEffects');
  if (start === -1) throw new Error('applyDeclaredEffects not found in the applier');
  const open = file.bare.indexOf('{', file.bare.indexOf(')', start));
  const end = open + balanced(file.bare, open).length;
  return { ...file, text: blank(file.text, open, end), code: blank(file.code, open, end), bare: blank(file.bare, open, end) };
}

const DELEGATES = ['caseFile', 'timeLimit', 'caseParty'] as const;

/** The write calls of a guarded delegate, with their `data` object when written out. */
function delegateWrites(
  file: SourceFile,
  delegate: (typeof DELEGATES)[number],
): { at: string; method: string; data: string | null; dataWithStrings: string | null }[] {
  const out: { at: string; method: string; data: string | null; dataWithStrings: string | null }[] = [];
  const pattern = new RegExp(`\\b${delegate}\\s*\\.\\s*(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\\s*\\(`, 'g');
  for (const match of file.bare.matchAll(pattern)) {
    const open = match.index + match[0].length - 1;
    const args = balanced(file.bare, open);
    const inline = /\b(?:data|create|update)\s*:\s*\{/.exec(args);
    if (!inline) {
      out.push({ at: where(file, match.index), method: match[1]!, data: null, dataWithStrings: null });
      continue;
    }
    const data = balanced(args, inline.index + inline[0].length - 1);
    // The same span in the view that keeps strings (the views blank in place, so offsets match).
    const from = open + inline.index + inline[0].length - 1;
    out.push({ at: where(file, match.index), method: match[1]!, data, dataWithStrings: file.code.slice(from, from + data.length) });
  }
  return out;
}

/** A spread in a data object whose value cannot be read: a name, a call, or a conditional with a branch that is not a literal. */
function opaqueSpreads(data: string): string[] {
  const out: string[] = [];
  for (const m of data.matchAll(/\.\.\.\s*/g)) {
    const at = m.index + m[0].length;
    if (data[at] === '(') {
      const inner = balanced(data, at).slice(1, -1);
      // cond ? { … } : { … } — both branches must be object literals written out here.
      let depth = 0;
      let question = -1;
      let colon = -1;
      for (let i = 0; i < inner.length; i += 1) {
        const c = inner[i]!;
        if ('({['.includes(c)) depth += 1;
        else if (')}]'.includes(c)) depth -= 1;
        else if (depth === 0 && c === '?' && question === -1) question = i;
        else if (depth === 0 && c === ':' && question !== -1 && colon === -1) colon = i;
      }
      const literal = (x: string) => x.trim().startsWith('{');
      if (question === -1 || colon === -1 || !literal(inner.slice(question + 1, colon)) || !literal(inner.slice(colon + 1))) out.push('a conditional spread of a value built elsewhere');
    } else if (data[at] !== '{') {
      out.push('a spread of a value built elsewhere');
    }
  }
  return out;
}

/**
 * The one writer of a limit beside the applier (lot «سجل الأعطال والشهادة الورقية», decision 138): the outage register
 * extends a limit by art. 639, which no act declares, and the judge's «تأكيد التمديد» settles it. They may only update
 * the columns of the extension, written out where they are called, and move a limit elapsed back to «سار».
 */
const OUTAGE_WRITERS = ['server/outages/register.ts', 'server/outages/confirm.ts'];
const OUTAGE_COLUMNS = new Set(['where', 'id', 'data', 'lastDay', 'endsAt', 'baseLastDay', 'baseEndsAt', 'outageIds', 'status', 'computation', 'extensionConfirmedAt', 'extensionConfirmedByUserId']);
function isOutageWrite(file: SourceFile, w: { method: string; data: string | null; dataWithStrings: string | null }): boolean {
  if (!OUTAGE_WRITERS.includes(file.rel) || w.method !== 'update' || w.data === null) return false;
  const keys = [...w.data.matchAll(/\b([A-Za-z_]\w*)\s*:/g)].map((m) => m[1]!);
  if (!keys.every((k) => OUTAGE_COLUMNS.has(k))) return false;
  const statuses = [...(w.dataWithStrings ?? '').matchAll(/\bstatus\s*:\s*'([A-Z]+)'/g)].map((m) => m[1]);
  return statuses.every((x) => x === 'RUNNING');
}

/** Every write a module outside the applier must not make (V-08). */
function forbiddenWrites(file: SourceFile): string[] {
  const hits: string[] = [];
  for (const delegate of DELEGATES) {
    for (const w of delegateWrites(file, delegate)) {
      if (delegate === 'timeLimit') {
        if (isOutageWrite(file, w)) continue;
        hits.push(`${w.at}: ${delegate}.${w.method}`);
        continue;
      }
      if (w.method === 'createMany' || w.method === 'createManyAndReturn' || w.method === 'updateManyAndReturn') {
        hits.push(`${w.at}: ${delegate}.${w.method}`);
        continue;
      }
      if (w.data === null) {
        // delete forms write no field; every other write must show its data.
        if (!w.method.startsWith('delete')) hits.push(`${w.at}: ${delegate}.${w.method} with data built elsewhere`);
        continue;
      }
      if (/\[[^\]]*\]\s*:/.test(w.data)) hits.push(`${w.at}: ${delegate}.${w.method} with a computed key`);
      for (const spread of opaqueSpreads(w.data)) hits.push(`${w.at}: ${delegate}.${w.method} with ${spread}`);
      const fields = guardedFields(w.data).filter((f) => delegate === 'caseFile' || f === 'facts');
      if (w.method === 'create') {
        if (fields.includes('facts')) hits.push(`${w.at}: ${delegate}.create with facts`);
        if (delegate === 'caseFile' && !/\bstatus\s*:\s*'REGISTERED'/.test(w.dataWithStrings ?? '')) hits.push(`${w.at}: caseFile.create in another status than REGISTERED`);
        if (delegate === 'caseFile' && fields.includes('registrationStampedAt')) hits.push(`${w.at}: caseFile.create with registrationStampedAt`);
      } else {
        for (const field of fields) hits.push(`${w.at}: ${delegate}.${w.method} writes ${field}`);
      }
    }
    // An alias of the delegate, a destructuring of it, or bracket access hides its writes.
    // (a relation read from a row, `doc.caseFile`, is no delegate: only a client or a transaction holds one)
    hits.push(...findAll(file, 'bare', new RegExp(`=\\s*(?:tx|db|prisma|client|getDb\\(\\))\\s*\\.\\s*${delegate}\\s*[;,)]`, 'g')).map((h) => `${h} (alias of ${delegate})`));
    hits.push(...findAll(file, 'bare', new RegExp(`\\{[^{}=]*\\b${delegate}\\b[^{}=]*\\}\\s*=`, 'g')).map((h) => `${h} (destructured ${delegate})`));
    hits.push(...findAll(file, 'code', new RegExp(`\\[\\s*['"\`]${delegate}['"\`]\\s*\\]`, 'g')).map((h) => `${h} (bracket access to ${delegate})`));
  }
  // A nested write through another model.
  hits.push(...findAll(file, 'bare', /\b(?:caseFiles?|timeLimits?|parties|caseParty)\s*:\s*\{\s*(?:create|createMany|update|updateMany|upsert|connectOrCreate|delete|deleteMany)\b/g).map((h) => `${h} (nested write)`));
  // Raw SQL, in any case, quoted or not, schema-qualified or aliased: on CaseFile its guarded columns, on TimeLimit any write, on CaseParty its facts.
  hits.push(...findAll(file, 'code', /\bupdate\s+(?:"?\w+"?\s*\.\s*)?"?casefile"?(?:\s+(?:as\s+)?\w+)?\s+set\b[^`;]*?(?:\bstatus\b|\bfacts\b|"?registrationstampedat"?)/gi));
  hits.push(...findAll(file, 'code', /\binsert\s+into\s+(?:"?\w+"?\s*\.\s*)?"?casefile"?[\s(]/gi));
  hits.push(...findAll(file, 'code', /\b(?:insert\s+into|update|delete\s+from)\s+(?:"?\w+"?\s*\.\s*)?"?timelimit"?[\s(]/gi));
  hits.push(...findAll(file, 'code', /\bupdate\s+(?:"?\w+"?\s*\.\s*)?"?caseparty"?(?:\s+(?:as\s+)?\w+)?\s+set\b[^`;]*?\bfacts\b/gi));
  return hits;
}

describe('the declarations of the procedure are applied in one place (independent review IR-10)', () => {
  it('finds the applier and the executors', () => {
    expect(server.map((f) => f.rel)).toContain(APPLIER);
    expect(server.map((f) => f.rel)).toContain('server/cases/executors.ts');
  });

  it('registers the executors of the acts only through the applier’s registry, in one module', () => {
    const calls = all
      .filter((f) => f.rel !== APPLIER)
      .flatMap((f) => findAll(f, 'bare', /\bactExecutors\s*\(/g));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^src\/server\/cases\/executors\.ts:/);
    // No other module declares an executor of an act.
    const declarers = all.filter((f) => f.rel !== APPLIER && f.rel !== 'server/cases/executors.ts').flatMap((f) => findAll(f, 'bare', /\bActExecutor\b/g));
    expect(declarers).toEqual([]);
  });

  it('runs an executor only from the applier, which applies the declaration after it', () => {
    // The run of the async context of the event-log turn (decision 84) runs no executor: that exact
    // call, in that module only, is left out; any other .run( on its line still counts.
    const TURN = 'server/events/turn.ts';
    const runs = server
      .filter((f) => f.rel !== APPLIER)
      .flatMap((f) => findAll(f.rel === TURN ? { ...f, bare: f.bare.replace(/\binTurnContext\.run\(/g, 'inTurnContext.go(') } : f, 'bare', /\.\s*run\s*\(/g));
    expect(runs).toEqual([]);
  });

  it('leaves to the applier alone the status of a file, its stored facts and the moment of its stamp', () => {
    const hits: string[] = [];
    for (const file of server.filter((f) => f.rel !== APPLIER)) {
      for (const write of caseFileWrites(file)) {
        for (const field of guardedFields(write.data)) hits.push(`${write.at}: writes ${field}`);
      }
      hits.push(...findAll(file, 'code', /UPDATE\s+"CaseFile"\s+SET[^`;]*?(?:\bstatus\b|\bfacts\b|"registrationStampedAt")/g));
    }
    expect(hits).toEqual([]);
  });

  it('writes a file only with a data object written out where it is called, outside the applier (review of the fix)', () => {
    const hits = server.filter((f) => f.rel !== APPLIER).flatMap(opaqueCaseFileWrites);
    expect(hits).toEqual([]);
  });

  it('leaves to the applier alone the time limits of a file, save the outage register\'s extension (decision 138)', () => {
    const hits = server
      .filter((f) => f.rel !== APPLIER)
      .flatMap((f) => [
        ...(OUTAGE_WRITERS.includes(f.rel) ? [] : findAll(f, 'bare', /\btimeLimit\s*\.\s*(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/g)),
        ...findAll(f, 'code', /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"TimeLimit"/g),
      ]);
    expect(hits).toEqual([]);
    // The outage modules: every write of a limit is an update of the extension's columns (forbiddenWrites, below).
    for (const rel of OUTAGE_WRITERS) {
      const file = server.find((f) => f.rel === rel);
      expect(file, rel).toBeDefined();
      expect(delegateWrites(file!, 'timeLimit').filter((w) => !isOutageWrite(file!, w)).map((w) => w.at)).toEqual([]);
    }
  });

  it('lets the outage modules write nothing but the extension of a limit (the detector itself)', () => {
    const at = (bare: string) => forbiddenWrites({ path: 'x', rel: 'server/outages/register.ts', text: bare, code: bare, bare });
    expect(at("await tx.timeLimit.update({ where: { id }, data: { lastDay: d, endsAt: e, status: 'RUNNING' } });")).toEqual([]);
    expect(at("await tx.timeLimit.update({ where: { id }, data: { status: 'MET' } });")).not.toEqual([]);
    expect(at('await tx.timeLimit.update({ where: { id }, data: { ruleCode: c } });')).not.toEqual([]);
    expect(at('await tx.timeLimit.create({ data: { id } });')).not.toEqual([]);
    expect(forbiddenWrites({ path: 'x', rel: 'server/x.ts', text: '', code: '', bare: 'await tx.timeLimit.update({ where: { id }, data: { lastDay: d } });' })).not.toEqual([]);
  });

  it('detects a write it forbids (the detector itself)', () => {
    const sample = { path: 'x', rel: 'server/x.ts', text: '', code: '', bare: 'await tx.caseFile.update({ where: { id }, data: { status: next, x: { y: 1 } } });' } as SourceFile;
    expect(caseFileWrites({ ...sample, text: sample.bare })).toEqual([{ at: 'src/server/x.ts:1', data: '{ status: next, x: { y: 1 } }' }]);
    expect(opaqueCaseFileWrites({ ...sample, text: sample.bare })).toEqual([]);
  });

  it('detects a guarded field written as a shorthand property, and not a value bearing its name (the detector itself)', () => {
    const fields = (bare: string) => caseFileWrites({ path: 'x', rel: 'server/x.ts', text: bare, code: bare, bare }).flatMap((w) => guardedFields(w.data));
    expect(fields('await tx.caseFile.update({ where: { id }, data: { status, facts } });')).toEqual(['status', 'facts']);
    expect(fields('await tx.caseFile.update({ where: { id }, data: { subject, registrationStampedAt } });')).toEqual(['registrationStampedAt']);
    expect(fields('await tx.caseFile.update({ where: { id }, data: { status: next } });')).toEqual(['status']);
    expect(fields('await tx.caseFile.update({ where: { id }, data: { subject: status, note: { facts: 1 } } });')).toEqual(['facts']);
    expect(fields('await tx.caseFile.update({ where: { id }, data: { subject: status } });')).toEqual([]);
  });

  it('detects a write whose fields are built elsewhere (the detector itself)', () => {
    const of = (bare: string) => opaqueCaseFileWrites({ path: 'x', rel: 'server/x.ts', text: bare, code: bare, bare });
    expect(of('await tx.caseFile.update({ where: { id }, data });')).toEqual(['src/server/x.ts:1: data built elsewhere']);
    expect(of('await tx.caseFile.update({ where: { id }, data: next });')).toEqual(['src/server/x.ts:1: data built elsewhere']);
    expect(of('await tx.caseFile.update(args);')).toEqual(['src/server/x.ts:1: arguments built elsewhere']);
    expect(of('await tx.caseFile.updateMany({ where: { id }, data: { ...fields, code: 1 } });')).toEqual(['src/server/x.ts:1: data spreads a value built elsewhere']);
    expect(of('await tx.caseFile.update({ where: { id }, data: { a: 1, ...rest } });')).toEqual(['src/server/x.ts:1: data spreads a value built elsewhere']);
    expect(of('await tx.caseFile.update({ where: { id }, data: { ...pick(x) } });')).toEqual(['src/server/x.ts:1: data spreads a value built elsewhere']);
    // A spread of a literal written out where it is called stays readable.
    expect(of('await tx.caseFile.update({ where: { id }, data: { ...(flag ? { referredToProsecutionAt: now } : {}) } });')).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // V-08: the other forms of a write, in the server and the worker, and in the applier's module outside applyDeclaredEffects.

  it('reads the worker as the server, and the applier’s module outside applyDeclaredEffects (V-08)', () => {
    expect(writers.map((f) => f.rel)).toEqual(expect.arrayContaining(['worker/main.ts', APPLIER]));
    const applier = outsideApplier(writers.find((f) => f.rel === APPLIER)!);
    // The applier's own writes are inside the blanked function, nowhere else in its module.
    expect(forbiddenWrites(applier)).toEqual([]);
    expect(applier.bare).not.toMatch(/\btimeLimit\s*\.\s*create\s*\(/);
  });

  it('finds no write of the status, the facts, the stamp, a time limit or a party’s facts outside the applier, in any form (V-08)', () => {
    const hits = writers.map(outsideApplier).flatMap(forbiddenWrites);
    expect(hits).toEqual([]);
  });

  it('detects every form V-08 names (the detector itself)', () => {
    const of = (bare: string) => forbiddenWrites({ path: 'x', rel: 'server/x.ts', text: bare, code: bare, bare });
    const caught = [
      'await tx.caseFile.updateManyAndReturn({ where: { id }, data: { subject: x } });',
      'await tx.caseFile.createManyAndReturn({ data: [] });',
      'await tx.caseFile.createMany({ data: [] });',
      "await tx.hearing.update({ where: { id }, data: { caseFiles: { update: { where: { id }, data: { status: 'READY' } } } } });",
      "await tx.court.update({ where: { id }, data: { caseFiles: { create: { status: 'READY' } } } });",
      'await tx.caseFile.update({ where: { id }, data: { ...(flag ? next : {}) } });',
      "await tx.caseFile.update({ where: { id }, data: { ...(flag ? { subject: 'x' } : rest) } });",
      "await tx.caseFile.update({ where: { id }, data: { [field]: 'READY' } });",
      'const files = tx.caseFile;',
      'const { caseFile } = tx;',
      "await tx['caseFile'].update({ where: { id }, data: { subject: 1 } });",
      "await tx.$executeRaw`update casefile set status = 'READY'`;",
      `await tx.$executeRaw\`UPDATE public."CaseFile" c SET status = 'READY'\`;`,
      `await tx.$executeRaw\`update "public"."CaseFile" as c set "registrationStampedAt" = now()\`;`,
      `await tx.$executeRaw\`insert into "CaseFile" (id) values (1)\`;`,
      `await tx.$executeRaw\`delete from timelimit where id = 1\`;`,
      "await tx.caseFile.create({ data: { id, status: 'READY' } });",
      "await tx.caseFile.create({ data: { id, status: 'REGISTERED', facts: ['X'] } });",
      'await tx.caseParty.update({ where: { id }, data: { facts: { push: x } } });',
      "await tx.caseParty.create({ data: { id, facts: ['SERVED'] } });",
      `await tx.$executeRaw\`UPDATE "CaseParty" SET facts = array_append(facts, 'SERVED')\`;`,
      'await tx.timeLimit.updateMany({ where: { id }, data: { endsAt: x } });',
      'await tx.caseFile.update(args);',
    ];
    for (const sample of caught) expect(of(sample).length, sample).toBeGreaterThan(0);
    // What a module may write: a file's other fields, a file created «مقيدا», a party's other fields.
    const allowed = [
      "await tx.caseFile.create({ data: { id, status: 'REGISTERED', subject: 'x' } });",
      'await tx.caseFile.update({ where: { id }, data: { subject: x, ...(flag ? { referredToProsecutionAt: now } : {}) } });',
      'await tx.caseParty.update({ where: { id }, data: { eServiceAcceptedAt: now } });',
      'await tx.caseParty.create({ data: { id, quality: q } });',
      'const file = await tx.caseFile.findUnique({ where: { id } });',
    ];
    for (const sample of allowed) expect(of(sample), sample).toEqual([]);
  });

  it('blanks only applyDeclaredEffects in the applier’s module: a write beside it is found (the detector itself)', () => {
    const text = [
      'export async function applyDeclaredEffects(tx: Tx, input: ApplyInput): Promise<AppliedEffects> {',
      "  await tx.caseFile.update({ where: { id }, data: { status: 'READY' } });",
      '}',
      'export async function elsewhere(tx: Tx) {',
      "  await tx.caseFile.update({ where: { id }, data: { status: 'READY' } });",
      '}',
    ].join('\n');
    const hits = forbiddenWrites(outsideApplier({ path: 'x', rel: APPLIER, text, code: text, bare: text }));
    expect(hits).toEqual([`src/${APPLIER}:5: caseFile.update writes status`]);
  });
});
