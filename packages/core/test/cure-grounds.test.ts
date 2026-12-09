// The owner's decision of 8 December 2026 (decision 120), written before the code: the act of lot 4d
// is «إنذار بتصحيح المسطرة», the law's own words (art. 11, para. 4; art. 77, para. 7, its last; art. 216,
// para. 8, in appeal), and it carries one or more grounds the judge ticks from a closed list of the core,
// each with its article:
//   - STATEMENTS: completing missing or omitted statements (art. 77, para. 6; art. 216, para. 7, in appeal);
//   - UNSIGNED: the unsigned application (art. 77, para. 7, its last; art. 216, para. 8, in appeal);
//   - ACTION_CONDITIONS: proving capacity, standing, interest or authorization to sue (art. 11), each
//     of the four named; raised by the judge alone, never pre-filled by the rules;
//   - PRIOR_PROCEDURE: proof that a required prior procedure was followed: the preliminary
//     conciliation of the Labour Code (art. 313), the administrative grievance (art. 45), or a
//     procedure of another law the judge names, citing no article of this law (open question 82);
//   - OTHER: another ground the judge writes.
// The act's basis is the articles of the grounds chosen; the event records codes, never free text.
// Review of the grounds (written before the fix): the penalty of inadmissibility is the law's for the
// statements, the signature (arts. 77 and 216) and the conditions of the action (art. 11) alone, never
// for a prior procedure (arts. 313 and 45 carry none) nor the judge's own ground (C-1); the basis a
// warning takes when no ground chosen gives an article is marked provisional (C-4).
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  CURE_ACTION_CONDITIONS,
  CURE_DEFECT_CODES,
  CURE_GROUNDS,
  CURE_PRIOR_PROCEDURES,
  EventValidationError,
  cureChoiceValid,
  cureDefaultGrounds,
  cureGroundArticles,
  cureGroundProvisional,
  cureWarningAddressees,
  cureWarningBasis,
  cureWarningBasisProvisional,
  cureWarningPenalty,
  validateEventDetails,
  type FilingCheck,
} from '../src/index';

const FILE = '77777777-7777-4777-8777-777777777777';
const DOC = '88888888-8888-4888-8888-888888888888';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const D1 = '44444444-4444-4444-8444-444444444443';

const check = (code: FilingCheck['code'], partyKey: string | null = null): FilingCheck => ({
  code,
  level: 'WARNING',
  article: 77,
  section: null,
  partyKey,
  documentId: null,
  uncertain: false,
});

const parties = [
  { key: P1, side: 'PLAINTIFF' },
  { key: P2, side: 'PLAINTIFF' },
  { key: D1, side: 'DEFENDANT' },
];

describe('the closed lists of the core', () => {
  it('five grounds, the four conditions of art. 11 in its order, and the prior procedures', () => {
    expect([...CURE_GROUNDS]).toEqual(['STATEMENTS', 'UNSIGNED', 'ACTION_CONDITIONS', 'PRIOR_PROCEDURE', 'OTHER']);
    expect([...CURE_ACTION_CONDITIONS]).toEqual(['CAPACITY', 'STANDING', 'INTEREST', 'AUTHORIZATION']);
    expect([...CURE_PRIOR_PROCEDURES]).toEqual(['LABOUR_CONCILIATION', 'ADMINISTRATIVE_GRIEVANCE', 'OTHER_LAW']);
  });
});

