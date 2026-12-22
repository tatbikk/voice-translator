import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import {
  CASE_FACTS,
  DEADLINE_CODES,
  PARTY_FACTS,
  moroccoDay,
  type CaseFact,
  type CaseSnapshot,
  SERVICE_ENVELOPE_PURPOSES,
  appointedExpertOf,
  missionExpertOf,
  type MissionScope,
  type DeadlineCode,
  type PartyFact,
  type UserSubject,
} from '@mahkama/core';
import { deputiesOf } from '../assignment/delegations';
import { getDb } from '../db';

// Builds the snapshot of a case file from the database, for one request: what
// the core needs to decide the available actions (CaseSnapshot). Facts stored by
// the applier of the acts' declarations (CaseFile.facts, decision 73) and by the
// demo data (CaseParty.facts) are joined with facts derived here from the data
// (a hearing set, a circle open…). The platform time is given, never read here.

/**
 * A summons of the party pending, which SERVICE_PENDING reads (review of lot 6ج, R6C-3): ready or on its way, its
 * certificate filed and its effect not drawn, or refused and its tenth day not come.
 */
export const PENDING_SUMMONS = {
  purpose: 'SUMMONS',
  // A summons superseded by «إعادة الاستدعاء» holds nobody pending: its new summons does (F3-47).
  supersededAt: null,
  OR: [{ status: { in: ['READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED'] } }, { status: 'REFUSED', deemedServedAt: null }],
} satisfies Prisma.EnvelopeWhereInput;

/**
 * The facts of a file read from its data, never from a stored code (decision 73):
 * the moment of the stamp and of the referrals, an electronic document, the
 * envelopes ready to be sent, the latest investigation's columns, the hearing,
 * the day of pronouncement, the judgment and its signature circle. A code of one
 * of them found in CaseFile.facts is ignored, so that a stored fact never
 * contradicts the data. Every other fact of the file is stored.
 */

export const DERIVED_CASE_FACTS: ReadonlySet<CaseFact> = new Set<CaseFact>([
  'REGISTRATION_STAMPED',
  'REFERRED_TO_PROSECUTION',
  'REFERRED_TO_COMMISSIONER',
  'ELECTRONIC_DOCUMENT',
  'ENVELOPES_READY',
  // Phase 4, lot 4ج: from the briefs and the limits of the file (decision 103; arts. 104 and 106).
  'BRIEF_UNSERVED',
  'REPLIES_LAPSED',
  'DEFENDANT_CONCLUDED',
  'PREPARATION_MONTH_OPENED',
  // an envelope of service dispatched by the bailiff that has no bailiff (art. 87; lot 6أ, decision 140)
  'BAILIFF_TO_DESIGNATE',
  'OUTAGE_EXTENSION_PROVISIONAL',
  'PAPER_CERTIFICATE_PENDING',
  'CERTIFICATE_TO_ASSESS',
  'DEPOSIT_MADE',
  // lot 4د: a field measure whose holding may be recorded
  'MEASURE_TO_RECORD',
  'MISSION_ACCEPTED',
  'MISSION_DECLINED',
  // lot 4هـ: the mission served on the expert, what his work left, and whether it may be served
  'MISSION_READY',
  'MISSION_NOTIFIED',
  'SHORT_NOTICE_AUTHORIZED',
  'EXPERT_SESSION_OPEN',
  'FEE_RAISE_REQUESTED',
  'EXPERT_PARTIES_SUMMONED',
  'ATTENDANCE_MINUTES_FILED',
  'REPORT_DEPOSITED',
  'REPORT_RETURNED',
  'FEES_ORDERED',
  'FEES_PAID',
  'HEARING_SET',
  'HEARING_HELD',
  'HEARING_UPCOMING',
  'HEARING_IN_SESSION',
  'PRONOUNCEMENT_DAY',
  'JUDGMENT_PRONOUNCED',
  'DECISION_FINAL',
  'PROVISIONAL_ENFORCEMENT',
  'SIGNATURES_COMPLETE',
  'SIGNATURE_CIRCLE_OPEN',
]);

