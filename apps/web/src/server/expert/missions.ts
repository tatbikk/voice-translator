import 'server-only';
import { authorize, missionBriefVisible, missionDocumentVisible, moroccoDay, PROCEDURE_ACTIONS, type CaseSnapshot, type PartySide, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { getEnv } from '../config/env';
import { paragraphsOf } from '../briefs/drafts';
import { textSha256 } from '../briefs/text-hash';
import { executorKind } from '../cases/executors';
import { caseSnapshot } from '../cases/snapshot';
import type { StoredDocument } from '../documents/service';
import { counselSummoned, noticeBefore, servedInTime, type NoticeCheck } from './notice';
import { openReportDraft, type ReportDraftView } from './report-drafts';

// What «فضاء الخبير» shows (Phase 4, lot 4هـ; conception, lines 319 to 331; study, «واجهة الخبير»; arts. 119, 120, 124 to 127
// and 625). From his appointment the expert sees its notice: the court, the file's number, the parties and their counsel, so
// that he can declare no ground of challenge exists (art. 126), the state of the deposit and its limit. The points of the
// mission, its documents, its meetings and his report are shown once it is open (relation EXPERT), each document as the core
// decides it. Never the case page, nor any place to record a payment (art. 120).

export interface MissionSummary {
  readonly caseFileId: string;
  readonly investigationId: string;
  readonly fileNumber: string;
  readonly court: string;
  readonly specialty: string | null;
  readonly orderedAt: Date;
  /** RETURNED: his report returned to him (art. 128); SUSPENDED: challenged, the ruling awaited (art. 126; lot 4و) */
  /** APPOINTED: to accept or decline; ACCEPTED: waiting for the mission; OPEN; REPORTED; DECLINED; ENDED: the measure given up */
  readonly state: 'APPOINTED' | 'ACCEPTED' | 'OPEN' | 'REPORTED' | 'RETURNED' | 'SUSPENDED' | 'DECLINED' | 'ENDED';
  /** the state of the deposit (art. 119): made, owed by nobody under legal aid, or awaited with its limit */
  readonly depositedAt: Date | null;
  readonly legalAid: boolean;
  readonly depositLimitEndsAt: Date | null;
  readonly depositLimitLastDay: string | null;
  /** the limit of the report (art. 124), once the mission was served on him */
  readonly reportLimitEndsAt: Date | null;
  readonly reportLimitLastDay: string | null;
}

export interface MissionParty {
  readonly id: string;
  readonly name: string;
  readonly side: PartySide;
  readonly counsel: readonly string[];
}

export interface MissionDocument {
  readonly id: string;
  readonly docType: string;
  readonly title: string | null;
  readonly mediaType: string;
  readonly sha256: string;
  /** opened by the rapporteur (FILE), given to him with his mission (ORDER), or filed by him (OWN) */
  readonly origin: 'FILE' | 'ORDER' | 'OWN';
}

export interface MissionSession {
  readonly id: string;
  readonly meetingAt: Date;
  readonly place: string;
  readonly shortNotice: boolean;
  readonly superseded: boolean;
  readonly minutesFiledAt: Date | null;
  readonly conciliation: string | null;
  /** the last day to be served and still leave the five whole days (art. 127) */
  readonly lastServiceDay: string | null;
  readonly lastServiceDayUncertain: boolean;
  /** how each party and each counsel called was served, and whether in time; NOT_SUMMONED: a counsel who came since */
  readonly service: readonly { readonly partyId: string; readonly party: string; readonly counsel: boolean; readonly status: string; readonly servedAt: Date | null; readonly inTime: boolean }[];
}

export interface MissionReport {
  readonly id: string;
  readonly filedAt: Date;
  readonly late: boolean;
  readonly paragraphs: readonly string[];
  readonly textSha256: string | null;
  readonly documentId: string | null;
  readonly annexes: readonly { readonly id: string; readonly title: string | null; readonly sha256: string }[];
}

/** The expert's fees (arts. 119 and 195 to 197; lot 4و): the raise decided, what he claimed, the order, his ten days, the payment. */
export interface MissionFees {
  readonly raiseDecided: { readonly grantedCents: number | null } | null;
  readonly statement: { readonly amountCents: number; readonly detail: string; readonly filedAt: Date } | null;
  readonly orderId: string | null;
  readonly orderedAt: Date | null;
  readonly amountCents: number | null;
  readonly finalCents: number | null;
  readonly outstandingCents: number | null;
  readonly reason: string | null;
  readonly objectionLimitEndsAt: Date | null;
  readonly objectionLimitLastDay: string | null;
  readonly objected: boolean;
  readonly authorizedAt: Date | null;
  readonly paidCents: number | null;
}

export interface MissionView extends MissionSummary {
  readonly parties: readonly MissionParty[];
  /** the mission is open to his work: its points and documents are shown */
  readonly open: boolean;
  readonly points: readonly string[];
  readonly documents: readonly MissionDocument[];
  readonly briefs: readonly { readonly id: string; readonly kind: string; readonly partyName: string; readonly filedAt: Date; readonly paragraphs: readonly string[] }[];
  readonly shortNoticeAuthorized: boolean;
  readonly sessions: readonly MissionSession[];
  readonly feeRaise: { readonly requestedAt: Date; readonly amountCents: number; readonly reason: string } | null;
  readonly amountCents: number | null;
  readonly draft: ReportDraftView | null;
  readonly reports: readonly MissionReport[];
  /** lot 4و: a challenge of him waits for its ruling, with its grounds; his mission is closed meanwhile (art. 126) */
  readonly suspended: boolean;
  readonly challenges: readonly { readonly filedAt: Date; readonly partyName: string; readonly grounds: readonly string[]; readonly statement: string; readonly outcome: string | null }[];
  /** what the report returned to him lacks (art. 128) */
  readonly returned: { readonly reason: string; readonly days: number; readonly returnedAt: Date } | null;
  readonly extension: { readonly requestedAt: Date; readonly days: number; readonly granted: boolean | null } | null;
  readonly fees: MissionFees | null;
  /** the acts the core grants him now, in the table's order */
  readonly actions: readonly string[];
}

const context = (now: Date) => {
  const env = getEnv();
  return { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
};
const numberOf = (f: { number: number; code: number; year: number }) => `${String(f.number)}/${String(f.code)}/${String(f.year)}`;
const EXPERT_ACTS = PROCEDURE_ACTIONS.filter((a) => a.resource === 'case' && a.holders.some((h) => h.roles.includes('EXPERT'))).map((a) => a.code);

const select = {
  id: true,
  caseFileId: true,
  latest: true,
  createdAt: true,
  points: true,
  depositedAt: true,
  depositPartyId: true,
  legalAidGrantId: true,
  depositAmountCents: true,
  acceptedAt: true,
  declinedAt: true,
  abandonedAt: true,
  withdrawnAt: true,
  missionNotifiedAt: true,
  shortNoticeAt: true,
  reportDepositedAt: true,
  feeRaiseRequestedAt: true,
  feeRaiseCents: true,
  feeRaiseReason: true,
  recusedAt: true,
  replacedAt: true,
  challengeUpheldAt: true,
  extensionRequestedAt: true,
  extensionDays: true,
  extensionGranted: true,
  feeRaiseDecidedAt: true,
  feeRaiseGrantedCents: true,
  feeStatementAt: true,
  feeStatementCents: true,
  feeStatementText: true,
  challenges: { orderBy: { filedAt: 'asc' }, select: { filedAt: true, grounds: true, statement: true, outcome: true, party: { select: { displayName: true } } } },
  returns: { orderBy: { returnedAt: 'desc' }, select: { reason: true, days: true, returnedAt: true, supplementedAt: true } },
  feeOrder: { include: { objections: { where: { partyId: null }, select: { id: true } }, payout: { select: { amountCents: true } } } },
  timeLimits: { orderBy: [{ startsAt: 'desc' }, { endsAt: 'desc' }], select: { ruleCode: true, partyId: true, endsAt: true, lastDay: true } },
  expertRollEntry: { select: { specialty: true } },
  caseFile: {
    select: {
      number: true,
      code: true,
      year: true,
      court: { select: { name: true } },
      timeLimits: { where: { ruleCode: 'INVESTIGATION_DEPOSIT' }, orderBy: { startsAt: 'desc' }, select: { ruleCode: true, partyId: true, startsAt: true, endsAt: true, lastDay: true } },
    },
  },
} satisfies Prisma.InvestigationSelect;
type Row = Awaited<ReturnType<typeof rowsOf>>[number];
function rowsOf(where: { expertUserId: string; caseFileId?: string; latest?: true }) {
  return getDb().investigation.findMany({ where: { ...where, kind: 'EXPERTISE' }, orderBy: { createdAt: 'desc' }, take: 200, select });
}

function summaryOf(row: Row): MissionSummary {
  // The limit of the deposit: the party's, whichever measure of the chain opened it (a replacement keeps it, lot 4و). The
  // limit of the report: of this very measure, the last fixed.
  const deposit = row.latest ? row.caseFile.timeLimits.find((l) => l.ruleCode === 'INVESTIGATION_DEPOSIT' && l.partyId === row.depositPartyId) : undefined;
  const report = row.timeLimits.find((l) => l.ruleCode === 'EXPERT_REPORT');
  const returned = row.returns.some((r) => r.supplementedAt === null);
  const over = row.abandonedAt ?? row.withdrawnAt ?? row.replacedAt ?? row.challengeUpheldAt ?? row.recusedAt;
  const suspended = row.challenges.some((c) => c.outcome === null);
  const open = row.missionNotifiedAt !== null && row.acceptedAt !== null && (row.depositedAt !== null || row.legalAidGrantId !== null);
  return {
    caseFileId: row.caseFileId,
    investigationId: row.id,
    fileNumber: numberOf(row.caseFile),
    court: row.caseFile.court.name,
    specialty: row.expertRollEntry?.specialty ?? null,
    orderedAt: row.createdAt,
    state: row.declinedAt ? 'DECLINED' : over ? 'ENDED' : suspended ? 'SUSPENDED' : returned ? 'RETURNED' : row.reportDepositedAt ? 'REPORTED' : open ? 'OPEN' : row.acceptedAt ? 'ACCEPTED' : 'APPOINTED',
    depositedAt: row.depositedAt,
    legalAid: row.legalAidGrantId !== null,
    depositLimitEndsAt: row.depositedAt === null ? (deposit?.endsAt ?? null) : null,
    depositLimitLastDay: row.depositedAt === null ? (deposit?.lastDay ?? null) : null,
    reportLimitEndsAt: report?.endsAt ?? null,
    reportLimitLastDay: report?.lastDay ?? null,
  };
}

const RANK: Readonly<Record<MissionSummary['state'], number>> = { APPOINTED: 0, RETURNED: 1, OPEN: 1, SUSPENDED: 2, ACCEPTED: 2, REPORTED: 3, DECLINED: 4, ENDED: 5 };

/** The missions given to the expert, those that await him first, then the nearest limit of the report, then the oldest. */
export async function expertMissions(subject: UserSubject, now: Date): Promise<MissionSummary[]> {
  if (!authorize(subject, 'expert.missions.list', undefined, context(now)).allowed) return [];
  const rows = (await rowsOf({ expertUserId: subject.userId })).map(summaryOf);
  const limit = (m: MissionSummary) => m.reportLimitEndsAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return rows.sort((a, b) => RANK[a.state] - RANK[b.state] || limit(a) - limit(b) || a.orderedAt.getTime() - b.orderedAt.getTime());
}

/** One mission of the expert as he may see it now, or null when the file's measure under way is not his (the page answers 404). */
export async function expertMission(subject: UserSubject, caseFileId: string, now: Date): Promise<MissionView | null> {
  const snapshot = await caseSnapshot(caseFileId, now);
  if (!snapshot || !authorize(subject, 'case.mission.view', { kind: 'case', snapshot }, context(now)).allowed) return null;
  // His mission under way; else, once he reported, that of his report (its fees, and what he filed: lot 4و, F4-17).
  const mine = await rowsOf({ expertUserId: subject.userId, caseFileId });
  const current = mine.find((m) => m.latest && snapshot.appointedExpertUserId === subject.userId);
  const row = current ?? mine.find((m) => m.reportDepositedAt !== null);
  if (!row) return null;
  const db = getDb();
  const parties = await db.caseParty.findMany({
    where: { caseFileId },
    orderBy: { position: 'asc' },
    select: { id: true, displayName: true, side: true, representations: { where: { endedAt: null }, select: { lawyer: { select: { fullName: true } } } } },
  });
  const names = new Map(parties.map((p) => [p.id, p.displayName]));
  const open = current !== undefined && snapshot.expertUserId === subject.userId;
  const returned = row.returns.find((r) => r.supplementedAt === null);
  // What he filed stays his to read once he reported, whatever followed.
  const filed = open || row.reportDepositedAt !== null;
  const summary = summaryOf(row);
  return {
    ...summary,
    parties: parties.map((p) => ({ id: p.id, name: p.displayName, side: p.side, counsel: p.representations.map((r) => r.lawyer.fullName) })),
    open,
    points: open ? paragraphsOf(row.points) : [],
    documents: filed ? await documentsOf(subject, snapshot) : [],
    briefs: open ? await briefsOfMission(subject, snapshot, names) : [],
    shortNoticeAuthorized: open && row.shortNoticeAt !== null,
    sessions: open ? await sessionsOf(row.id, caseFileId, names, now) : [],
    feeRaise: row.feeRaiseRequestedAt && row.feeRaiseCents !== null ? { requestedAt: row.feeRaiseRequestedAt, amountCents: Number(row.feeRaiseCents), reason: row.feeRaiseReason ?? '' } : null,
    amountCents: open && row.depositAmountCents !== null ? Number(row.depositAmountCents) : null,
    draft: open && (row.reportDepositedAt === null || returned !== undefined) ? await openReportDraft(subject, row.id) : null,
    reports: filed ? await reportsOf(row.id) : [],
    suspended: summary.state === 'SUSPENDED',
    challenges: row.challenges.map((c) => ({ filedAt: c.filedAt, partyName: c.party.displayName, grounds: c.grounds, statement: c.statement, outcome: c.outcome })),
    returned: open && returned ? { reason: returned.reason, days: returned.days, returnedAt: returned.returnedAt } : null,
    extension: row.extensionRequestedAt && row.extensionDays !== null ? { requestedAt: row.extensionRequestedAt, days: row.extensionDays, granted: row.extensionGranted } : null,
    fees: feesOf(row),
    actions: EXPERT_ACTS.filter((code) => executorKind(code) !== null && authorize(subject, code, { kind: 'case', snapshot }, context(now)).allowed),
  };
}

const centsOf = (value: bigint | null | undefined) => (value === null || value === undefined ? null : Number(value));
function feesOf(row: Row): MissionFees | null {
  const order = row.feeOrder;
  if (!order && row.feeRaiseDecidedAt === null && row.feeStatementAt === null) return null;
  const limit = order ? row.timeLimits.find((l) => l.ruleCode === 'FEE_OBJECTION' && l.partyId === null) : undefined;
  return {
    raiseDecided: row.feeRaiseDecidedAt ? { grantedCents: centsOf(row.feeRaiseGrantedCents) } : null,
    statement: row.feeStatementAt ? { amountCents: Number(row.feeStatementCents ?? 0n), detail: row.feeStatementText ?? '', filedAt: row.feeStatementAt } : null,
    orderId: order?.id ?? null,
    orderedAt: order?.orderedAt ?? null,
    amountCents: centsOf(order?.amountCents),
    finalCents: centsOf(order?.finalCents),
    outstandingCents: centsOf(order?.outstandingCents),
    reason: order?.reason ?? null,
    objectionLimitEndsAt: limit?.endsAt ?? null,
    objectionLimitLastDay: limit?.lastDay ?? null,
    objected: (order?.objections.length ?? 0) > 0,
    authorizedAt: order?.authorizedAt ?? null,
    paidCents: centsOf(order?.payout?.amountCents),
  };
}

/** The documents of the mission the core shows him, those of the file first; never the fixed records in JSON (their copies are). */
async function documentsOf(subject: UserSubject, snapshot: CaseSnapshot): Promise<MissionDocument[]> {
  // Of an open mission, its scope; and what he filed himself, his whatever measure followed (F4-17).
  const own = snapshot.filingExperts?.find((e) => e.userId === subject.userId)?.documentIds ?? [];
  const mission = snapshot.expertUserId === subject.userId ? snapshot.mission : null;
  if (!mission && own.length === 0) return [];
  const scope = { documentIds: mission?.documentIds ?? [], orderDocumentIds: mission?.orderDocumentIds ?? [], ownDocumentIds: [...new Set([...(mission?.ownDocumentIds ?? []), ...own])] };
  const rows = await getDb().document.findMany({
    where: { caseFileId: snapshot.caseFileId, id: { in: [...scope.documentIds, ...scope.orderDocumentIds, ...scope.ownDocumentIds] }, mediaType: { not: 'application/json' } },
    orderBy: { depositedAt: 'asc' },
    select: { id: true, docType: true, title: true, mediaType: true, sha256: true },
  });
  const originOf = (id: string) => (scope.documentIds.includes(id) ? ('FILE' as const) : scope.orderDocumentIds.includes(id) ? ('ORDER' as const) : ('OWN' as const));
  const order = { FILE: 0, ORDER: 1, OWN: 2 } as const;
  return rows
    .filter((d) => missionDocumentVisible(subject, snapshot, d.id))
    .map((d) => ({ ...d, origin: originOf(d.id) }))
    .sort((a, b) => order[a.origin] - order[b.origin]);
}

async function briefsOfMission(subject: UserSubject, snapshot: CaseSnapshot, names: ReadonlyMap<string, string>): Promise<MissionView['briefs']> {
  const rows = await getDb().brief.findMany({ where: { caseFileId: snapshot.caseFileId, id: { in: [...(snapshot.mission?.briefIds ?? [])] } }, orderBy: { filedAt: 'asc' }, select: { id: true, kind: true, partyId: true, filedAt: true, paragraphs: true } });
  return rows.filter((b) => missionBriefVisible(subject, snapshot, b.id)).map((b) => ({ id: b.id, kind: b.kind, partyName: names.get(b.partyId) ?? '', filedAt: b.filedAt, paragraphs: paragraphsOf(b.paragraphs) }));
}

/** The meetings summoned, the latest first, with how each party and counsel was served (art. 127). */
export async function sessionsOf(investigationId: string, caseFileId: string, names: ReadonlyMap<string, string>, now: Date): Promise<MissionSession[]> {
  const db = getDb();
  const rows = await db.expertSession.findMany({ where: { investigationId }, orderBy: { createdAt: 'desc' } });
  if (rows.length === 0) return [];
  const envelopes = await db.envelope.findMany({
    where: { caseFileId, documentId: { in: rows.map((r) => r.summonsDocumentId) } },
    orderBy: [{ party: { position: 'asc' } }, { purpose: 'asc' }],
    select: { documentId: true, partyId: true, purpose: true, status: true, servedAt: true, deemedServedAt: true },
  });
  const standing = await db.representation.findMany({ where: { party: { is: { caseFileId } }, endedAt: null }, orderBy: { party: { position: 'asc' } }, select: { partyId: true, startedAt: true } });
  const out: MissionSession[] = [];
  for (const row of rows) {
    const notice: NoticeCheck = (await noticeBefore(moroccoDay(row.meetingAt), now)) ?? { lastServiceDay: null, uncertain: true };
    // On a meeting not minuted yet, the counsel a party took since its summons was called by none of it (R4E-1).
    const awaited = row.supersededAt === null && row.minutesFiledAt === null;
    const since = awaited ? [...new Set(standing.map((r) => r.partyId))].filter((id) => !counselSummoned(standing.filter((r) => r.partyId === id), row.createdAt)) : [];
    out.push({
      id: row.id,
      meetingAt: row.meetingAt,
      place: row.place,
      shortNotice: row.shortNotice,
      superseded: row.supersededAt !== null,
      minutesFiledAt: row.minutesFiledAt,
      conciliation: row.conciliation,
      lastServiceDay: notice.lastServiceDay,
      lastServiceDayUncertain: notice.uncertain,
      service: [
        ...envelopes
          .filter((e) => e.documentId === row.summonsDocumentId && !(e.purpose === 'EXPERT_SUMMONS_COUNSEL' && since.includes(e.partyId)))
          .map((e) => {
            const servedAt = e.servedAt ?? e.deemedServedAt;
            return { partyId: e.partyId, party: names.get(e.partyId) ?? '', counsel: e.purpose === 'EXPERT_SUMMONS_COUNSEL', status: e.status, servedAt, inTime: servedInTime(servedAt, row.meetingAt, notice, row.shortNotice) };
          }),
        ...since.map((partyId) => ({ partyId, party: names.get(partyId) ?? '', counsel: true, status: 'NOT_SUMMONED', servedAt: null, inTime: false })),
      ],
    });
  }
  return out;
}

/** The reports deposited on the measure, with their paragraphs and annexes. */
export async function reportsOf(investigationId: string): Promise<(MissionReport & { minutesDocumentIds: readonly string[]; recordDocumentId: string })[]> {
  const db = getDb();
  const rows = await db.expertReport.findMany({ where: { investigationId }, orderBy: { filedAt: 'asc' } });
  const annexes = await db.document.findMany({ where: { id: { in: rows.flatMap((r) => r.annexDocumentIds) } }, orderBy: { depositedAt: 'asc' }, select: { id: true, title: true, sha256: true } });
  return rows.map((r) => {
    const paragraphs = paragraphsOf(r.paragraphs);
    return {
      id: r.id,
      filedAt: r.filedAt,
      late: r.late,
      paragraphs,
      textSha256: paragraphs.length > 0 ? textSha256(paragraphs) : null,
      documentId: r.documentId,
      recordDocumentId: r.recordDocumentId,
      minutesDocumentIds: r.minutesDocumentIds,
      annexes: r.annexDocumentIds.flatMap((id) => annexes.filter((a) => a.id === id)),
    };
  });
}

/** A document of the file, for the route that authorized it (case.mission.document.read). */
export function missionDocument(caseFileId: string, documentId: string): Promise<StoredDocument | null> {
  return getDb().document.findFirst({ where: { id: documentId, caseFileId, withdrawnAt: null }, select: { id: true, caseFileId: true, sha256: true, mediaType: true, docType: true, visibility: true, storageKey: true } });
}
