// The hearing «تعيين الجلسة» proposes (Phase 3, lot 4هـ; plan of lot 4, decision 3), a script: the
// first hearing of the panel's schedule («جدول جلسات الهيئة») on or after the day the longest time
// to appear of the parties to be summoned has elapsed, as if each were served today. Pure: the
// parties' places, the time-limit table, the holidays, today and the hearings are given.
//
// Readings of the text, each tied to its article:
// - the time to appear (art. 88): five days for a party with a domicile or a residence within the
//   court's district, fifteen days anywhere else in the Kingdom; three months for a party with
//   neither a domicile nor a residence in the Kingdom (art. 89, first paragraph). The lengths are
//   the table's (rules/time-limits.json), counted by appearanceCheck: whole days, the art. 602
//   extension when the table cites it, marked (decision 89, س54).
// - an unknown place is treated as the longest, and the proposal is marked provisional while the
//   districts (س42) and the residence (س48) are open; a place resting on the districts table while
//   it is marked uncertain is marked too, and a residence only where art. 89 turns on it (س48).
// - no «average duration of service» is added, as the study suggests: the text gives it no basis.
// - the proposal is indicative: the judge chooses, and an earlier hearing is a warning, never a
//   refusal (decision 55).
import { addDays, moroccoDay, type HolidayCalendar } from '../rules/calendar';
import { appearanceCheck, type TimeLimitRuleSet, type TimeLimitStep, type TimeLimitUncertainty } from '../rules/time-limits';

/** Where a party is, for the time to appear (arts. 88 and 89). */
export type AppearancePlace = 'IN_DISTRICT' | 'IN_KINGDOM' | 'ABROAD' | 'UNKNOWN';

/** The rule of the time-limit table for each known place. */
export const APPEARANCE_RULES = {
  IN_DISTRICT: 'APPEARANCE_IN_DISTRICT',
  IN_KINGDOM: 'APPEARANCE_IN_KINGDOM',
  ABROAD: 'APPEARANCE_ABROAD',
} as const satisfies Record<Exclude<AppearancePlace, 'UNKNOWN'>, string>;
export type AppearanceRuleCode = (typeof APPEARANCE_RULES)[keyof typeof APPEARANCE_RULES];

export interface PartyPlace {
  readonly place: AppearancePlace;
  /** the place rests on a residence, not on a domicile or a seat (س48) */
  readonly residence: boolean;
  /** the place rests on the districts table (س42) */
  readonly fromDistrictTable: boolean;
}

/** An address of a party as registration kept it (PartyAddress). */
export interface PlaceAddress {
  readonly kind: string;
  readonly locality: string | null;
  readonly country: string | null;
  readonly withinCourtDistrict: boolean | null;
}

/** The kinds of address that are a place (art. 77): a domicile, a residence, a seat, a branch. */
const PLACE_KINDS: ReadonlySet<string> = new Set(['DOMICILE', 'RESIDENCE', 'REGISTERED_OFFICE', 'BRANCH']);

/**
 * The place of a party from its addresses (arts. 88 and 89): within the district when one of its
 * places lies within it; elsewhere in the Kingdom when one is in a city of the Kingdom (its district
 * known to lie outside, or not known); abroad only when every place it has is abroad; unknown with no
 * place at all. Art. 88 treats a residence as a domicile («موطن أو محل إقامة»), so a place in the
 * Kingdom resting on a residence is certain; it is marked (س48) only where art. 89 turns on it: a
 * residence in the Kingdom beside a domicile abroad, or a residence abroad (review of lot 4هـ, C-2).
 */
export function appearancePlaceOf(addresses: readonly PlaceAddress[]): PartyPlace {
  const places = addresses.filter((a) => PLACE_KINDS.has(a.kind));
  const abroad = places.filter((a) => a.country !== null);
  const domicileAbroad = abroad.some((a) => a.kind !== 'RESIDENCE');
  const onResidence = (rows: readonly PlaceAddress[]) => rows.every((a) => a.kind === 'RESIDENCE');
  const within = places.filter((a) => a.withinCourtDistrict === true);
  if (within.length > 0) return { place: 'IN_DISTRICT', residence: domicileAbroad && onResidence(within), fromDistrictTable: true };
  const kingdom = places.filter((a) => a.locality !== null && a.country === null);
  if (kingdom.length > 0) return { place: 'IN_KINGDOM', residence: domicileAbroad && onResidence(kingdom), fromDistrictTable: true };
  if (abroad.length > 0) return { place: 'ABROAD', residence: onResidence(abroad), fromDistrictTable: false };
  return { place: 'UNKNOWN', residence: false, fromDistrictTable: false };
}

