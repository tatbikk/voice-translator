// Review P2-A-11: a document joins a file in one place. The row of the Document
// table and its document.stored event are written by one function of
// src/server/documents/service.ts, in the caller's transaction; nothing else in
// the source tree creates a Document row, through Prisma or raw SQL (the demo
// seeder in src/cli writes the demo history apart, and writes no Document row).
import { describe, expect, it } from 'vitest';
import { findAll, sourceFiles } from '../helpers/source';

const SERVICE = 'server/documents/service.ts';
const all = sourceFiles();

describe('a Document row is written in one place, with its event (review P2-A-11)', () => {
  it('nothing outside the documents service creates a Document row', () => {
    const found = all
      .filter((f) => f.rel !== SERVICE)
      .flatMap((f) => [
        ...findAll(f, 'code', /\.document\s*\.\s*(create|createMany|createManyAndReturn|upsert)\s*\(/g),
        ...findAll(f, 'code', /insert\s+into\s+(?:"?public"?\s*\.\s*)?"?document"?[\s(]/gi),
        // Nested writes through any relation to Document, and bracket access to the delegate (review finding 4).
        ...findAll(f, 'code', /\b(documents|document|attests|attestations|receiptDocument)\s*:\s*\{\s*(create|createMany|connectOrCreate|upsert)\b/g),
        ...findAll(f, 'code', /\[\s*['"`]document['"`]\s*\]/g),
      ]);
    expect(found).toEqual([]);
  });

  it('the documents service creates it in one function, which appends document.stored in the same transaction', () => {
    const service = all.find((f) => f.rel === SERVICE)!;
    const creates = findAll(service, 'code', /\.document\s*\.\s*create\s*\(/g);
    expect(creates).toHaveLength(1);
    const fn = service.code.slice(service.code.indexOf('export async function createCaseDocument'));
    expect(fn.length, 'createCaseDocument is exported by the documents service').toBeLessThan(service.code.length);
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toMatch(/tx\.document\.create\(/);
    expect(body).toMatch(/appendEvent\(tx,\s*\{\s*action:\s*'document\.stored'/);
  });
});
