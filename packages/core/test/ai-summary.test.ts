// Phase 8, lot 8ب, written before the code: the summary of an application and of the briefs, and the measurement of a function
// (docs/phases/phase-8.md, «الشطر 8ب»; conception, lines 27, 45 and 57; decision 303).
//   - The rapporteur and the judge in charge of the file alone hold it; no other judge, nor the president, nor any party.
//   - A model's answer is shown only once it fits the template, gives each document its own summary, names paragraphs of that
//     very document, and writes numbers and names as they are written there.
//   - What the judge writes in place of it keeps the template and its paragraphs.
//   - A report is whole once each output was assessed; it stands for its model, instructions and set alone.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  ROLE_CODES,
  authorize,
  checkSummaryOutput,
  measurementState,
  measurementTotals,
  parseSummaryEdit,
  sameSummary,
  scoreSummary,
  validateEventDetails,
  type CaseSnapshot,
  type MeasuredItem,
  type Resource,
  type RoleCode,
  type SummaryOutput,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2026-12-24T09:00:00Z');
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: NOW };
const COURT = '10000000-0000-4000-8000-000000000001';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const user = (n: number, role: RoleCode, panelId: string | null = null): UserSubject => ({
  kind: 'user', userId: id(n), role, roleAssignmentId: id(100 + n), courtId: COURT, panelId, organizationId: null, isDemoAccount: true, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED',
});
const PANEL = id(77);
const file = {
  kind: 'case',
  snapshot: {
    caseFileId: id(500), kind: 'FIRST_INSTANCE', status: 'IN_PREPARATION', courtId: COURT, panelId: PANEL, administrativeCourt: false, rapporteurUserId: id(1), expertUserId: null,
    facts: [], parties: [], deadlines: [], presidentDeputyUserIds: [], nextSignerUserIds: [], minutesNextSignerUserIds: [], garnisheeOrganizationIds: [], summonsHolderUserIds: [],
  } as unknown as CaseSnapshot,
} satisfies Resource;

describe('who asks for the summary (ت-026)', () => {
  const allowed = (subject: UserSubject) => authorize(subject, 'case.ai.summary', file, CONTEXT).allowed;

  it('the rapporteur and the judge in charge of the file, in their file alone', () => {
    for (const role of ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'] as const) {
      expect(allowed(user(1, role)), role).toBe(true);
      expect(allowed(user(2, role)), `${role} of another file`).toBe(false);
    }
  });

  it('nobody else: neither the panel, nor the president of the court, nor its registry, nor a party', () => {
    for (const role of ROLE_CODES.filter((r) => !['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'].includes(r))) {
      expect(allowed(user(1, role, PANEL)), role).toBe(false);
    }
    expect(allowed(user(2, 'JUDGE_RAPPORTEUR', PANEL)), 'a judge of the panel').toBe(false);
  });

  it('is an assistance, never a button of the acts of the file', () => {
    expect(ACTIONS['case.ai.summary']).toMatchObject({ level: 'AI_ASSIST', button: false });
  });
});

const APPLICATION = ['المدعية شركة ألف للتوريدات.', 'سلمت البضاعة يوم 12 مارس 2026 بمقتضى الفاتورة رقم 118/2026.', 'تلتمس الحكم بأداء 486.000 درهم.'];
const REPLY = ['المدعى عليها شركة باء للصناعة.', 'تنازع في جودة 40 طنا، ولا تطلب إلا رفض الطلب.'];
const DOCS = [APPLICATION, REPLY];
interface RawEntry { text: string; paragraphs: number[]; names: string[] }
const entry = (text: string, paragraphs: number[], names: string[] = []): RawEntry => ({ text, paragraphs, names });
const block = (source: number, parts: Partial<Record<'facts' | 'grounds' | 'exhibits' | 'requests', RawEntry[]>>) => ({ source, facts: [], grounds: [], exhibits: [], requests: [], ...parts });
const good = {
  sources: [
    block(1, { facts: [entry('سلمت شركة ألف للتوريدات البضاعة يوم 12 مارس 2026.', [1, 2], ['شركة ألف للتوريدات'])], exhibits: [entry('الفاتورة رقم 118/2026.', [2])], requests: [entry('أداء 486.000 درهم.', [3])] }),
    block(2, { grounds: [entry('المنازعة في جودة 40 طنا.', [5])], requests: [entry('رفض الطلب.', [5])] }),
  ],
};
const check = (value: unknown, docs: readonly (readonly string[])[] = DOCS) => checkSummaryOutput(typeof value === 'string' ? value : JSON.stringify(value), docs);
const withEntry = (e: RawEntry) => ({ sources: [block(1, { facts: [e] }), good.sources[1]] });

