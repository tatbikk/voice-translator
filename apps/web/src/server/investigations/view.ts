import 'server-only';
import { authorize, onCourtSide, standsFor, type AuthorizationContext, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { getDb } from '../db';
import { heldFor } from '../expert/fees';
import { reportsOf, sessionsOf, type MissionReport, type MissionSession } from '../expert/missions';

// What the screens read of the measures of investigation (Phase 4, lot 4د; ت-222 and ت-311).
//
// «سجل إجراءات التحقيق» (ت-311): every measure of the file, read by whoever may open the file (its order is the file's,
// CASE): its kind, source, date, numbered points, expert, sum, the party charged, the state of the deposit and its
// limit, and how it ended. A legal-aid decision is told by its existence, never its reference.
//
// Lot 4هـ: what «تبليغ المأمورية إلى الخبير» offers: the documents and the text briefs open to the whole file, to the rapporteur.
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
  readonly state: 'ONGOING' | 'ABANDONED' | 'WITHDRAWN' | 'HELD' | 'REPORTED' | 'RETURNED' | 'REPLACED' | 'CHALLENGED' | 'REMOVED';
  readonly endedAt: Date | null;
  readonly heldOn: string | null;
  // Lot 4هـ: the expert's answer (its reason the court's side's alone), the mission served on him, the limit of his report,
  // his meetings with their service (the court's side's), his reports, and the raise of his fees he asked for (art. 119).
  readonly acceptedAt: Date | null;
  readonly declinedAt: Date | null;
  readonly declineReason: string | null;
  readonly missionNotifiedAt: Date | null;
  readonly missionDocuments: number;
  readonly reportLimitEndsAt: Date | null;
  readonly reportLimitLastDay: string | null;
  readonly shortNoticeAt: Date | null;
  readonly sessions: readonly MissionSession[];
  readonly reports: readonly (MissionReport & { readonly minutesDocumentIds: readonly string[]; readonly recordDocumentId: string })[];
  readonly feeRaise: { readonly requestedAt: Date; readonly amountCents: number; readonly reason: string } | null;
  // Lot 4و. The register is the file's: the challenges and the orders are read by whoever opens it; what the expert asks or
  // states to the court (his withdrawal, more time, his statement of fees) by the court's side alone.
  /** the measure whose expert the others replaced, or itself: one expertise (art. 125) */
  readonly chainId: string;
  readonly byAgreement: boolean;
  readonly replacementGround: string | null;
  readonly recusal: { readonly at: Date; readonly grounds: readonly string[]; readonly reason: string | null } | null;
  readonly challenges: readonly { readonly id: string; readonly partyId: string; readonly partyName: string; readonly filedAt: Date; readonly grounds: readonly string[]; readonly statement: string; readonly outcome: string | null; readonly rulingDate: string | null; readonly operative: string | null; readonly rulingLimitEndsAt: Date | null; readonly rulingLimitLastDay: string | null }[];
  readonly returns: readonly { readonly returnedAt: Date; readonly reason: string; readonly days: number; readonly supplementedAt: Date | null }[];
  readonly extension: { readonly requestedAt: Date; readonly days: number; readonly reason: string; readonly granted: boolean | null } | null;
  readonly exhaustedPartyNames: readonly string[];
  readonly feeRaiseDecision: { readonly at: Date; readonly grantedCents: number | null } | null;
  readonly feeStatement: { readonly at: Date; readonly amountCents: number; readonly detail: string } | null;
  readonly fees: RegisterFees | null;
}

