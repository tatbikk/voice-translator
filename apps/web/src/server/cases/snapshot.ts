import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import {
  CASE_FACTS,
  DEADLINE_CODES,
  PARTY_FACTS,
  CONCLUSION_KINDS,
  moroccoDay,
  type CaseFact,
  type CaseSnapshot,
  SERVICE_ENVELOPE_PURPOSES,
  appointedExpertOf,
  MEASURE_DEADLINES,
  missionExpertOf,
  type MissionScope,
  type PresentationScope,
  type WithheldConclusions,
  type DeadlineCode,
  type PartyFact,
  type UserSubject,
} from '@mahkama/core';
import { deputiesOf } from '../assignment/delegations';
import { getDb } from '../db';
import { minutesOfFile } from '../hearings/minutes-state';

// Builds the snapshot of a case file from the database, for one request: what
// the core needs to decide the available actions (CaseSnapshot). Facts stored by
// the applier of the acts' declarations (CaseFile.facts, decision 73) and by the
// demo data (CaseParty.facts) are joined with facts derived here from the data
// (a hearing set, a circle open…). The platform time is given, never read here.

/**
 * A summons of the party pending, which SERVICE_PENDING reads (review of lot 6ج, R6C-3): ready or on its way, its
 * certificate filed and its effect not drawn, or refused and its tenth day not come, unless its hearing came first: that
 * day has no effect then (art. 88; review of lot 5ب, R5B-3).
 */
export const pendingSummons = (now: Date) => ({
  purpose: 'SUMMONS',
  // A summons superseded by «إعادة الاستدعاء» holds nobody pending: its new summons does (F3-47).
  supersededAt: null,
  OR: [{ status: { in: ['READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED'] } }, { status: 'REFUSED', deemedServedAt: null, OR: [{ hearingId: null }, { hearing: { is: { startsAt: { gt: now } } } }] }],
}) satisfies Prisma.EnvelopeWhereInput;

/** A certificate filed whose effect the rapporteur may draw: never of a summons without effect (F3-47; F4-02, lot 5أ). */
export const CERTIFICATE_TO_ASSESS = { status: 'CERTIFICATE_FILED', supersededAt: null, hearingLeft: false } as const satisfies Prisma.EnvelopeWhereInput;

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
  'REPLY_TIME_OPEN',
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
  'FEE_STATEMENT_FILED',
  'FEES_ORDERED',
  'FEES_PAID',
  // lot 4و: the expert of the latest measure and his fees, each from its own rows (core, CASE_FACTS); «تم تحقيق الدعوى» too, so
  // that the report of an expert removed, or one returned and not completed, never counts.
  'INVESTIGATION_HELD',
  'EXPERT_STANDING',
  'EXPERT_BY_AGREEMENT',
  'CHALLENGE_PENDING',
  'CHALLENGE_UPHELD',
  'CHALLENGE_WINDOW_OPEN',
  'EXPERT_RECUSED',
  'EXPERT_LATE',
  'EXTENSION_ASKED',
  'EXTENSION_PENDING',
  'FEE_RAISE_PENDING',
  'FEES_TO_FIX',
  'FEE_STATEMENT_DUE',
  'FEE_OBJECTION_PENDING',
  'FEES_SETTLED',
  'FEES_PAYABLE',
  // lot 4ز: the briefs of the file, the presentation in force to the prosecution, and the plea of incompetence
  'BRIEF_FILED',
  'PRESENTED_TO_PROSECUTION',
  'PROSECUTION_RECEIVED',
  'PROSECUTION_TIME_ASKED',
  'PROSECUTION_TIME_PENDING',
  'PROSECUTION_CONCLUDED',
  'INCOMPETENCE_RAISED',
  'INCOMPETENCE_PENDING',
  'COURT_INCOMPETENT',
  // lot 4ح: the requests for a document and the orders of the preparation
  'PRODUCTION_REQUESTED',
  'PRODUCTION_AWAITED',
  'THIRD_PARTY_TO_SERVE',
  'ORIGINAL_AWAITED',
  'FEE_AWAITED',
  'PREPARATION_SERVICE_FAILED',
  'HEARING_SET',
  'HEARING_HELD',
  'HEARING_UPCOMING',
  'HEARING_IN_SESSION',
  // lot 5ب
  'HEARING_MISSED',
  'ATTENDANCE_RECORDED',
  'PRONOUNCEMENT_DAY',
  'JUDGMENT_PRONOUNCED',
  'DECISION_FINAL',
  'PROVISIONAL_ENFORCEMENT',
  'SIGNATURES_COMPLETE',
  'SIGNATURE_CIRCLE_OPEN',
  // lot 4ك: from the orders in the judge's own words
  'WRITTEN_ORDER_AWAITED',
  // lot 5ج: from the minutes of its hearings
  'MINUTES_TO_WRITE',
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
  // lot 4و
  CHALLENGE_UPHELD: 'challengeUpheldAt',
  EXPERT_RECUSED: 'recusedAt',
  EXTENSION_ASKED: 'extensionRequestedAt',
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