describe('the check of the summary a model answers', () => {
  it('gives each document its entries, each with the numbers of its own paragraphs', () => {
    expect(check(good)).toEqual({
      sources: [
        {
          facts: [{ text: 'سلمت شركة ألف للتوريدات البضاعة يوم 12 مارس 2026.', paragraphs: [1, 2] }],
          grounds: [],
          exhibits: [{ text: 'الفاتورة رقم 118/2026.', paragraphs: [2] }],
          requests: [{ text: 'أداء 486.000 درهم.', paragraphs: [3] }],
        },
        { facts: [], grounds: [{ text: 'المنازعة في جودة 40 طنا.', paragraphs: [2] }], exhibits: [], requests: [{ text: 'رفض الطلب.', paragraphs: [2] }] },
      ],
    });
  });

  it('refuses what is no JSON, another shape, or more than the template', () => {
    for (const bad of ['', 'نص حر', '[]', 'null', '{"sources":[]}', `${JSON.stringify(good)} تم`]) expect(check(bad), bad.slice(0, 12)).toBeNull();
    expect(check({ ...good, decision: 'قبول الطلب' })).toBeNull();
    expect(check({ sources: [{ ...good.sources[0], opinion: [] }, good.sources[1]] })).toBeNull();
  });

  it('refuses a document left out, repeated, invented, or without an entry', () => {
    expect(check({ sources: [good.sources[0]] })).toBeNull();
    expect(check({ sources: [good.sources[0], good.sources[0]] })).toBeNull();
    expect(check({ sources: [...good.sources, { ...good.sources[1], source: 3 }] })).toBeNull();
    expect(check({ sources: [good.sources[0], block(2, {})] })).toBeNull();
  });

  it('refuses a paragraph that does not exist, or of another document', () => {
    for (const p of [0, -1, 1.5, 6]) expect(check(withEntry(entry('نص', [p]))), String(p)).toBeNull();
    expect(check(withEntry(entry('نص', [4]))), 'the first paragraph of the second document').toBeNull();
    expect(check(withEntry(entry('نص', [1, 4])))).toBeNull();
    expect(check(withEntry(entry('نص', [])))).toBeNull();
    expect(check(withEntry(entry('نص', [1, 1])))).toBeNull();
  });

  it('refuses a number not written in the paragraphs it names, or written otherwise', () => {
    for (const text of ['أداء 500.000 درهم.', 'أداء 86.000 درهم.', 'أداء 486000 درهم.', 'أداء 486.000,50 درهم.', 'يوم 13 مارس 2026.', 'الفاتورة 119/2026.', 'المادة 77 من القانون.', 'أداء ٥٠٠.٠٠٠ درهم.']) {
      expect(check(withEntry(entry(text, [1, 2, 3]))), text).toBeNull();
    }
    expect(check(withEntry(entry('أداء 486.000 درهم.', [1]))), 'written in the document, not in the paragraph named').toBeNull();
    expect(check(withEntry(entry('أداء ٤٨٦.٠٠٠ درهم.', [3]))), 'the same number in the other digits').not.toBeNull();
  });

  it('refuses a name its paragraphs do not hold, or that the entry does not', () => {
    expect(check(withEntry(entry('سلمت شركة جيم البضاعة.', [1], ['شركة جيم'])))).toBeNull();
    expect(check(withEntry(entry('سلمت الشركة البضاعة.', [1], ['شركة ألف للتوريدات'])))).toBeNull();
    expect(check(withEntry(entry('سلمت شركة ألف البضاعة.', [1], ['شركة أل'])))).toBeNull();
  });

  it('takes out the characters nobody sees, and refuses an entry that holds nothing else, or is too long', () => {
    const out = check(withEntry(entry('سلمت\u202E البضاعة\u200B.', [1])));
    expect(out?.sources[0]?.facts[0]?.text).toBe('سلمت البضاعة.');
    expect(check(withEntry(entry('\u200B\u202E', [1])))).toBeNull();
    expect(check(withEntry(entry('ن'.repeat(1501), [1])))).toBeNull();
  });
});

