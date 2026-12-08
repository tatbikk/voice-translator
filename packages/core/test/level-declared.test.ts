// Decision 95, written before the guard it asks for: «تصنف كل وظيفة في أحد
// المستويات الثلاثة قبل تصميمها، ويصرح كل إجراء في الجدول بمستواه»: no level is
// ever assumed. The type requires it today; this reads the source, so that making
// the field optional or giving it a default in the table's mapping fails here too.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const LEVEL = /\blevel:\s*'(SCRIPT|AI_ASSIST|HUMAN_DECISION)'/;

/** Each call `name(` in the source, up to its matching closing parenthesis. */
function calls(source: string, name: string): string[] {
  const found: string[] = [];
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
    found.push(source.slice(match.index, end + 1));
  }
  return found;
}

describe('every action states its level (decision 95)', () => {
  const transitions = readFileSync(join(SRC, 'procedure', 'transitions.ts'), 'utf8');
  const actions = readFileSync(join(SRC, 'actions.ts'), 'utf8');

  it('in every entry of the declarative table', () => {
    // A helper that adds an entry spreading its caller's definition is checked at its calls.
    const entries = [...calls(transitions, 'at').filter((c) => c.includes('{') && !c.includes('...definition')), ...calls(transitions, 'enforcementAction')];
    expect(calls(transitions, 'at').filter((c) => c.includes('...definition')).length).toBeLessThanOrEqual(1);
    expect(entries.length).toBeGreaterThan(80);
    const missing = entries.filter((c) => !LEVEL.test(c)).map((c) => c.slice(0, 60));
    expect(missing).toEqual([]);
  });

  it('in every base action of the platform', () => {
    const entries = calls(actions, 'rule').filter((c) => c.includes('{'));
    expect(entries.length).toBeGreaterThan(30);
    const missing = entries.filter((c) => !LEVEL.test(c)).map((c) => c.slice(0, 60));
    expect(missing).toEqual([]);
  });

  it('adds no level of its own in the helpers that build the entries', () => {
    // A default slipped into a helper would state a level for an entry that states none.
    const helper = (source: string, name: string) => {
      const at = source.indexOf(`const ${name} = `);
      expect(at, name).toBeGreaterThanOrEqual(0);
      return source.slice(at, source.indexOf(';\n', at));
    };
    for (const [source, name] of [[transitions, 'at'], [transitions, 'enforcementAction'], [actions, 'rule']] as const) {
      expect(/\blevel\b/.test(helper(source, name).replace(/'level'/g, '')), name).toBe(false);
    }
  });

  it('copies the stated level as it is, with no default', () => {
    expect(transitions).toMatch(/\n\s*level: d\.level,\n/);
    for (const [file, source] of [['transitions.ts', transitions], ['actions.ts', actions]] as const) {
      expect(/level\s*\?\?|level\s*\|\||level\?:/.test(source), file).toBe(false);
    }
  });
});
