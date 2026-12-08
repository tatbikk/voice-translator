// Review of lot 4d, written before the fix: the texts of «إنذار بتدارك البيانات» claim of the law only
// what its text says (CLAUDE.md, rule 4; docs/law-58-25.md).
//   - M-1 (medium): art. 77 lists no claim amount «تحت طائلة عدم القبول»: no ready line names one;
//     the claims are read into «موجزا لموضوع الدعوى» (decision 117) and said so;
//   - M-2 (medium): the judge fixes the days (art. 77) and the limit runs from the service of the
//     warning (art. 602); the bound of the field is the platform's guard of the input, not a rule of
//     the law, shown apart from the article and marked «قيمة مؤقتة غير مؤكدة» (open question 78);
//   - M-4 (low): the printed order addresses several parties in words that agree with them;
//   - M-5 (low): the ready text and the hints fit a file of either degree: no «المدعي» nor «المقال
//     الافتتاحي» where an appellant files «مقال الاستئناف»;
//   - M-6 (low): the addressees' hint has a variant for when nothing was chosen by default, and the
//     dialog has its own words for an empty choice.
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/messages';

const ar = MESSAGES.ar;
const PLACEHOLDER = /\{[A-Za-z]+\}/;

describe('the days of the warning (review of lot 4d, M-2)', () => {
  it('cites art. 77 for the judge fixing them and art. 602 for their start, with no bound in that sentence', () => {
    const hint = ar['case.act.daysHint'] ?? '';
    expect(hint).toContain('المادة 77');
    expect(hint).toContain('المادة 602');
    expect(hint).not.toMatch(PLACEHOLDER);
  });

  it('states the bound apart, as the platform’s guard of the input, citing no article', () => {
    const bound = ar['case.act.daysBound'] ?? '';
    expect(bound).toContain('{min}');
    expect(bound).toContain('{max}');
    expect(bound).not.toContain('المادة');
    expect(ar['common.provisionalValue']).toBe('قيمة مؤقتة غير مؤكدة');
  });
});

describe('the ready text (review of lot 4d, M-1 and M-5)', () => {
  const ready = Object.entries(ar).filter(([key]) => key.startsWith('case.cure.ready.'));

  it('has no line for a claim amount, and reads the claims into the summary of art. 77', () => {
    expect(ar['case.cure.ready.line.CLAIM_AMOUNT_MISSING']).toBeUndefined();
    expect(ar['case.cure.ready.line.NO_CLAIM']).toContain('موجز');
  });

  it('fits a file of either degree: no «المدعي» nor «المقال الافتتاحي»', () => {
    expect(ready.length).toBeGreaterThan(5);
    for (const [key, value] of ready) {
      expect(value, key).not.toMatch(/المدعي|المدعين|المدعى عليه|المقال الافتتاحي/);
    }
    expect(ar['case.act.addresseesHint'], 'case.act.addresseesHint').not.toMatch(/المدعي|المدعين/);
  });
});

describe('the addressees (review of lot 4d, M-4 and M-6)', () => {
  it('the printed order has words for one addressee and for several that agree with them', () => {
    expect(ar['documents.orderCopy.cure.intro']).toContain('{addressees}');
    expect(ar['documents.orderCopy.cure.introMany']).toContain('{addressees}');
    expect(ar['documents.orderCopy.cure.introMany']).toContain('كلا من');
    expect(ar['documents.orderCopy.cure.introMany']).toContain('منهم');
  });

  it('the dialog has a hint for when nothing was chosen by default, and words for an empty choice', () => {
    expect(ar['case.act.addresseesHintNone']).toBeTruthy();
    expect(ar['case.act.noAddressee']).toBeTruthy();
  });
});
