// Runs packages/core/rules-tests/appearance.md against the time-limit table
// (rules/time-limits.json): the hearing «تعيين الجلسة» proposes, the first
// hearing of the panel's schedule on or after the day the longest time to appear
// of the parties to be summoned has elapsed, as if they were served today
// (arts. 88, 89 and 602; Phase 3, lot 4هـ, plan decision 3). Written before the
// code. A script, never a decision: the judge chooses, and an earlier hearing is
// a warning, not a refusal (decision 55).
import { describe, expect, it } from 'vitest';
import {
  appearancePlaceOf,
  earlierThanProposal,
  moroccoInstant,
  proposeHearing,
  ruleInForce,
  type AppearancePlace,
  type HolidayCalendar,
  type PartyPlace,
  type PlaceAddress,
  type TimeLimitRuleSet,
} from '../../src/index';
import { readRules, rows, yes } from './md-tables';

const FILE = 'appearance.md';
const sets = readRules<TimeLimitRuleSet[]>('time-limits.json');
const calendar: HolidayCalendar = {
  dates: rows(FILE, 'العطل المعتمدة في هذه الحالات').map(([date]) => date ?? ''),
  weekendDays: [6, 0],
  uncertainDates: [],
  coversUntil: '2027-12-31',
};

/** The address registration would have kept for each place of the cases (review of lot 4هـ, C-2: read through appearancePlaceOf). */
const ADDRESSES: Record<string, (kind: string) => PlaceAddress[]> = {
  'داخل الدائرة': (kind) => [{ kind, locality: 'casablanca', country: null, withinCourtDistrict: true }],
  'في المملكة': (kind) => [{ kind, locality: 'rabat', country: null, withinCourtDistrict: false }],
  'خارج المملكة': (kind) => [{ kind, locality: null, country: 'فرنسا', withinCourtDistrict: false }],
  'غير معروف': () => [],
};

/** A party's place as the case states it: «داخل الدائرة بمحل إقامة» rests on a residence, read as registration keeps it. */
function placeOf(cell: string): PartyPlace {
  const residence = cell.endsWith(' بمحل إقامة');
  const name = residence ? cell.slice(0, -' بمحل إقامة'.length) : cell;
  const addresses = ADDRESSES[name];
  if (!addresses) throw new Error(`«الأطراف» not read: «${cell}»`);
  return appearancePlaceOf(addresses(residence ? 'RESIDENCE' : 'DOMICILE'));
}

const list = (cell: string) => cell.split('،').map((c) => c.trim()).filter((c) => c !== '');

/** The articles of a «السند» cell: «م 88 و602 و603» is [88, 602, 603]. */
function articlesOf(cell: string): number[] {
  const parts = cell.startsWith('م ') ? cell.slice(2).split(' و') : [];
  if (parts.length === 0 || !parts.every((p) => /^\d+$/.test(p))) throw new Error(`«السند» not read: «${cell}»`);
  return parts.map(Number);
}

describe('the hearing «تعيين الجلسة» proposes, in plain language', () => {
  for (const [caseText = '', today = '', parties = '', marked = '', hearings = '', earliest = '', proposed = '', provisional = '', basis = ''] of rows(FILE, 'حالات الاقتراح')) {
    it(caseText, () => {
      const rules = ruleInForce(sets, today);
      if (!rules) throw new Error(`no table in force on ${today}`);
      const slots = list(hearings).map((day, i) => ({ id: `h${String(i)}`, startsAt: moroccoInstant(`${day} 09:00`) }));
      const proposal = proposeHearing({
        parties: list(parties).map((cell, i) => ({ partyId: `p${String(i)}`, place: placeOf(cell) })),
        rules,
        calendar,
        today,
        hearings: slots,
        districtTableUncertain: yes(marked),
      });
      expect(proposal.earliestDay).toBe(earliest);
      const expectedId = proposed === 'لا جلسة' ? null : (slots[list(hearings).indexOf(proposed)]?.id ?? 'not listed');
      expect(proposal.hearingId).toBe(expectedId);
      expect(proposal.uncertainties.length > 0, `flagged «${provisional}»: ${JSON.stringify(proposal.uncertainties)}`).toBe(yes(provisional));
      expect([...proposal.articles].sort((a, b) => a - b)).toEqual(articlesOf(basis).sort((a, b) => a - b));
    });
  }

  for (const [caseText = '', earliest = '', chosen = '', earlier = ''] of rows(FILE, 'جلسة أقرب من المقترح')) {
    it(caseText, () => {
      expect(earlierThanProposal(chosen, { earliestDay: earliest })).toBe(yes(earlier));
    });
  }
});

