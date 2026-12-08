import 'server-only';
import { relatedFilesFor, type RelatedFile } from '../cases/review';
import {
  actionScope,
  authorize,
  availableActions,
  holdsRelation,
  resolveLegalBasis,
  type AuthorizationContext,
  type CaseSnapshot,
  type DistributionProposal,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import { getDb } from '../db';
import { caseSnapshot } from '../cases/snapshot';
import { OLDEST_FIRST, scopesWhere } from '../cases/scope';
import { emptyPage, PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';
import { distributionRules } from '../rules/store';
import { proposalFor } from './proposal';
import { subjectCourt } from './delegations';

// What «تعيين القاضي المقرر» shows (the conception, president's interface; study,
// «شاشة التعيين»; decision 113), and the judges «تغيير القاضي المقرر» offers on
// the case page. A row per new file of the court waiting for its rapporteur:
// its type and subject, the judge the rule proposes and why, and the load of
// each judge as the rule counted it; its buttons are the acts of station 3 the
// core grants on the file. The rule proposes; only a button assigns. Nothing
// here writes.

/** A judge a button may name, with his load as the rule counted it. */
export interface JudgeOption {
  readonly id: string;
  readonly name: string;
  readonly load?: number;
}

export interface AssignmentAction {
  readonly code: string;
  readonly labelKey: string;
  readonly effectKey: string;
  readonly notifiedKey: string;
  readonly basis: LegalBasis;
}

export interface WaitingFile {
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly caseType: string | null;
  readonly subject: string | null;
  readonly registeredAt: Date | null;
  readonly proposal: {
    readonly userId: string | null;
    readonly name: string | null;
    readonly reason: DistributionProposal['reason'];
    readonly version: string;
    readonly uncertain: boolean;
  };
  /** every judge the rule considered, his load, and why he was left out */
  readonly considered: readonly { readonly id: string; readonly name: string; readonly load: number; readonly excludedFor: 'SPECIALTY' | 'IMPEDIMENT' | null }[];
  /** «تغيير»: another judge than the proposal, without an apparent impediment, not the deputy himself */
  readonly others: readonly JudgeOption[];
  /** the files of the platform with a party of the same identifier (decision 64, lot 4c) */
  readonly related: readonly RelatedFile[];
  readonly actions: readonly AssignmentAction[];
}

const ASSIGNMENT_CODES = new Set(['case.rapporteur.confirm', 'case.rapporteur.assign-other']);

async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await getDb().user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

/** The judges a deputy may never name: himself (decision 113, sixth). The president holds no such relation. */
const selfIfDeputy = (subject: UserSubject, snapshot: CaseSnapshot): string | null => (holdsRelation(subject, snapshot, 'PRESIDENT_DEPUTY') ? subject.userId : null);

/** The files of the subject's court waiting for their rapporteur, oldest first, a page at a time. */
export async function waitingFiles(subject: UserSubject, context: AuthorizationContext, page = 1): Promise<Page<WaitingFile>> {
  const now = context.now;
  const court = await subjectCourt(subject, now);
  if (!now || !court || !authorize(subject, 'court.assignment.list', court, context).allowed) return emptyPage(PAGE_SIZE.assignment);
  const db = getDb();
  const where = scopesWhere(subject, now, actionScope(subject, 'case.rapporteur.confirm'), actionScope(subject, 'case.rapporteur.assign-other'));
  const read = await readPage(PAGE_SIZE.assignment, page, () => db.caseFile.count({ where }), (window) =>
    db.caseFile.findMany({ where, orderBy: [...OLDEST_FIRST], ...window, select: { id: true, number: true, code: true, year: true, caseType: true, subject: true, registeredAt: true } }),
  );
  const out: WaitingFile[] = [];
  for (const f of read.rows) {
    const [snapshot, computed] = await Promise.all([caseSnapshot(f.id, now), proposalFor(f.id, now)]);
    if (!snapshot || !computed) continue;
    const resource = { kind: 'case' as const, snapshot };
    // The query selects; the core decides each row shown (decision 76).
    const actions = availableActions(subject, resource, context)
      .filter((rule) => ASSIGNMENT_CODES.has(rule.code))
      .map((rule) => ({ code: rule.code, labelKey: rule.labelKey, effectKey: rule.effectKey, notifiedKey: rule.notifiedKey, basis: resolveLegalBasis(rule, resource) }));
    if (actions.length === 0) continue;
    const { proposal } = computed;
    const names = await namesOf(proposal.considered.map((c) => c.userId));
    const self = selfIfDeputy(subject, snapshot);
    out.push({
      caseFileId: f.id,
      number: { number: f.number, code: f.code, year: f.year },
      caseType: f.caseType,
      subject: f.subject,
      registeredAt: f.registeredAt,
      proposal: {
        userId: proposal.userId,
        name: proposal.userId ? (names.get(proposal.userId) ?? null) : null,
        reason: proposal.reason,
        version: proposal.version,
        uncertain: proposal.uncertain,
      },
      considered: proposal.considered.map((c) => ({ id: c.userId, name: names.get(c.userId) ?? '', load: c.load, excludedFor: c.excludedFor })),
      others: proposal.considered
        .filter((c) => c.excludedFor !== 'IMPEDIMENT' && c.userId !== proposal.userId && c.userId !== self)
        .map((c) => ({ id: c.userId, name: names.get(c.userId) ?? '', load: c.load })),
      related: await relatedFilesFor(f.id, subject, snapshot, now),
      // «تعيين» needs a proposal: with none, «تغيير» alone.
      actions: actions.filter((a) => a.code !== 'case.rapporteur.confirm' || proposal.userId !== null),
    });
  }
  return withRows(read, out);
}

/** What «تعيين» and «تغيير» offer on one file: the judge proposed, and the others «تغيير» may name with their load. */
export async function proposalChoices(
  subject: UserSubject,
  snapshot: CaseSnapshot,
  now: Date,
): Promise<{ proposedUserId: string | null; proposedName: string | null; others: JudgeOption[] }> {
  const computed = await proposalFor(snapshot.caseFileId, now);
  if (!computed) return { proposedUserId: null, proposedName: null, others: [] };
  const { proposal } = computed;
  const names = await namesOf(proposal.considered.map((c) => c.userId));
  const self = selfIfDeputy(subject, snapshot);
  return {
    proposedUserId: proposal.userId,
    proposedName: proposal.userId ? (names.get(proposal.userId) ?? null) : null,
    others: proposal.considered
      .filter((c) => c.excludedFor !== 'IMPEDIMENT' && c.userId !== proposal.userId && c.userId !== self)
      .map((c) => ({ id: c.userId, name: names.get(c.userId) ?? '', load: c.load })),
  };
}

/**
 * The judges «تغيير القاضي المقرر» may name on a file: the court's rapporteurs by a standing role the
 * rule makes candidates, their account active, but the one assigned, a judge party to the file, and the
 * deputy himself. The server checks the same again under the file's lock (assignment/assign.ts).
 */
export async function changeOptions(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<JudgeOption[]> {
  const rules = await distributionRules(now);
  const roles = snapshot.kind === 'APPEAL' ? rules.candidateRoles.APPEAL : snapshot.kind === 'FIRST_INSTANCE' ? rules.candidateRoles.FIRST_INSTANCE : [];
  if (roles.length === 0) return [];
  const standing = await getDb().roleAssignment.findMany({
    where: { courtId: snapshot.courtId, role: { in: [...roles] }, revokedAt: null, user: { disabledAt: null } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, user: { select: { fullName: true } } },
  });
  const parties = new Set(snapshot.parties.map((p) => p.litigantUserId));
  const self = selfIfDeputy(subject, snapshot);
  const seen = new Set<string>();
  return standing
    .filter((r) => !seen.has(r.userId) && seen.add(r.userId))
    .filter((r) => r.userId !== snapshot.rapporteurUserId && r.userId !== self && !parties.has(r.userId))
    .map((r) => ({ id: r.userId, name: r.user.fullName }));
}