/**
 * The facts of the file's latest investigation, each from its column (decision
 * 73). The list's query reads the same columns (cases/scope.ts, decision 76).
 */
export const INVESTIGATION_FACT_COLUMNS = {
  DEPOSIT_MADE: 'depositedAt',
  MISSION_ACCEPTED: 'acceptedAt',
  MISSION_DECLINED: 'declinedAt',
  MISSION_NOTIFIED: 'missionNotifiedAt',
  SHORT_NOTICE_AUTHORIZED: 'shortNoticeAt',
  FEE_RAISE_REQUESTED: 'feeRaiseRequestedAt',
  EXPERT_PARTIES_SUMMONED: 'partiesSummonedAt',
  ATTENDANCE_MINUTES_FILED: 'minutesFiledAt',
  REPORT_DEPOSITED: 'reportDepositedAt',
  REPORT_RETURNED: 'returnedAt',
  FEES_ORDERED: 'feesOrderedCents',
  FEES_PAID: 'feesPaidAt',
} as const satisfies Partial<Record<CaseFact, keyof Prisma.InvestigationWhereInput>>;

/**
 * An order granting time to reply that may still be served (F4-09): refused, it is deemed served on the tenth day (art. 85),
 * save for a party whose service the rapporteur established exhausted, whom no tenth day serves (review R4D-1).
 */
const STILL_TO_COME = {
  deemedServedAt: null,
  supersededAt: null,
  OR: [
    { status: { in: ['READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED'] } },
    { status: 'REFUSED', NOT: { party: { is: { facts: { has: 'SERVICE_EXHAUSTED' } } } } },
  ],
} satisfies Prisma.EnvelopeWhereInput;
export const REPLY_ORDER_TO_COME = { purpose: 'REPLY_ORDER', ...STILL_TO_COME } satisfies Prisma.EnvelopeWhereInput;
/** An order of a measure that may still be served, whose party's time to challenge the expert is yet to run (lot 4هـ; س47). */
export const INVESTIGATION_ORDER_TO_COME = { purpose: 'INVESTIGATION_ORDER', ...STILL_TO_COME } satisfies Prisma.EnvelopeWhereInput;

/** The decisions whose fields and signature circle make the judgment's facts. */
export const JUDGMENT_DECISION_KINDS: readonly string[] = ['JUDGMENT', 'APPELLATE_DECISION'];

/** Whether a limit's computation keeps the mark of a provisional extension by outages (outages/register.ts). */
export function provisionalExtension(computation: unknown): boolean {
  const list = (computation as { uncertainties?: unknown } | null)?.uncertainties;
  return Array.isArray(list) && list.some((u) => (u as { kind?: unknown }).kind === 'OUTAGE');
}

const CASE_FACT_SET: ReadonlySet<string> = new Set(CASE_FACTS.filter((f) => !DERIVED_CASE_FACTS.has(f)));
const PARTY_FACT_SET: ReadonlySet<string> = new Set(PARTY_FACTS);
const DEADLINE_SET: ReadonlySet<string> = new Set(DEADLINE_CODES);

/** Stored facts are kept only when the core knows them. */
function asFacts<T extends string>(values: readonly string[], allowed: ReadonlySet<string>): T[] {
  return values.filter((v): v is T => allowed.has(v));
}

/**
 * What the open mission shows its expert (core, missionDocumentVisible; art. 625): the documents and briefs the rapporteur
 * chose, less those withdrawn since; the printed copies of the orders given to him; and what he filed, with its copies.
 */