// Lot 4و: what the lists read as the snapshot does (scope.ts), each a where clause on the measures of the file.

/** A measure not given up: neither abandoned nor withdrawn. */
const NOT_ENDED = { abandonedAt: null, withdrawnAt: null } satisfies Prisma.InvestigationWhereInput;
/** The latest measure, its expert still appointed (core, appointedExpertOf). */
export const EXPERT_STANDS = {
  latest: true,
  expertUserId: { not: null },
  declinedAt: null,
  recusedAt: null,
  challengeUpheldAt: null,
  replacedAt: null,
  ...NOT_ENDED,
} satisfies Prisma.InvestigationWhereInput;
/** A challenge of its expert waits for its ruling (art. 126). */
export const CHALLENGED = { challenges: { some: { ruledAt: null } } } satisfies Prisma.InvestigationWhereInput;
const OPEN_RETURN = { returns: { some: { supplementedAt: null } } } satisfies Prisma.InvestigationWhereInput;
/** A report that stands: its expert was not removed (art. 126). */
const REPORT_STANDS = { reportDepositedAt: { not: null }, challengeUpheldAt: null } satisfies Prisma.InvestigationWhereInput;
/** A report that stands, returned to nobody: «تم تحقيق الدعوى» (arts. 106 and 128). */
const REPORT_WHOLE = { ...REPORT_STANDS, returns: { none: { supplementedAt: null } } } satisfies Prisma.InvestigationWhereInput;
/**
 * An order of a measure not served on its party: on its way, refused and its tenth day not come, or failed; never once the
 * rapporteur established the service exhausted. Only while no other envelope of the order was served on that party
 * (F4-16): asked of the parties, below.
 */
const ORDER_OF_LATEST = { purpose: 'INVESTIGATION_ORDER', investigation: { is: { latest: true } } } satisfies Prisma.EnvelopeWhereInput;
const SERVED = { OR: [{ status: 'SERVED' }, { deemedServedAt: { not: null } }] } satisfies Prisma.EnvelopeWhereInput;
/** The parties whose order of the latest measure is neither served nor its service exhausted. */
export const ORDER_NOT_SERVED = {
  NOT: { facts: { has: 'SERVICE_EXHAUSTED' } },
  serviceExhaustions: { none: { investigation: { is: { latest: true } } } },
  envelopes: { some: ORDER_OF_LATEST, none: { AND: [ORDER_OF_LATEST, SERVED] } },
} satisfies Prisma.CasePartyWhereInput;
/** The envelopes of a measure whose failure the rapporteur may establish (art. 86): to the party itself. */
const OF_MEASURE = [
  { purpose: 'INVESTIGATION_ORDER' },
  // Of the meeting that stands alone: an earlier one served tells nothing of it (review R4F-3).
  { purpose: 'EXPERT_SUMMONS', expertSession: { is: { supersededAt: null, minutesFiledAt: null } } },
] satisfies Prisma.EnvelopeWhereInput[];
const FAILED = { in: ['FAILED_UNKNOWN', 'FAILED_MOVED'] } satisfies Prisma.EnumEnvelopeStatusFilter;
/**
 * The parties a service of the latest measure failed on: its order, or the summons to a meeting that still stands, with no
 * other envelope of the same document served, ready or on its way (serve-again leaves one).
 */
export const MEASURE_SERVICE_FAILED = {
  OR: OF_MEASURE.map((of) => ({
    envelopes: {
      some: { ...of, status: FAILED, supersededAt: null, investigation: { is: { latest: true } } },
      none: { ...of, supersededAt: null, investigation: { is: { latest: true } }, OR: [{ deemedServedAt: { not: null } }, { status: { in: ['SERVED', 'READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED'] } }] },
    },
  })),
} satisfies Prisma.CasePartyWhereInput;

