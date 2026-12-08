import 'server-only';
import { DEPUTY_ROLES, type CaseStatus, type RoleCode } from '@mahkama/core';
import { getDb } from '../db';
import { distributionRules } from '../rules/store';
import { inForce } from './delegations';
import { PENDING_STATUSES } from './proposal';

// What the two court screens of lot 3d read (decision 113; the conception,
// president's interface, lines 199 and 201; study, «شاشة قواعد التوزيع»). The
// page is authorized first (court.distribution.view, court.files.list); these
// read the subject's court only. Nothing here writes.

/** The rule in force in the court, as «قواعد التوزيع» states it in plain language. */
export interface RuleStatement {
  readonly version: string;
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly uncertain: boolean;
  readonly source: string;
  /** the roles the rule makes candidates in this court, by its degree */
  readonly candidateRoles: readonly RoleCode[];
  readonly weights: { readonly pending: number; readonly previous: number };
  readonly maxGap: number;
  /** the court's panels the rule specializes by case type */
  readonly panels: readonly { readonly panelName: string; readonly caseTypes: readonly string[] }[];
}

export async function ruleStatement(courtId: string, now: Date): Promise<RuleStatement> {
  const court = await getDb().court.findUniqueOrThrow({ where: { id: courtId }, select: { code: true, degree: true } });
  const rules = await distributionRules(now);
  return {
    version: rules.version,
    validFrom: rules.validFrom,
    validTo: rules.validTo,
    uncertain: rules.uncertain,
    source: rules.source,
    candidateRoles: court.degree === 'APPEAL' ? rules.candidateRoles.APPEAL : rules.candidateRoles.FIRST_INSTANCE,
    weights: rules.weights,
    maxGap: rules.maxGap,
    panels: rules.panels.filter((p) => p.courtCode === court.code).map((p) => ({ panelName: p.panelName, caseTypes: p.caseTypes })),
  };
}

/** One departure from the proposal («تغيير») or change of the rapporteur («تغيير القاضي المقرر»), with its reason. */
export interface Departure {
  readonly id: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly kind: 'OTHER' | 'CHANGE';
  readonly at: Date;
  readonly reason: string;
  readonly proposedUserId: string | null;
  readonly proposedName: string | null;
  readonly assignedUserId: string;
  readonly assignedName: string;
  readonly previousUserId: string | null;
  readonly previousName: string | null;
  readonly actorName: string;
  /** set when the deputy acted under the delegation */
  readonly delegationId: string | null;
}

/** The log of departures of the court, newest first: the log is read, never written, here. */
export const DEPARTURES_SHOWN = 100;

/** How many departures the court's log holds, so that the screen says when it shows the latest only (review L4). */
export function departuresCount(courtId: string): Promise<number> {
  return getDb().rapporteurAssignment.count({ where: { courtId, kind: { in: ['OTHER', 'CHANGE'] } } });
}

export async function departuresOf(courtId: string): Promise<Departure[]> {
  const rows = await getDb().rapporteurAssignment.findMany({
    where: { courtId, kind: { in: ['OTHER', 'CHANGE'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: DEPARTURES_SHOWN,
    select: {
      id: true,
      caseFileId: true,
      kind: true,
      createdAt: true,
      reason: true,
      proposedUserId: true,
      assignedUserId: true,
      previousUserId: true,
      delegationId: true,
      actorUserId: true,
      caseFile: { select: { number: true, code: true, year: true } },
    },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.proposedUserId, r.assignedUserId, r.previousUserId, r.actorUserId]).filter((u): u is string => u !== null))];
  const users = ids.length ? await getDb().user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({
    id: r.id,
    caseFileId: r.caseFileId,
    number: { number: r.caseFile.number, code: r.caseFile.code, year: r.caseFile.year },
    kind: r.kind === 'CHANGE' ? 'CHANGE' : 'OTHER',
    at: r.createdAt,
    reason: r.reason ?? '',
    proposedUserId: r.proposedUserId,
    proposedName: r.proposedUserId ? (name.get(r.proposedUserId) ?? null) : null,
    assignedUserId: r.assignedUserId,
    assignedName: name.get(r.assignedUserId) ?? '',
    previousUserId: r.previousUserId,
    previousName: r.previousUserId ? (name.get(r.previousUserId) ?? null) : null,
    actorName: name.get(r.actorUserId) ?? '',
    delegationId: r.delegationId,
  }));
}