async function missionScopeOf(
  db: Pick<Prisma.TransactionClient, 'document'>,
  caseFileId: string,
  investigation: {
    readonly expertUserId: string | null;
    readonly orderDocumentId: string | null;
    readonly missionDocumentId: string | null;
    readonly shortNoticeDocumentId: string | null;
    readonly missionDocumentIds: readonly string[];
    readonly missionBriefIds: readonly string[];
  },
): Promise<MissionScope> {
  const orders = [investigation.orderDocumentId, investigation.missionDocumentId, investigation.shortNoticeDocumentId].filter((id): id is string => id !== null);
  const rows = await db.document.findMany({
    where: {
      caseFileId,
      withdrawnAt: null,
      OR: [
        { id: { in: [...investigation.missionDocumentIds] } },
        { attestsDocumentId: { in: orders }, docType: 'ORDER_COPY' },
        { depositedByUserId: investigation.expertUserId },
        { attests: { is: { depositedByUserId: investigation.expertUserId } } },
      ],
    },
    select: { id: true, attestsDocumentId: true, depositedByUserId: true },
  });
  const chosen = new Set(investigation.missionDocumentIds);
  return {
    documentIds: rows.filter((r) => chosen.has(r.id)).map((r) => r.id),
    briefIds: [...investigation.missionBriefIds],
    orderDocumentIds: rows.filter((r) => r.attestsDocumentId !== null && orders.includes(r.attestsDocumentId)).map((r) => r.id),
    ownDocumentIds: rows.filter((r) => !chosen.has(r.id) && !(r.attestsDocumentId !== null && orders.includes(r.attestsDocumentId))).map((r) => r.id),
  };
}