/**
 * A report whose expert may be paid for it: it stands, returned to nobody, its expert neither gone nor challenged (arts. 120,
 * 126 and 128). Asked when the fees are fixed, authorized and paid (review R4F-2; the database too, treasury_expert_fees).
 */
export const FEES_DESERVED = { ...REPORT_WHOLE, kind: 'EXPERTISE', replacedAt: null, recusedAt: null, challenges: { none: { ruledAt: null } }, ...NOT_ENDED } satisfies Prisma.InvestigationWhereInput;
const FEES_WAITED = { ...FEES_DESERVED, feeOrder: { is: null } } satisfies Prisma.InvestigationWhereInput;
/** F4-15: the expert of the latest measure may still be challenged, or his challenge waits, or an order naming him is not served. */
const challengeWindow = (now: Date) => ({
  investigations: { some: { ...EXPERT_STANDS, kind: 'EXPERTISE' } },
  OR: [
    { investigations: { some: { latest: true, ...CHALLENGED } } },
    { investigations: { some: { latest: true, timeLimits: { some: { ruleCode: 'EXPERT_CHALLENGE', status: 'RUNNING', endsAt: { gt: now } } } } } },
    { parties: { some: ORDER_NOT_SERVED } },
  ],
}) satisfies Prisma.CaseFileWhereInput;

/** The facts of the file read from the rows of its measures, each as a clause on the file (lot 4و). */
export const MEASURE_FACTS = {
  EXPERT_STANDING: () => ({ investigations: { some: EXPERT_STANDS } }),
  EXPERT_BY_AGREEMENT: () => ({ investigations: { some: { latest: true, byAgreement: true } } }),
  CHALLENGE_PENDING: () => ({ investigations: { some: { ...EXPERT_STANDS, ...CHALLENGED } } }),
  CHALLENGE_WINDOW_OPEN: challengeWindow,
  REPORT_DEPOSITED: () => ({ investigations: { some: { latest: true, ...REPORT_STANDS } } }),
  REPORT_RETURNED: () => ({ investigations: { some: { latest: true, ...REPORT_STANDS, ...OPEN_RETURN } } }),
  INVESTIGATION_HELD: () => ({ investigations: { some: { OR: [{ heldAt: { not: null } }, REPORT_WHOLE] } } }),
  // Art. 125: the limit of this very measure ran out, and no report came, nor the completion of one returned.
  EXPERT_LATE: (now: Date) => ({
    investigations: {
      some: {
        ...EXPERT_STANDS,
        missionNotifiedAt: { not: null },
        OR: [{ reportDepositedAt: null }, OPEN_RETURN],
        timeLimits: { some: { ruleCode: 'EXPERT_REPORT' }, none: { ruleCode: 'EXPERT_REPORT', status: 'RUNNING', endsAt: { gt: now } } },
      },
    },
  }),
  EXTENSION_PENDING: () => ({ investigations: { some: { latest: true, extensionRequestedAt: { not: null }, extensionDecidedAt: null } } }),
  // The mission may be served: the sum deposited; under legal aid, every time to challenge him run out and his order served
  // on every party, or that service exhausted (س47; F4-16).
  MISSION_READY: (now: Date) => ({
    OR: [
      { investigations: { some: { ...EXPERT_STANDS, kind: 'EXPERTISE', reportDepositedAt: null, depositedAt: { not: null } } } },
      {
        investigations: {
          some: {
            ...EXPERT_STANDS,
            kind: 'EXPERTISE',
            reportDepositedAt: null,
            legalAidGrantId: { not: null },
            timeLimits: { none: { ruleCode: 'EXPERT_CHALLENGE', status: 'RUNNING', endsAt: { gt: now } } },
          },
        },
        parties: { none: ORDER_NOT_SERVED },
      },
    ],
  }),
  // The fees of any measure of the file.
  FEE_STATEMENT_FILED: () => ({ investigations: { some: { feeStatementAt: { not: null } } } }),
  FEE_RAISE_PENDING: () => ({ investigations: { some: { feeRaiseRequestedAt: { not: null }, feeRaiseDecidedAt: null, feeOrder: { is: null }, challengeUpheldAt: null, recusedAt: null, replacedAt: null, ...NOT_ENDED } } }),
  // Of the latest measure, once nobody may challenge its expert any more; no other measure was ordered before that (R4F-1).
  FEES_TO_FIX: (now: Date) => ({ OR: [{ investigations: { some: { ...FEES_WAITED, latest: false } } }, { AND: [{ investigations: { some: { ...FEES_WAITED, latest: true } } }, { NOT: challengeWindow(now) }] }] }),
  FEE_STATEMENT_DUE: () => ({ investigations: { some: { ...FEES_WAITED, feeStatementAt: null } } }),
  FEES_ORDERED: () => ({ feeOrders: { some: {} } }),
  FEE_OBJECTION_PENDING: () => ({ feeOrders: { some: { authorizedAt: null, objections: { some: { ruledAt: null } } } } }),
  // No objection may come any more nor waits: every limit of the order run out, and none of its services on its way.
  FEES_SETTLED: (now: Date) => ({ feeOrders: { some: feesSettled(now) } }),
  FEES_PAYABLE: () => ({ feeOrders: { some: { authorizedAt: { not: null }, paidAt: null, investigation: { is: FEES_DESERVED } } } }),
  FEES_PAID: () => ({ feeOrders: { some: { paidAt: { not: null } } } }),
} as const satisfies Partial<Record<CaseFact, (now: Date) => Prisma.CaseFileWhereInput>>;

