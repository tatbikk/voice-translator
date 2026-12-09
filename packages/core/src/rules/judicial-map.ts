// The judicial map (decision 121): the first-instance courts and the courts of
// appeal, in the six categories of art. 1 of law 38.15 (general, commercial and
// administrative, of each degree), each with a stable code, its Arabic name and
// the court its judgments are appealed to.
//   rules/judicial-map.json  dated versions, sourced to decree 2.23.665 as
//                            amended; the release loads the version in force
//                            into the Court table (apps/web/src/cli/load-courts.ts)
// The court-by-court table is not yet checked against the official bulletin
// (open question s81): every version says so (uncertain).
import { z } from 'zod';
import type { Dated } from './in-force';
import { SPECIALTIES, type Specialty } from '../filing/rules';
import type { CourtDegree } from '../roles';

export const COURT_DEGREES = ['FIRST_INSTANCE', 'APPEAL'] as const satisfies readonly CourtDegree[];

/** The six categories of courts, in the order of art. 1 of law 38.15, first degree first. */
export const COURT_CATEGORIES = [
  'FIRST_INSTANCE',
  'FIRST_INSTANCE_COMMERCIAL',
  'FIRST_INSTANCE_ADMINISTRATIVE',
  'APPEAL',
  'APPEAL_COMMERCIAL',
  'APPEAL_ADMINISTRATIVE',
] as const;
export type CourtCategory = (typeof COURT_CATEGORIES)[number];

export function courtCategory(degree: CourtDegree, specialty: Specialty): CourtCategory {
  return specialty === 'GENERAL' ? degree : `${degree}_${specialty}`;
}

const dated = {
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  source: z.string().min(1),
};

/** A court code never changes once loaded: plain lower-case ASCII, the row's key across releases. */
export const COURT_CODE = /^[a-z][a-z0-9-]{1,47}$/;

const court = z
  .object({
    code: z.string().regex(COURT_CODE),
    name: z.string().min(1).max(200),
    degree: z.enum(COURT_DEGREES),
    specialty: z.enum(SPECIALTIES),
    /** the code of the court of appeal of the same specialty; null for a court of appeal */
    appealCourtCode: z.string().regex(COURT_CODE).nullable(),
  })
  .strict();

export const JudicialMapRuleSetSchema = z
  .object({
    ...dated,
    /** the table is compiled from secondary sources, not yet checked against the official bulletin (s81) */
    uncertain: z.boolean(),
    courts: z.array(court).min(1),
  })
  .strict()
  .superRefine((set, ctx) => {
    const codes = new Map<string, z.infer<typeof court>>();
    const names = new Set<string>();
    set.courts.forEach((c, i) => {
      if (codes.has(c.code)) ctx.addIssue({ code: 'custom', message: 'a court code appears twice', path: ['courts', i, 'code'] });
      if (names.has(c.name)) ctx.addIssue({ code: 'custom', message: 'a court name appears twice', path: ['courts', i, 'name'] });
      codes.set(c.code, c);
      names.add(c.name);
    });
    set.courts.forEach((c, i) => {
      const path = ['courts', i, 'appealCourtCode'];
      if (c.degree === 'APPEAL') {
        if (c.appealCourtCode !== null) ctx.addIssue({ code: 'custom', message: 'a court of appeal names an appeal court', path });
        return;
      }
      const appeal = c.appealCourtCode === null ? undefined : codes.get(c.appealCourtCode);
      if (!appeal) ctx.addIssue({ code: 'custom', message: 'the appeal court is not in the list', path });
      else if (appeal.degree !== 'APPEAL') ctx.addIssue({ code: 'custom', message: 'the appeal court is not a court of appeal', path });
      else if (appeal.specialty !== c.specialty) ctx.addIssue({ code: 'custom', message: 'the appeal court is of another specialty', path });
    });
  });
export type JudicialMapRuleSet = z.infer<typeof JudicialMapRuleSetSchema> & Dated;
export type JudicialMapCourt = JudicialMapRuleSet['courts'][number];

export interface CourtGroup<T> {
  readonly category: CourtCategory;
  readonly courts: readonly T[];
}

const ARABIC = new Intl.Collator('ar');

/**
 * Courts grouped by category, in the order of COURT_CATEGORIES, each group sorted
 * by its Arabic names; a category without a court is left out. For the lists that
 * offer a court (the filing screen, the public pages, the account form).
 */
export function groupCourtsByCategory<T extends { readonly name: string; readonly degree: CourtDegree; readonly specialty: Specialty }>(courts: readonly T[]): CourtGroup<T>[] {
  return COURT_CATEGORIES.map((category) => ({
    category,
    courts: courts.filter((c) => courtCategory(c.degree, c.specialty) === category).sort((a, b) => ARABIC.compare(a.name, b.name)),
  })).filter((group) => group.courts.length > 0);
}

/**
 * What is wrong with the versions of the judicial map, or nothing: each against the schema, the
 * versions named once and not overlapping. The release refuses to load a map with a problem
 * (paths and messages only, never a value of the table).
 */
export function judicialMapProblems(versions: readonly unknown[]): string[] {
  const problems: string[] = [];
  const valid: JudicialMapRuleSet[] = [];
  versions.forEach((version, i) => {
    const parsed = JudicialMapRuleSetSchema.safeParse(version);
    if (!parsed.success) problems.push(...parsed.error.issues.map((issue) => `[${String(i)}].${issue.path.join('.')}: ${issue.message}`));
    else if (parsed.data.validTo !== null && parsed.data.validTo <= parsed.data.validFrom) problems.push(`[${String(i)}].validTo: must come after validFrom`);
    else valid.push(parsed.data);
  });
  valid.forEach((a, i) => {
    for (const b of valid.slice(i + 1)) {
      if (a.version === b.version) problems.push(`${b.version}: version appears twice`);
      else if ((a.validTo === null || b.validFrom < a.validTo) && (b.validTo === null || a.validFrom < b.validTo)) problems.push(`${b.version}: overlaps version ${a.version}`);
    }
  });
  return problems;
}
