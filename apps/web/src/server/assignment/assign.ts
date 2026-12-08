import 'server-only';
import { randomUUID } from 'node:crypto';
import { holdsRelation, type CaseSnapshot, type LegalBasis, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { distributionRules } from '../rules/store';
import { signAloneInTransaction } from '../signature/service';
import { inForce } from './delegations';
import { proposalFor } from './proposal';

// The three acts of station 3 (decision 113): «تعيين» (CONFIRM) of the rule's
// proposal, «تغيير» (OTHER) to another judge with a reason, and «تغيير القاضي
// المقرر» (CHANGE) with a reason. This module alone writes the rapporteur of a
// file and its panel (tests/architecture/rapporteur-writes.test.ts), with one
// row of the assignment log and the order, a document of the court alone signed
// by the actor alone. It runs inside the act's transaction, after the file's
// lock: the proposal is computed again there, so that «تعيين» confirms the very
// proposal, and two acts on one file never both pass.

type Tx = Prisma.TransactionClient;

export type AssignmentKind = 'CONFIRM' | 'OTHER' | 'CHANGE';

/** Why the act is refused inside its transaction: no proposal (409), another judge than the proposal, a judge it may not name. */
export type AssignmentRefusal = 'NO_PROPOSAL' | 'NOT_THE_PROPOSAL' | 'JUDGE_NOT_ELIGIBLE';

export interface AssignmentInput {
  readonly caseFileId: string;
  /** the snapshot the act was authorized on, inside its transaction */
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly kind: AssignmentKind;
  /** the judge named: the proposal for CONFIRM, the judge chosen otherwise */
  readonly judgeUserId: string;
  /** the reason of a departure or a change; null for CONFIRM */
  readonly reason: string | null;
  readonly legalBasis: LegalBasis;
}

export type AssignmentOutcome =
  | { readonly ok: true; readonly assignmentId: string; readonly assignedUserId: string; readonly previousUserId: string | null; readonly documentId: string }
  | { readonly ok: false; readonly refusal: AssignmentRefusal };

/**
 * The judge's standing role of rapporteur in the court, by the roles the distribution rule makes
 * candidates for the file's kind (rules/distribution.json): its panel, or null when he holds none.
 */
async function rapporteurRole(tx: Tx, courtId: string, fileKind: string, userId: string, now: Date): Promise<{ panelId: string | null } | null> {
  const rules = await distributionRules(now);
  const roles = fileKind === 'APPEAL' ? rules.candidateRoles.APPEAL : fileKind === 'FIRST_INSTANCE' ? rules.candidateRoles.FIRST_INSTANCE : [];
  if (roles.length === 0) return null;
  return tx.roleAssignment.findFirst({
    where: { userId, courtId, role: { in: [...roles] }, revokedAt: null, user: { disabledAt: null } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { panelId: true },
  });
}

/** The delegation in force under which a deputy acts in the court (decision 87). */
async function delegationOf(tx: Tx, courtId: string, userId: string, now: Date): Promise<string | null> {
  const row = await tx.courtDelegation.findFirst({ where: { courtId, deputyUserId: userId, ...inForce(now) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
  return row?.id ?? null;
}

/**
 * The order of the act: what was decided, by whom, on which proposal and version of the rule, and why.
 * Fixed bytes, whose hash is signed; the worker prints its copy (server/cases/order-print.ts).
 */
function orderBytes(content: Record<string, string | null>): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(content, Object.keys(content).sort())}\n`);
}

export async function assignRapporteur(tx: Tx, input: AssignmentInput): Promise<AssignmentOutcome> {
  const { caseFileId, snapshot, subject, actor, now, kind, judgeUserId, reason, legalBasis } = input;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { kind: true, courtId: true, rapporteurUserId: true } });
  const computed = await proposalFor(caseFileId, now, tx);
  if (!computed) throw new Error('assignment: no file');
  const { proposal, ruleSetId } = computed;

  // The deputy acts under the delegation in force; the core granted him the act on it. The president
  // never holds the relation (its roles are the judges'), so the core's relation says who is a deputy.
  const asDeputy = holdsRelation(subject, snapshot, 'PRESIDENT_DEPUTY');
  const delegationId = asDeputy ? await delegationOf(tx, file.courtId, subject.userId, now) : null;
  if (asDeputy && !delegationId) throw new Error('assignment: a deputy without a delegation in force');

  if (kind === 'CONFIRM') {
    if (!proposal.userId) return { ok: false, refusal: 'NO_PROPOSAL' };
    if (judgeUserId !== proposal.userId) return { ok: false, refusal: 'NOT_THE_PROPOSAL' };
  } else {
    // «تغيير» departs from the proposal; «تغيير القاضي المقرر» replaces the judge assigned.
    if (kind === 'OTHER' && judgeUserId === proposal.userId) return { ok: false, refusal: 'JUDGE_NOT_ELIGIBLE' };
    if (kind === 'CHANGE' && judgeUserId === file.rapporteurUserId) return { ok: false, refusal: 'JUDGE_NOT_ELIGIBLE' };
    // The deputy never names himself (decision 113, sixth): he confirms a proposal that names him.
    if (asDeputy && judgeUserId === subject.userId) return { ok: false, refusal: 'JUDGE_NOT_ELIGIBLE' };
    // An apparent impediment recorded: the judge is a party to the file (art. 4).
    if (snapshot.parties.some((p) => p.litigantUserId === judgeUserId)) return { ok: false, refusal: 'JUDGE_NOT_ELIGIBLE' };
  }
  const role = await rapporteurRole(tx, file.courtId, file.kind, judgeUserId, now);
  if (!role) return { ok: false, refusal: 'JUDGE_NOT_ELIGIBLE' };
  const panelId = kind === 'CONFIRM' ? proposal.panelId : role.panelId;
  const previousUserId = kind === 'CHANGE' ? file.rapporteurUserId : null;
  if (kind === 'CHANGE' && !previousUserId) throw new Error('assignment: a change without a rapporteur');

  // The order: a document of the file for the court alone, signed by the actor alone.
  const assignmentId = randomUUID();
  const documentId = randomUUID();
  const bytes = orderBytes({
    act: kind,
    assignmentId,
    caseFileId,
    assignedUserId: judgeUserId,
    assignedPanelId: panelId,
    previousUserId,
    proposedUserId: kind === 'CHANGE' ? null : proposal.userId,
    proposalReason: kind === 'CHANGE' ? null : proposal.reason,
    ruleVersion: proposal.version,
    reason,
    actorUserId: subject.userId,
    actorRole: subject.role,
    delegationId,
    at: now.toISOString(),
  });
  const storageKey = `cases/${caseFileId}/${documentId}`;
  const sha256 = sha256Hex(bytes);
  // The bytes first: a row never points at a missing object (documents/service.ts).
  await documentStore().put(storageKey, bytes, 'application/json');
  await createCaseDocument(
    tx,
    {
      id: documentId,
      caseFileId,
      storageKey,
      sha256,
      byteSize: bytes.byteLength,
      mediaType: 'application/json',
      docType: 'ORDER',
      title: null,
      declaredNature: null,
      channel: 'ELECTRONIC',
      depositedByUserId: subject.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: true,
      simulated: false,
      visibility: 'DEPOSITOR_AND_COURT',
    },
    { actor, legalBasis },
  );
  await signAloneInTransaction(tx, {
    documentId,
    documentSha256: sha256,
    caseFileId,
    purpose: 'RAPPORTEUR_ORDER',
    signer: { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role },
    actor,
    legalBasis,
  });

  // Its copy is printed by the worker (decision 113, item 4; lot 4d).
  await enqueue(tx, 'case.order.print', { documentId, legalBasis });

  await tx.caseFile.update({ where: { id: caseFileId }, data: { rapporteurUserId: judgeUserId, panelId } });
  await tx.rapporteurAssignment.create({
    data: {
      id: assignmentId,
      caseFileId,
      courtId: file.courtId,
      kind,
      proposedUserId: kind === 'CHANGE' ? null : proposal.userId,
      proposalReason: kind === 'CHANGE' ? null : proposal.reason,
      assignedUserId: judgeUserId,
      assignedPanelId: panelId,
      previousUserId,
      reason,
      ruleSetId,
      actorUserId: subject.userId,
      actorRoleAssignmentId: subject.roleAssignmentId,
      delegationId,
      documentId,
      createdAt: now,
    },
  });
  await appendEvent(tx, {
    action: 'case.rapporteur.assigned',
    details: { caseFileId, assignmentId, kind, assignedUserId: judgeUserId, delegationId, ruleVersion: proposal.version },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, assignmentId, assignedUserId: judgeUserId, previousUserId, documentId };
}
