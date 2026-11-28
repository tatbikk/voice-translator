// V-16 (decision 80): a GET the registry marks as having effects passes the CSRF
// step, so the page that sends it must send its token, or the button it serves
// is refused for its own user. Every call of apiGet in the client code whose
// path is such a route passes { csrf: true }.
import { describe, expect, it } from 'vitest';
import { ENDPOINTS } from '@/server/http/registry';
import { sourceFiles } from '../helpers/source';

const client = sourceFiles((rel) => rel.startsWith('components/') || rel.startsWith('app/'));

/** The registry path as it appears in a template literal: each :param is some ${…}. */
function pathPattern(path: string): RegExp {
  const escaped = path
    .split('/')
    .map((part) => (part.startsWith(':') ? '\\$\\{[^}]+\\}' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`apiGet(?:<[^(]*>)?\\(\\s*\`${escaped}(?:[?\`])`, 'g');
}

describe('the client sends its CSRF token with every GET that has effects (V-16)', () => {
  const withEffects = ENDPOINTS.filter((e) => e.method === 'GET' && e.sideEffects === true);

  it('knows the GETs with effects: the register lookup and «التحقق من التوقيع»', () => {
    expect(withEffects.map((e) => e.id).sort()).toEqual(['cases.document.signatures', 'registers.commercial.lookup']);
  });

  for (const endpoint of withEffects) {
    it(`${endpoint.id}: called with { csrf: true } wherever the client calls it`, () => {
      const calls: string[] = [];
      for (const file of client) {
        for (const match of file.code.matchAll(pathPattern(endpoint.path))) {
          // The call runs to its closing parenthesis; the options are its last argument.
          const rest = file.code.slice(match.index);
          let depth = 0;
          let end = rest.length;
          for (let i = rest.indexOf('('); i < rest.length; i += 1) {
            if (rest[i] === '(') depth += 1;
            else if (rest[i] === ')' && (depth -= 1) === 0) {
              end = i;
              break;
            }
          }
          const call = rest.slice(0, end);
          calls.push(file.rel);
          expect(/\{\s*csrf:\s*true\s*\}/.test(call), `${file.rel}: ${call.slice(0, 120)}`).toBe(true);
        }
      }
      expect(calls.length, `${endpoint.id} is called by the client`).toBeGreaterThan(0);
    });
  }
});