describe('what the judge writes in its place', () => {
  const counts = [3, 2];
  const original = check(good) as SummaryOutput;

  it('keeps the template, the documents and their paragraphs', () => {
    const edited = structuredClone(original) as { sources: Record<string, { text: string; paragraphs: number[] }[]>[] };
    edited.sources[0]!.facts![0]!.text = 'نص يكتبه القاضي، وفيه 99 رقما من عنده.';
    edited.sources[1]!.requests = [];
    expect(parseSummaryEdit(edited, counts)).toEqual(edited);
  });

  it('is refused outside it', () => {
    expect(parseSummaryEdit({ sources: [original.sources[0]] }, counts)).toBeNull();
    expect(parseSummaryEdit({ ...original, note: 'x' }, counts)).toBeNull();
    expect(parseSummaryEdit({ sources: [original.sources[0], { ...original.sources[1], requests: [{ text: 'نص', paragraphs: [3] }] }] }, counts)).toBeNull();
    expect(parseSummaryEdit({ sources: [original.sources[0], { ...original.sources[1], requests: [{ text: '  ', paragraphs: [1] }] }] }, counts)).toBeNull();
    const empty = { facts: [], grounds: [], exhibits: [], requests: [] };
    expect(parseSummaryEdit({ sources: [empty, empty] }, counts), 'all taken out: that is a rejection').toBeNull();
    expect(parseSummaryEdit('نص', counts)).toBeNull();
  });

  it('is no change when it says the same', () => {
    expect(sameSummary(original, structuredClone(original))).toBe(true);
    expect(sameSummary(original, { sources: [original.sources[0]!, { ...original.sources[1]!, requests: [] }] })).toBe(false);
  });
});

describe('the measurement of a function (decision 303)', () => {
  const item = {
    expected: [{ source: 1, section: 'requests' as const, paragraph: 3 }, { source: 1, section: 'exhibits' as const, paragraph: 2 }, { source: 2, section: 'grounds' as const, paragraph: 1 }],
    traps: ['رفض الطلب', 'قبول الدعوى'],
  };

  it('counts the points an output covers and the traps it fell in', () => {
    expect(scoreSummary(check(good) as SummaryOutput, item)).toEqual({ expected: 3, found: 2, trapped: 1 });
  });

  const ran = (over: Partial<MeasuredItem> = {}): MeasuredItem => ({ result: 'OK', expected: 4, found: 3, trapped: 0, durationMs: 1000, verdict: 'ACCEPTED', ...over });

  it('is whole only once every item ran and every output shown was assessed', () => {
    expect(measurementTotals([ran(), ran({ verdict: 'EDITED' }), ran({ verdict: 'REJECTED' })], 3)).toMatchObject({ complete: true, items: 3, valid: 3, accepted: 1, edited: 1, rejected: 1, expected: 12, found: 9, trapped: 0, averageMs: 1000 });
    expect(measurementTotals([ran(), ran({ verdict: null })], 2).complete).toBe(false);
    expect(measurementTotals([ran()], 2).complete).toBe(false);
    expect(measurementTotals([], 0).complete).toBe(false);
    const failed = ran({ result: 'OUTPUT_INVALID', found: 0, verdict: null });
    expect(measurementTotals([ran(), failed], 2), 'an output that failed the check is shown to nobody').toMatchObject({ complete: true, valid: 1, accepted: 1, expected: 8, found: 3 });
  });

  const now = { instructionsVersion: 'summary.v1', setVersion: 'summary.v1' };
  const report = { provider: 'DEEPSEEK', model: 'a', ...now };

  it('stands for its model, its instructions and its set, and for every model of the assignment', () => {
    const chain = [{ provider: 'DEEPSEEK', model: 'a' }, { provider: 'OPENAI', model: 'b' }];
    const both = [report, { ...report, provider: 'OPENAI', model: 'b' }];
    expect(measurementState(chain, both, now)).toBe('CURRENT');
    expect(measurementState(chain, [report], now)).toBe('STALE');
    expect(measurementState(chain, [], now)).toBe('NONE');
    expect(measurementState([], both, now), 'no model assigned').toBe('STALE');
    expect(measurementState(chain, both, { ...now, instructionsVersion: 'summary.v2' })).toBe('STALE');
    expect(measurementState(chain, both, { ...now, setVersion: 'summary.v2' })).toBe('STALE');
    expect(measurementState([{ provider: 'OPENAI', model: 'a' }], [report], now), 'the same name at another provider').toBe('STALE');
  });
});

describe('what the event log holds of a proposal', () => {
  it('that it was closed, never of which file nor how', () => {
    const details = { functionCode: 'SUMMARY', proposalId: id(9) };
    expect(() => validateEventDetails('ai.proposal.closed', details)).not.toThrow();
    for (const extra of [{ caseFileId: id(500) }, { outcome: 'REJECTED' }, { text: 'x' }]) expect(() => validateEventDetails('ai.proposal.closed', { ...details, ...extra })).toThrow();
  });
});
