import 'server-only';
import { authorize, onCourtSide, type AuthorizationContext, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';

// What the screens read of the measures of investigation (Phase 4, lot 4د; ت-222 and ت-311).
//
// «سجل إجراءات التحقيق» (ت-311): every measure of the file, read by whoever may open the file (its order is the file's,
// CASE): its kind, source, date, numbered points, expert, sum, the party charged, the state of the deposit and its
// limit, and how it ended. A legal-aid decision is told by its existence, never its reference.
//
// «جدول الخبراء» (ت-222): the simulated roll, by specialty, to the rapporteur who may order a measure on the file.

export interface InvestigationRow {
  readonly id: string;
  readonly kind: string;
  readonly source: string;
  readonly orderedAt: Date;
  readonly judgmentDate: string | null;
  readonly orderDocumentId: string | null;
  readonly points: readonly string[];
  readonly expert: { readonly fullName: string; readonly specialty: string } | null;
  readonly amountCents: number | null;
  readonly legalAid: boolean;
  readonly depositPartyId: string | null;
  readonly depositPartyName: string | null;
  readonly requestedByName: string | null;
  readonly depositedAt: Date | null;
  readonly operationRef: string | null;
  readonly depositLimitEndsAt: Date | null;
  readonly depositLimitLastDay: string | null;
  readonly otherDepositPartyName: string | null;
  readonly state: 'ONGOING' | 'ABANDONED' | 'WITHDRAWN' | 'HELD' | 'REPORTED';
  readonly endedAt: Date | null;
  readonly heldOn: string | null;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** The register of the file's measures, latest first; null when the subject may not open the file. */
export async function investigationRegister(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext): Promise<InvestigationRow[] | null> {
  if (!authorize(subject, 'case.view', { kind: 'case', snapshot }, context).allowed) return null;
  const db = getDb();
  const rows = await db.investigation.findMany({
    where: { caseFileId, orderDocumentId: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      kind: true,
      source: true,
      createdAt: true,
      judgmentDate: true,
      orderDocumentId: true,
      points: true,
      expertRollEntry: { select: { fullName: true, specialty: true } },
      depositAmountCents: true,
      legalAidGrantId: true,
      depositPartyId: true,
      requestedByPartyId: true,
      depositedAt: true,
      depositPayment: { select: { operationRef: true } },
      otherDepositPartyId: true,
      abandonedAt: true,
      withdrawnAt: true,
      heldAt: true,
      heldOn: true,
      reportDepositedAt: true,
    },
  });
  const names = new Map((await db.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const limits = await db.timeLimit.findMany({ where: { caseFileId, ruleCode: 'INVESTIGATION_DEPOSIT' }, orderBy: { startsAt: 'desc' }, select: { partyId: true, startsAt: true, endsAt: true, lastDay: true } });
  return rows.map((r, index) => {
    // The limit of this very measure: opened after its order, and before the order of the one that followed it.
    const next = rows[index - 1];
    const limit = limits.find((l) => l.partyId === r.depositPartyId && l.startsAt >= r.createdAt && (!next || l.startsAt < next.createdAt));
    const state = r.abandonedAt ? 'ABANDONED' : r.withdrawnAt ? 'WITHDRAWN' : r.heldAt ? 'HELD' : r.reportDepositedAt ? 'REPORTED' : 'ONGOING';
    return {
      id: r.id,
      kind: r.kind,
      source: r.source,
      orderedAt: r.createdAt,
      judgmentDate: day(r.judgmentDate),
      orderDocumentId: r.orderDocumentId,
      points: Array.isArray(r.points) ? (r.points as unknown[]).filter((p): p is string => typeof p === 'string') : [],
      expert: r.expertRollEntry,
      amountCents: r.depositAmountCents === null ? null : Number(r.depositAmountCents),
      legalAid: r.legalAidGrantId !== null,
      depositPartyId: r.depositPartyId,
      depositPartyName: r.depositPartyId ? (names.get(r.depositPartyId) ?? null) : null,
      requestedByName: r.requestedByPartyId ? (names.get(r.requestedByPartyId) ?? null) : null,
      depositedAt: r.depositedAt,
      operationRef: r.depositPayment?.operationRef ?? null,
      depositLimitEndsAt: limit?.endsAt ?? null,
      depositLimitLastDay: limit?.lastDay ?? null,
      otherDepositPartyName: r.otherDepositPartyId ? (names.get(r.otherDepositPartyId) ?? null) : null,
      state,
      endedAt: r.abandonedAt ?? r.withdrawnAt ?? r.heldAt ?? null,
      heldOn: day(r.heldOn),
    };
  });
}

export interface RollEntry {
  readonly id: string;
  readonly fullName: string;
  readonly specialty: string;
  /** an entry without an account is shown and never named in an order */
  readonly hasAccount: boolean;
}

/** The simulated roll, by specialty, to the court's side of the file alone; null for anyone else. */
export async function expertRoll(subject: UserSubject, snapshot: CaseSnapshot): Promise<RollEntry[] | null> {
  if (!onCourtSide(subject, snapshot)) return null;
  const rows = await getDb().expertRollEntry.findMany({ orderBy: [{ specialty: 'asc' }, { fullName: 'asc' }], take: 500, select: { id: true, fullName: true, specialty: true, userId: true } });
  return rows.map((r) => ({ id: r.id, fullName: r.fullName, specialty: r.specialty, hasAccount: r.userId !== null }));
}