/** A fee order the judge may authorize the payment of (arts. 120 and 197), asked again of the one order he names. */
export function feesSettled(now: Date) {
  return {
    authorizedAt: null,
    objections: { none: { ruledAt: null } },
    investigation: {
      is: {
        ...FEES_DESERVED,
        // Something is held to pay him with: under legal aid nothing was deposited (س111).
        depositedAt: { not: null },
        timeLimits: { none: { ruleCode: 'FEE_OBJECTION', status: 'RUNNING', endsAt: { gt: now } } },
        // Of a party whose service was established exhausted, no tenth day comes (review R4F-4).
        envelopes: { none: { purpose: 'FEE_ORDER', ...STILL_TO_COME } },
      },
    },
  } satisfies Prisma.ExpertFeeOrderWhereInput;
}

/**
 * Lot 4ز: the facts of the file's briefs, of the presentation in force to the prosecution (art. 20) and of the plea of
 * incompetence (art. 27), each as the lists select it (scope.ts); the snapshot reads the same rows (prosecutionFacts).
 */
const PRESENTED = (step: Prisma.ProsecutionPresentationWhereInput) => () => ({ presentations: { some: { supersededAt: null, ...step } } }) satisfies Prisma.CaseFileWhereInput;
export const PROSECUTION_FACTS = {
  BRIEF_FILED: () => ({ briefs: { some: {} } }),
  PRESENTED_TO_PROSECUTION: PRESENTED({}),
  PROSECUTION_RECEIVED: PRESENTED({ receivedAt: { not: null } }),
  PROSECUTION_TIME_ASKED: PRESENTED({ requestedAt: { not: null } }),
  PROSECUTION_TIME_PENDING: PRESENTED({ requestedAt: { not: null }, grantedAt: null, concludedAt: null }),
  PROSECUTION_CONCLUDED: PRESENTED({ concludedAt: { not: null } }),
  INCOMPETENCE_RAISED: () => ({ incompetencePlea: { isNot: null } }),
  INCOMPETENCE_PENDING: () => ({ incompetencePlea: { is: { judgedAt: null } } }),
  // The column is compared only once it is known not to be null (scope.ts): a plea not ruled on is not «incompetent».
  COURT_INCOMPETENT: () => ({ incompetencePlea: { is: { AND: [{ competent: { not: null } }, { competent: false }] } } }),
} as const satisfies Partial<Record<CaseFact, () => Prisma.CaseFileWhereInput>>;

/**
 * Lot 4ح: the facts of the requests for a document (art. 122) and of the orders of the preparation not met yet (arts. 122, 619 and
 * 631), of the file and of each party, by the very clauses the lists read (scope.ts).
 */
const PENDING_ORDER = { completedAt: null, supersededAt: null } satisfies Prisma.PreparationOrderWhereInput;
const NOT_FAILED = ['SERVED', 'READY', 'DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED'] as const;
/** Whether the service of an order failed, none being done nor on its way: its last word is no service. */
export function orderServiceFailed(envelopes: readonly { readonly status: string; readonly deemedServedAt: Date | null; readonly supersededAt: Date | null }[]): boolean {
  const standing = envelopes.filter((e) => e.supersededAt === null);
  return standing.some((e) => e.status.startsWith('FAILED_')) && !standing.some((e) => e.deemedServedAt !== null || (NOT_FAILED as readonly string[]).includes(e.status));
}
/** Lot 4ك: an order in the judge's own words its office has not carried out (art. 105; scope.ts reads the same clause). */
export const WRITTEN_ORDER_AWAITED = { writtenOrders: { some: { executedAt: null } } } as const satisfies Prisma.CaseFileWhereInput;

