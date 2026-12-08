// Decision 95, written before the guard it asks for: «تصنف كل وظيفة في أحد
// المستويات الثلاثة قبل تصميمها، ويصرح كل إجراء في الجدول بمستواه»: no level is
// ever assumed. The type requires it today; this reads the source, so that making
// the field optional, giving it a default, or letting a helper give it for its
// callers fails here too (decision 114, and its verifications).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const LEVELS = '(SCRIPT|AI_ASSIST|HUMAN_DECISION)';
const LEVEL = new RegExp(`\\blevel:\\s*'${LEVELS}'`);

interface Call {
  readonly name: string;
  readonly text: string;
  readonly start: number;
}

/** Each call `name(` in the source, up to its matching closing parenthesis. */
function calls(source: string, name: string): Call[] {
  const found: Call[] = [];
  const pattern = new RegExp(`(?<![\\w.])${name}\\(`, 'g');
  for (const match of source.matchAll(pattern)) {
    let depth = 0;
    let end = match.index;
    for (let i = match.index + name.length; i < source.length; i += 1) {
      const c = source[i];
      if (c === '(') depth += 1;
      else if (c === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    found.push({ name, text: source.slice(match.index, end + 1), start: match.index });
  }
  return found;
}

/** The statement `const name = …;`, read to the line ending with «;» once every bracket opened is closed. */
function statement(source: string, name: string): { text: string; start: number } {
  const start = source.indexOf(`\nconst ${name} = `);
  expect(start, name).toBeGreaterThanOrEqual(0);
  let depth = 0;
  const lines: string[] = [];
  for (const line of source.slice(start + 1).split('\n')) {
    lines.push(line);
    for (const c of line) depth += '([{'.includes(c) ? 1 : ')]}'.includes(c) ? -1 : 0;
    if (depth === 0 && /;\s*$/.test(line)) break;
  }
  return { text: lines.join('\n'), start: start + 1 };
}

/** The arguments of a call, after its name and opening parenthesis. */
const argumentsOf = (call: Call) => call.text.slice(call.name.length + 1);
/** Whether the call writes its code as a literal: the second argument of «at», the first of the others. */
function namesItsCode(call: Call): boolean {
  const args = argumentsOf(call);
  const code = call.name === 'at' ? args.slice(args.indexOf(',') + 1).trimStart() : args.trimStart();
  return /^['`]/.test(code);
}
/** Whether an entry states its level: in its object, or, for the bailiff's envelope helper, as its second argument. */
function statesItsLevel(call: Call): boolean {
  if (call.name === 'enforcementEnvelope') return new RegExp(`^(?:'[^']*'|\`[^\`]*\`),\\s*'${LEVELS}'`).test(argumentsOf(call));
  return LEVEL.test(call.text);
}

describe('every action states its level (decision 95)', () => {
  const transitions = readFileSync(join(SRC, 'procedure', 'transitions.ts'), 'utf8');
  const actions = readFileSync(join(SRC, 'actions.ts'), 'utf8');
  const TABLE = { source: transitions, helpers: ['at', 'enforcementAction', 'enforcementEnvelope'] } as const;
  const BASE = { source: actions, helpers: ['rule'] } as const;
  type File = typeof TABLE | typeof BASE;
  const namedEntries = (file: File) =>
    file.helpers
      .flatMap((name) => calls(file.source, name))
      .filter((call) => call.text.includes('{') || call.name === 'enforcementEnvelope')
      .filter(namesItsCode);

  it('in every entry of the declarative table that names its code', () => {
    const entries = namedEntries(TABLE);
    expect(entries.length).toBeGreaterThan(80);
    expect(entries.filter((c) => !statesItsLevel(c)).map((c) => c.text.slice(0, 60))).toEqual([]);
  });

  it('in every base action of the platform', () => {
    const entries = namedEntries(BASE);
    expect(entries.length).toBeGreaterThan(30);
    expect(entries.filter((c) => !statesItsLevel(c)).map((c) => c.text.slice(0, 60))).toEqual([]);
  });

  it('states every level in an entry that names its own code, so no helper gives a level for its callers', () => {
    // The automatic transitions (`automatic`) are scripts by their nature: reviewed, stated once.
    const automatic = statement(transitions, 'automatic');
    for (const file of [TABLE, BASE] as const) {
      const entries = namedEntries(file);
      // A value, not a type: «readonly level: 'SCRIPT'» declares the automatic transitions' type.
      for (const match of file.source.matchAll(new RegExp(`(?<!readonly )${LEVEL.source}`, 'g'))) {
        const at = match.index;
        if (file === TABLE && at > automatic.start && at < automatic.start + automatic.text.length) continue;
        const inside = entries.some((e) => at > e.start && at < e.start + e.text.length);
        expect(inside, file.source.slice(Math.max(0, at - 80), at + 30)).toBe(true);
      }
    }
  });

  it('adds no level of its own in the helpers that build the entries, nor spreads anything but its caller\'s definition', () => {
    for (const [source, name, spreads] of [
      [transitions, 'at', []],
      [transitions, 'enforcementAction', ['...definition']],
      [transitions, 'enforcementEnvelope', ['...extra']],
      [actions, 'rule', ['...keys(code)', '...definition']],
    ] as const) {
      const body = statement(source, name).text;
      // The only «level» a helper may name is its caller's, passed on as it is.
      const own = body.replace(/\blevel: ProcedureAction\['level'\]/, '').replace(/\blevel,/, '');
      expect(own.includes('level'), `${name} names a level`).toBe(false);
      expect(body.match(/\.\.\.[\w.()]+/g) ?? [], `${name} spreads`).toEqual([...spreads]);
    }
    // «at» pushes its caller's definition itself, through no other function, and nothing else pushes to the table.
    expect(statement(transitions, 'at').text).toMatch(/table\.push\(\[code, station, definition\]\);\s*$/);
    expect(transitions.match(/table\.push\(/g) ?? []).toHaveLength(1);
  });

  it('copies the stated level as it is, with no default', () => {
    expect(transitions).toMatch(/\n\s*level: d\.level,\n/);
    for (const [file, source] of [['transitions.ts', transitions], ['actions.ts', actions]] as const) {
      expect(/level\s*\?\?|level\s*\|\||level\?:/.test(source), file).toBe(false);
    }
  });
});