/** A delegation of the court as the president's block shows it. */
export interface DelegationView {
  readonly id: string;
  readonly deputyUserId: string;
  readonly deputyName: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly endedAt: Date | null;
  readonly inForce: boolean;
  /** neither ended nor past: the president may end it */
  readonly endable: boolean;
}

export const DELEGATIONS_SHOWN = 50;

export async function delegationsOf(courtId: string, now: Date): Promise<DelegationView[]> {
  const db = getDb();
  const [rows, current] = await Promise.all([
    db.courtDelegation.findMany({
      where: { courtId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: DELEGATIONS_SHOWN,
      select: { id: true, deputyUserId: true, startsAt: true, endsAt: true, endedAt: true, deputy: { select: { fullName: true } } },
    }),
    db.courtDelegation.findMany({ where: { courtId, ...inForce(now) }, select: { id: true } }),
  ]);
  const inForceIds = new Set(current.map((c) => c.id));
  return rows.map((r) => ({
    id: r.id,
    deputyUserId: r.deputyUserId,
    deputyName: r.deputy.fullName,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    endedAt: r.endedAt,
    inForce: inForceIds.has(r.id),
    endable: r.endedAt === null && r.endsAt.getTime() > now.getTime(),
  }));
}

/** The judges the president may delegate: a standing role of the deputy's in his court, the account active, not himself. */
export async function eligibleDeputies(courtId: string, presidentUserId: string): Promise<{ id: string; name: string }[]> {
  const roles = await getDb().roleAssignment.findMany({
    where: { courtId, role: { in: [...DEPUTY_ROLES] }, revokedAt: null, user: { disabledAt: null }, userId: { not: presidentUserId } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, user: { select: { fullName: true } } },
  });
  const seen = new Set<string>();
  return roles.filter((r) => !seen.has(r.userId) && seen.add(r.userId)).map((r) => ({ id: r.userId, name: r.user.fullName }));
}

/** A running file of the court, under its panel and rapporteur. */
export interface CourtFile {
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly caseType: string | null;
  readonly status: string;
}

/** The court's running files by panel, then by rapporteur; those waiting for their rapporteur under no panel and no rapporteur. */
export interface CourtFileGroup {
  readonly panelId: string | null;
  readonly panelName: string | null;
  readonly rapporteurs: readonly { readonly userId: string | null; readonly name: string | null; readonly files: readonly CourtFile[] }[];
}

/** Running: registered and not judged yet. */
const RUNNING_STATUSES: readonly CaseStatus[] = ['REGISTERED', ...PENDING_STATUSES];

export async function runningFilesOf(courtId: string): Promise<CourtFileGroup[]> {
  const files = await getDb().caseFile.findMany({
    where: { courtId, status: { in: [...RUNNING_STATUSES] } },
    orderBy: [{ registeredAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      number: true,
      code: true,
      year: true,
      caseType: true,
      status: true,
      panelId: true,
      panel: { select: { name: true } },
      rapporteurUserId: true,
      rapporteur: { select: { fullName: true } },
    },
  });
  const groups = new Map<string, { panelId: string | null; panelName: string | null; rapporteurs: Map<string, { userId: string | null; name: string | null; files: CourtFile[] }> }>();
  for (const f of files) {
    const panelKey = f.panelId ?? '';
    let group = groups.get(panelKey);
    if (!group) {
      group = { panelId: f.panelId, panelName: f.panel?.name ?? null, rapporteurs: new Map() };
      groups.set(panelKey, group);
    }
    const judgeKey = f.rapporteurUserId ?? '';
    let judge = group.rapporteurs.get(judgeKey);
    if (!judge) {
      judge = { userId: f.rapporteurUserId, name: f.rapporteur?.fullName ?? null, files: [] };
      group.rapporteurs.set(judgeKey, judge);
    }
    judge.files.push({ caseFileId: f.id, number: { number: f.number, code: f.code, year: f.year }, caseType: f.caseType, status: f.status });
  }
  // The panels by name, the files without panel last.
  return [...groups.values()]
    .sort((a, b) => (a.panelName === null ? 1 : b.panelName === null ? -1 : a.panelName.localeCompare(b.panelName, 'ar')))
    .map((g) => ({ panelId: g.panelId, panelName: g.panelName, rapporteurs: [...g.rapporteurs.values()] }));
}
