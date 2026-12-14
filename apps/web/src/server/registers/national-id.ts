import 'server-only';
import type { ReplaceableComponent } from '@mahkama/core';
import { getDb } from '../db';

// The database of the national electronic identity card (arts. 86 and 610; conception, «تعذر التبليغ والعنوان
// الاحتياطي»; Phase 3, lot 6ج; decision 105): one internal interface, a small local table of fictitious entries today,
// every answer «مصدر محاكى»; the database itself tomorrow, «إن أتيح الربط بها قانونيا وتقنيا». It answers a lookup by
// the full card number of a party whose service failed, at the rapporteur's order, never a search.

export interface IdentityAddress {
  readonly address: string;
  /** the locality code of the address (rules/districts.json), when known */
  readonly locality: string | null;
}

export interface NationalIdDatabase {
  readonly component: ReplaceableComponent;
  lookup(cardNumber: string): Promise<IdentityAddress | null>;
}

/** A card number as the database keys it. */
export const cardKey = (number: string) => number.normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '');

const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null);

function simulatedDatabase(): NationalIdDatabase {
  return {
    component: {
      id: 'national-id-database',
      nameKey: 'components.nationalId.name',
      descriptionKey: 'components.nationalId.description',
      replacementKey: 'components.nationalId.replacement',
      implementation: 'simulated',
    },
    async lookup(cardNumber) {
      const key = cardKey(cardNumber);
      if (!/^[A-Z]{1,2}[0-9]{3,8}$/.test(key)) return null;
      const row = await getDb().simulatedRegistryEntry.findUnique({ where: { registry_key: { registry: 'NATIONAL_ID', key } }, select: { data: true } });
      const data = (row?.data ?? {}) as Record<string, unknown>;
      const address = text(data.address);
      return address ? { address, locality: text(data.locality) } : null;
    },
  };
}

let current: NationalIdDatabase | null = null;

export function nationalIdDatabase(): NationalIdDatabase {
  current ??= simulatedDatabase();
  return current;
}

export function setNationalIdDatabaseForTests(next: NationalIdDatabase | null): void {
  current = next;
}
