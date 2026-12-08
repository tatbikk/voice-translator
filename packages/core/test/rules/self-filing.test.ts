// Runs packages/core/rules-tests/self-filing.md against the dated tables of
// decision 120, lot 3 (rules/case-types.json: the procedure of each type;
// rules/jurisdiction.json: the ceiling of art. 30) and the check before signature.
import { describe, expect, it } from 'vitest';
import {
  CARD_SECTIONS,
  preSignatureChecks,
  ruleInForce,
  type CaseTypeRuleSet,
  type ClaimNature,
  type FilingCard,
  type JurisdictionRuleSet,
  type ReferralRuleSet,
} from '../../src/index';
import { readRules, rows } from './md-tables';

const ON = '2026-12-08';
const referrals = ruleInForce(readRules<ReferralRuleSet[]>('referrals.json'), ON)!;
const caseTypes = ruleInForce(readRules<CaseTypeRuleSet[]>('case-types.json'), ON)!;
const jurisdiction = ruleInForce(readRules<JurisdictionRuleSet[]>('jurisdiction.json'), ON)!;

const SPECIALTIES = { تجارية: 'COMMERCIAL', عادية: 'GENERAL', إدارية: 'ADMINISTRATIVE' } as const;
const NATURES: Record<string, ClaimNature> = { دين: 'DEBT', تعويض: 'DAMAGES', 'فوائد قانونية': 'LEGAL_INTEREST', 'تنفيذ معجل': 'PROVISIONAL_ENFORCEMENT', مصاريف: 'COSTS', آخر: 'OTHER' };

function claims(cell: string): FilingCard['claims'] {
  if (cell === 'لا طلب') return [];
  return cell.split('؛').map((part, i) => {
    const words = part.trim().split(' ');
    const last = words.at(-1) ?? '';
    const amount = /^\d+$/.test(last) ? Number(last) * 100 : null;
    const nature = NATURES[(amount === null ? words : words.slice(0, -1)).join(' ')];
    if (!nature) throw new Error(`unknown claim: ${part}`);
    return { key: `c${String(i)}`, nature, amountCents: amount };
  });
}

describe('a litigant files alone only where a lawyer is not mandatory, in plain language', () => {
  it('reads tables that carry the procedure of every type and the ceiling of art. 30', () => {
    for (const type of caseTypes.types) expect(type.procedure, type.code).toBeDefined();
    expect(jurisdiction.lastInstance?.article).toBe(30);
    // The types whose claims are judged by their value under art. 30 (review of decision 120, C115-01).
    expect(jurisdiction.lastInstance?.caseTypes).toEqual(['1201']);
  });

  for (const [caseText = '', court = '', code = '', claimsCell = '', expected = ''] of rows('self-filing.md', 'الإيداع دون محام')) {
    it(caseText, () => {
      const caseType = caseTypes.types.find((t) => t.code === code) ?? null;
      expect(caseType, `type ${code} in force`).not.toBeNull();
      const card: FilingCard = {
        parties: [
          { key: 'self', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'المتقاضي', idNumber: 'DEMO-CIN-0001', representedByFiler: true },
          { key: 'other', side: 'DEFENDANT', personKind: 'NATURAL', name: 'المدعى عليه' },
        ],
        summary: 'موجز',
        claims: claims(claimsCell),
      };
      const found = preSignatureChecks({
        channel: 'ELECTRONIC',
        card,
        attested: [...CARD_SECTIONS],
        application: { present: true, fixedCopyReady: true },
        documents: [],
        filer: { kind: 'LITIGANT', fullName: 'المتقاضي', identityNumber: 'DEMO-CIN-0001' },
        caseType,
        courtSpecialty: SPECIALTIES[court as keyof typeof SPECIALTIES],
        courtDegree: 'FIRST_INSTANCE',
        referrals,
        jurisdiction,
      });
      const required = found.some((c) => c.code === 'LAWYER_REQUIRED' && c.level === 'BLOCKING');
      expect(required ? 'محام إلزامي' : 'يقبل').toBe(expected);
    });
  }
});
