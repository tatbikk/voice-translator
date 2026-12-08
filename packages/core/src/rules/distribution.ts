// The distribution rule (conception, «أسس المقترح الآلي»; decision 113): a
// deterministic script that proposes the rapporteur of a new file, never
// assigns him. Only the president or his deputy writes the rapporteur, by
// «تعيين» or «تغيير» (case.rapporteur.confirm / assign-other).
//   rules/distribution.json  dated versions: the panels a case type is given to,
//                            the weights of a judge's pending and previous files,
//                            the gap of load the rotation tolerates. Every value
//                            is presumed for the demo (s53).
// The candidates, their order, panels and loads come from the server (the
// judges' standing roles in the court, their files, the assignment log): this
// function reads no database and no clock.
import { z } from 'zod';
import type { Dated } from './in-force';

const dated = {
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  source: z.string().min(1),
};

export const DistributionRuleSetSchema = z
  .object({
    ...dated,
    /** every value of the version is presumed until the official rule is known (s53) */
    uncertain: z.boolean(),
    /** the roles that make a judge a candidate, by kind of file */
    candidateRoles: z
      .object({
        FIRST_INSTANCE: z.array(z.enum(['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE'])).min(1),
        APPEAL: z.array(z.literal('COUNSELLOR_RAPPORTEUR')).min(1),
      })
      .strict(),
    /** a judge's load: his pending files and his previous files, each by its weight */
    weights: z.object({ pending: z.number().int().min(0), previous: z.number().int().min(0) }).strict(),
    /** the load above the lowest one beyond which the judge whose turn it is passes his turn */
    maxGap: z.number().int().min(0),
    /** the panels a case type is given to, by court and panel name; any other type goes to the other panels */
    panels: z
      .array(
        z
          .object({
            courtCode: z.string().min(1),
            panelName: z.string().min(1),
            caseTypes: z.array(z.string().regex(/^\d{3,5}$/)).min(1),
          })
          .strict(),
      ),
  })
  .strict();
export type DistributionRuleSet = z.infer<typeof DistributionRuleSetSchema> & Dated;

export interface DistributionCandidate {
  readonly userId: string;
  readonly panelId: string | null;
  readonly panelName: string | null;
  /** his place in the court's list of judges (the order of his standing role) */
  readonly order: number;
  /** files assigned to him and not judged yet */
  readonly pending: number;
  /** files assigned to him and judged or closed */
  readonly previous: number;
  /** an apparent impediment the platform records (art. 4): he is a party to the file */
  readonly impediment: 'PARTY' | null;
}

export interface DistributionInput {
  readonly rules: DistributionRuleSet;
  readonly courtCode: string;
  readonly caseType: string | null;
  readonly candidates: readonly DistributionCandidate[];
  /** the judge the court's last new file was assigned to, from the assignment log */
  readonly lastAssignedUserId: string | null;
}

export const DISTRIBUTION_REASONS = ['NEXT_IN_ROTATION', 'LEAST_LOADED', 'NO_CANDIDATE'] as const;
export type DistributionReason = (typeof DISTRIBUTION_REASONS)[number];

export interface ConsideredJudge {
  readonly userId: string;
  readonly panelId: string | null;
  readonly load: number;
  readonly excludedFor: 'SPECIALTY' | 'IMPEDIMENT' | null;
}

export interface DistributionProposal {
  readonly userId: string | null;
  readonly panelId: string | null;
  readonly reason: DistributionReason;
  /** whose turn it was, before the load was weighed */
  readonly nextInRotation: string | null;
  readonly considered: readonly ConsideredJudge[];
  readonly version: string;
  readonly uncertain: boolean;
}

const byOrder = (a: DistributionCandidate, b: DistributionCandidate) => a.order - b.order || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);

export function proposeRapporteur(input: DistributionInput): DistributionProposal {
  const { rules } = input;
  const sorted = [...input.candidates].sort(byOrder);
  const courtPanels = rules.panels.filter((p) => p.courtCode === input.courtCode);
  const given = input.caseType ? courtPanels.filter((p) => p.caseTypes.includes(input.caseType ?? '')).map((p) => p.panelName) : [];
  const specialized = new Set(courtPanels.map((p) => p.panelName));
  const inSpecialty = (c: DistributionCandidate) =>
    given.length > 0 ? c.panelName !== null && given.includes(c.panelName) : c.panelName === null || !specialized.has(c.panelName);
  const load = (c: DistributionCandidate) => rules.weights.pending * c.pending + rules.weights.previous * c.previous;

  const considered: ConsideredJudge[] = sorted.map((c) => ({
    userId: c.userId,
    panelId: c.panelId,
    load: load(c),
    excludedFor: !inSpecialty(c) ? 'SPECIALTY' : c.impediment ? 'IMPEDIMENT' : null,
  }));
  const eligible = sorted.filter((_, i) => considered[i]?.excludedFor === null);
  const base = { considered, version: rules.version, uncertain: rules.uncertain };
  if (eligible.length === 0) return { ...base, userId: null, panelId: null, reason: 'NO_CANDIDATE', nextInRotation: null };

  // The turn: the first eligible judge after the last one assigned, in the court's order.
  const lastIndex = sorted.findIndex((c) => c.userId === input.lastAssignedUserId);
  const after = lastIndex < 0 ? -1 : lastIndex;
  const start = Math.max(0, eligible.findIndex((c) => sorted.indexOf(c) > after));
  const turn = [...eligible.slice(start), ...eligible.slice(0, start)];
  const next = turn[0];
  if (!next) return { ...base, userId: null, panelId: null, reason: 'NO_CANDIDATE', nextInRotation: null };

  // The load: the judge whose turn it is passes it when his load exceeds the lowest by more than the gap.
  const lowest = Math.min(...eligible.map(load));
  const chosen = turn.find((c) => load(c) - lowest <= rules.maxGap) ?? next;
  return {
    ...base,
    userId: chosen.userId,
    panelId: chosen.panelId,
    reason: chosen === next ? 'NEXT_IN_ROTATION' : 'LEAST_LOADED',
    nextInRotation: next.userId,
  };
}
