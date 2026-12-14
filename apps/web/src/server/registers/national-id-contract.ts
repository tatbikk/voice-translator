import 'server-only';
import type { NationalIdDatabase } from './national-id';

// Contract of NationalIdDatabase (lot 6ج): a lookup by full card number, never a search; an unknown or malformed number
// answers nothing. The entry a contract run expects is given by the caller.

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`national id database contract: ${message}`);
}

export interface IdentityFixture {
  readonly known: string;
  readonly knownAddress: string;
}

export const ADDRESS_SOURCE_CONTRACT: readonly { name: string; run: (source: NationalIdDatabase, fixture: IdentityFixture) => Promise<void> }[] = [
  {
    name: 'describes itself as the replaceable database of the national identity card',
    run: async (source) => {
      await Promise.resolve();
      assert(source.component.id === 'national-id-database', 'component id must be "national-id-database"');
    },
  },
  {
    name: 'answers a full card number with its address, whatever its spacing and case',
    run: async (source, fixture) => {
      assert((await source.lookup(fixture.known))?.address === fixture.knownAddress, 'the known number gives its address');
      assert((await source.lookup(` ${fixture.known.toLowerCase()} `))?.address === fixture.knownAddress, 'the number is normalized');
    },
  },
  {
    name: 'answers nothing to an unknown number, a prefix or a pattern',
    run: async (source, fixture) => {
      assert((await source.lookup('ZZ000000')) === null, 'unknown number');
      assert((await source.lookup(fixture.known.slice(0, -1))) === null, 'a prefix is not a search');
      assert((await source.lookup('%')) === null, 'a pattern is not a search');
      assert((await source.lookup('')) === null, 'an empty number');
    },
  },
];