export async function caseSnapshot(
  caseFileId: string,
  now: Date,
  options: { summonsCodeHolder?: UserSubject | null; db?: Prisma.TransactionClient } = {},
): Promise<CaseSnapshot | null> {
  // An executor builds the snapshot inside its transaction, after locking the file (Phase 1 memo, row 17).
  const db = options.db ?? getDb();
  const file = await db.caseFile.findUnique({
    where: { id: caseFileId },
    include: {
      court: { select: { specialty: true } },
      nextHearing: { select: { startsAt: true, heldAt: true } },
      parties: {
        orderBy: { position: 'asc' },
        include: {
          representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
          envelopes: { where: PENDING_SUMMONS, select: { id: true }, take: 1 },
        },
      },
      // Every limit with its stored status: one recorded ELAPSED must not read as absent (review P1-S-02).
      timeLimits: { select: { ruleCode: true, partyId: true, endsAt: true, status: true, outageIds: true, computation: true } },
      // The latest investigation, as the database marks it (decision 76): its expert, and the facts
      // its columns record (review of the IR-10 fix).
      investigations: {
        where: { latest: true },
        take: 1,
        select: {
          id: true,
          expertUserId: true,
          kind: true,
          depositPartyId: true,
          otherDepositPartyId: true,
          depositDueFrom: true,
          orderDocumentId: true,
          legalAidGrantId: true,
          abandonedAt: true,
          withdrawnAt: true,
          heldAt: true,
          depositedAt: true,
          acceptedAt: true,
          declinedAt: true,
          missionNotifiedAt: true,
          missionDocumentId: true,
          missionDocumentIds: true,
          missionBriefIds: true,
          shortNoticeAt: true,
          shortNoticeDocumentId: true,
          feeRaiseRequestedAt: true,
          minutesFiledAt: true,
          sessions: { where: { supersededAt: null, minutesFiledAt: null }, select: { id: true }, take: 1 },
          partiesSummonedAt: true,
          reportDepositedAt: true,
          returnedAt: true,
          feesOrderedCents: true,
          feesPaidAt: true,
        },
      },
      envelopes: { where: { status: 'READY' }, take: 1, select: { id: true } },
      decisions: { select: { kind: true, pronouncedAt: true, final: true, provisionalEnforcement: true, signatureCircleId: true } },
      documents: { where: { generated: false, channel: 'ELECTRONIC' }, take: 1, select: { id: true } },
      enforcement: { where: { kind: 'GARNISHMENT' }, select: { organizationId: true } },
      // Phase 3, lot 7: the unit of each organisation party the file is allocated to (core institution.ts).
      organizationAllocations: { select: { organizationId: true, unitId: true } },
    },
  });
  if (!file) return null;

  const facts = new Set<CaseFact>(asFacts(file.facts, CASE_FACT_SET));
  if (file.registrationStampedAt) facts.add('REGISTRATION_STAMPED');
  if (file.referredToProsecutionAt) facts.add('REFERRED_TO_PROSECUTION');
  if (file.referredToCommissionerAt) facts.add('REFERRED_TO_COMMISSIONER');
  if (file.documents.length > 0) facts.add('ELECTRONIC_DOCUMENT');
  if (file.envelopes.length > 0) facts.add('ENVELOPES_READY');
  // «شهادة ورقية منتظرة» (RV-01): an envelope dispatched by a paper channel whose certificate has not come back.
  const paperPending = await db.envelope.findFirst({ where: { caseFileId, status: 'DISPATCHED', channel: { in: ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] } }, select: { id: true } });
  if (paperPending) facts.add('PAPER_CERTIFICATE_PENDING');
  // «شهادة تنتظر ترتيب أثرها» (decision 142): a certificate filed, its effect not drawn by the rapporteur yet.
  // Never one of a summons superseded, which has no effect (F3-47).
  const toAssess = await db.envelope.findFirst({ where: { caseFileId, status: 'CERTIFICATE_FILED', supersededAt: null }, select: { id: true } });
  if (toAssess) facts.add('CERTIFICATE_TO_ASSESS');
  // «ينتظر تعيين مفوض» (decision 140): an envelope of service dispatched by the bailiff that has none, never designated
  // or released by his decline.
  const bailiffWaited = await db.envelope.findFirst({
    where: { caseFileId, status: 'DISPATCHED', channel: 'BAILIFF', agentUserId: null, supersededAt: null, purpose: { in: [...SERVICE_ENVELOPE_PURPOSES] } },
    select: { id: true },
  });
  if (bailiffWaited) facts.add('BAILIFF_TO_DESIGNATE');
  // A limit an outage extended whose extension is still «قيمة مؤقتة غير مؤكدة» (decision 111): the register keeps
  // the mark in its computation until the judge confirms it or the bulletin is recorded.
  if (file.timeLimits.some((t) => t.outageIds.length > 0 && provisionalExtension(t.computation))) facts.add('OUTAGE_EXTENSION_PROVISIONAL');
  // Lot 4ج. A brief waits for its service: filed, not served, not filed after the case was declared ready (decision 103).
  if (await db.brief.findFirst({ where: { caseFileId, servedAt: null, filedAfterReady: false }, select: { id: true } })) facts.add('BRIEF_UNSERVED');
  // «انقضت آجال تقديم الردود» (art. 106): a reply limit was granted, and none runs any more.
  const replies = file.timeLimits.filter((t) => t.ruleCode === 'REPLY');
  // F4-09 (lot 4د): an order granting time to reply still on its way keeps its party's limit to come; one whose service
  // failed does not hold the file: the rapporteur grants the time again.
  const replyToCome = await db.envelope.findFirst({
    where: { caseFileId, ...REPLY_ORDER_TO_COME },
    select: { id: true },
  });
  if (replies.length > 0 && !replyToCome && !replies.some((t) => t.status === 'RUNNING' && t.endsAt.getTime() > now.getTime())) facts.add('REPLIES_LAPSED');
  // The defendant's side filed its conclusions with the rapporteur (art. 104; س105), and the month counter was opened.
  const concluded = await db.brief.findFirst({
    where: { caseFileId, filedAfterReady: false, partyId: { in: file.parties.filter((p) => ['DEFENDANT', 'GUARANTOR', 'RESPONDENT'].includes(p.side)).map((p) => p.id) } },
    select: { id: true },
  });
  if (concluded) facts.add('DEFENDANT_CONCLUDED');
  if (file.timeLimits.some((t) => t.ruleCode === 'RETURN_TO_HEARING')) facts.add('PREPARATION_MONTH_OPENED');
  const investigation = file.investigations[0];
  const awaitsDeposit =
    investigation !== undefined &&
    investigation.abandonedAt === null &&
    investigation.withdrawnAt === null &&
    investigation.heldAt === null &&
    investigation.depositedAt === null &&
    investigation.legalAidGrantId === null;
  // A site visit, an inquiry or a handwriting check under way, its sum deposited or owed by nobody (lot 4د).
  if (
    investigation &&
    investigation.kind !== 'EXPERTISE' &&
    investigation.abandonedAt === null &&
    investigation.withdrawnAt === null &&
    investigation.heldAt === null &&
    (investigation.depositedAt !== null || investigation.legalAidGrantId !== null)
  ) {
    facts.add('MEASURE_TO_RECORD');
  }
  if (investigation) {
    for (const [fact, column] of Object.entries(INVESTIGATION_FACT_COLUMNS) as [CaseFact, keyof typeof investigation][]) {
      if (investigation[column] !== null) facts.add(fact);
    }
  }
  const appointedExpert = appointedExpertOf(investigation);
  if (investigation && appointedExpert !== null && investigation.kind === 'EXPERTISE' && investigation.reportDepositedAt === null) {
    // «عند أداء المصاريف… يبلغ المقرر المأمورية إلى الخبير» (ت-228); under legal aid, once every party's time to challenge
    // him ran out and no order is on its way to one (س47): MISSION_READY, as the lists read it (scope.ts).
    const settled =
      investigation.depositedAt !== null ||
      (investigation.legalAidGrantId !== null &&
        !file.timeLimits.some((t) => t.ruleCode === 'EXPERT_CHALLENGE' && t.status === 'RUNNING' && t.endsAt.getTime() > now.getTime()) &&
        !(await db.envelope.findFirst({ where: { caseFileId, ...INVESTIGATION_ORDER_TO_COME }, select: { id: true } })));
    if (settled) facts.add('MISSION_READY');
  }
  // A meeting summoned, its minutes not filed (art. 127; lot 4هـ).
  if (investigation && investigation.sessions.length > 0) facts.add('EXPERT_SESSION_OPEN');
  const hearing = file.nextHearing;
  if (hearing) {
    facts.add('HEARING_SET');
    if (hearing.heldAt) facts.add('HEARING_HELD');
    else if (hearing.startsAt.getTime() > now.getTime()) facts.add('HEARING_UPCOMING');
    else if (moroccoDay(hearing.startsAt) === moroccoDay(now)) facts.add('HEARING_IN_SESSION');
  }
  if (file.pronouncementDate && file.pronouncementDate === moroccoDay(now)) facts.add('PRONOUNCEMENT_DAY');

  // The judgment and its signature circle.
  const judgment = file.decisions.find((d) => JUDGMENT_DECISION_KINDS.includes(d.kind));
  let nextSignerUserIds: string[] = [];
  let nextSignerDocumentIds: string[] = [];
  if (judgment) {
    if (judgment.pronouncedAt) facts.add('JUDGMENT_PRONOUNCED');
    if (judgment.final) facts.add('DECISION_FINAL');
    if (judgment.provisionalEnforcement) facts.add('PROVISIONAL_ENFORCEMENT');
    if (judgment.signatureCircleId) {
      const circle = await db.signatureCircle.findUnique({
        where: { id: judgment.signatureCircleId },
        select: { status: true, signers: true, documentId: true, _count: { select: { signatures: true } } },
      });
      const signerCount = Array.isArray(circle?.signers) ? circle.signers.length : Number.POSITIVE_INFINITY;
      // Complete only with every signature present, whatever the stored status says (review P1-S-04).
      if (circle?.status === 'COMPLETED' && circle._count.signatures >= signerCount) facts.add('SIGNATURES_COMPLETE');
      if (circle?.status === 'OPEN') {
        facts.add('SIGNATURE_CIRCLE_OPEN');
        const signers = circle.signers as unknown as { userId: string }[];
        const next = signers[circle._count.signatures];
        if (next) {
          nextSignerUserIds = [next.userId];
          nextSignerDocumentIds = [circle.documentId];
        }
      }
    }
  }

  return {
    caseFileId: file.id,
    kind: file.kind,
    status: file.status,
    courtId: file.courtId,
    panelId: file.panelId,
    // From the court's specialty (review P1-A-04, in part).
    administrativeCourt: file.court.specialty === 'ADMINISTRATIVE',
    rapporteurUserId: file.rapporteurUserId,
    // The expert reaches the file only once his mission is open (lots 4د and 4هـ; arts. 119 and 625), and then what it opens.
    expertUserId: missionExpertOf(investigation),
    appointedExpertUserId: appointedExpert,
    mission: investigation && missionExpertOf(investigation) !== null ? await missionScopeOf(db, caseFileId, investigation) : null,
    facts: [...facts],
    parties: file.parties.map((p) => {
      const partyFacts = new Set<PartyFact>(asFacts(p.facts, PARTY_FACT_SET));
      if (p.eServiceAcceptedAt) partyFacts.add('E_SERVICE_ACCEPTED');
      // Derived only, whatever is stored.
      partyFacts.delete('SERVICE_PENDING');
      if (p.envelopes.length > 0) partyFacts.add('SERVICE_PENDING');
      // Who deposits the sum of the measure under way (lot 4د; art. 119), from the service of its order on that party:
      // nothing survives its deposit or its end.
      partyFacts.delete('DEPOSIT_DUE');
      partyFacts.delete('DEPOSIT_AUTHORIZED');
      partyFacts.delete('DEPOSIT_AWAITED');
      if (awaitsDeposit && investigation.depositPartyId === p.id) {
        // Not known to be served yet, it may deposit already: a certificate assessed late costs it nothing (R4D-3).
        if (investigation.depositDueFrom !== null) partyFacts.add('DEPOSIT_DUE');
        else if (investigation.orderDocumentId !== null) partyFacts.add('DEPOSIT_AWAITED');
      }
      if (awaitsDeposit && investigation.otherDepositPartyId === p.id) partyFacts.add('DEPOSIT_AUTHORIZED');
      return {
        partyId: p.id,
        side: p.side,
        counselUserIds: p.representations.map((r) => r.lawyerUserId),
        litigantUserId: p.litigantUserId,
        organizationId: p.organizationId,
        organizationUnitId: p.organizationId ? (file.organizationAllocations.find((a) => a.organizationId === p.organizationId)?.unitId ?? null) : null,
        facts: [...partyFacts],
      };
    }),
    deadlines: file.timeLimits
      .filter((t) => DEADLINE_SET.has(t.ruleCode))
      .map((t) => ({ code: t.ruleCode as DeadlineCode, partyId: t.partyId, endsAt: t.endsAt, status: t.status })),
    nextSignerUserIds,
    nextSignerDocumentIds,
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: file.enforcement.map((e) => e.organizationId).filter((o): o is string => o !== null),
    summonsCodeHolderUserIds: options.summonsCodeHolder ? [options.summonsCodeHolder.userId] : [],
    cassationAccreditedUserIds: [],
    // The written procedure is the rule before first-degree courts (art. 95); the oral
    // procedure of art. 96 and its articles come with the case types that follow it (IR-53).
    procedure: 'WRITTEN',
    // The judges the president delegated to assign, while in force at the platform's time (decision 87).
    presidentDeputyUserIds: await deputiesOf(file.courtId, now, db),
  };
}