describe('the proposal', () => {
  const rules = ruleInForce(sets, '2027-03-01')!;
  const place = (p: AppearancePlace): PartyPlace => ({ place: p, residence: false, fromDistrictTable: false });

  it('names the party and the rule that govern it: the longest time to appear, the first party on a tie', () => {
    const proposal = proposeHearing({
      parties: [
        { partyId: 'a', place: place('IN_DISTRICT') },
        { partyId: 'b', place: place('IN_KINGDOM') },
        { partyId: 'c', place: place('IN_KINGDOM') },
      ],
      rules,
      calendar,
      today: '2027-03-01',
      hearings: [],
      districtTableUncertain: false,
    });
    expect(proposal.governing).toEqual({ partyId: 'b', place: 'IN_KINGDOM', ruleCode: 'APPEARANCE_IN_KINGDOM' });
    expect(proposal.hearingId).toBeNull();
  });

  it('treats an unknown place as the longest of the three, and says so', () => {
    const proposal = proposeHearing({ parties: [{ partyId: 'x', place: place('UNKNOWN') }], rules, calendar, today: '2027-03-01', hearings: [], districtTableUncertain: false });
    expect(proposal.governing).toEqual({ partyId: 'x', place: 'UNKNOWN', ruleCode: 'APPEARANCE_ABROAD' });
    expect(proposal.uncertainties.map((u) => u.kind)).toContain('UNKNOWN_PLACE');
  });

  it('marks the districts table only when a place rests on it', () => {
    const abroad = proposeHearing({ parties: [{ partyId: 'x', place: place('ABROAD') }], rules, calendar, today: '2027-03-01', hearings: [], districtTableUncertain: true });
    expect(abroad.uncertainties.map((u) => u.kind)).not.toContain('DISTRICT_TABLE');
    const inDistrict = proposeHearing({
      parties: [{ partyId: 'x', place: { place: 'IN_DISTRICT', residence: false, fromDistrictTable: true } }],
      rules,
      calendar,
      today: '2027-03-03',
      hearings: [],
      districtTableUncertain: true,
    });
    expect(inDistrict.uncertainties.map((u) => u.kind)).toContain('DISTRICT_TABLE');
  });

  it('with nobody to summon, proposes the first hearing after today', () => {
    const proposal = proposeHearing({
      parties: [],
      rules,
      calendar,
      today: '2027-03-01',
      hearings: [
        { id: 'today', startsAt: moroccoInstant('2027-03-01 15:00') },
        { id: 'tomorrow', startsAt: moroccoInstant('2027-03-02 09:00') },
      ],
      districtTableUncertain: false,
    });
    expect(proposal).toMatchObject({ earliestDay: '2027-03-02', hearingId: 'tomorrow', governing: null });
  });

  it('reads the hearings in their order of time, whatever the order given', () => {
    const proposal = proposeHearing({
      parties: [{ partyId: 'x', place: place('IN_DISTRICT') }],
      rules,
      calendar,
      today: '2027-03-03',
      hearings: [
        { id: 'late', startsAt: moroccoInstant('2027-03-15 09:00') },
        { id: 'afternoon', startsAt: moroccoInstant('2027-03-09 15:00') },
        { id: 'morning', startsAt: moroccoInstant('2027-03-09 09:00') },
      ],
      districtTableUncertain: false,
    });
    expect(proposal.hearingId).toBe('morning');
  });
});

describe('the place of a party, from its addresses kept at registration (arts. 88 and 89)', () => {
  const at = (kind: string, values: { locality?: string; country?: string; within?: boolean | null }) => ({
    kind,
    locality: values.locality ?? null,
    country: values.country ?? null,
    withinCourtDistrict: values.within ?? null,
  });

  it('is within the district for a domicile, a seat or a residence within it; art. 88 treats a residence as a domicile, so it is not marked', () => {
    expect(appearancePlaceOf([at('DOMICILE', { locality: 'casablanca', within: true })])).toEqual({ place: 'IN_DISTRICT', residence: false, fromDistrictTable: true });
    expect(appearancePlaceOf([at('REGISTERED_OFFICE', { locality: 'mohammedia', within: true })])).toEqual({ place: 'IN_DISTRICT', residence: false, fromDistrictTable: true });
    // Review of lot 4هـ, C-2: «موطن أو محل إقامة داخل دائرة نفوذ المحكمة» (art. 88): five days, certain.
    expect(appearancePlaceOf([at('RESIDENCE', { locality: 'berrechid', within: true })])).toEqual({ place: 'IN_DISTRICT', residence: false, fromDistrictTable: true });
    expect(appearancePlaceOf([at('RESIDENCE', { locality: 'rabat', within: false })])).toEqual({ place: 'IN_KINGDOM', residence: false, fromDistrictTable: true });
  });

  it('marks a residence only where art. 89 turns on it (س48): a residence in the Kingdom beside a domicile abroad, or a residence abroad', () => {
    expect(appearancePlaceOf([at('DOMICILE', { country: 'فرنسا' }), at('RESIDENCE', { locality: 'rabat', within: false })])).toEqual({ place: 'IN_KINGDOM', residence: true, fromDistrictTable: true });
    expect(appearancePlaceOf([at('RESIDENCE', { country: 'فرنسا' })])).toEqual({ place: 'ABROAD', residence: true, fromDistrictTable: false });
  });

  it('is elsewhere in the Kingdom for a city outside the district, or a city whose district is unknown', () => {
    expect(appearancePlaceOf([at('DOMICILE', { locality: 'rabat', within: false })])).toEqual({ place: 'IN_KINGDOM', residence: false, fromDistrictTable: true });
    expect(appearancePlaceOf([at('DOMICILE', { locality: 'tangier', within: null })])).toEqual({ place: 'IN_KINGDOM', residence: false, fromDistrictTable: true });
  });

  it('is abroad only without a domicile or a residence in the Kingdom (art. 89, first paragraph)', () => {
    expect(appearancePlaceOf([at('DOMICILE', { country: 'فرنسا', within: false })])).toEqual({ place: 'ABROAD', residence: false, fromDistrictTable: false });
    expect(appearancePlaceOf([at('DOMICILE', { country: 'فرنسا', within: false }), at('RESIDENCE', { locality: 'casablanca', within: true })])).toEqual({
      place: 'IN_DISTRICT',
      residence: true,
      fromDistrictTable: true,
    });
  });

  it('is unknown with no place at all: an e-mail or a telephone is no place', () => {
    expect(appearancePlaceOf([])).toEqual({ place: 'UNKNOWN', residence: false, fromDistrictTable: false });
    expect(appearancePlaceOf([at('ELECTRONIC', {}), at('PHONE', {}), at('DOMICILE', {})])).toEqual({ place: 'UNKNOWN', residence: false, fromDistrictTable: false });
  });
});