describe('the article of each ground', () => {
  it('the statements and the unsigned application: art. 77 in first instance, art. 216 in appeal', () => {
    expect(cureGroundArticles('STATEMENTS', 'FIRST_INSTANCE')).toEqual([77]);
    expect(cureGroundArticles('UNSIGNED', 'FIRST_INSTANCE')).toEqual([77]);
    expect(cureGroundArticles('STATEMENTS', 'APPEAL')).toEqual([216]);
    expect(cureGroundArticles('UNSIGNED', 'APPEAL')).toEqual([216]);
  });

  it('the conditions of the action: art. 11, in either degree', () => {
    expect(cureGroundArticles('ACTION_CONDITIONS', 'FIRST_INSTANCE')).toEqual([11]);
    expect(cureGroundArticles('ACTION_CONDITIONS', 'APPEAL')).toEqual([11]);
  });

  it('a prior procedure: art. 313 for the labour conciliation, art. 45 for the grievance, none for another law, marked provisional', () => {
    expect(cureGroundArticles('PRIOR_PROCEDURE', 'FIRST_INSTANCE', 'LABOUR_CONCILIATION')).toEqual([313]);
    expect(cureGroundArticles('PRIOR_PROCEDURE', 'FIRST_INSTANCE', 'ADMINISTRATIVE_GRIEVANCE')).toEqual([45]);
    expect(cureGroundArticles('PRIOR_PROCEDURE', 'FIRST_INSTANCE', 'OTHER_LAW')).toEqual([]);
    expect(cureGroundProvisional('PRIOR_PROCEDURE', 'OTHER_LAW')).toBe(true);
    expect(cureGroundProvisional('PRIOR_PROCEDURE', 'LABOUR_CONCILIATION')).toBe(false);
    for (const ground of ['STATEMENTS', 'UNSIGNED', 'ACTION_CONDITIONS', 'OTHER'] as const) expect(cureGroundProvisional(ground, null), ground).toBe(false);
  });

  it('another ground the judge writes: no article of the law is claimed for it', () => {
    expect(cureGroundArticles('OTHER', 'FIRST_INSTANCE')).toEqual([]);
  });
});

describe('the grounds the checklist pre-fills', () => {
  it('the statements and the unsigned application, from the defects it names', () => {
    expect(cureDefaultGrounds([check('PARTY_QUALITY_MISSING', P1), check('APPLICATION_NOT_SIGNED')])).toEqual(['STATEMENTS', 'UNSIGNED']);
    expect(cureDefaultGrounds([check('SUMMARY_MISSING')])).toEqual(['STATEMENTS']);
    expect(cureDefaultGrounds([check('APPLICATION_NOT_SIGNED')])).toEqual(['UNSIGNED']);
    expect(cureDefaultGrounds([check('COURT_FEE_NOT_PAID')])).toEqual([]);
  });

  it('never the conditions of the action, the prior procedure nor another ground, whatever the checklist says', () => {
    const all = CURE_DEFECT_CODES.map((code) => check(code, P1));
    for (const grounds of [cureDefaultGrounds(all), ...all.map((c) => cureDefaultGrounds([c]))]) {
      expect(grounds).not.toContain('ACTION_CONDITIONS');
      expect(grounds).not.toContain('PRIOR_PROCEDURE');
      expect(grounds).not.toContain('OTHER');
    }
  });
});

describe('a valid choice of grounds', () => {
  const ok = { grounds: ['STATEMENTS'], conditions: [], priorProcedure: null } as const;

  it('needs one ground at least, each known and once', () => {
    expect(cureChoiceValid(ok)).toBe(true);
    expect(cureChoiceValid({ ...ok, grounds: [] })).toBe(false);
    expect(cureChoiceValid({ ...ok, grounds: ['STATEMENTS', 'STATEMENTS'] })).toBe(false);
    expect(cureChoiceValid({ ...ok, grounds: ['DEFECTS' as never] })).toBe(false);
  });

  it('names one condition of art. 11 at least with that ground, and none without it', () => {
    expect(cureChoiceValid({ grounds: ['ACTION_CONDITIONS'], conditions: ['STANDING', 'INTEREST'], priorProcedure: null })).toBe(true);
    expect(cureChoiceValid({ grounds: ['ACTION_CONDITIONS'], conditions: [], priorProcedure: null })).toBe(false);
    expect(cureChoiceValid({ grounds: ['ACTION_CONDITIONS'], conditions: ['STANDING', 'STANDING'], priorProcedure: null })).toBe(false);
    expect(cureChoiceValid({ grounds: ['ACTION_CONDITIONS'], conditions: ['AGE' as never], priorProcedure: null })).toBe(false);
    expect(cureChoiceValid({ grounds: ['STATEMENTS'], conditions: ['CAPACITY'], priorProcedure: null })).toBe(false);
  });

  it('names its prior procedure with that ground, and none without it', () => {
    expect(cureChoiceValid({ grounds: ['PRIOR_PROCEDURE'], conditions: [], priorProcedure: 'OTHER_LAW' })).toBe(true);
    expect(cureChoiceValid({ grounds: ['PRIOR_PROCEDURE'], conditions: [], priorProcedure: null })).toBe(false);
    expect(cureChoiceValid({ grounds: ['STATEMENTS'], conditions: [], priorProcedure: 'LABOUR_CONCILIATION' })).toBe(false);
    expect(cureChoiceValid({ grounds: ['PRIOR_PROCEDURE'], conditions: [], priorProcedure: 'MEDIATION' as never })).toBe(false);
  });
});

