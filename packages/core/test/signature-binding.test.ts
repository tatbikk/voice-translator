// Decision 115, lot 2 (docs/security/phase-2-memo.md, row 31): the lawyer's
// signature of an electronic draft is bound to what he saw when he signed. One
// pure function gives that binding and its digest, used by the signature, the
// opening of the payment, its settlement, the registration and every edit:
//   - the same draft gives the same digest, whatever the order of its documents
//     or of the keys of its card;
//   - a change to the fixed copy, the court, the case type, any part of the card,
//     the bailiff, or an application original or exhibit (added, removed, its
//     bytes, nature, pages, title or place of the paper original) changes it;
//   - the payment receipt, the attestations and the defendant's locality do not;
//   - the binding holds identifiers and digests only, never the card's text (memo row 25).
import { describe, expect, it } from 'vitest';
import { signatureBinding, signatureBindingDigest, type FilingCard, type SignatureBindingInput } from '../src/index';

const CARD: FilingCard = {
  parties: [
    {
      key: 'alif',
      side: 'PLAINTIFF',
      personKind: 'LEGAL',
      name: 'شركة ألف للتوريدات',
      quality: 'مدعية',
      idNumber: 'RC-DEMO-1001',
      registeredOffice: { value: 'الدار البيضاء، شارع النموذج، رقم 1', locality: 'casablanca', source: 'COMMERCIAL_REGISTER' },
      representedByFiler: true,
    },
    {
      key: 'baa',
      side: 'DEFENDANT',
      personKind: 'LEGAL',
      name: 'شركة باء للصناعة',
      quality: 'مدعى عليها',
      registeredOffice: { value: 'الدار البيضاء، المنطقة الصناعية النموذجية، رقم 2', locality: 'casablanca', source: 'DECLARED' },
    },
  ],
  summary: 'دعوى أداء ثمن توريدات.',
  claims: [{ key: 'debt', nature: 'DEBT', amountCents: 48_600_000 }],
};

const doc = (id: string, kind: SignatureBindingInput['documents'][number]['kind'], extra: Partial<SignatureBindingInput['documents'][number]> = {}) => ({
  id,
  kind,
  sha256: id.replace(/-/g, '').padEnd(64, '0').slice(0, 64),
  declaredNature: kind === 'EXHIBIT' ? 'ORIGINAL' : null,
  pageCount: null,
  title: kind === 'EXHIBIT' ? 'فاتورة رقم 1' : null,
  paperOriginalLocation: null,
  ...extra,
});

const BASE: SignatureBindingInput = {
  channel: 'ELECTRONIC',
  courtId: '44444444-4444-4444-8444-444444444444',
  caseType: '8201',
  card: CARD,
  designatedBailiffUserId: '66666666-6666-4666-8666-666666666666',
  documents: [
    doc('aaaaaaaa-0000-4000-8000-000000000001', 'APPLICATION_COPY'),
    doc('aaaaaaaa-0000-4000-8000-000000000002', 'EXHIBIT'),
    doc('aaaaaaaa-0000-4000-8000-000000000003', 'EXHIBIT', { title: 'كشف حساب', declaredNature: 'CERTIFIED_COPY' }),
  ],
};

const digest = (input: Partial<SignatureBindingInput> = {}) => signatureBindingDigest({ ...BASE, ...input });
const withDocument = (index: number, change: Partial<SignatureBindingInput['documents'][number]>) =>
  BASE.documents.map((d, i) => (i === index ? { ...d, ...change } : d));