export const PREPARATION_FACTS = {
  PRODUCTION_REQUESTED: { productionRequests: { some: { decidedAt: null } } },
  PRODUCTION_AWAITED: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'DOCUMENT' } } },
  THIRD_PARTY_TO_SERVE: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'DOCUMENT', partyId: null, thirdPartyServedOn: null } } },
  ORIGINAL_AWAITED: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'ORIGINAL' } } },
  FEE_AWAITED: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'FEE' } } },
  PREPARATION_SERVICE_FAILED: {
    preparationOrders: { some: { ...PENDING_ORDER, envelopes: { some: { status: FAILED, supersededAt: null }, none: { supersededAt: null, OR: [{ deemedServedAt: { not: null } }, { status: { in: [...NOT_FAILED] } }] } } } },
  },
} as const satisfies Partial<Record<CaseFact, Prisma.CaseFileWhereInput>>;
export const PREPARATION_PARTY_FACTS = {
  PRODUCTION_ORDERED: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'DOCUMENT' } } },
  PRODUCTION_TO_ANSWER: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'DOCUMENT', answeredAt: null } } },
  ORIGINAL_TO_ANSWER: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'ORIGINAL', answeredAt: null } } },
  FEE_WARNED: { preparationOrders: { some: { ...PENDING_ORDER, kind: 'FEE' } } },
} as const satisfies Partial<Record<PartyFact, Prisma.CasePartyWhereInput>>;

type OrderFactRow = { readonly kind: string; readonly partyId: string | null; readonly thirdPartyServedOn: Date | null; readonly answeredAt: Date | null; readonly envelopes: Parameters<typeof orderServiceFailed>[0] };
/** The same facts, of the orders not met the snapshot read. */
function preparationFacts(requests: number, orders: readonly OrderFactRow[]): CaseFact[] {
  const holds: Record<keyof typeof PREPARATION_FACTS, boolean> = {
    PRODUCTION_REQUESTED: requests > 0,
    PRODUCTION_AWAITED: orders.some((o) => o.kind === 'DOCUMENT'),
    THIRD_PARTY_TO_SERVE: orders.some((o) => o.kind === 'DOCUMENT' && o.partyId === null && o.thirdPartyServedOn === null),
    ORIGINAL_AWAITED: orders.some((o) => o.kind === 'ORIGINAL'),
    FEE_AWAITED: orders.some((o) => o.kind === 'FEE'),
    PREPARATION_SERVICE_FAILED: orders.some((o) => orderServiceFailed(o.envelopes)),
  };
  return (Object.keys(holds) as (keyof typeof holds)[]).filter((fact) => holds[fact]);
}
function preparationPartyFacts(partyId: string, orders: readonly OrderFactRow[]): PartyFact[] {
  const own = orders.filter((o) => o.partyId === partyId);
  const holds: Record<keyof typeof PREPARATION_PARTY_FACTS, boolean> = {
    PRODUCTION_ORDERED: own.some((o) => o.kind === 'DOCUMENT'),
    PRODUCTION_TO_ANSWER: own.some((o) => o.kind === 'DOCUMENT' && o.answeredAt === null),
    ORIGINAL_TO_ANSWER: own.some((o) => o.kind === 'ORIGINAL' && o.answeredAt === null),
    FEE_WARNED: own.some((o) => o.kind === 'FEE'),
  };
  return (Object.keys(holds) as (keyof typeof holds)[]).filter((fact) => holds[fact]);
}

function prosecutionFacts(
  briefs: number,
  presentation: { receivedAt: Date | null; requestedAt: Date | null; grantedAt: Date | null; concludedAt: Date | null } | undefined,
  plea: { judgedAt: Date | null; competent: boolean | null } | null,
): CaseFact[] {
  const holds: Record<keyof typeof PROSECUTION_FACTS, boolean> = {
    BRIEF_FILED: briefs > 0,
    PRESENTED_TO_PROSECUTION: presentation !== undefined,
    PROSECUTION_RECEIVED: Boolean(presentation?.receivedAt),
    PROSECUTION_TIME_ASKED: Boolean(presentation?.requestedAt),
    PROSECUTION_TIME_PENDING: Boolean(presentation?.requestedAt) && !presentation?.grantedAt && !presentation?.concludedAt,
    PROSECUTION_CONCLUDED: Boolean(presentation?.concludedAt),
    INCOMPETENCE_RAISED: plea !== null,
    INCOMPETENCE_PENDING: plea !== null && plea.judgedAt === null,
    COURT_INCOMPETENT: plea?.competent === false,
  };
  return (Object.keys(holds) as (keyof typeof holds)[]).filter((fact) => holds[fact]);
}