/** The order that fixed the fees, the objections to it, and its payment (arts. 120 and 195 to 197; lot 4و). */
export interface RegisterFees {
  readonly orderId: string;
  readonly orderedAt: Date;
  readonly amountCents: number;
  readonly finalCents: number;
  readonly outstandingCents: number;
  readonly reason: string;
  readonly objections: readonly { readonly partyId: string | null; readonly partyName: string | null; readonly filedAt: Date; readonly reason: string; readonly ruledAt: Date | null }[];
  /** the ten days of each party and of the expert (partyId null), those the reader stands for or, for the court, all */
  readonly limits: readonly { readonly partyId: string | null; readonly partyName: string | null; readonly endsAt: Date; readonly lastDay: string | null; readonly status: string }[];
  readonly authorizedAt: Date | null;
  readonly paidAt: Date | null;
  readonly paidCents: number | null;
  /** what the court still holds of the sums deposited for the measure, once paid (س111) */
  readonly remainderCents: number | null;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** The register of the file's measures, latest first; null when the subject may not open the file. */
export async function investigationRegister(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext): Promise<InvestigationRow[] | null> {
  if (!authorize(subject, 'case.view', { kind: 'case', snapshot }, context).allowed) return null;
  const db = getDb();
  const rows = await db.investigation.findMany({
    where: { caseFileId },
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
      acceptedAt: true,
      declinedAt: true,
      declineReason: true,
      missionNotifiedAt: true,
      missionDocumentIds: true,
      missionBriefIds: true,
      shortNoticeAt: true,
      feeRaiseRequestedAt: true,
      feeRaiseCents: true,
      feeRaiseReason: true,
      rootId: true,
      byAgreement: true,
      replacedAt: true,
      replacementGround: true,
      challengeUpheldAt: true,
      recusedAt: true,
      recusalGrounds: true,
      recusalReason: true,
      extensionRequestedAt: true,
      extensionDays: true,
      extensionReason: true,
      extensionGranted: true,
      feeRaiseDecidedAt: true,
      feeRaiseGrantedCents: true,
      feeStatementAt: true,
      feeStatementCents: true,
      feeStatementText: true,
      challenges: { orderBy: { filedAt: 'asc' } },
      returns: { orderBy: { returnedAt: 'asc' }, select: { returnedAt: true, reason: true, days: true, supplementedAt: true } },
      exhaustions: { select: { partyId: true } },
      timeLimits: { orderBy: [{ startsAt: 'desc' }, { endsAt: 'desc' }], select: { ruleCode: true, partyId: true, endsAt: true, lastDay: true, status: true } },
      feeOrder: { include: { objections: { orderBy: { filedAt: 'asc' } }, payout: { select: { amountCents: true } } } },
    },
  });
  const court = onCourtSide(subject, snapshot);
  const names = new Map((await db.caseParty.findMany({ where: { caseFileId }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
  const now = context.now ?? clock.now();
  const work = new Map(
    await Promise.all(
      rows.map(async (r) => {
        const sessions = await sessionsOf(r.id, caseFileId, names, now);
        // How each party was served is the court's side's to follow; the others read the meetings alone.
        return [r.id, { sessions: court ? sessions : sessions.map((s) => ({ ...s, service: [] })), reports: await reportsOf(r.id) }] as const;
      }),
    ),
  );
  const cents = (value: bigint | null | undefined) => (value === null || value === undefined ? null : Number(value));
  return Promise.all(rows.map(async (r) => {
    // The limit of the deposit: opened under this measure or one whose expert it replaced (lot 4و); of the report: its own, the last.
    const chain = rows.filter((o) => (o.rootId ?? o.id) === (r.rootId ?? r.id));
    const limit = [r, ...chain].flatMap((o) => o.timeLimits).find((l) => l.ruleCode === 'INVESTIGATION_DEPOSIT' && l.partyId === r.depositPartyId);
    const reportLimit = r.timeLimits.find((l) => l.ruleCode === 'EXPERT_REPORT');
    const returned = r.returns.some((x) => x.supplementedAt === null);
    const state = r.abandonedAt ? 'ABANDONED' : r.withdrawnAt ? 'WITHDRAWN' : r.heldAt ? 'HELD' : r.replacedAt ? 'REPLACED' : r.challengeUpheldAt ? 'REMOVED' : r.challenges.some((c) => c.ruledAt === null) ? 'CHALLENGED' : returned ? 'RETURNED' : r.reportDepositedAt ? 'REPORTED' : 'ONGOING';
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
      endedAt: r.abandonedAt ?? r.withdrawnAt ?? r.heldAt ?? r.replacedAt ?? null,
      heldOn: day(r.heldOn),
      acceptedAt: r.acceptedAt,
      declinedAt: r.declinedAt,
      declineReason: court ? r.declineReason : null,
      missionNotifiedAt: r.missionNotifiedAt,
      missionDocuments: r.missionDocumentIds.length + r.missionBriefIds.length,
      reportLimitEndsAt: reportLimit?.endsAt ?? null,
      reportLimitLastDay: reportLimit?.lastDay ?? null,
      shortNoticeAt: r.shortNoticeAt,
      sessions: work.get(r.id)?.sessions ?? [],
      reports: work.get(r.id)?.reports ?? [],
      feeRaise: court && r.feeRaiseRequestedAt && r.feeRaiseCents !== null ? { requestedAt: r.feeRaiseRequestedAt, amountCents: Number(r.feeRaiseCents), reason: r.feeRaiseReason ?? '' } : null,
      chainId: r.rootId ?? r.id,
      byAgreement: r.byAgreement,
      replacementGround: r.replacementGround,
      recusal: r.recusedAt ? { at: r.recusedAt, grounds: court ? r.recusalGrounds : [], reason: court ? r.recusalReason : null } : null,
      challenges: r.challenges.map((c) => {
        const ruling = c.ruledAt === null ? r.timeLimits.find((l) => l.ruleCode === 'CHALLENGE_RULING' && l.partyId === c.partyId) : undefined;
        return { id: c.id, partyId: c.partyId, partyName: names.get(c.partyId) ?? '', filedAt: c.filedAt, grounds: c.grounds, statement: c.statement, outcome: c.outcome, rulingDate: day(c.rulingDate), operative: c.operative, rulingLimitEndsAt: ruling?.endsAt ?? null, rulingLimitLastDay: ruling?.lastDay ?? null };
      }),
      returns: r.returns,
      extension: court && r.extensionRequestedAt && r.extensionDays !== null ? { requestedAt: r.extensionRequestedAt, days: r.extensionDays, reason: r.extensionReason ?? '', granted: r.extensionGranted } : null,
      exhaustedPartyNames: r.exhaustions.map((e) => names.get(e.partyId) ?? ''),
      feeRaiseDecision: r.feeRaiseDecidedAt ? { at: r.feeRaiseDecidedAt, grantedCents: cents(r.feeRaiseGrantedCents) } : null,
      feeStatement: court && r.feeStatementAt && r.feeStatementCents !== null ? { at: r.feeStatementAt, amountCents: Number(r.feeStatementCents), detail: r.feeStatementText ?? '' } : null,
      fees: r.feeOrder
        ? {
            orderId: r.feeOrder.id,
            orderedAt: r.feeOrder.orderedAt,
            amountCents: Number(r.feeOrder.amountCents),
            finalCents: Number(r.feeOrder.finalCents),
            outstandingCents: Number(r.feeOrder.outstandingCents),
            reason: r.feeOrder.reason,
            objections: r.feeOrder.objections.map((o) => ({ partyId: o.partyId, partyName: o.partyId ? (names.get(o.partyId) ?? null) : null, filedAt: o.filedAt, reason: o.reason, ruledAt: o.ruledAt })),
            limits: r.timeLimits
              .filter((l) => l.ruleCode === 'FEE_OBJECTION' && (court || (l.partyId !== null && standsFor(subject, snapshot, l.partyId))))
              .map((l) => ({ partyId: l.partyId, partyName: l.partyId ? (names.get(l.partyId) ?? null) : null, endsAt: l.endsAt, lastDay: l.lastDay, status: l.status })),
            authorizedAt: r.feeOrder.authorizedAt,
            paidAt: r.feeOrder.paidAt,
            paidCents: cents(r.feeOrder.payout?.amountCents),
            remainderCents: court && r.feeOrder.paidAt ? Number(await heldFor(db, r.id)) : null,
          }
        : null,
    };
  }));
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

export interface MissionChoice {
  readonly documents: readonly { readonly id: string; readonly docType: string; readonly title: string | null; readonly depositedAt: Date }[];
  readonly briefs: readonly { readonly id: string; readonly kind: string; readonly partyName: string; readonly filedAt: Date }[];
}

/** What the rapporteur may open to the expert (art. 625; ت-225): open to the whole file already, readable as a file or a text; null for anyone else. */
export async function missionChoice(subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext): Promise<MissionChoice | null> {
  if (!authorize(subject, 'case.expert.transmit-mission', { kind: 'case', snapshot }, context).allowed) return null;
  const db = getDb();
  const { caseFileId } = snapshot;
  const documents = await db.document.findMany({
    where: { caseFileId, visibility: 'CASE', withdrawnAt: null, mediaType: { not: 'application/json' } },
    orderBy: { depositedAt: 'asc' },
    take: 500,
    select: { id: true, docType: true, title: true, depositedAt: true },
  });
  const briefs = await db.brief.findMany({ where: { caseFileId, servedAt: { not: null } }, orderBy: { filedAt: 'asc' }, take: 200, select: { id: true, kind: true, filedAt: true, paragraphs: true, party: { select: { displayName: true } } } });
  return {
    // Never the conclusions kept from an opponent (PH4-R-5).
    documents: documents.filter((d) => !snapshot.withheldConclusions?.documentIds.includes(d.id)),
    briefs: briefs.filter((b) => Array.isArray(b.paragraphs) && b.paragraphs.length > 0).map((b) => ({ id: b.id, kind: b.kind, partyName: b.party.displayName, filedAt: b.filedAt })),
  };
}