describe('the binding of the signature of an electronic draft (decision 115; memo row 31)', () => {
  it('is a SHA-256 digest, the same for the same draft whatever the order of its documents or of its card’s keys', () => {
    expect(digest()).toMatch(/^[0-9a-f]{64}$/);
    expect(digest({ documents: [...BASE.documents].reverse() })).toBe(digest());
    const reordered = JSON.parse(JSON.stringify({ claims: CARD.claims, summary: CARD.summary, parties: CARD.parties })) as FilingCard;
    expect(digest({ card: reordered })).toBe(digest());
  });

  it('changes with the copy signed, the court, the case type, the bailiff and every part of the card', () => {
    const changes: Record<string, Partial<SignatureBindingInput>> = {
      'the copy’s bytes': { documents: withDocument(0, { sha256: 'f'.repeat(64) }) },
      'another copy': { documents: withDocument(0, { id: 'aaaaaaaa-0000-4000-8000-000000000009' }) },
      'no copy': { documents: BASE.documents.slice(1) },
      'the court': { courtId: '55555555-5555-4555-8555-555555555555' },
      'the case type': { caseType: '8202' },
      'the bailiff': { designatedBailiffUserId: '77777777-7777-4777-8777-777777777777' },
      'no bailiff': { designatedBailiffUserId: null },
      'the summary': { card: { ...CARD, summary: `${CARD.summary} (مصحح)` } },
      'a claim': { card: { ...CARD, claims: [{ key: 'debt', nature: 'DEBT', amountCents: 1_000 }] } },
      'who makes a claim': { card: { ...CARD, claims: [{ ...CARD.claims[0]!, claimants: ['alif'] }] } },
      'a party’s name': { card: { ...CARD, parties: CARD.parties.map((p, i) => (i === 1 ? { ...p, name: 'شركة جيم' } : p)) } },
      'counsel of a plaintiff': { card: { ...CARD, parties: CARD.parties.map((p, i) => (i === 0 ? { ...p, representedByFiler: false } : p)) } },
      'a party added': { card: { ...CARD, parties: [...CARD.parties, { key: 'jim', side: 'GUARANTOR', personKind: 'NATURAL', name: 'السيد جيم' }] } },
    };
    for (const [name, change] of Object.entries(changes)) expect(digest(change), name).not.toBe(digest());
  });

  it('changes with an exhibit or an application original: added, removed, its bytes, nature, pages, title or place', () => {
    const changes: Record<string, Partial<SignatureBindingInput>> = {
      'an exhibit added': { documents: [...BASE.documents, doc('aaaaaaaa-0000-4000-8000-000000000004', 'EXHIBIT')] },
      'an exhibit removed': { documents: BASE.documents.slice(0, 2) },
      'an application original added': { documents: [...BASE.documents, doc('aaaaaaaa-0000-4000-8000-000000000005', 'APPLICATION_ORIGINAL')] },
      'an exhibit’s bytes': { documents: withDocument(1, { sha256: 'e'.repeat(64) }) },
      'an exhibit’s nature': { documents: withDocument(1, { declaredNature: 'PHOTOCOPY' }) },
      'an exhibit’s pages': { documents: withDocument(1, { pageCount: 3 }) },
      'an exhibit’s title': { documents: withDocument(1, { title: 'فاتورة رقم 2' }) },
      'the place of a paper original': { documents: withDocument(1, { paperOriginalLocation: 'خزانة التقييد' }) },
    };
    for (const [name, change] of Object.entries(changes)) expect(digest(change), name).not.toBe(digest());
  });

  it('does not change with the payment receipt, which is printed after the fee is paid', () => {
    expect(digest({ documents: [...BASE.documents, doc('aaaaaaaa-0000-4000-8000-000000000006', 'PAYMENT_RECEIPT')] })).toBe(digest());
  });

  it('holds identifiers and digests only, never the text of the card or the titles (memo row 25)', () => {
    const text = JSON.stringify(signatureBinding(BASE));
    for (const fragment of [CARD.summary, 'شركة ألف', 'فاتورة', 'كشف حساب', 'RC-DEMO-1001', 'الدار البيضاء']) expect(text, fragment).not.toContain(fragment);
    expect(text).toContain(BASE.documents[0]!.sha256);
  });
});