describe('whom the warning addresses by default (decision 117 as amended by decision 120)', () => {
  it('for the statements and the signature, as the checklist names them', () => {
    expect(cureWarningAddressees(['STATEMENTS'], [check('PLAINTIFF_ID_MISSING', P2)], parties)).toEqual([P2]);
    expect(cureWarningAddressees(['UNSIGNED'], [check('APPLICATION_NOT_SIGNED')], parties)).toEqual([P1, P2]);
    // A ground not chosen addresses nobody by its defects.
    expect(cureWarningAddressees(['UNSIGNED'], [check('PLAINTIFF_ID_MISSING', P2)], parties)).toEqual([]);
  });

  it('for the conditions of the action, a prior procedure or another ground: the claimants, whatever the checklist says', () => {
    for (const ground of ['ACTION_CONDITIONS', 'PRIOR_PROCEDURE', 'OTHER'] as const) {
      expect(cureWarningAddressees([ground], [], parties), ground).toEqual([P1, P2]);
    }
    expect(cureWarningAddressees(['ACTION_CONDITIONS'], [], [{ key: D1, side: 'RESPONDENT' }, { key: P1, side: 'APPELLANT' }])).toEqual([P1]);
  });

  it('the union, in the order of the parties, each once', () => {
    expect(cureWarningAddressees(['STATEMENTS', 'OTHER'], [check('PLAINTIFF_ID_MISSING', P2)], parties)).toEqual([P1, P2]);
  });
});