/** What the presentation in force opens to the prosecution (core, presentedTo), with the printed copies of the orders towards her. */
async function presentationScopeOf(db: Pick<Prisma.TransactionClient, 'document' | 'prosecutionPresentation'>, caseFileId: string, current: { readonly briefIds: readonly string[]; readonly documentIds: readonly string[] }): Promise<PresentationScope> {
  const given = await db.prosecutionPresentation.findMany({ where: { caseFileId }, select: { orderDocumentId: true, grantDocumentId: true } });
  const orders = given.flatMap((p) => [p.orderDocumentId, ...(p.grantDocumentId ? [p.grantDocumentId] : [])]);
  const copies = await db.document.findMany({ where: { caseFileId, withdrawnAt: null, docType: 'ORDER_COPY', attestsDocumentId: { in: orders } }, select: { id: true } });
  const kept = await db.document.findMany({ where: { id: { in: [...current.documentIds] }, withdrawnAt: null }, select: { id: true } });
  return { briefIds: [...current.briefIds], documentIds: kept.map((d) => d.id), orderDocumentIds: [...orders, ...copies.map((d) => d.id)] };
}

/**
 * The prosecution's conclusions that tell of a brief not served (core, WithheldConclusions): those filed since a plea was
 * confirmed on it, until it is served or ruled on (R4G-2); and those declared to mention it, until it is served,
 * whatever was ruled on a plea made in it (F4-22; lot 5أ, R5A-1).
 */
async function withheldConclusionsOf(
  db: Pick<Prisma.TransactionClient, 'document' | 'conclusionsMention'>,
  caseFileId: string,
  plea: { readonly judgedAt: Date | null; readonly confirmedAt: Date; readonly brief: { readonly partyId: string; readonly servedAt: Date | null } | null } | null,
): Promise<WithheldConclusions[]> {
  const withheld: WithheldConclusions[] = [];
  if (plea?.brief && plea.judgedAt === null && plea.brief.servedAt === null) {
    const documents = await db.document.findMany({ where: { caseFileId, docType: 'PROSECUTION_CONCLUSIONS', depositedAt: { gte: plea.confirmedAt } }, select: { id: true } });
    withheld.push({ documentIds: documents.map((d) => d.id), partyId: plea.brief.partyId });
  }
  const mentions = await db.conclusionsMention.findMany({
    where: { document: { is: { caseFileId } }, brief: { is: { servedAt: null } } },
    select: { documentId: true, brief: { select: { partyId: true } } },
  });
  for (const m of mentions) withheld.push({ documentIds: [m.documentId], partyId: m.brief.partyId });
  return withheld.filter((w) => w.documentIds.length > 0);
}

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

/** Each expert who deposited a report on the file, and what he filed himself with its printed copies (F4-17; lot 4و). */
async function filingExpertsOf(db: Pick<Prisma.TransactionClient, 'document' | 'investigation'>, caseFileId: string): Promise<NonNullable<CaseSnapshot['filingExperts']>> {
  const reported = await db.investigation.findMany({ where: { caseFileId, reportDepositedAt: { not: null }, expertUserId: { not: null } }, select: { expertUserId: true } });
  const users = [...new Set(reported.map((r) => r.expertUserId).filter((id): id is string => id !== null))];
  if (users.length === 0) return [];
  const rows = await db.document.findMany({
    where: { caseFileId, withdrawnAt: null, OR: [{ depositedByUserId: { in: users } }, { attests: { is: { depositedByUserId: { in: users } } } }] },
    select: { id: true, depositedByUserId: true, attests: { select: { depositedByUserId: true } } },
  });
  return users.map((userId) => ({ userId, documentIds: rows.filter((r) => (r.depositedByUserId ?? r.attests?.depositedByUserId) === userId).map((r) => r.id) }));
}

