// Review of lot 4d, written before the fix: the texts of «إنذار بتصحيح المسطرة» claim of the law only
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
import { CURE_ACTION_CONDITIONS, CURE_GROUNDS, CURE_PRIOR_PROCEDURES } from '@mahkama/core';
import { composeCureText, type CureTextParts } from '@/components/case/cure-text';
import { MESSAGES } from '@/i18n/messages';

const ar = MESSAGES.ar;
const PLACEHOLDER = /\{[A-Za-z]+\}/;

// The owner's decision of 8 December 2026 (decision 120): the act is «إنذار بتصحيح المسطرة», the law's
// words (art. 11, para. 4; art. 77, para. 7; art. 216, para. 8), wherever a user reads its name; its grounds have words.
describe('the name of the act (decision 120)', () => {
  const NAME = 'إنذار بتصحيح المسطرة';

  it('in the button and its window, the timeline, the services, the printed order and the limit', () => {
    expect(ar['actions.case.order.cure-defects.label']).toBe(NAME);
    expect(ar['case.timeline.event.case.cure-defects.ordered']).toBe(NAME);
    expect(ar['case.services.purpose.CURE_DEFECTS']).toBe(NAME);
    expect(ar['documents.title.order-copy.CURE_DEFECTS']).toBe(NAME);
    expect(ar['case.deadlines.rule.CURE_DEFECTS']).toBe('أجل تصحيح المسطرة');
  });

  it('no text a user reads names the act by its former name', () => {
    for (const [key, value] of Object.entries(ar)) {
      expect(value, key).not.toContain('إنذار بتدارك البيانات');
      expect(value, key).not.toContain('أجل تدارك البيانات');
    }
  });
});

describe('the grounds of the warning (decision 120)', () => {
  it('each ground, each condition of art. 11 and each prior procedure has its words', () => {
    for (const g of CURE_GROUNDS) expect(ar[`case.act.cureGround.${g}`], g).toBeTruthy();
    for (const c of CURE_ACTION_CONDITIONS) expect(ar[`case.cure.condition.${c}`], c).toBeTruthy();
    for (const p of CURE_PRIOR_PROCEDURES) {
      expect(ar[`case.act.curePrior.${p}`], p).toBeTruthy();
      expect(ar[`case.cure.ready.prior.${p}`], p).toBeTruthy();
    }
    expect(ar['case.act.noGround']).toBeTruthy();
  });

  it('names the four conditions of art. 11 in its words', () => {
    expect(CURE_ACTION_CONDITIONS.map((c) => ar[`case.cure.condition.${c}`])).toEqual(['الأهلية', 'الصفة', 'المصلحة', 'الإذن بالتقاضي']);
  });

  it('has a line for each ground of the ready text: the conditions and the judge’s own text placed in it', () => {
    expect(ar['case.cure.ready.ground.ACTION_CONDITIONS']).toContain('{conditions}');
    expect(ar['case.cure.ready.ground.OTHER']).toContain('{text}');
    expect(ar['case.cure.ready.ground.UNSIGNED']).toContain('تصحيح المسطرة');
  });

  it('the ground labels cite no article themselves: the core gives each its article', () => {
    for (const g of CURE_GROUNDS) expect(ar[`case.act.cureGround.${g}`], g).not.toMatch(/\d/);
    expect(ar['case.act.cureArticle']).toContain('{article}');
  });
});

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

// Review of the grounds of the warning (decision 120), written before the fix.
//   - C-1 (medium): the penalty of inadmissibility is the law's for the statements and the signature
//     (art. 77, paras. 6 and 7; art. 216, paras. 7 and 8) and the conditions of the action (art. 11,
//     para. 4) alone: arts. 313 and 45 carry none, nor does another law's procedure or the judge's own
//     ground. The printed order has a limit without it, and the act's effect promises it to no ground;
//   - C-2 (medium): the procedure another law requires is named by the judge, in a field of its own,
//     placed in the ready text: no order ends on «وهي:» with nothing after;
//   - C-4 (low): the basis a warning takes when no ground chosen gives an article has words of its own;
//   - C-6 (low): the window says when the text no longer follows the grounds ticked.
describe('the penalty of inadmissibility (review of the grounds, C-1)', () => {
  it('the printed order has a limit with the penalty and a limit without it', () => {
    expect(ar['documents.orderCopy.cure.limit']).toContain('تحت طائلة الحكم بعدم القبول');
    const neutral = ar['documents.orderCopy.cure.limitNoPenalty'] ?? '';
    expect(neutral).toContain('{days}');
    expect(neutral).not.toContain('طائلة');
    expect(neutral).not.toContain('عدم القبول');
  });

  it('the act’s effect promises the penalty to no ground, and names the articles that carry it', () => {
    const effect = ar['actions.case.order.cure-defects.effect'] ?? '';
    expect(effect).not.toContain('تحت طائلة');
    for (const article of ['11', '77', '216']) expect(effect).toContain(article);
  });

  it('the window says whether the order will carry the penalty', () => {
    expect(ar['case.act.curePenalty']).toBeTruthy();
    expect(ar['case.act.cureNoPenalty']).toBeTruthy();
    expect(ar['case.act.cureNoPenalty']).not.toContain('تحت طائلة');
  });
});

describe('the procedure another law requires (review of the grounds, C-2)', () => {
  it('has a field of its own, words for it left empty, and its place in the ready text', () => {
    expect(ar['case.act.curePriorLaw']).toBeTruthy();
    expect(ar['case.act.noPriorLaw']).toBeTruthy();
    expect(ar['case.cure.ready.prior.OTHER_LAW']).toContain('{text}');
    expect(ar['case.cure.ready.prior.OTHER_LAW']?.trim().endsWith(':')).toBe(false);
  });

  it('the ready text names the procedure the judge wrote', () => {
    const parts: CureTextParts = {
      statements: 'S',
      unsigned: 'U',
      conditions: '{conditions}',
      conditionNames: { CAPACITY: 'a', STANDING: 'b', INTEREST: 'c', AUTHORIZATION: 'd' },
      separator: '، ',
      lastSeparator: ' و',
      prior: { LABOUR_CONCILIATION: 'L', ADMINISTRATIVE_GRIEVANCE: 'G', OTHER_LAW: ar['case.cure.ready.prior.OTHER_LAW'] ?? '' },
      other: '{text}',
    };
    const text = composeCureText(parts, { grounds: ['PRIOR_PROCEDURE'], conditions: [], priorProcedure: 'OTHER_LAW', priorLaw: '  مسطرة التحكيم الإلزامي  ', otherGround: '' });
    expect(text).toContain('مسطرة التحكيم الإلزامي');
    expect(text).not.toContain('{text}');
    expect(composeCureText(parts, { grounds: ['PRIOR_PROCEDURE'], conditions: [], priorProcedure: 'LABOUR_CONCILIATION', priorLaw: 'X', otherGround: '' })).toBe('L');
  });
});

describe('the basis with no article of a ground (review of the grounds, C-4)', () => {
  it('the window has words for it, with the article in its place', () => {
    expect(ar['case.act.cureBasisFallback']).toContain('{article}');
  });
});

describe('the text edited (review of the grounds, C-6)', () => {
  it('the window says when the text no longer follows the grounds ticked', () => {
    expect(ar['case.act.cureEditedNotice']).toBeTruthy();
    expect(ar['case.act.cureEditedNotice']).toContain(ar['case.act.cureRestore'] ?? '\u0000');
  });
});