/** What the proposal relied on that is not settled; any of them marks it «قيمة مؤقتة غير مؤكدة». */
export type ProposalUncertainty =
  | TimeLimitUncertainty
  /** a party's place is unknown, taken as the longest (س42, س48) */
  | { readonly kind: 'UNKNOWN_PLACE' }
  /** a party's place rests on the districts table, marked uncertain (س42) */
  | { readonly kind: 'DISTRICT_TABLE' }
  /** a party's place rests on a residence (س48) */
  | { readonly kind: 'RESIDENCE' };

export interface HearingSlot {
  readonly id: string;
  readonly startsAt: Date;
}

export interface HearingProposal {
  /** the first day a hearing may be held, as if every party were served today */
  readonly earliestDay: string;
  /** the party and the rule that set that day; null with nobody to summon */
  readonly governing: { readonly partyId: string; readonly place: AppearancePlace; readonly ruleCode: AppearanceRuleCode } | null;
  /** the first hearing given on or after that day; null when there is none */
  readonly hearingId: string | null;
  readonly steps: readonly TimeLimitStep[];
  /** the articles of the governing rule, and those of the holiday extension when it applied */
  readonly articles: readonly number[];
  readonly uncertainties: readonly ProposalUncertainty[];
}

export interface ProposalInput {
  /** the parties to be summoned, in the file's order */
  readonly parties: readonly { readonly partyId: string; readonly place: PartyPlace }[];
  /** the time-limit table in force today */
  readonly rules: TimeLimitRuleSet;
  readonly calendar: HolidayCalendar;
  /** today, Morocco */
  readonly today: string;
  /** the panel's scheduled hearings, not held, in the future */
  readonly hearings: readonly HearingSlot[];
  /** whether the districts table in force is marked uncertain (س42) */
  readonly districtTableUncertain: boolean;
}

interface Candidate {
  readonly ruleCode: AppearanceRuleCode;
  readonly earliestDay: string;
  readonly steps: readonly TimeLimitStep[];
  readonly articles: readonly number[];
  readonly uncertainties: readonly TimeLimitUncertainty[];
}

function candidate(input: ProposalInput, ruleCode: AppearanceRuleCode): Candidate {
  const rule = input.rules.rules.find((r) => r.code === ruleCode);
  if (!rule) throw new Error(`proposeHearing: no rule ${ruleCode} in ${input.rules.version}`);
  // The hearing day is not known yet: the check is asked for the earliest day alone.
  const check = appearanceCheck({ rule, settings: input.rules.settings, servedDay: input.today, hearingDay: input.today, calendar: input.calendar });
  const extended = check.steps.some((s) => s.kind === 'HOLIDAY_EXTENSION');
  return {
    ruleCode,
    earliestDay: check.earliestHearingDay,
    steps: check.steps,
    articles: [...new Set([...rule.articles, ...(extended ? input.rules.settings.weekendIsHoliday.articles : [])])],
    uncertainties: check.uncertainties,
  };
}

/** The candidates of a place: its own rule; for an unknown place, each of the three, the longest governing. */
function candidatesOf(input: ProposalInput, place: AppearancePlace): Candidate[] {
  if (place !== 'UNKNOWN') return [candidate(input, APPEARANCE_RULES[place])];
  return Object.values(APPEARANCE_RULES).map((code) => candidate(input, code));
}

export function proposeHearing(input: ProposalInput): HearingProposal {
  let governing: { partyId: string; place: AppearancePlace; candidate: Candidate } | null = null;
  for (const party of input.parties) {
    for (const c of candidatesOf(input, party.place.place)) {
      if (!governing || c.earliestDay > governing.candidate.earliestDay) governing = { partyId: party.partyId, place: party.place.place, candidate: c };
    }
  }
  const earliestDay = governing?.candidate.earliestDay ?? addDays(input.today, 1);
  const uncertainties: ProposalUncertainty[] = [...(governing?.candidate.uncertainties ?? [])];
  const places = input.parties.map((p) => p.place);
  if (places.some((p) => p.place === 'UNKNOWN')) uncertainties.push({ kind: 'UNKNOWN_PLACE' });
  if (input.districtTableUncertain && places.some((p) => p.fromDistrictTable)) uncertainties.push({ kind: 'DISTRICT_TABLE' });
  if (places.some((p) => p.residence)) uncertainties.push({ kind: 'RESIDENCE' });
  const hearing = [...input.hearings].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).find((h) => moroccoDay(h.startsAt) >= earliestDay);
  return {
    earliestDay,
    governing: governing ? { partyId: governing.partyId, place: governing.place, ruleCode: governing.candidate.ruleCode } : null,
    hearingId: hearing?.id ?? null,
    steps: governing?.candidate.steps ?? [],
    articles: governing?.candidate.articles ?? [],
    uncertainties,
  };
}

/** Whether a hearing on the given day (Morocco) is earlier than the proposal allows: a warning (decision 55). */
export function earlierThanProposal(hearingDay: string, proposal: Pick<HearingProposal, 'earliestDay'>): boolean {
  return hearingDay < proposal.earliestDay;
}