/** Who sits, as a composition names them (core, CaseSnapshot.bench). */
const BENCH = { presidentUserId: true, memberUserIds: true, clerkUserId: true } as const;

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
      nextHearing: { select: { startsAt: true, openedAt: true, heldAt: true, compositions: { orderBy: { version: 'desc' }, take: 1, select: BENCH } } },
      // Lot 5ب: the presences marked in the hearing the file is listed in, and who sat when it was reserved (art. 108).
      listings: { where: { outcome: null }, take: 1, select: { _count: { select: { attendances: true } } } },
      reservation: { select: { composition: { select: BENCH } } },
      parties: {
        orderBy: { position: 'asc' },
        include: {
          representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
          envelopes: { where: pendingSummons(now), select: { id: true }, take: 1 },
        },
      },
      // Every limit with its stored status: one recorded ELAPSED must not read as absent (review P1-S-02).
      timeLimits: { select: { investigationId: true, preparationOrderId: true, ruleCode: true, partyId: true, endsAt: true, status: true, outageIds: true, computation: true } },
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
          recusedAt: true,
          replacedAt: true,
          challengeUpheldAt: true,
          extensionRequestedAt: true,
          challenges: { select: { partyId: true, ruledAt: true } },
          exhaustions: { select: { partyId: true } },
        },
      },
      // Lot 4ز: the presentation in force to the prosecution, and the plea of incompetence.
      presentations: { where: { supersededAt: null }, take: 1 },
      incompetencePlea: { select: { judgedAt: true, competent: true, confirmedAt: true, brief: { select: { partyId: true, servedAt: true } } } },
      briefs: { take: 1, select: { id: true } },
      // The receipts that print a client's electronic address (F4-27).
      addressNotices: { where: { change: 'EMAIL', documentId: { not: null } }, select: { documentId: true } },
      // Lot 4ح: a request for a document waiting for the rapporteur, and the orders not met yet.
      productionRequests: { where: { decidedAt: null }, take: 1, select: { id: true } },
      preparationOrders: { where: PENDING_ORDER, select: { kind: true, partyId: true, thirdPartyServedOn: true, answeredAt: true, envelopes: { select: { status: true, deemedServedAt: true, supersededAt: true } } } },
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
  // Never one of a summons superseded, nor calling to a hearing the file left, which has no effect (F3-47, F4-02).
  const toAssess = await db.envelope.findFirst({ where: { caseFileId, ...CERTIFICATE_TO_ASSESS }, select: { id: true } });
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
  if (replyToCome || replies.some((t) => t.status === 'RUNNING' && t.endsAt.getTime() > now.getTime())) facts.add('REPLY_TIME_OPEN');
  else if (replies.length > 0) facts.add('REPLIES_LAPSED');
  // The defendant's side filed its conclusions with the rapporteur (art. 104; س105), a claim being none (lot 4ط), and the month counter was opened.
  const concluded = await db.brief.findFirst({
    where: { caseFileId, filedAfterReady: false, kind: { in: [...CONCLUSION_KINDS] }, partyId: { in: file.parties.filter((p) => ['DEFENDANT', 'GUARANTOR', 'RESPONDENT'].includes(p.side)).map((p) => p.id) } },
    select: { id: true },
  });
  if (concluded) facts.add('DEFENDANT_CONCLUDED');
  if (file.timeLimits.some((t) => t.ruleCode === 'RETURN_TO_HEARING')) facts.add('PREPARATION_MONTH_OPENED');
  const [presentation] = file.presentations;
  for (const fact of prosecutionFacts(file.briefs.length, presentation, file.incompetencePlea)) facts.add(fact);
  for (const fact of preparationFacts(file.productionRequests.length, file.preparationOrders)) facts.add(fact);
  // Lot 4ك: the offices an order in the judge's own words waits for.
  const writtenOrderOffices = [...new Set((await db.writtenOrder.findMany({ where: { caseFileId, executedAt: null }, select: { office: true } })).map((o) => o.office))];
  if (writtenOrderOffices.length > 0) facts.add('WRITTEN_ORDER_AWAITED');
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
  // Lot 4و: the facts read from the rows of the measures, by the very clauses the lists read (scope.ts).
  for (const [fact, where] of Object.entries(MEASURE_FACTS) as [CaseFact, (now: Date) => Prisma.CaseFileWhereInput][]) {
    if (file.investigations.length === 0) break;
    if (await db.caseFile.findFirst({ where: { AND: [{ id: caseFileId }, where(now)] }, select: { id: true } })) facts.add(fact);
  }
  const failedOn = new Set(investigation ? (await db.caseParty.findMany({ where: { AND: [{ caseFileId }, MEASURE_SERVICE_FAILED] }, select: { id: true } })).map((p) => p.id) : []);
  // Its expert, suspended while a challenge of him is pending (art. 126).
  const measure = investigation ? { ...investigation, challengePending: investigation.challenges.some((c) => c.ruledAt === null) } : undefined;
  const appointedExpert = appointedExpertOf(measure);
  // A meeting summoned, its minutes not filed (art. 127; lot 4هـ).
  if (investigation && investigation.sessions.length > 0) facts.add('EXPERT_SESSION_OPEN');
  const hearing = file.nextHearing;
  if (hearing) {
    facts.add('HEARING_SET');
    // Lot 5ب: in session from its opening to its closing, past midnight too; missed when its day passed and nobody opened it.
    if (hearing.heldAt) facts.add('HEARING_HELD');
    else if (hearing.openedAt) facts.add('HEARING_IN_SESSION');
    else if (hearing.startsAt.getTime() > now.getTime()) facts.add('HEARING_UPCOMING');
    else if (moroccoDay(hearing.startsAt) < moroccoDay(now)) facts.add('HEARING_MISSED');
  }
  if (file.listings.some((l) => l._count.attendances > 0)) facts.add('ATTENDANCE_RECORDED');
  // The minutes of the file in each of its hearings: whose turn they are, and who alone knows of those not signed (P1-A-04; lot 5ج).
  const { toWrite, ...minutes } = await minutesOfFile(db, caseFileId);
  if (toWrite) facts.add('MINUTES_TO_WRITE');
  const bench = file.status === 'IN_DELIBERATION' ? file.reservation?.composition : hearing?.compositions[0];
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
    bench: bench ?? null,
    // The expert reaches the file only once his mission is open (lots 4د and 4هـ; arts. 119 and 625), and then what it opens.
    expertUserId: missionExpertOf(measure),
    appointedExpertUserId: appointedExpert,
    mission: investigation && missionExpertOf(measure) !== null ? await missionScopeOf(db, caseFileId, investigation) : null,
    filingExperts: file.investigations.length > 0 ? await filingExpertsOf(db, caseFileId) : [],
    withheldConclusions: await withheldConclusionsOf(db, caseFileId, file.incompetencePlea),
    contactReceiptDocumentIds: file.addressNotices.flatMap((n) => (n.documentId ? [n.documentId] : [])),
    presentation: presentation ? await presentationScopeOf(db, caseFileId, presentation) : null,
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
      // Lot 4و, of the latest measure alone, never stored.
      for (const fact of ['EXPERT_CHALLENGED', 'MEASURE_SERVICE_FAILED', 'MEASURE_EXHAUSTED'] as const) partyFacts.delete(fact);
      if (investigation?.challenges.some((c) => c.partyId === p.id)) partyFacts.add('EXPERT_CHALLENGED');
      if (failedOn.has(p.id)) partyFacts.add('MEASURE_SERVICE_FAILED');
      if (investigation?.exhaustions.some((e) => e.partyId === p.id)) partyFacts.add('MEASURE_EXHAUSTED');
      // Lot 4ح, of the orders not met yet, never stored.
      for (const fact of Object.keys(PREPARATION_PARTY_FACTS) as PartyFact[]) partyFacts.delete(fact);
      for (const fact of preparationPartyFacts(p.id, file.preparationOrders)) partyFacts.add(fact);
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
      // The limits of a measure's expert are read of the latest one alone (lot 4و).
      .filter((t) => !(MEASURE_DEADLINES as readonly string[]).includes(t.ruleCode) || t.investigationId === (investigation?.id ?? null))
      .map((t) => ({ code: t.ruleCode as DeadlineCode, partyId: t.partyId, endsAt: t.endsAt, status: t.status, preparationOrderId: t.preparationOrderId })),
    nextSignerUserIds,
    nextSignerDocumentIds,
    ...minutes,
    garnisheeOrganizationIds: file.enforcement.map((e) => e.organizationId).filter((o): o is string => o !== null),
    summonsCodeHolderUserIds: options.summonsCodeHolder ? [options.summonsCodeHolder.userId] : [],
    cassationAccreditedUserIds: [],
    // The written procedure is the rule before first-degree courts (art. 95); the oral
    // procedure of art. 96 and its articles come with the case types that follow it (IR-53).
    procedure: 'WRITTEN',
    writtenOrderOffices,
    // The judges the president delegated to assign, while in force at the platform's time (decision 87).
    presidentDeputyUserIds: await deputiesOf(file.courtId, now, db),
  };
}
