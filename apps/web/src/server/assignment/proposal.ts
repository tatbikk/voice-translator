import 'server-only';
import { statusesBetween, proposeRapporteur, type CaseStatus, type DistributionCandidate, type DistributionProposal } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { distributionRules, ruleSetId } from '../rules/store';

// The rule's proposal of a rapporteur for a file (decision 113), from the
// database: the judges whose standing role of rapporteur is in the file's court,
// in the order of their roles; their pending and previous files of the court;
// the judge the court's last new file went to, from the assignment log. The
// core decides; nothing here writes. Inside an act it reads with the act's
// transaction, after the file's lock, so that «تعيين» checks the very proposal.

type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

/** Files assigned and not judged yet. */
export const PENDING_STATUSES: readonly CaseStatus[] = statusesBetween('RAPPORTEUR_ASSIGNED', 'IN_DELIBERATION');
/** Files judged or closed: the judge's previous files. */
export const PREVIOUS_STATUSES: readonly CaseStatus[] = ['JUDGMENT_ISSUED', 'UNDER_APPEAL', 'IN_ENFORCEMENT', 'CLOSED'];

export interface RuleProposal {
  readonly proposal: DistributionProposal;
  /** the row of the rule applied, cited by the assignment */
  readonly ruleSetId: string;
}

export async function proposalFor(caseFileId: string, now: Date, db: Db = getDb()): Promise<RuleProposal | null> {
  const file = await db.caseFile.findUnique({
    where: { id: caseFileId },
    select: { courtId: true, kind: true, caseType: true, court: { select: { code: true } }, parties: { select: { litigantUserId: true } } },
  });
  if (!file) return null;
  const rules = await distributionRules(now);
  const roles = file.kind === 'APPEAL' ? rules.candidateRoles.APPEAL : file.kind === 'FIRST_INSTANCE' ? rules.candidateRoles.FIRST_INSTANCE : [];

  const standing = roles.length
    ? await db.roleAssignment.findMany({
        where: { courtId: file.courtId, role: { in: [...roles] }, revokedAt: null, user: { disabledAt: null } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { userId: true, panelId: true, panel: { select: { name: true } } },
      })
    : [];
  // One candidacy per judge: his first standing role of rapporteur.
  const seen = new Set<string>();
  const roster = standing.filter((r) => !seen.has(r.userId) && seen.add(r.userId));
  const userIds = roster.map((r) => r.userId);

  const counts = async (statuses: readonly CaseStatus[]): Promise<Map<string | null, number>> =>
    new Map(
      (
        await db.caseFile.groupBy({
          by: ['rapporteurUserId'],
          where: { courtId: file.courtId, rapporteurUserId: { in: userIds }, status: { in: [...statuses] }, id: { not: caseFileId } },
          _count: { _all: true },
        })
      ).map((g) => [g.rapporteurUserId, g._count._all]),
    );
  const none = new Map<string | null, number>();
  const [pending, previous] = userIds.length ? await Promise.all([counts(PENDING_STATUSES), counts(PREVIOUS_STATUSES)]) : [none, none];
  const parties = new Set(file.parties.map((p) => p.litigantUserId).filter((u): u is string => u !== null));
  const last = await db.rapporteurAssignment.findFirst({
    where: { courtId: file.courtId, kind: { in: ['CONFIRM', 'OTHER'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { assignedUserId: true },
  });

  const candidates: DistributionCandidate[] = roster.map((r, order) => ({
    userId: r.userId,
    panelId: r.panelId,
    panelName: r.panel?.name ?? null,
    order,
    pending: pending.get(r.userId) ?? 0,
    previous: previous.get(r.userId) ?? 0,
    impediment: parties.has(r.userId) ? 'PARTY' : null,
  }));
  const proposal = proposeRapporteur({ rules, courtCode: file.court.code, caseType: file.caseType, candidates, lastAssignedUserId: last?.assignedUserId ?? null });
  return { proposal, ruleSetId: await ruleSetId('DISTRIBUTION', rules.version) };
}