describe('the legal basis of the warning: the articles of the grounds chosen', () => {
  const articles = (b: ReturnType<typeof cureWarningBasis>) => (b.kind === 'LAW' ? b.articles : []);

  it('in first instance and in appeal', () => {
    expect(articles(cureWarningBasis({ grounds: ['STATEMENTS', 'ACTION_CONDITIONS'], priorProcedure: null }, 'FIRST_INSTANCE'))).toEqual([11, 77]);
    expect(articles(cureWarningBasis({ grounds: ['UNSIGNED'], priorProcedure: null }, 'APPEAL'))).toEqual([216]);
    expect(articles(cureWarningBasis({ grounds: ['STATEMENTS', 'UNSIGNED'], priorProcedure: null }, 'FIRST_INSTANCE'))).toEqual([77]);
    expect(articles(cureWarningBasis({ grounds: ['PRIOR_PROCEDURE', 'ACTION_CONDITIONS'], priorProcedure: 'LABOUR_CONCILIATION' }, 'FIRST_INSTANCE'))).toEqual([11, 313]);
  });

  it('with no ground of an article, the warning’s own power under art. 77 (art. 216 in appeal)', () => {
    expect(articles(cureWarningBasis({ grounds: ['OTHER'], priorProcedure: null }, 'FIRST_INSTANCE'))).toEqual([77]);
    expect(articles(cureWarningBasis({ grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW' }, 'APPEAL'))).toEqual([216]);
  });

  it('the table declares the articles of art. 11 and art. 77, and art. 216 in appeal; the act still opens no limit', () => {
    const cure = ACTIONS['case.order.cure-defects']?.procedure;
    expect(cure?.articles).toEqual([11, 77]);
    expect(cure?.articlesFor.APPEAL).toEqual([11, 216]);
    expect(cure?.opens).toEqual([]);
    expect(cure?.opensOnService).toEqual(['CURE_DEFECTS']);
  });
});

describe('the basis taken when no ground gives an article is provisional (review of the grounds, C-4)', () => {
  it('is provisional for the judge’s own ground or another law’s procedure alone, in either degree', () => {
    expect(cureWarningBasisProvisional({ grounds: ['OTHER'], priorProcedure: null }, 'FIRST_INSTANCE')).toBe(true);
    expect(cureWarningBasisProvisional({ grounds: ['PRIOR_PROCEDURE', 'OTHER'], priorProcedure: 'OTHER_LAW' }, 'APPEAL')).toBe(true);
  });

  it('is not provisional once one ground chosen gives an article', () => {
    expect(cureWarningBasisProvisional({ grounds: ['STATEMENTS'], priorProcedure: null }, 'FIRST_INSTANCE')).toBe(false);
    expect(cureWarningBasisProvisional({ grounds: ['ACTION_CONDITIONS', 'OTHER'], priorProcedure: null }, 'APPEAL')).toBe(false);
    expect(cureWarningBasisProvisional({ grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'ADMINISTRATIVE_GRIEVANCE' }, 'FIRST_INSTANCE')).toBe(false);
  });
});

describe('the penalty of inadmissibility, the law’s for some grounds alone (review of the grounds, C-1)', () => {
  it('the statements, the signature (arts. 77 and 216) and the conditions of the action (art. 11) carry it', () => {
    for (const ground of ['STATEMENTS', 'UNSIGNED', 'ACTION_CONDITIONS'] as const) expect(cureWarningPenalty([ground]), ground).toBe(true);
    expect(cureWarningPenalty(['PRIOR_PROCEDURE', 'UNSIGNED'])).toBe(true);
  });

  it('a prior procedure (arts. 313 and 45, or another law) and the judge’s own ground do not', () => {
    expect(cureWarningPenalty(['PRIOR_PROCEDURE'])).toBe(false);
    expect(cureWarningPenalty(['OTHER'])).toBe(false);
    expect(cureWarningPenalty(['PRIOR_PROCEDURE', 'OTHER'])).toBe(false);
  });
});

describe('the event of the warning records codes, never free text', () => {
  const base = { caseFileId: FILE, documentId: DOC, days: 10, envelopes: 1, readyTextKept: true };

  it('accepts the grounds, the conditions and the prior procedure as codes of the closed lists', () => {
    expect(() => validateEventDetails('case.cure-defects.ordered', { ...base, grounds: 'STATEMENTS:ACTION_CONDITIONS', conditions: 'STANDING:INTEREST', priorProcedure: null })).not.toThrow();
    expect(() => validateEventDetails('case.cure-defects.ordered', { ...base, grounds: 'PRIOR_PROCEDURE:OTHER', conditions: null, priorProcedure: 'OTHER_LAW' })).not.toThrow();
  });

  it('refuses a free text, an unknown code, a repeated code, no ground, or the grounds left out', () => {
    for (const grounds of ['إثبات الصفة', 'STATEMENTS:DEFECTS', 'STATEMENTS:STATEMENTS', '', 'statements']) {
      expect(() => validateEventDetails('case.cure-defects.ordered', { ...base, grounds, conditions: null, priorProcedure: null }), grounds).toThrow(EventValidationError);
    }
    expect(() => validateEventDetails('case.cure-defects.ordered', { ...base, grounds: 'ACTION_CONDITIONS', conditions: 'الصفة', priorProcedure: null })).toThrow(EventValidationError);
    expect(() => validateEventDetails('case.cure-defects.ordered', { ...base, grounds: 'OTHER', conditions: null, priorProcedure: null, otherGround: 'نص' })).toThrow(EventValidationError);
    expect(() => validateEventDetails('case.cure-defects.ordered', base)).toThrow(EventValidationError);
  });
});
