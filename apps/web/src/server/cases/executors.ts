import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ACTIONS,
  AUTOMATIC_TRANSITIONS,
  BAILIFF_DECLINE_REASONS,
  authorize,
  briefVisible,
  canonicalJson,
  CONCLUSION_MENTIONS_MAX,
  formatMoroccoDate,
  formatMoroccoTime,
  moroccoDay,
  NOTE_REASONS,
  noteToJudgeBasis,
  SECURITY_POLICY,
  stripInvisible,
  withheldFrom,
  type CaseSnapshot,
  type LegalBasis,
  type NotifyTarget,
  type RoleCode,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import type { ErrorCode } from '../http/responses';
import { createNotification } from '../notifications/service';
import { asJson } from '../json';
import { checkSigningSecret } from '../signature/service';
import { assignRapporteur, type AssignmentKind, type AssignmentRefusal } from '../assignment/assign';
import { confirmExtension } from '../outages/confirm';
import {
  AssessBody,
  assessCertificate,
  fileCertificate,
  prepareAssessment,
  prepareBailiffFiling,
  preparePaperFiling,
  type Assessment,
  type CertificateOutcome,
  type ScanFiling,
} from './paper-certificate';
import { inspectUpload, uploadTitle } from '../uploads/inspect';
import { filingName, type ClaimPaymentInput } from '../briefs/claims';
import { EndRepresentationBody, endRepresentation, FileBriefBody, fileBrief, FilePaperBriefBody } from '../briefs/file';
import { DeclareReadyBody, declareReady, grantReplyDeadline, ReplyDeadlineBody, ServeBriefBody, serveBrief } from '../briefs/serve';
import {
  AuthorizeOtherBody,
  authorizeOtherParty,
  DepositBody,
  depositSum,
  endInvestigation,
  HeldQuery,
  InvestigationOrderBody,
  orderInvestigation,
  recordHeld,
  SignedBody,
  WithdrawBody,
  type HeldFiling,
  type InvestigationOrderValue,
} from '../investigations/order';
import {
  AcceptBody,
  acceptMission,
  authorizeShortNotice,
  declineMission,
  depositReport,
  FeeRaiseBody,
  fileMinutes,
  MinutesQuery,
  MissionBody,
  ReasonBody,
  ReportBody,
  requestFeeRaise,
  SummonPartiesBody,
  summonParties,
  transmitMission,
  type FeeRaiseValue,
  type Outcome as ExpertOutcome,
  type MinutesFiling,
  type MissionValue,
  type SummonPartiesValue,
  supplementReport,
} from '../expert/acts';
import {
  ChallengeBody,
  establishMeasureExhausted,
  ExhaustedBody,
  extendDeadline,
  ExtensionBody,
  fileChallenge,
  recuse,
  RecuseBody,
  refuseExtension,
  replaceExpert,
  ReplaceBody,
  requestExtension,
  returnReport,
  ReturnBody,
  ruleChallenge,
  RulingBody,
  serveAgain,
  ServeAgainBody,
  type ChallengeValue,
  type ExtensionValue,
  type RecuseValue,
  type ReplaceValue,
  type ReturnValue,
  type RulingValue,
} from '../expert/challenge';
import {
  authorizePayment,
  decideFeeRaise,
  FeeOrderBody,
  FeeRaiseDecisionBody,
  FeeStatementBody,
  fileFeeStatement,
  fixFees,
  FixFeesBody,
  objectFees,
  ObjectFeesBody,
  ObjectOwnFeesBody,
  payFees,
  recordDeposit,
  RecordDepositBody,
  ruleFeeObjection,
  RuleObjectionBody,
  type FeeObjection,
  type FeeRaiseDecision,
  type FeeStatement,
  type FixFees,
  type RecordDeposit,
  type RuleObjection,
} from '../expert/fees';
import {
  actExecutors,
  DeclaredEffectError,
  envelopeActExecutors,
  type ActContext,
  type ActExecutor,
  type ActResult,
  type OrderMet,
  type EnvelopeActExecutor,
  type ExecutorInput,
  type Invalid,
  type TransitionExecutor,
} from './effects';
import { institutionStaff } from './deposit';
import { designateBailiff, releaseOnDecline } from '../envelopes/designation';
import { establishExhausted, lookUpAddress, partyMeets, PartyBody, SignedPartyBody, writeMinutes } from './service-failure';
import {
  concludePresentation,
  confirmPlea,
  ConfirmPleaBody,
  grantTime,
  GrantTimeBody,
  PleaJudgmentBody,
  PresentBody,
  presentFile,
  raisePlea,
  RaisePleaBody,
  ReceiveBody,
  receiveFile,
  recordPleaJudgment,
  requestTime,
  RequestTimeBody,
  type ConfirmPleaValue,
  type PleaJudgmentValue,
  type RaisePleaValue,
} from '../prosecution/acts';
import {
  AnswerOriginalBody,
  answerOriginal,
  FilePaperQuery,
  fileProduced,
  FileQuery,
  ImpedimentBody,
  OrderDocumentBody,
  OrderFeeBody,
  orderFee,
  OrderOriginalBody,
  orderOriginals,
  orderProduction,
  payFee,
  PayFeeBody,
  ReceiveOriginalBody,
  receiveOriginal,
  recordFee,
  RecordFeeBody,
  recordThirdService,
  refuseProduction,
  RefuseRequestBody,
  RequestBody,
  requestProduction,
  serveOrderAgain,
  ServeOrderAgainBody,
  stateImpediment,
  ThirdServiceBody,
  type AnswerOriginalValue,
  type ImpedimentValue,
  type OrderDocumentValue,
  type OrderFeeValue,
  type OrderOriginalValue,
  type PayFeeValue,
  type ProducedFiling,
  type ReceiveOriginalValue,
  type RecordFeeValue,
  type RefuseRequestValue,
  type RequestValue,
  type ServeOrderAgainValue,
  type ThirdServiceValue,
} from '../orders/acts';
import { giveWrittenOrder, recordExecution, RecordExecutionBody, WrittenOrderBody, type RecordExecutionValue, type WrittenOrderValue } from '../orders/written';
import { envelopeSnapshot } from '../envelopes/snapshot';
import { CHANGE_ACT, changeAddress, ChangeBody, ELECT_ACT, electAddress, ElectBody, type ChangeValue, type ElectValue } from './address-notice';
import {
  ADJOURN_ACT,
  AdjournBody,
  adjournCase,
  ATTENDANCE_ACT,
  AttendanceBody,
  markAttendance,
  REOPEN_ACT,
  ReopenBody,
  reopenCase,
  RESERVE_ACT,
  ReserveBody,
  reserveCase,
  RETURN_ACT,
  ReturnBody as HearingReturnBody,
  returnCase,
  type HearingActInput,
  type HearingOutcomeOf,
} from '../hearings/decisions';
import { CORRECT_ACT, correctMinutes, CorrectMinutesBody, RECORD_ACT, recordMinutes, RecordMinutesBody, RETURN_ACT as MINUTES_RETURN_ACT, returnMinutes, ReturnMinutesBody, SIGN_ACT, signMinutes, SignMinutesBody } from '../hearings/minutes';
import { HearingBody, setHearing, type HearingInput, type HearingRefusal } from './hearing';
import { recordHearingRolls } from './hearing-roll';
import { RESOLVED_NOTIFY_TARGETS, unresolvedNotifyTargets } from './notify-targets';
import { caseSnapshot } from './snapshot';
import { CureBody, orderCureDefects, type CureInput, type CureRefusal } from './cure-defects';
import { DISPATCH_ACT, DispatchBody, dispatchEnvelopes, noticeOfStaleSummons, staleSummonsesOf, tellRapporteurOfStaleSummons, type DispatchRefusal } from './dispatch';
import { REFERRAL_ACT, ReferralBody, referToProsecution, type ReferralInput, type ReferralRefusal } from './referral';
import {
  ChannelBody,
  issueSummons,
  orderServiceChannel,
  ReissueBody,
  SummonsBody,
  type ChannelInput,
  type ChannelRefusal,
  type ReissueInput,
  type SummonsRefusal,
} from './summons';

// The executors of the procedural acts, from Phase 2 on (decision 46). The
// route authorizes the act on a snapshot read before the transaction; the
// executor locks the file, rebuilds the snapshot inside the transaction and
// asks the core again, so two requests racing on the same file cannot both act
// (Phase 1 memo, row 17). What an act notifies and files is declared in the
// core's table (P1-A-05) and carried out here; its next status, the facts it
// sets and the limits it closes and opens are applied after it by the applier
// (effects.ts, independent review IR-10, decision 73), through which every
// executor is registered. Every event an act writes carries its legal basis
// from the core's table (IR-12, decision 74).

type Tx = Prisma.TransactionClient;

export type ExecutionResult =
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly status: number; readonly code: ErrorCode; readonly fields?: Record<string, string> };

/** The legal basis of the act an executor carries out, on the day of the act. */
const basisOfAct = (code: string, context: ActContext<unknown>) => basisOf(code, context.now, { kind: 'case', snapshot: context.snapshot });

const invalid = (reason: string, status = 422, code: ErrorCode = 'INVALID_INPUT'): Invalid => ({ ok: false, status, code, reason });

// ---------------------------------------------------------------------------
// Who an act informs (NotifyTarget of the core's table).

async function courtPresidentOf(tx: Tx, courtId: string): Promise<string | null> {
  const holder = await tx.roleAssignment.findFirst({
    where: { role: 'COURT_PRESIDENT', courtId, revokedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { userId: true },
  });
  return holder?.userId ?? null;
}

/** What an act knows of its recipients beyond the snapshot: the rapporteur a change replaced. */
interface InformFacts {
  /** the snapshot after the act, when the act changed who is concerned (the rapporteur assigned) */
  readonly snapshot?: CaseSnapshot;
  readonly formerRapporteurUserId?: string | null;
  /** who designated the envelope's bailiff (lot 6أ): the plaintiff's lawyer or the plaintiff, or who filed */
  readonly designatorUserIds?: readonly string[];
  /** the expert whose report the act concerns (lot 4و) */
  readonly filingExpertUserId?: string | null;
  /** the office an order in the judge's own words names (lot 4ك) */
  readonly office?: RoleCode;
}

/** The staff told of what the administrations among the parties are told: one rule for every notice (deposit.ts, institutionStaff; F4-29). */
async function staffOf(tx: Tx, snapshot: CaseSnapshot, parties: CaseSnapshot['parties']): Promise<string[]> {
  const out: string[] = [];
  for (const organizationId of new Set(parties.flatMap((p) => (p.organizationId ? [p.organizationId] : [])))) out.push(...(await institutionStaff(tx, organizationId, snapshot.caseFileId)));
  return out;
}

// Every target is resolved by its own resolver; one without a resolver is refused, never sent to the
// lawyers by default (notify-targets.ts; the executors are checked when this module loads, below).
type Resolver = (tx: Tx, snapshot: CaseSnapshot, facts: InformFacts) => Promise<string[]>;
const RESOLVERS: Readonly<Partial<Record<NotifyTarget, Resolver>>> = {
  RAPPORTEUR: (_tx, snapshot) => Promise.resolve(snapshot.rapporteurUserId ? [snapshot.rapporteurUserId] : []),
  RAPPORTEUR_OR_PRESIDENT: async (tx, snapshot) => {
    const userId = snapshot.rapporteurUserId ?? (await courtPresidentOf(tx, snapshot.courtId));
    return userId ? [userId] : [];
  },
  // The lawyers of the parties; for an administration that acts without one, its staff within their scope (art. 626; F4-29).
  COUNSEL: async (tx, snapshot) => [...new Set([...snapshot.parties.flatMap((p) => p.counselUserIds), ...(await staffOf(tx, snapshot, snapshot.parties.filter((p) => p.counselUserIds.length === 0)))])],
  // Whoever acts for a party: its lawyers, and its own account, which may act without one (arts. 126 and 197; review R4F-7).
  // The account of an administration is its staff's, within their scope (F4-29).
  PARTIES: async (tx, snapshot) => [...new Set([...snapshot.parties.flatMap((p) => [...p.counselUserIds, ...(p.litigantUserId ? [p.litigantUserId] : [])]), ...(await staffOf(tx, snapshot, snapshot.parties))])],
  // The registry office of the file's court: its clerks whose role stands and whose account is active (IR-42).
  REGISTRY: async (tx, snapshot) => {
    const clerks = await tx.roleAssignment.findMany({
      where: { role: 'CLERK_REGISTRATION', courtId: snapshot.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(clerks.map((c) => c.userId))];
  },
  // The rapporteur a change replaced, which the act states (the snapshot after it names the new one).
  FORMER_RAPPORTEUR: (_tx, _snapshot, facts) => Promise.resolve(facts.formerRapporteurUserId ? [facts.formerRapporteurUserId] : []),
  // The prosecution of the file's court (art. 90, lot 4هـ; memo rows 28 and 43): its prosecutors whose role
  // stands and whose account is active; never the prosecution of another court.
  // The accounts an envelope was deposited in (art. 629; lot 5د): the deposit tells them itself, by a legal
  // notification (deposit.ts); nobody else is informed under this target.
  SERVED_ACCOUNTS: () => Promise.resolve([]),
  // Who designated the envelope's bailiff (art. 87; lot 6أ), which the act states; while his account is enabled and he
  // still is the plaintiff's lawyer or the plaintiff (review of lot 6أ, 6A-R-4). Otherwise the plaintiff's lawyers now.
  DESIGNATOR: async (tx, snapshot, facts) => {
    const plaintiffs = snapshot.parties.filter((p) => p.side === 'PLAINTIFF');
    const plaintiffSide = new Set(plaintiffs.flatMap((p) => [...p.counselUserIds, ...(p.litigantUserId ? [p.litigantUserId] : [])]));
    const named = (facts.designatorUserIds ?? []).filter((id) => plaintiffSide.has(id));
    const ids = [...new Set(named.length > 0 ? named : (facts.designatorUserIds ?? []).length > 0 ? plaintiffs.flatMap((p) => p.counselUserIds) : [])];
    if (ids.length === 0) return [];
    return (await tx.user.findMany({ where: { id: { in: ids }, disabledAt: null }, select: { id: true } })).map((u) => u.id);
  },
  // The bailiff designated or given an envelope (lot 6أ): told by the designation and «تنفيذ» themselves, pointing at
  // his box, never at the file he may not open (envelopes/designation.ts); nobody else is informed under this target.
  DESIGNATED_BAILIFF: () => Promise.resolve([]),
  // The notification office of the file's court: its clerks whose role stands and whose account is active (6A-R-3).
  NOTIFICATION_OFFICE: async (tx, snapshot) => {
    const clerks = await tx.roleAssignment.findMany({
      where: { role: 'CLERK_NOTIFICATION', courtId: snapshot.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(clerks.map((c) => c.userId))];
  },
  // The expert the file's latest measure names, whether it runs or just ended, unless he declined it (lot 4هـ; ت-108): told
  // in his own space, never at the file he may not open (inform, below).
  APPOINTED_EXPERT: async (tx, snapshot) => {
    const measure = await tx.investigation.findFirst({ where: { caseFileId: snapshot.caseFileId, latest: true, declinedAt: null, expertUserId: { not: null } }, select: { expertUserId: true } });
    return measure?.expertUserId ? [measure.expertUserId] : [];
  },
  // The expert whose report the act concerns, which the act states: his fees outlive the measure (lot 4و); told in his space.
  FILING_EXPERT: (_tx, _snapshot, facts) => Promise.resolve(facts.filingExpertUserId ? [facts.filingExpertUserId] : []),
  // The cashiers of the file's court, whose role stands and whose account is active (art. 120; lot 4و).
  CASHIER: async (tx, snapshot) => {
    const cashiers = await tx.roleAssignment.findMany({
      where: { role: 'CLERK_CASHIER', courtId: snapshot.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(cashiers.map((c) => c.userId))];
  },
  // The president of the file's court, before whom the fees are objected to (art. 197; lot 4و).
  COURT_PRESIDENT: async (tx, snapshot) => {
    const userId = await courtPresidentOf(tx, snapshot.courtId);
    return userId ? [userId] : [];
  },
  // The president of the file's panel, who presides over its hearing, in his role of that panel of the court (lot 4ز).
  PANEL_PRESIDENT: async (tx, snapshot) => {
    if (!snapshot.panelId) return [];
    const presidents = await tx.roleAssignment.findMany({
      where: { role: 'PANEL_PRESIDENT', courtId: snapshot.courtId, panelId: snapshot.panelId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(presidents.map((p) => p.userId))];
  },
  // The clerks of the office the order names, in the file's court, whose role stands and whose account is active (lot 4ك).
  EXECUTING_OFFICE: async (tx, snapshot, facts) => {
    if (!facts.office) return [];
    const clerks = await tx.roleAssignment.findMany({
      where: { role: facts.office, courtId: snapshot.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(clerks.map((c) => c.userId))];
  },
  PROSECUTION_OF_COURT: async (tx, snapshot) => {
    const prosecutors = await tx.roleAssignment.findMany({
      where: { role: 'PUBLIC_PROSECUTOR', courtId: snapshot.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { userId: true },
    });
    return [...new Set(prosecutors.map((p) => p.userId))];
  },
};
// The resolvers and the list the load check reads are one and the same set: refuse to load otherwise.
if (Object.keys(RESOLVERS).sort().join() !== [...RESOLVED_NOTIFY_TARGETS].sort().join()) {
  throw new Error('executors: the notify resolvers differ from RESOLVED_NOTIFY_TARGETS');
}

async function recipientsOf(tx: Tx, snapshot: CaseSnapshot, targets: readonly NotifyTarget[], facts: InformFacts): Promise<Map<NotifyTarget, string[]>> {
  const out = new Map<NotifyTarget, string[]>();
  for (const target of targets) {
    const resolve = RESOLVERS[target];
    if (!resolve) throw new Error(`recipientsOf: the target ${target} is not resolved yet`);
    out.set(target, await resolve(tx, snapshot, facts));
  }
  return out;
}

async function inform(
  tx: Tx,
  context: ActContext<unknown>,
  code: string,
  templateKey: string,
  params: Record<string, string | number> = {},
  facts: InformFacts = {},
  /** what the expert is told, in his own words (lot 4هـ); the act's text when not given */
  expertTemplateKey: string = templateKey,
): Promise<void> {
  const targets = ACTIONS[code]?.procedure?.notifies ?? [];
  const recipients = await recipientsOf(tx, facts.snapshot ?? context.snapshot, targets, facts);
  const users = new Set([...recipients.values()].flat());
  users.delete(context.subject.userId);
  if (users.size === 0) return;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: context.caseFileId }, select: { number: true, code: true, year: true } });
  // The expert is sent to his mission: the file is not his to open (art. 625).
  const experts = new Set([...(recipients.get('APPOINTED_EXPERT') ?? []), ...(recipients.get('FILING_EXPERT') ?? [])]);
  for (const userId of users) {
    await createNotification(tx, {
      userId,
      kind: 'INFORMATION',
      templateKey: experts.has(userId) ? expertTemplateKey : templateKey,
      params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, ...params },
      targetPath: experts.has(userId) ? '/expert' : `/cases/${context.caseFileId}`,
      caseFileId: context.caseFileId,
    });
  }
}

/** The parties whose counsel each may read a document of the prosecution, as the core keeps it from the others (withheldFrom). */
const partiesReading = (snapshot: CaseSnapshot, documentId: string) => {
  const kept = withheldFrom(snapshot, documentId);
  const readers = (p: CaseSnapshot['parties'][number]) => p.counselUserIds.filter((u) => kept.every((id) => snapshot.parties.find((x) => x.partyId === id)?.counselUserIds.includes(u)));
  // The staff of an administration without counsel reads it when it stands for every party whose brief it tells of (F4-29).
  return snapshot.parties.map((p) => ({ ...p, counselUserIds: readers(p), organizationId: p.counselUserIds.length === 0 && kept.every((id) => id === p.partyId) ? p.organizationId : null }));
};

/**
 * The prosecution's conclusions kept from an opponent (R4G-2; F4-22) open to him with the service of the brief or the judgment on
 * the plea: his counsel, not told when they were filed, is told once they are his to read (F4-23).
 */
async function tellOfOpenedConclusions(context: ActContext<unknown>): Promise<void> {
  const { tx, caseFileId, snapshot, subject, now } = context;
  const documentIds = [...new Set((snapshot.withheldConclusions ?? []).flatMap((w) => w.documentIds))];
  if (documentIds.length === 0) return;
  const after = await caseSnapshot(caseFileId, now, { db: tx });
  if (!after) return;
  const users = new Set<string>();
  for (const id of documentIds) {
    const knew = new Set([...(await recipientsOf(tx, { ...snapshot, parties: partiesReading(snapshot, id) }, ['COUNSEL'], {})).values()].flat());
    const reading = await recipientsOf(tx, { ...after, parties: partiesReading(after, id) }, ['COUNSEL'], {});
    for (const userId of [...reading.values()].flat()) if (!knew.has(userId) && userId !== subject.userId) users.add(userId);
  }
  if (users.size === 0) return;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  for (const userId of users) {
    await createNotification(tx, {
      userId,
      kind: 'INFORMATION',
      templateKey: 'notifications.case.document-filed',
      params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}`, docTypeKey: 'case.docType.PROSECUTION_CONCLUSIONS' },
      targetPath: `/cases/${caseFileId}`,
      caseFileId,
    });
  }
}

// ---------------------------------------------------------------------------
// Station 2: the registry office (two buttons, none to reject, none to change the code: decision 120).

const stamp: ActExecutor<null> = {
  input: 'json',
  prepare(input) {
    return Promise.resolve(z.strictObject({}).safeParse(input.body ?? {}).success ? { ok: true, value: null } : invalid('BODY'));
  },
  // The stamp's fact (REGISTRATION_STAMPED, its moment) is the applier's: the table declares it.
  async run(context) {
    const { tx, caseFileId, actor, now } = context;
    await appendEvent(tx, { action: 'case.registration.stamped', details: { caseFileId }, caseFileId, actor, legalBasis: basisOfAct('case.registration.stamp', context) });
    return { data: { stampedAt: now.toISOString() } };
  },
};

const NoteBody = z.strictObject({ reason: z.enum(NOTE_REASONS), text: z.string().trim().min(1).max(2000) });

const noteToJudge: ActExecutor<z.infer<typeof NoteBody>> = {
  input: 'json',
  prepare(input) {
    const parsed = NoteBody.safeParse(input.body);
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, subject, actor, now, value, snapshot } = context;
    // The rapporteur once assigned; the court president, who assigns him, before (art. 628).
    const addressee = snapshot.rapporteurUserId ?? (await courtPresidentOf(tx, snapshot.courtId));
    const noteId = randomUUID();
    await tx.caseNote.create({
      data: { id: noteId, caseFileId, authorUserId: subject.userId, authorRole: subject.role, reason: value.reason, text: value.text, addressedToUserId: addressee, createdAt: now },
    });
    // The event records that a note exists and why, never its text (memo row 25); its basis is
    // the reason's: art. 619 for a fee shortfall only (review of the IR-12 fix, decision 74).
    await appendEvent(tx, {
      action: 'case.note.added',
      details: { caseFileId, noteId, reason: value.reason },
      caseFileId,
      actor,
      legalBasis: noteToJudgeBasis(value.reason, moroccoDay(now)),
    });
    await inform(tx, context, 'case.registration.note-to-judge', 'notifications.case.note-to-judge');
    return { data: { noteId } };
  },
};

// ---------------------------------------------------------------------------
// Written conclusions of the prosecution, opinion of the commissioner: a PDF.

interface StoredUpload {
  readonly documentId: string;
  readonly storageKey: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly title: string | null;
  /** the briefs not served the prosecution's conclusions mention, as she declares (F4-22; lot 5أ); none for another document */
  readonly mentions: readonly string[];
}

const UploadQuery = z.strictObject({
  name: z.string().min(1).max(255),
  // A title keeps no invisible or direction mark (review P2-S-11).
  title: z.string().transform(stripInvisible).pipe(z.string().trim().max(SECURITY_POLICY.uploads.titleMaxChars)).optional(),
});
/** With her conclusions, the briefs not served they mention, by their identifiers joined by commas (س69; F4-22). */
const ConclusionsQuery = UploadQuery.extend({
  mentions: z
    .string()
    .transform((ids) => ids.split(','))
    .pipe(z.array(z.uuid()).min(1).max(CONCLUSION_MENTIONS_MAX).refine((ids) => new Set(ids).size === ids.length))
    .optional(),
});

/**
 * What the prosecution declares of her conclusions (س69, provisional; F4-22): each brief of this file, not served, and one she
 * may read. The document is then kept from whoever may not read it, until it is served (core, withheldFrom).
 */
async function declareMentions(context: ActContext<unknown>, documentId: string, briefIds: readonly string[], legalBasis: LegalBasis): Promise<void> {
  const { tx, caseFileId, snapshot, subject, actor } = context;
  const briefs = await tx.brief.findMany({ where: { id: { in: [...briefIds] }, caseFileId, servedAt: null }, select: { id: true, partyId: true, servedAt: true } });
  if (briefs.length !== briefIds.length || !briefs.every((b) => briefVisible(subject, snapshot, b))) throw new InputRefused('MENTION');
  await tx.conclusionsMention.createMany({ data: briefs.map((b) => ({ documentId, briefId: b.id })) });
  await appendEvent(tx, { action: 'case.prosecution.conclusions-withheld', details: { caseFileId, documentId, briefs: briefs.length }, caseFileId, actor, legalBasis });
}

function filedDocument(code: string): ActExecutor<StoredUpload> {
  return {
    input: 'upload',
    async prepare(input, caseFileId) {
      const query = (code === 'case.prosecution.conclusions' ? ConclusionsQuery : UploadQuery.extend({ mentions: z.undefined().optional() })).safeParse(input.query);
      if (!query.success) return invalid('QUERY');
      // A cap on what one act files on one file, before any byte is stored (review P2-A-10).
      const docType = ACTIONS[code]?.procedure?.files;
      const filed = docType ? await getDb().document.count({ where: { caseFileId, docType, generated: false } }) : 0;
      if (filed >= SECURITY_POLICY.uploads.caseMaxFiledPerAct) return invalid('CASE_DOCUMENT_LIMIT', 409, 'CASE_DOCUMENT_LIMIT');
      const bytes = input.bytes ?? new Uint8Array();
      if (bytes.byteLength === 0) return invalid('EMPTY', 415, 'FILE_TYPE_MISMATCH');
      const inspected = inspectUpload(bytes, { declaredName: query.data.name, accept: ['pdf'] });
      if (!inspected.ok) {
        const status = inspected.reason === 'UNSAFE' ? 422 : 415;
        const errorCode = inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : inspected.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED';
        return invalid(inspected.reason, status, errorCode);
      }
      const documentId = randomUUID();
      const storageKey = `cases/${caseFileId}/${documentId}`;
      // The bytes first: a row never points at a missing object (documents/service.ts).
      await documentStore().put(storageKey, bytes, 'application/pdf');
      const title = query.data.title && query.data.title !== '' ? query.data.title : uploadTitle(query.data.name);
      return { ok: true, value: { documentId, storageKey, sha256: sha256Hex(bytes), byteSize: bytes.byteLength, title, mentions: query.data.mentions ?? [] } };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const docType = ACTIONS[code]?.procedure?.files;
      if (!docType) throw new Error(`executor: ${code} files no document`);
      const legalBasis = basisOfAct(code, context);
      await createCaseDocument(
        tx,
        {
          id: value.documentId,
          caseFileId,
          storageKey: value.storageKey,
          sha256: value.sha256,
          byteSize: value.byteSize,
          mediaType: 'application/pdf',
          docType,
          title: value.title,
          declaredNature: 'ORIGINAL',
          channel: 'ELECTRONIC',
          depositedByUserId: subject.userId,
          depositedByPartyId: null,
          depositedAt: now,
          generated: false,
          simulated: false,
          visibility: 'CASE',
        },
        { actor, legalBasis },
      );
      await appendEvent(tx, { action: 'case.document.filed', details: { caseFileId, documentId: value.documentId, action: code }, caseFileId, actor, legalBasis });
      if (value.mentions.length > 0) await declareMentions(context, value.documentId, value.mentions, legalBasis);
      // The prosecution's conclusions answer the presentation in force, late or not (art. 20; lot 4ز).
      if (code === 'case.prosecution.conclusions') await concludePresentation(tx, { caseFileId, actor, now, legalBasis, documentId: value.documentId });
      // Of the counsel, those who may read them now (R4G-2, F4-22): the snapshot rebuilt once they are filed.
      const filed = (await caseSnapshot(caseFileId, now, { db: tx })) ?? snapshot;
      const told = { ...snapshot, parties: partiesReading(filed, value.documentId) };
      await inform(tx, context, code, 'notifications.case.document-filed', { docTypeKey: `case.docType.${docType}` }, { snapshot: told });
      return { data: { documentId: value.documentId } };
    },
  };
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Station 3: the assignment of the rapporteur (decisions 87 and 113). Each act is signed with the
// actor's secret, checked here before the transaction; what it writes is server/assignment/assign.ts's.

const signingSecret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
/** A reason: no invisible or direction mark, not blank, within the log's bound (RapporteurAssignment_reason_check). */
const assignmentReason = z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(2000));
const ConfirmBody = z.strictObject({ proposedUserId: z.uuid(), secret: signingSecret });
const NamedJudgeBody = z.strictObject({ judgeUserId: z.uuid(), reason: assignmentReason, secret: signingSecret });

/** The signing secret of the actor (art. 76, decision 113): refused before anything is written. */
async function signingRefusal(userId: string, secret: string | undefined): Promise<Invalid | null> {
  if (!secret) return invalid('SIGNING_SECRET_MISSING', 422, 'SIGNING_SECRET_INVALID');
  const checked = await checkSigningSecret(userId, secret);
  if (checked === 'LOCKED') return invalid('SIGNING_LOCKED', 423, 'SIGNING_LOCKED');
  if (checked === 'NO_SECRET') return invalid('NO_SIGNING_SECRET', 409, 'NO_SIGNING_SECRET');
  if (checked === 'INVALID_SECRET') return invalid('SIGNING_SECRET_INVALID', 422, 'SIGNING_SECRET_INVALID');
  return null;
}

const ASSIGNMENT_REFUSALS: Readonly<Record<AssignmentRefusal, { status: number; code: ErrorCode }>> = {
  NO_PROPOSAL: { status: 409, code: 'NO_PROPOSAL' },
  NOT_THE_PROPOSAL: { status: 422, code: 'NOT_THE_PROPOSAL' },
  JUDGE_NOT_ELIGIBLE: { status: 422, code: 'JUDGE_NOT_ELIGIBLE' },
};

const ASSIGNMENT_ACTS: Readonly<Record<AssignmentKind, string>> = {
  CONFIRM: 'case.rapporteur.confirm',
  OTHER: 'case.rapporteur.assign-other',
  CHANGE: 'case.rapporteur.change',
};

function assignment(kind: AssignmentKind): ActExecutor<{ judgeUserId: string; reason: string | null }> {
  const code = ASSIGNMENT_ACTS[kind];
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = kind === 'CONFIRM' ? ConfirmBody.safeParse(input.body) : NamedJudgeBody.safeParse(input.body);
      if (!parsed.success) return invalid('BODY');
      const refused = await signingRefusal(subject.userId, parsed.data.secret);
      if (refused) return refused;
      return 'proposedUserId' in parsed.data
        ? { ok: true, value: { judgeUserId: parsed.data.proposedUserId, reason: null } }
        : { ok: true, value: { judgeUserId: parsed.data.judgeUserId, reason: parsed.data.reason } };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const outcome = await assignRapporteur(tx, {
        caseFileId,
        snapshot,
        subject,
        actor,
        now,
        kind,
        judgeUserId: value.judgeUserId,
        reason: value.reason,
        legalBasis: basisOfAct(code, context),
      });
      if (!outcome.ok) {
        const answer = ASSIGNMENT_REFUSALS[outcome.refusal];
        throw new InputRefused(outcome.refusal, answer.status, answer.code);
      }
      // Who is told: the judge now assigned and the registry office; on a change, the judge it replaced.
      const after = await caseSnapshot(caseFileId, now, { db: tx });
      await inform(tx, context, code, kind === 'CHANGE' ? 'notifications.case.rapporteur-changed' : 'notifications.case.rapporteur-assigned', {}, {
        ...(after ? { snapshot: after } : {}),
        formerRapporteurUserId: outcome.previousUserId,
      });
      return { data: { assignmentId: outcome.assignmentId, rapporteurUserId: outcome.assignedUserId, documentId: outcome.documentId } };
    },
  };
}

// ---------------------------------------------------------------------------
// Station 4: «إنذار بتصحيح المسطرة» (arts. 11 and 77, lot 4d; decision 124). Signed with the rapporteur's secret, checked
// here before the transaction; what it writes is cure-defects.ts's. It opens no limit (memo row 41).

const CURE_REFUSALS: Readonly<Record<CureRefusal, { status: number; code: ErrorCode }>> = {
  NO_ADDRESSEE: { status: 422, code: 'INVALID_INPUT' },
  NOT_A_PARTY: { status: 422, code: 'INVALID_INPUT' },
};

const cureDefects: ActExecutor<CureInput> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = CureBody.safeParse(input.body);
    if (!parsed.success) return invalid('BODY');
    const refused = await signingRefusal(subject.userId, parsed.data.secret);
    if (refused) return refused;
    const { secret: _secret, ...value } = parsed.data;
    return { ok: true, value };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    // Its basis is the articles of the grounds the judge chose (cureWarningBasis, decision 124).
    const outcome = await orderCureDefects(tx, { caseFileId, snapshot, subject, actor, now, value });
    if (!outcome.ok) {
      const answer = CURE_REFUSALS[outcome.refusal];
      throw new InputRefused(outcome.refusal, answer.status, answer.code);
    }
    return { data: { documentId: outcome.documentId, envelopeIds: outcome.envelopeIds }, legalBasis: outcome.legalBasis };
  },
};

// ---------------------------------------------------------------------------
// Station 4: «تعيين الجلسة» (arts. 81, 88 and 89; lot 4هـ). No signature (the core's table); what it
// writes is hearing.ts's. The roll it changes is recorded by the automatic transition below.

const HEARING_REFUSALS: Readonly<Record<HearingRefusal, { status: number; code: ErrorCode }>> = {
  HEARING_NOT_AVAILABLE: { status: 422, code: 'HEARING_NOT_AVAILABLE' },
  SAME_HEARING: { status: 409, code: 'SAME_HEARING' },
  // No time-limit table with the rules of the time to appear in force today (review of lot 4هـ, C-4).
  NO_TIME_LIMIT_RULE_IN_FORCE: { status: 409, code: 'NO_TIME_LIMIT_RULE_IN_FORCE' },
};

const hearingSet: ActExecutor<HearingInput> = {
  input: 'json',
  prepare(input) {
    const parsed = HearingBody.safeParse(input.body);
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const outcome = await setHearing(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.hearing.set', context) });
    if (!outcome.ok) {
      const answer = HEARING_REFUSALS[outcome.refusal];
      throw new InputRefused(outcome.refusal, answer.status, answer.code);
    }
    // The parties called to the hearing the file leaves are to be summoned again: he is told, once per hearing (F4-02).
    const staleSummonses = await staleSummonsesOf(tx, caseFileId);
    if (staleSummonses > 0) await noticeOfStaleSummons(tx, caseFileId);
    // The warning of a hearing earlier than the proposal goes back to the interface (decision 55).
    return { data: { hearingId: outcome.hearingId, listingId: outcome.listingId, earlierThanProposal: outcome.earlierThanProposal, staleSummonses } };
  },
};

// ---------------------------------------------------------------------------
// Station 4 (lot 4و): «استدعاء الأطراف وتبليغ المقال الافتتاحي», «إعادة الاستدعاء» and «الأمر بالتبليغ بطريقة
// أخرى». Each signed with the rapporteur's secret, checked here before the transaction; what they write
// is summons.ts's. They leave envelopes ready and dispatch nothing (plan decision 1).

const SUMMONS_REFUSALS: Readonly<Record<SummonsRefusal | ChannelRefusal, { status: number; code: ErrorCode }>> = {
  NOT_A_PARTY: { status: 422, code: 'INVALID_INPUT' },
  NO_PARTY: { status: 422, code: 'INVALID_INPUT' },
  // A hearing held or past (memo row 20): a new hearing first.
  HEARING_PASSED: { status: 409, code: 'HEARING_PASSED' },
  // The electronic account of a party who has none (plan decision 5).
  NO_ACCOUNT: { status: 422, code: 'NO_SERVICE_ACCOUNT' },
};
const summonsRefused = (refusal: SummonsRefusal | ChannelRefusal): never => {
  const answer = SUMMONS_REFUSALS[refusal];
  throw new InputRefused(refusal, answer.status, answer.code);
};

const summonsOrder: ActExecutor<null> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = SummonsBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    return (await signingRefusal(subject.userId, parsed.data.secret)) ?? { ok: true, value: null };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now } = context;
    const outcome = await issueSummons(tx, { caseFileId, snapshot, subject, actor, now, legalBasis: basisOfAct('case.summons.order', context), partyIds: null });
    if (!outcome.ok) return summonsRefused(outcome.refusal);
    return { data: { documentId: outcome.documentId, envelopeIds: outcome.envelopeIds }, renewedParties: outcome.renewedPartyIds };
  },
};

const summonsReissue: ActExecutor<ReissueInput> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ReissueBody.safeParse(input.body);
    if (!parsed.success) return invalid('BODY');
    const refused = await signingRefusal(subject.userId, parsed.data.secret);
    if (refused) return refused;
    return { ok: true, value: { partyIds: parsed.data.partyIds } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const outcome = await issueSummons(tx, { caseFileId, snapshot, subject, actor, now, legalBasis: basisOfAct('case.summons.reissue', context), partyIds: value.partyIds });
    if (!outcome.ok) return summonsRefused(outcome.refusal);
    // The time to appear still running of the parties summoned again ends: their new summons opens theirs (F3-47).
    return { data: { documentId: outcome.documentId, envelopeIds: outcome.envelopeIds }, endsLimitsOf: outcome.partyIds, renewedParties: outcome.renewedPartyIds };
  },
};

const serviceChannel: ActExecutor<ChannelInput> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ChannelBody.safeParse(input.body);
    if (!parsed.success) return invalid('BODY');
    const refused = await signingRefusal(subject.userId, parsed.data.secret);
    if (refused) return refused;
    const { secret: _secret, ...value } = parsed.data;
    return { ok: true, value };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const outcome = await orderServiceChannel(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.service.order-channel', context) });
    if (!outcome.ok) return summonsRefused(outcome.refusal);
    return { data: { documentId: outcome.documentId, orderIds: outcome.orderIds } };
  },
};

// ---------------------------------------------------------------------------
// Station 4 (lot 4ز): «إحالة على النيابة العامة» (art. 19, item 4; IR-13). Signed with the rapporteur's
// secret, checked here before the transaction; what it writes is referral.ts's. The applier makes the file
// referred to the prosecution; the prosecution of the court is told, as information (decision 61).

const REFERRAL_REFUSALS: Readonly<Record<ReferralRefusal, { status: number; code: ErrorCode }>> = {
  UNKNOWN_GROUND: { status: 422, code: 'UNKNOWN_REFERRAL_GROUND' },
  ALREADY_RECORDED: { status: 409, code: 'REFERRAL_ALREADY_RECORDED' },
};

const prosecutionReferral: ActExecutor<ReferralInput> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ReferralBody.safeParse(input.body);
    if (!parsed.success) return invalid('BODY');
    const refused = await signingRefusal(subject.userId, parsed.data.secret);
    if (refused) return refused;
    const { secret: _secret, ...value } = parsed.data;
    return { ok: true, value };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const outcome = await referToProsecution(tx, { caseFileId, snapshot, subject, actor, now, value });
    if (!outcome.ok) {
      const answer = REFERRAL_REFUSALS[outcome.refusal];
      throw new InputRefused(outcome.refusal, answer.status, answer.code);
    }
    await inform(tx, context, REFERRAL_ACT, 'notifications.case.prosecution-referred', { article: outcome.article, item: outcome.item });
    return { data: { referralId: outcome.referralId, documentId: outcome.documentId }, legalBasis: outcome.legalBasis };
  },
};

// ---------------------------------------------------------------------------
// Station 4 at the notification office (شطر 5أ): «تنفيذ», the clerk's decision signed with his secret, checked
// here before the transaction (art. 84, decisions 104 and 127); what it writes is dispatch.ts's.

const DISPATCH_REFUSALS: Readonly<Record<DispatchRefusal, { status: number; code: ErrorCode }>> = {
  // A summons of a hearing held, passed or no longer the file's: the rapporteur summons again.
  SUMMONS_STALE: { status: 409, code: 'SUMMONS_STALE' },
  // A ready envelope without its document, or of a kind the office does not dispatch.
  SUMMONS_UNSIGNABLE: { status: 409, code: 'SUMMONS_UNSIGNABLE' },
  // The envelopes ready are no longer those the clerk was shown (review of شطر 5أ, F3-R-02).
  ENVELOPES_CHANGED: { status: 409, code: 'ENVELOPES_CHANGED' },
  // An electronic envelope ready for an account that no longer receives service (شطر 5ب, decision 131; F3-01).
  ACCOUNT_UNAVAILABLE: { status: 409, code: 'ACCOUNT_UNAVAILABLE' },
};

const envelopesDispatch: ActExecutor<{ envelopeIds: readonly string[] }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = DispatchBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    return (await signingRefusal(subject.userId, parsed.data.secret)) ?? { ok: true, value: { envelopeIds: parsed.data.envelopeIds } };
  },
  async run(context) {
    const { tx, caseFileId, subject, actor, now, value } = context;
    const outcome = await dispatchEnvelopes(tx, { caseFileId, subject, actor, now, legalBasis: basisOfAct(DISPATCH_ACT, context), envelopeIds: value.envelopeIds });
    if (!outcome.ok) {
      const answer = DISPATCH_REFUSALS[outcome.refusal];
      throw new InputRefused(outcome.refusal, answer.status, answer.code);
    }
    // What the deposits served and opened (art. 629; lot 5د): the parties of the summonses deposited, and what the
    // orders of the envelopes declare on service, from their receipt notices.
    return {
      data: { envelopeIds: outcome.envelopeIds, summonses: outcome.summonses },
      parties: outcome.served,
      ...(outcome.onService.length > 0 ? { onService: outcome.onService, limits: outcome.limits } : {}),
    };
  },
};

// «تأكيد التمديد» (decision 111; lot «سجل الأعطال والشهادة الورقية»): the rapporteur confirms the extension of a limit of
// the file by recorded outages, signed with his secret, checked here before the transaction; what it writes is
// outages/confirm.ts's.

const ConfirmExtensionBody = z.strictObject({ timeLimitId: z.uuid(), secret: signingSecret });

const extensionConfirm: ActExecutor<{ timeLimitId: string }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ConfirmExtensionBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    return (await signingRefusal(subject.userId, parsed.data.secret)) ?? { ok: true, value: { timeLimitId: parsed.data.timeLimitId } };
  },
  async run(context) {
    const { tx, caseFileId, actor, now, value } = context;
    const outcome = await confirmExtension(tx, { caseFileId, timeLimitId: value.timeLimitId, actor, now, legalBasis: basisOfAct('case.time-limit.confirm-extension', context) });
    if (!outcome.ok) throw new InputRefused(outcome.refusal, 409, 'NO_CHANGE');
    return { data: { timeLimitId: value.timeLimitId, lastDay: outcome.lastDay } };
  },
};

// «تسجيل شهادة تسليم ورقية» (art. 85; decision 142, item 4): the notification clerk files the scan of a paper certificate
// that came back, alone, signed with his secret (F3-20), checked before the scan is stored; what it writes is
// paper-certificate.ts's. The rapporteur is told, who draws its effect.

const paperFiling: ActExecutor<ScanFiling> = {
  input: 'upload',
  async prepare(input, caseFileId, _now, subject) {
    const refusedSigning = await signingRefusal(subject.userId, input.query.secret);
    if (refusedSigning) return refusedSigning;
    const prepared = await preparePaperFiling(input.query, input.bytes, caseFileId);
    return prepared.ok ? prepared : invalid(prepared.reason, prepared.status, prepared.code);
  },
  async run(context) {
    const { tx, caseFileId, subject, actor, now, value } = context;
    const code = 'case.certificate.record-paper';
    const filed = await fileCertificate(tx, { caseFileId, source: 'PAPER', value, userId: subject.userId, actor, now, legalBasis: basisOfAct(code, context) });
    if (!filed.ok) throw new InputRefused(filed.reason, filed.status, filed.code);
    await inform(tx, context, code, 'notifications.case.certificate-filed');
    return { data: { documentId: filed.documentId } };
  },
};

// «ترتيب أثر شهادة التسليم» (decision 142): the rapporteur reads the certificate filed and draws its effect, one executor
// per outcome, signed with his secret; what it writes is paper-certificate.ts's, what it opens the applier's.

function certificateAssessment(outcome: CertificateOutcome): ActExecutor<Assessment> {
  const code = `case.certificate.assess.${outcome}`;
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = AssessBody.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
      if (refusedSigning) return refusedSigning;
      const prepared = prepareAssessment(outcome, parsed.data);
      return prepared.ok ? prepared : invalid(prepared.reason, prepared.status, prepared.code);
    },
    async run(context) {
      const { tx, caseFileId, subject, actor, now, value } = context;
      const assessed = await assessCertificate(tx, { caseFileId, outcome, value, userId: subject.userId, actor, now, legalBasis: basisOfAct(code, context) });
      if (!assessed.ok) throw new InputRefused(assessed.reason, assessed.status, assessed.code);
      return {
        data: { envelopeId: value.envelopeId, outcome, effective: assessed.effective },
        party: assessed.factsParty,
        ...(assessed.effective ? {} : { withoutEffect: true }),
        ...(Object.keys(assessed.limits).length > 0 ? { limits: assessed.limits } : {}),
        ...(assessed.onService.length > 0 ? { onService: assessed.onService } : {}),
      };
    },
  };
}

// Impossible service (art. 86; lot 6ج; decision 105): each act names its party, which must meet the act's conditions on
// parties itself; what each writes is service-failure.ts's, what it sets the applier's.

function partyAct(code: string, signed: boolean, run: (context: ActContext<{ partyId: string }>) => Promise<Record<string, unknown>>): ActExecutor<{ partyId: string }> {
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      if (!signed) {
        const parsed = PartyBody.safeParse(input.body ?? {});
        return parsed.success ? { ok: true, value: parsed.data } : invalid('BODY');
      }
      const parsed = SignedPartyBody.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      return (await signingRefusal(subject.userId, parsed.data.secret)) ?? { ok: true, value: { partyId: parsed.data.partyId } };
    },
    async run(context) {
      if (!partyMeets(code, context.snapshot, context.value.partyId, context.now)) throw new InputRefused('PARTY_NOT_CONCERNED', 409, 'ACTION_NO_LONGER_AVAILABLE');
      const data = await run(context);
      return { data, party: context.value.partyId };
    },
  };
}

const addressLookup = partyAct('case.address.lookup', false, async (context) => {
  const { tx, caseFileId, actor, now, value } = context;
  const result = await lookUpAddress(tx, { caseFileId, partyId: value.partyId, actor, now, legalBasis: basisOfAct('case.address.lookup', context) });
  await inform(tx, context, 'case.address.lookup', 'notifications.case.address-looked-up');
  return result;
});

const failureMinutes = partyAct('case.service.failure-minutes', true, async (context) => {
  const { tx, caseFileId, actor, value } = context;
  await writeMinutes(tx, { caseFileId, partyId: value.partyId, actor, legalBasis: basisOfAct('case.service.failure-minutes', context) });
  await inform(tx, context, 'case.service.failure-minutes', 'notifications.case.service-minuted');
  return { partyId: value.partyId };
});

const serviceExhausted = partyAct('case.service.exhausted', true, async (context) => {
  const { tx, caseFileId, actor, value } = context;
  await establishExhausted(tx, { caseFileId, partyId: value.partyId, actor, legalBasis: basisOfAct('case.service.exhausted', context) });
  await inform(tx, context, 'case.service.exhausted', 'notifications.case.service-exhausted');
  return { partyId: value.partyId };
});

// «تعيين المفوض القضائي» (art. 87; lot 6أ, decisions 101 and 140): the plaintiff's lawyer or the plaintiff names a bailiff
// standing in the district of the file's court; what it writes is envelopes/designation.ts's. No signature (the core's
// table). The bailiff is told by the designation itself; the office is told here.

const DesignateBody = z.strictObject({ bailiffUserId: z.uuid() });

const bailiffDesignate: ActExecutor<{ bailiffUserId: string }> = {
  input: 'json',
  prepare(input) {
    const parsed = DesignateBody.safeParse(input.body);
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, subject, actor, now, value } = context;
    const outcome = await designateBailiff(tx, { caseFileId, bailiffUserId: value.bailiffUserId, designatorUserId: subject.userId, actor, now, legalBasis: basisOfAct('case.bailiff.designate', context) });
    if (!outcome.ok) {
      if (outcome.refusal === 'BAILIFF_NOT_ELIGIBLE') throw new InputRefused(outcome.refusal, 422, 'BAILIFF_NOT_ELIGIBLE');
      throw new InputRefused(outcome.refusal, 409, 'ACTION_NO_LONGER_AVAILABLE');
    }
    await inform(tx, context, 'case.bailiff.designate', 'notifications.bailiff.designated-office', { envelopes: outcome.envelopeIds.length });
    return { data: { designationId: outcome.designationId, envelopeIds: outcome.envelopeIds } };
  },
};

// ---------------------------------------------------------------------------
// The bailiff's acts on his envelope (conception, «صندوق الطيات المسندة»; lot 6أ, decision 140). Each runs under the
// file's lock, the envelope's snapshot rebuilt and the core asked again; what the table declares for the envelope is
// verified after it by the applier.

const EmptyBody = z.strictObject({});
const DeclineBody = z.strictObject({ reason: z.enum(BAILIFF_DECLINE_REASONS) });

const envelopeAccept: EnvelopeActExecutor<null> = {
  input: 'json',
  prepare(input) {
    return Promise.resolve(EmptyBody.safeParse(input.body ?? {}).success ? { ok: true, value: null } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, envelopeId, actor, now } = context;
    await tx.envelope.update({ where: { id: envelopeId }, data: { acceptedAt: now } });
    await appendEvent(tx, { action: 'envelope.accepted', details: { caseFileId, envelopeId }, caseFileId, actor, legalBasis: basisOfAct('envelope.accept', context) });
    const designator = await tx.envelope.findUniqueOrThrow({ where: { id: envelopeId }, select: { designation: { select: { designatedByUserId: true } } } });
    const by = designator.designation?.designatedByUserId;
    await inform(tx, context, 'envelope.accept', 'notifications.bailiff.accepted', {}, { designatorUserIds: by ? [by] : [] });
    return { data: { envelopeId, acceptedAt: now.toISOString() } };
  },
};

const envelopeDecline: EnvelopeActExecutor<{ reason: (typeof BAILIFF_DECLINE_REASONS)[number] }> = {
  input: 'json',
  prepare(input) {
    const parsed = DeclineBody.safeParse(input.body);
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, envelopeId, subject, actor, now, value } = context;
    const legalBasis = basisOfAct('envelope.decline', context);
    const released = await releaseOnDecline(tx, { caseFileId, envelopeId, bailiffUserId: subject.userId, actor, now, legalBasis });
    await appendEvent(tx, {
      action: 'envelope.declined',
      details: { caseFileId, envelopeId, designationId: released.designationId, reason: value.reason },
      caseFileId,
      actor,
      legalBasis,
    });
    await inform(tx, context, 'envelope.decline', 'notifications.bailiff.declined', { reasonKey: `bailiff.declineReason.${value.reason}` }, {
      designatorUserIds: released.designatorUserId ? [released.designatorUserId] : [],
    });
    return { data: { envelopeId } };
  },
};

const envelopeStart: EnvelopeActExecutor<null> = {
  input: 'json',
  prepare(input) {
    return Promise.resolve(EmptyBody.safeParse(input.body ?? {}).success ? { ok: true, value: null } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, envelopeId, actor, now } = context;
    await tx.envelope.update({ where: { id: envelopeId }, data: { status: 'IN_PROGRESS', startedAt: now } });
    await appendEvent(tx, { action: 'envelope.started', details: { caseFileId, envelopeId }, caseFileId, actor, legalBasis: basisOfAct('envelope.start', context) });
    return { data: { envelopeId, startedAt: now.toISOString() } };
  },
};

// «إيداع شهادة التسليم» (art. 85; decision 142): the bailiff files the scan of the certificate he and whoever received the
// summons signed, with the date of his act and his note, signed with his secret, checked before the scan is stored.
// Whoever designated him (a copy: decision 101), the registry and the rapporteur are told; the rapporteur draws its effect.

const bailiffFiling: EnvelopeActExecutor<ScanFiling> = {
  input: 'upload',
  async prepare(input, envelopeId, _now, subject) {
    const refusedSigning = await signingRefusal(subject.userId, input.query.secret);
    if (refusedSigning) return refusedSigning;
    const located = await getDb().envelope.findUnique({ where: { id: envelopeId }, select: { caseFileId: true } });
    if (!located) return invalid('NO_ENVELOPE', 404, 'NOT_FOUND');
    const prepared = await prepareBailiffFiling(input.query, input.bytes, envelopeId, located.caseFileId);
    return prepared.ok ? prepared : invalid(prepared.reason, prepared.status, prepared.code);
  },
  async run(context) {
    const { tx, caseFileId, envelopeId, subject, actor, now, value } = context;
    const code = 'envelope.certificate.file';
    const designator = await tx.envelope.findUniqueOrThrow({ where: { id: envelopeId }, select: { designation: { select: { designatedByUserId: true } } } });
    const filed = await fileCertificate(tx, { caseFileId, source: 'BAILIFF', value, userId: subject.userId, actor, now, legalBasis: basisOfAct(code, context) });
    if (!filed.ok) throw new InputRefused(filed.reason, filed.status, filed.code);
    const by = designator.designation?.designatedByUserId;
    await inform(tx, context, code, 'notifications.bailiff.certificate', {}, { designatorUserIds: by ? [by] : [] });
    return { data: { envelopeId, certificateId: filed.certificateId, documentId: filed.documentId } };
  },
};

// auto.hearing.roll (art. 90, plan decision 4): a new version of the roll of each hearing the act changed,
// told to the prosecution of the court as information, not legal service (decision 61, س39), pointing at
// «جدول الجلسة», not at a file it may not open.
// ---------------------------------------------------------------------------
// Station 5 (Phase 4, lot 4ب): «إيداع مذكرة» by counsel, «إيداع ورقي» by the registration clerk, each from a draft of its
// own, signed with its author's secret; what they write is server/briefs/file.ts's. The rapporteur is told; the
// opponent is not, and does not read the brief until it is served (س74). «إنهاء النيابة» by the rapporteur (decision 100).

function briefFiling(channel: 'ELECTRONIC' | 'PAPER'): ActExecutor<{ draftId: string; originalLocation: string | null; payment: ClaimPaymentInput | null; contentSha256: string | null }> {
  const code = channel === 'ELECTRONIC' ? 'case.brief.file' : 'case.brief.file-paper';
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = (channel === 'ELECTRONIC' ? FileBriefBody : FilePaperBriefBody).safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
      if (refusedSigning) return refusedSigning;
      const originalLocation = 'originalLocation' in parsed.data ? (parsed.data as { originalLocation: string }).originalLocation : null;
      return { ok: true, value: { draftId: parsed.data.draftId, originalLocation, payment: parsed.data.payment ?? null, contentSha256: parsed.data.contentSha256 ?? null } };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const filed = await fileBrief(tx, { caseFileId, snapshot, subject, actor, now, draftId: value.draftId, channel, originalLocation: value.originalLocation, payment: value.payment, contentSha256: value.contentSha256, legalBasis: basisOfAct(code, context) });
      if (!filed.ok) throw new InputRefused(filed.reason, filed.status, filed.code, filed.record ?? null);
      await inform(tx, context, code, `notifications.case.${filingName(filed.value)}-filed`, { day: moroccoDay(now) });
      return {
        data: {
          briefId: filed.value.briefId,
          filedAt: filed.value.filedAt.toISOString(),
          textSha256: filed.value.textSha256,
          afterReady: filed.value.afterReady,
          fee: filed.value.fee,
          documents: filed.value.documents.map((d) => ({ id: d.id, sha256: d.sha256, title: d.title })),
        },
        party: filed.value.partyId,
        // It meets the reply limit of its party alone (art. 6; lot 4ج), when it concludes: a claim alone does not (lot 4ط).
        endsLimitsOf: filed.value.concludes ? [filed.value.partyId] : [],
      };
    },
  };
}

const counselEnd: ActExecutor<{ representationId: string; reason: string }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = EndRepresentationBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    return { ok: true, value: { representationId: parsed.data.representationId, reason: parsed.data.reason } };
  },
  async run(context) {
    const { tx, caseFileId, subject, actor, now, value } = context;
    const ended = await endRepresentation(tx, { caseFileId, subject, actor, now, representationId: value.representationId, reason: value.reason, legalBasis: basisOfAct('case.counsel.end', context) });
    if (!ended.ok) throw new InputRefused(ended.reason, ended.status, ended.code);
    return { data: { representationId: value.representationId }, party: ended.value.partyId };
  },
};

// Station 5 (Phase 4, lot 4ج): «تبليغ المذكرة», «منح أجل للتعقيب» and «اعتبار القضية جاهزة», the rapporteur's, each signed with
// his secret, checked here before the transaction; what they write is server/briefs/serve.ts's (decision 103; arts. 6,
// 103, 106 and 630).

const briefServe: ActExecutor<{ briefId: string; partyIds: string[] }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ServeBriefBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    return { ok: true, value: { briefId: parsed.data.briefId, partyIds: parsed.data.partyIds } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const served = await serveBrief(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.brief.serve', context) });
    if (!served.ok) throw new InputRefused(served.reason, served.status, served.code);
    await tellOfOpenedConclusions(context);
    return { data: { documentId: served.value.documentId, envelopes: served.value.envelopes } };
  },
};

const replyDeadline: ActExecutor<{ partyIds: string[]; days: number }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ReplyDeadlineBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    return { ok: true, value: { partyIds: parsed.data.partyIds, days: parsed.data.days } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const granted = await grantReplyDeadline(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.order.reply-deadline', context) });
    if (!granted.ok) throw new InputRefused(granted.reason, granted.status, granted.code);
    const opened = granted.value.onService.length > 0 ? { onService: granted.value.onService, limits: granted.value.limits } : {};
    return { data: { documentId: granted.value.documentId, envelopes: granted.value.envelopes }, ...opened };
  },
};

const caseReady: ActExecutor<{ hearingId: string; unservedReason: string | null; unservedBriefIds: string[] }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = DeclareReadyBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    return { ok: true, value: { hearingId: parsed.data.hearingId, unservedReason: parsed.data.unservedReason ?? null, unservedBriefIds: parsed.data.unservedBriefIds ?? [] } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const ready = await declareReady(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.declare-ready', context) });
    if (!ready.ok) throw new InputRefused(ready.reason, ready.status, ready.code);
    return { data: { documentId: ready.value.documentId, hearingId: ready.value.hearingId, envelopes: ready.value.envelopes } };
  },
};

// Station 6 (Phase 4, lot 4د): the measures of investigation, the rapporteur's acts signed with his secret, the deposit
// the charged party's; what they write is server/investigations/order.ts's (arts. 105, 116 to 119 and 123; decision 147).

const investigationOrder: ActExecutor<InvestigationOrderValue> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = InvestigationOrderBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    const { secret: _secret, ...value } = parsed.data;
    return { ok: true, value };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const ordered = await orderInvestigation(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.investigation.order', context) });
    if (!ordered.ok) throw new InputRefused(ordered.reason, ordered.status, ordered.code);
    const opened = ordered.onService && ordered.onService.length > 0 ? { onService: ordered.onService, limits: ordered.limits ?? {} } : {};
    // «إشعار التعيين» (lot 4هـ): the expert of an expertise; nobody for another measure.
    await inform(tx, context, 'case.investigation.order', 'notifications.expert.appointed');
    return {
      data: { investigationId: ordered.value.investigationId, documentId: ordered.value.documentId, envelopes: ordered.value.envelopes },
      ...opened,
    };
  },
};

const investigationDeposit: ActExecutor<{ outcome: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' }> = {
  input: 'json',
  prepare(input) {
    const parsed = DepositBody.safeParse(input.body ?? {});
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const deposited = await depositSum(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.investigation.deposit', context) });
    if (!deposited.ok) throw new InputRefused(deposited.reason, deposited.status, deposited.code, 'record' in deposited ? deposited.record : null);
    await inform(tx, context, 'case.investigation.deposit', 'notifications.case.investigation-deposited', {}, {}, 'notifications.expert.deposited');
    return { data: deposited.value };
  },
};

const investigationOtherParty: ActExecutor<{ partyId: string }> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = AuthorizeOtherBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    return { ok: true, value: { partyId: parsed.data.partyId } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const done = await authorizeOtherParty(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.investigation.authorize-other-party', context) });
    if (!done.ok) throw new InputRefused(done.reason, done.status, done.code);
    // The party authorized, and its counsel, are told (information: the order is in the file).
    await informParty(tx, context, done.value.partyId, 'notifications.case.investigation-other-party');
    return { data: done.value };
  },
};

function investigationEnd(code: 'case.investigation.abandon' | 'case.investigation.withdraw'): ActExecutor<{ reason: string | null }> {
  const how = code === 'case.investigation.abandon' ? 'ABANDONED' : 'WITHDRAWN';
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = how === 'WITHDRAWN' ? WithdrawBody.safeParse(input.body ?? {}) : SignedBody.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
      if (refusedSigning) return refusedSigning;
      return { ok: true, value: { reason: 'reason' in parsed.data && typeof parsed.data.reason === 'string' ? parsed.data.reason : null } };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const ended = await endInvestigation(tx, { caseFileId, snapshot, subject, actor, now, value: { how, reason: value.reason }, legalBasis: basisOfAct(code, context) });
      if (!ended.ok) throw new InputRefused(ended.reason, ended.status, ended.code);
      for (const party of snapshot.parties) await informParty(tx, context, party.partyId, how === 'ABANDONED' ? 'notifications.case.investigation-abandoned' : 'notifications.case.investigation-withdrawn');
      await inform(tx, context, code, 'notifications.expert.ended');
      return { data: ended.value };
    },
  };
}

const investigationHeld: ActExecutor<HeldFiling> = {
  input: 'upload',
  async prepare(input, caseFileId, _now, subject) {
    const parsed = HeldQuery.safeParse(input.query);
    if (!parsed.success) return invalid('QUERY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    const scan = input.bytes ?? new Uint8Array();
    if (scan.byteLength === 0) return invalid('EMPTY', 422, 'FILE_TYPE_MISMATCH');
    const name = parsed.data.name ?? 'minutes.pdf';
    const inspected = inspectUpload(scan, { declaredName: name, accept: ['pdf'] });
    if (!inspected.ok) return invalid(inspected.reason, 422, inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : 'FILE_TYPE_NOT_ACCEPTED');
    const documentId = randomUUID();
    const storageKey = `cases/${caseFileId}/${documentId}`;
    await documentStore().put(storageKey, scan, inspected.mediaType);
    return { ok: true, value: { heldOn: parsed.data.heldOn, scan: { documentId, storageKey, sha256: sha256Hex(scan), byteSize: scan.byteLength, mediaType: inspected.mediaType, title: uploadTitle(name) } } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const held = await recordHeld(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.investigation.held', context) });
    if (!held.ok) throw new InputRefused(held.reason, held.status, held.code);
    for (const party of snapshot.parties) await informParty(tx, context, party.partyId, 'notifications.case.investigation-held');
    return { data: held.value };
  },
};

// ---------------------------------------------------------------------------
// Station 6 (Phase 4, lot 4هـ): the expert's acts from his own space, and the rapporteur's towards him, each signed with
// his secret, checked here before the transaction; what they write is server/expert/acts.ts's (arts. 119, 124 to 127).

/** An act of the lot with a JSON body: its body parsed, its secret checked, its outcome answered and told. */
function expertAct<T extends object>(
  code: string,
  body: z.ZodType<T & { secret?: string | undefined }>,
  run: (tx: Tx, input: Omit<ActContext<T>, 'tx'> & { readonly legalBasis: LegalBasis }) => Promise<ExpertOutcome<object>>,
  told: string | null,
  /** what the expert is told, in his own words (lot 4و); as the others when not given */
  toldExpert: string | null = told,
  /** what else the act does once written and told, in its transaction */
  after: ((context: ActContext<T>) => Promise<void>) | null = null,
): ActExecutor<T> {
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = body.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const { secret, ...value } = parsed.data;
      const refusedSigning = await signingRefusal(subject.userId, secret);
      return refusedSigning ?? { ok: true, value: value as unknown as T };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const done = await run(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(code, context) });
      if (!done.ok) throw new InputRefused(done.reason, done.status, done.code);
      if (told !== null) await inform(tx, context, code, told, {}, { filingExpertUserId: done.filingExpertUserId ?? null }, toldExpert ?? told);
      if (after !== null) await after(context);
      return {
        data: { ...done.value },
        ...(done.limits && (done.onService === undefined || done.onService.length > 0) ? { limits: done.limits } : {}),
        ...(done.onService && done.onService.length > 0 ? { onService: done.onService } : {}),
        ...(done.endsLimitsOf ? { endsLimitsOf: done.endsLimitsOf } : {}),
      };
    },
  };
}

const expertMinutes: ActExecutor<MinutesFiling> = {
  input: 'upload',
  async prepare(input, caseFileId, _now, subject) {
    const parsed = MinutesQuery.safeParse(input.query);
    if (!parsed.success) return invalid('QUERY');
    const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
    if (refusedSigning) return refusedSigning;
    const scan = input.bytes ?? new Uint8Array();
    if (scan.byteLength === 0) return invalid('EMPTY', 422, 'FILE_TYPE_MISMATCH');
    const name = parsed.data.name ?? 'minutes.pdf';
    const inspected = inspectUpload(scan, { declaredName: name, accept: ['pdf'] });
    if (!inspected.ok) return invalid(inspected.reason, 422, inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : 'FILE_TYPE_NOT_ACCEPTED');
    const documentId = randomUUID();
    const storageKey = `cases/${caseFileId}/${documentId}`;
    await documentStore().put(storageKey, scan, inspected.mediaType);
    const { conciliation, attended, attendedCounsel } = parsed.data;
    return { ok: true, value: { conciliation, attended, attendedCounsel, scan: { documentId, storageKey, sha256: sha256Hex(scan), byteSize: scan.byteLength, mediaType: inspected.mediaType, title: uploadTitle(name) } } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const filed = await fileMinutes(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.expert.attendance-minutes', context) });
    if (!filed.ok) throw new InputRefused(filed.reason, filed.status, filed.code);
    return { data: filed.value };
  },
};

/** What the prosecution records of a file presented to her (lot 4ز), from her session, unsigned: her receipt, the time she asks for. */
function prosecutionRecord<T extends object>(
  code: 'case.prosecution.receive' | 'case.prosecution.request-time',
  body: z.ZodType<T>,
  run: (tx: Tx, input: Omit<ActContext<T>, 'tx'> & { readonly legalBasis: LegalBasis }) => Promise<ExpertOutcome<object>>,
  told: string,
): ActExecutor<T> {
  return {
    input: 'json',
    prepare(input) {
      const parsed = body.safeParse(input.body ?? {});
      return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const done = await run(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(code, context) });
      if (!done.ok) throw new InputRefused(done.reason, done.status, done.code);
      await inform(tx, context, code, told);
      return { data: { ...done.value } };
    },
  };
}

/** What an act on the orders of the preparation answers beyond an expert's (lot 4ح; server/orders/acts.ts). */
type PreparationOutcome = ExpertOutcome<object> & { readonly endsLimitsOfOrder?: OrderMet; readonly toldParties?: readonly string[]; readonly legalBasis?: LegalBasis; readonly record?: FailedPayment; readonly office?: RoleCode };

/** Carries out an act on the orders of the preparation, tells whom the table names, then the parties the act names. */
async function preparationRun(code: string, context: ActContext<unknown>, done: PreparationOutcome, told: string | null, toldParties: string | null): Promise<ActResult> {
  if (!done.ok) throw new InputRefused(done.reason, done.status, done.code, done.record ?? null);
  if (told !== null) await inform(context.tx, context, code, told, {}, done.office ? { office: done.office } : {});
  if (toldParties !== null) for (const partyId of done.toldParties ?? []) await informParty(context.tx, context, partyId, toldParties);
  return {
    data: { ...done.value },
    ...(done.limits && (done.onService === undefined || done.onService.length > 0) ? { limits: done.limits } : {}),
    ...(done.onService && done.onService.length > 0 ? { onService: done.onService } : {}),
    ...(done.endsLimitsOf ? { endsLimitsOf: done.endsLimitsOf } : {}),
    ...(done.endsLimitsOfOrder ? { endsLimitsOfOrder: done.endsLimitsOfOrder } : {}),
    ...(done.legalBasis ? { legalBasis: done.legalBasis } : {}),
  };
}

/** Such an act with a JSON body: signed with the actor's secret where the table declares a signature, and only there. */
function preparationAct<T extends object>(
  code: string,
  body: z.ZodType<T & { secret?: string | undefined }>,
  run: (tx: Tx, input: Omit<ActContext<T>, 'tx'> & { readonly legalBasis: LegalBasis }) => Promise<PreparationOutcome>,
  told: string | null,
  toldParties: string | null = null,
): ActExecutor<T> {
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = body.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const { secret, ...value } = parsed.data;
      const refusedSigning = ACTIONS[code]?.procedure?.signature === true ? await signingRefusal(subject.userId, secret) : null;
      return refusedSigning ?? { ok: true, value: value as unknown as T };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      return preparationRun(code, context, await run(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(code, context) }), told, toldParties);
    },
  };
}

/**
 * What is done on a file in its hearing (lot 5ب): the presences, unsigned, and the president's decisions, each signed with his code (س131);
 * what they write is hearings/decisions.ts's. The rapporteur and the parties are told of a decision at once (art. 630).
 */
function hearingAct<T extends object>(code: string, body: z.ZodType<T & { secret?: string | undefined }>, run: (tx: Tx, input: HearingActInput<T>) => Promise<HearingOutcomeOf>): ActExecutor<T> {
  return {
    input: 'json',
    async prepare(input, _caseFileId, _now, subject) {
      const parsed = body.safeParse(input.body ?? {});
      if (!parsed.success) return invalid('BODY');
      const { secret, ...value } = parsed.data;
      const refusedSigning = ACTIONS[code]?.procedure?.signature === true ? await signingRefusal(subject.userId, secret) : null;
      return refusedSigning ?? { ok: true, value: value as unknown as T };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const done = await run(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(code, context) });
      if (!done.ok) throw new InputRefused(done.reason, done.status, done.code);
      if (done.told) await inform(tx, context, code, done.told.templateKey, done.told.params);
      return { data: { ...done.value }, ...(done.limits ? { limits: done.limits } : {}), ...(done.endsLimitsOf ? { endsLimitsOf: done.endsLimitsOf } : {}), ...(done.renewedParties ? { renewedParties: done.renewedParties } : {}) };
    },
  };
}

/** «إشعار بتغيير العنوان» (lot 4ي): the secret is checked when it is given, and asked by the act once it reaches several files (F4-28). */
const addressChange: ActExecutor<ChangeValue> = {
  input: 'json',
  async prepare(input, _caseFileId, _now, subject) {
    const parsed = ChangeBody.safeParse(input.body ?? {});
    if (!parsed.success) return invalid('BODY');
    const { secret, ...value } = parsed.data;
    const refusedSigning = secret === undefined ? null : await signingRefusal(subject.userId, secret);
    return refusedSigning ?? { ok: true, value: { ...value, secretChecked: secret !== undefined } };
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    return preparationRun(CHANGE_ACT, context, await changeAddress(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(CHANGE_ACT, context) }), null, null);
  },
};

/** A document produced by order (art. 122): a PDF of the party ordered, or the scan the registry makes of what came on paper. */
function producedDocument(code: 'case.production.file' | 'case.production.record-paper'): ActExecutor<ProducedFiling> {
  return {
    input: 'upload',
    async prepare(input, caseFileId, _now, subject) {
      const { title: _title, ...query } = input.query;
      const parsed = code === 'case.production.file' ? FileQuery.safeParse(query) : FilePaperQuery.safeParse(query);
      if (!parsed.success) return invalid('QUERY');
      const refusedSigning = await signingRefusal(subject.userId, parsed.data.secret);
      if (refusedSigning) return refusedSigning;
      const bytes = input.bytes ?? new Uint8Array();
      if (bytes.byteLength === 0) return invalid('EMPTY', 415, 'FILE_TYPE_MISMATCH');
      const inspected = inspectUpload(bytes, { declaredName: parsed.data.name, accept: ['pdf'] });
      if (!inspected.ok) return invalid(inspected.reason, inspected.reason === 'UNSAFE' ? 422 : 415, inspected.reason === 'UNSAFE' ? 'FILE_UNSAFE' : inspected.reason === 'TYPE_MISMATCH' ? 'FILE_TYPE_MISMATCH' : 'FILE_TYPE_NOT_ACCEPTED');
      const documentId = randomUUID();
      const storageKey = `cases/${caseFileId}/${documentId}`;
      await documentStore().put(storageKey, bytes, 'application/pdf');
      const { orderId, nature } = parsed.data;
      const location = 'location' in parsed.data && typeof parsed.data.location === 'string' ? parsed.data.location : null;
      return { ok: true, value: { orderId, nature, location, scan: { documentId, storageKey, sha256: sha256Hex(bytes), byteSize: bytes.byteLength } } };
    },
    async run(context) {
      const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
      const done = await fileProduced(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct(code, context) });
      return preparationRun(code, context, done, 'notifications.case.document-produced', null);
    },
  };
}

/** «إعادة تبليغ الأمر» (lot 4و): no signature, the order is signed already; what it opens is the order's (opensOnService). */
const orderServedAgain: ActExecutor<{ partyId: string }> = {
  input: 'json',
  prepare(input) {
    const parsed = ServeAgainBody.safeParse(input.body ?? {});
    return Promise.resolve(parsed.success ? { ok: true, value: parsed.data } : invalid('BODY'));
  },
  async run(context) {
    const { tx, caseFileId, snapshot, subject, actor, now, value } = context;
    const done = await serveAgain(tx, { caseFileId, snapshot, subject, actor, now, value, legalBasis: basisOfAct('case.investigation.serve-again', context) });
    if (!done.ok) throw new InputRefused(done.reason, done.status, done.code);
    return { data: { ...done.value }, ...(done.onService && done.onService.length > 0 ? { onService: done.onService, limits: done.limits ?? {} } : {}) };
  },
};

/** Tells a party's counsel, its own account, and the staff of an administration without counsel (F4-29), of an order in the file (information, not service). */
async function informParty(tx: Tx, context: ActContext<unknown>, partyId: string, templateKey: string): Promise<void> {
  const party = context.snapshot.parties.find((p) => p.partyId === partyId);
  const staff = party && party.counselUserIds.length === 0 ? await staffOf(tx, context.snapshot, [party]) : [];
  const users = new Set([...(party?.counselUserIds ?? []), ...(party?.litigantUserId ? [party.litigantUserId] : []), ...staff]);
  users.delete(context.subject.userId);
  if (users.size === 0) return;
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: context.caseFileId }, select: { number: true, code: true, year: true } });
  for (const userId of users) {
    await createNotification(tx, {
      userId,
      kind: 'INFORMATION',
      templateKey,
      params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}` },
      targetPath: `/cases/${context.caseFileId}`,
      caseFileId: context.caseFileId,
    });
  }
}

// auto.preparation.month (art. 104, para. 3; س105): the month runs for the file from the brief that opened it.
const preparationMonth: TransitionExecutor = {
  // Nothing beyond what the table declares: the limit, opened by the applier.
  run: () => Promise.resolve(),
  async limits(context) {
    const { tx, caseFileId, now } = context;
    const brief = await tx.brief.findFirst({ where: { caseFileId }, orderBy: { filedAt: 'desc' }, select: { channel: true } });
    return { RETURN_TO_HEARING: [{ partyId: null, trigger: now, electronic: brief?.channel !== 'PAPER' }] };
  },
};

const hearingRoll: TransitionExecutor = {
  async run(context) {
    const { tx, caseFileId, snapshot, now, legalBasis } = context;
    const recorded = await recordHearingRolls(tx, caseFileId, now, legalBasis);
    const targets = AUTOMATIC_TRANSITIONS.find((t) => t.code === 'auto.hearing.roll')?.notifies ?? [];
    const users = [...new Set([...(await recipientsOf(tx, snapshot, targets, {})).values()].flat())];
    for (const roll of recorded) {
      const hearing = await tx.hearing.findUniqueOrThrow({ where: { id: roll.hearingId }, select: { startsAt: true, room: true, panel: { select: { name: true } } } });
      for (const userId of users) {
        await createNotification(tx, {
          userId,
          kind: 'INFORMATION',
          templateKey: 'notifications.hearing.roll',
          params: { date: formatMoroccoDate(hearing.startsAt), time: formatMoroccoTime(hearing.startsAt), room: hearing.room, panel: hearing.panel.name, files: roll.files },
          targetPath: '/court/hearing-roll',
        });
      }
    }
  },
};

// Registered through the applier, which applies each act's declaration after it, then the automatic
// transitions that follow it.
const EXECUTORS = actExecutors({
  'case.registration.stamp': stamp as ActExecutor<never>,
  'case.registration.note-to-judge': noteToJudge as ActExecutor<never>,
  'case.prosecution.conclusions': filedDocument('case.prosecution.conclusions') as ActExecutor<never>,
  'case.commissioner.opinion': filedDocument('case.commissioner.opinion') as ActExecutor<never>,
  'case.rapporteur.confirm': assignment('CONFIRM') as ActExecutor<never>,
  'case.rapporteur.assign-other': assignment('OTHER') as ActExecutor<never>,
  'case.rapporteur.change': assignment('CHANGE') as ActExecutor<never>,
  'case.order.cure-defects': cureDefects as ActExecutor<never>,
  'case.hearing.set': hearingSet as ActExecutor<never>,
  'case.summons.order': summonsOrder as ActExecutor<never>,
  'case.summons.reissue': summonsReissue as ActExecutor<never>,
  'case.service.order-channel': serviceChannel as ActExecutor<never>,
  'case.prosecution.refer': prosecutionReferral as ActExecutor<never>,
  'case.envelopes.dispatch': envelopesDispatch as ActExecutor<never>,
  'case.time-limit.confirm-extension': extensionConfirm as ActExecutor<never>,
  'case.certificate.record-paper': paperFiling as ActExecutor<never>,
  'case.certificate.assess.served': certificateAssessment('served') as ActExecutor<never>,
  'case.certificate.assess.refused': certificateAssessment('refused') as ActExecutor<never>,
  'case.certificate.assess.failed': certificateAssessment('failed') as ActExecutor<never>,
  'case.bailiff.designate': bailiffDesignate as ActExecutor<never>,
  'case.address.lookup': addressLookup as ActExecutor<never>,
  'case.service.failure-minutes': failureMinutes as ActExecutor<never>,
  'case.service.exhausted': serviceExhausted as ActExecutor<never>,
  'case.brief.file': briefFiling('ELECTRONIC') as ActExecutor<never>,
  'case.brief.file-paper': briefFiling('PAPER') as ActExecutor<never>,
  'case.counsel.end': counselEnd as ActExecutor<never>,
  'case.brief.serve': briefServe as ActExecutor<never>,
  'case.order.reply-deadline': replyDeadline as ActExecutor<never>,
  'case.declare-ready': caseReady as ActExecutor<never>,
  'case.investigation.order': investigationOrder as ActExecutor<never>,
  'case.investigation.deposit': investigationDeposit as ActExecutor<never>,
  'case.investigation.authorize-other-party': investigationOtherParty as ActExecutor<never>,
  'case.investigation.abandon': investigationEnd('case.investigation.abandon') as ActExecutor<never>,
  'case.investigation.withdraw': investigationEnd('case.investigation.withdraw') as ActExecutor<never>,
  'case.investigation.held': investigationHeld as ActExecutor<never>,
  'case.expert.accept': expertAct<{ noGround: true }>('case.expert.accept', AcceptBody, acceptMission, 'notifications.case.expert-accepted') as ActExecutor<never>,
  'case.expert.decline': expertAct<{ reason: string }>('case.expert.decline', ReasonBody, declineMission, 'notifications.case.expert-declined') as ActExecutor<never>,
  'case.expert.transmit-mission': expertAct<MissionValue>('case.expert.transmit-mission', MissionBody, transmitMission, 'notifications.expert.mission') as ActExecutor<never>,
  'case.expert.authorize-short-notice': expertAct<{ reason: string }>('case.expert.authorize-short-notice', ReasonBody, authorizeShortNotice, 'notifications.expert.short-notice') as ActExecutor<never>,
  'case.expert.request-fee-raise': expertAct<FeeRaiseValue>('case.expert.request-fee-raise', FeeRaiseBody, requestFeeRaise, 'notifications.case.expert-fee-raise') as ActExecutor<never>,
  'case.expert.summon-parties': expertAct<SummonPartiesValue>('case.expert.summon-parties', SummonPartiesBody, summonParties, null) as ActExecutor<never>,
  'case.expert.attendance-minutes': expertMinutes as ActExecutor<never>,
  'case.expert.deposit-report': expertAct<{ draftId: string }>('case.expert.deposit-report', ReportBody, depositReport, 'notifications.case.expert-report') as ActExecutor<never>,
  // Lot 4و: the expert challenged, replaced, his limit and his report returned (expert/challenge.ts), his fees (expert/fees.ts).
  'case.expert.challenge': expertAct<ChallengeValue>('case.expert.challenge', ChallengeBody, fileChallenge, 'notifications.case.expert-challenged', 'notifications.expert.challenged') as ActExecutor<never>,
  'case.expert.challenge.dismiss': expertAct<RulingValue>('case.expert.challenge.dismiss', RulingBody, (tx, input) => ruleChallenge(tx, input, false), 'notifications.case.expert-challenge-dismissed', 'notifications.expert.challenge-dismissed') as ActExecutor<never>,
  'case.expert.challenge.uphold': expertAct<RulingValue>('case.expert.challenge.uphold', RulingBody, (tx, input) => ruleChallenge(tx, input, true), 'notifications.case.expert-challenge-upheld', 'notifications.expert.challenge-upheld') as ActExecutor<never>,
  'case.expert.recuse': expertAct<RecuseValue>('case.expert.recuse', RecuseBody, recuse, 'notifications.case.expert-recused') as ActExecutor<never>,
  'case.expert.replace': expertAct<ReplaceValue>('case.expert.replace', ReplaceBody, replaceExpert, 'notifications.expert.appointed') as ActExecutor<never>,
  'case.expert.request-extension': expertAct<ExtensionValue>('case.expert.request-extension', ExtensionBody, requestExtension, 'notifications.case.expert-extension-requested') as ActExecutor<never>,
  'case.expert.extend-deadline': expertAct<ExtensionValue>('case.expert.extend-deadline', ExtensionBody, extendDeadline, 'notifications.expert.deadline-extended') as ActExecutor<never>,
  'case.expert.refuse-extension': expertAct<{ reason: string }>('case.expert.refuse-extension', ReasonBody, refuseExtension, 'notifications.expert.extension-refused') as ActExecutor<never>,
  'case.expert.return-report': expertAct<ReturnValue>('case.expert.return-report', ReturnBody, returnReport, 'notifications.expert.report-returned') as ActExecutor<never>,
  'case.expert.supplement': expertAct<{ draftId: string }>('case.expert.supplement', ReportBody, supplementReport, 'notifications.case.expert-supplement') as ActExecutor<never>,
  // Lot 4ز: the file presented to the prosecution and her time, and the plea of incompetence (prosecution/acts.ts).
  'case.prosecution.present': expertAct<object>('case.prosecution.present', PresentBody, presentFile, 'notifications.case.prosecution-presented') as ActExecutor<never>,
  'case.prosecution.receive': prosecutionRecord<object>('case.prosecution.receive', ReceiveBody, receiveFile, 'notifications.case.prosecution-received') as ActExecutor<never>,
  'case.prosecution.request-time': prosecutionRecord<{ days: number }>('case.prosecution.request-time', RequestTimeBody, requestTime, 'notifications.case.prosecution-time-requested') as ActExecutor<never>,
  'case.prosecution.grant-time': expertAct<{ days: number }>('case.prosecution.grant-time', GrantTimeBody, grantTime, 'notifications.case.prosecution-time-fixed') as ActExecutor<never>,
  'case.incompetence.confirm': expertAct<ConfirmPleaValue>('case.incompetence.confirm', ConfirmPleaBody, confirmPlea, 'notifications.case.incompetence-confirmed') as ActExecutor<never>,
  'case.incompetence.raise': expertAct<RaisePleaValue>('case.incompetence.raise', RaisePleaBody, raisePlea, 'notifications.case.incompetence-raised') as ActExecutor<never>,
  // It opens the conclusions kept from the opponent (F4-23).
  'case.incompetence.record-judgment': expertAct<PleaJudgmentValue>('case.incompetence.record-judgment', PleaJudgmentBody, recordPleaJudgment, 'notifications.case.incompetence-judged', undefined, tellOfOpenedConclusions) as ActExecutor<never>,
  // Lot 4ح: the orders of the preparation (orders/acts.ts).
  'case.production.request': preparationAct<RequestValue>('case.production.request', RequestBody, requestProduction, 'notifications.case.production-requested') as ActExecutor<never>,
  'case.order.produce-document': preparationAct<OrderDocumentValue>('case.order.produce-document', OrderDocumentBody, orderProduction, 'notifications.case.production-ordered', 'notifications.case.production-granted') as ActExecutor<never>,
  'case.production.refuse': preparationAct<RefuseRequestValue>('case.production.refuse', RefuseRequestBody, refuseProduction, null, 'notifications.case.production-refused') as ActExecutor<never>,
  'case.production.record-third-service': preparationAct<ThirdServiceValue>('case.production.record-third-service', ThirdServiceBody, recordThirdService, null) as ActExecutor<never>,
  'case.production.file': producedDocument('case.production.file') as ActExecutor<never>,
  'case.production.record-paper': producedDocument('case.production.record-paper') as ActExecutor<never>,
  'case.production.impediment': preparationAct<ImpedimentValue>('case.production.impediment', ImpedimentBody, stateImpediment, 'notifications.case.production-impediment', 'notifications.case.production-impediment') as ActExecutor<never>,
  'case.order.produce-original': preparationAct<OrderOriginalValue>('case.order.produce-original', OrderOriginalBody, orderOriginals, 'notifications.case.original-ordered') as ActExecutor<never>,
  'case.original.answer': preparationAct<AnswerOriginalValue>('case.original.answer', AnswerOriginalBody, answerOriginal, 'notifications.case.original-answered') as ActExecutor<never>,
  'case.original.receive': preparationAct<ReceiveOriginalValue>('case.original.receive', ReceiveOriginalBody, receiveOriginal, 'notifications.case.original-received', 'notifications.case.original-received') as ActExecutor<never>,
  'case.order.complete-fee': preparationAct<OrderFeeValue>('case.order.complete-fee', OrderFeeBody, orderFee, 'notifications.case.fee-warned') as ActExecutor<never>,
  'case.preparation-order.serve-again': preparationAct<ServeOrderAgainValue>('case.preparation-order.serve-again', ServeOrderAgainBody, serveOrderAgain, null) as ActExecutor<never>,
  'case.fee.complete': preparationAct<PayFeeValue>('case.fee.complete', PayFeeBody, payFee, 'notifications.case.fee-completed') as ActExecutor<never>,
  'case.fee.record-completion': preparationAct<RecordFeeValue>('case.fee.record-completion', RecordFeeBody, recordFee, 'notifications.case.fee-completed') as ActExecutor<never>,
  'case.investigation.serve-again': orderServedAgain as ActExecutor<never>,
  // Lot 4ك: an order in the judge's own words, and what became of it (orders/written.ts).
  'case.order.written': preparationAct<WrittenOrderValue>('case.order.written', WrittenOrderBody, giveWrittenOrder, 'notifications.case.written-order', 'notifications.case.written-order-opened') as ActExecutor<never>,
  'case.order.record-execution': preparationAct<RecordExecutionValue>('case.order.record-execution', RecordExecutionBody, recordExecution, 'notifications.case.written-order-executed') as ActExecutor<never>,
  // Lot 4ي: the act tells whoever serves the party itself, in every file it reaches.
  [CHANGE_ACT]: addressChange as ActExecutor<never>,
  [ELECT_ACT]: preparationAct<ElectValue>(ELECT_ACT, ElectBody, electAddress, null) as ActExecutor<never>,
  [ATTENDANCE_ACT]: hearingAct(ATTENDANCE_ACT, AttendanceBody, markAttendance) as ActExecutor<never>,
  [ADJOURN_ACT]: hearingAct(ADJOURN_ACT, AdjournBody, adjournCase) as ActExecutor<never>,
  [RETURN_ACT]: hearingAct(RETURN_ACT, HearingReturnBody, returnCase) as ActExecutor<never>,
  [RESERVE_ACT]: hearingAct(RESERVE_ACT, ReserveBody, reserveCase) as ActExecutor<never>,
  [REOPEN_ACT]: hearingAct(REOPEN_ACT, ReopenBody, reopenCase) as ActExecutor<never>,
  // Lot 5ج: the minutes of the file in a hearing (hearings/minutes.ts).
  [RECORD_ACT]: hearingAct(RECORD_ACT, RecordMinutesBody, recordMinutes) as ActExecutor<never>,
  [SIGN_ACT]: hearingAct(SIGN_ACT, SignMinutesBody, signMinutes) as ActExecutor<never>,
  [MINUTES_RETURN_ACT]: hearingAct(MINUTES_RETURN_ACT, ReturnMinutesBody, returnMinutes) as ActExecutor<never>,
  [CORRECT_ACT]: hearingAct(CORRECT_ACT, CorrectMinutesBody, correctMinutes) as ActExecutor<never>,
  'case.expert.service-exhausted': expertAct<{ partyId: string; reason: string }>('case.expert.service-exhausted', ExhaustedBody, establishMeasureExhausted, 'notifications.case.expert-service-exhausted') as ActExecutor<never>,
  'case.investigation.record-deposit': expertAct<RecordDeposit>('case.investigation.record-deposit', RecordDepositBody, recordDeposit, 'notifications.case.investigation-deposited', 'notifications.expert.deposited') as ActExecutor<never>,
  'case.expert.decide-fee-raise': expertAct<FeeRaiseDecision>('case.expert.decide-fee-raise', FeeRaiseDecisionBody, decideFeeRaise, 'notifications.expert.fee-raise-decided') as ActExecutor<never>,
  'case.expert.fee-statement': expertAct<FeeStatement>('case.expert.fee-statement', FeeStatementBody, fileFeeStatement, 'notifications.case.expert-fee-statement') as ActExecutor<never>,
  'case.expert.fix-fees': expertAct<FixFees>('case.expert.fix-fees', FixFeesBody, fixFees, 'notifications.expert.fees-ordered') as ActExecutor<never>,
  'case.expert.object-fees': expertAct<FeeObjection>('case.expert.object-fees', ObjectFeesBody, objectFees, 'notifications.case.expert-fees-objected') as ActExecutor<never>,
  'case.expert.object-own-fees': expertAct<FeeObjection>('case.expert.object-own-fees', ObjectOwnFeesBody, objectFees, 'notifications.case.expert-fees-objected') as ActExecutor<never>,
  'case.expert.rule-fee-objection': expertAct<RuleObjection>('case.expert.rule-fee-objection', RuleObjectionBody, ruleFeeObjection, 'notifications.case.expert-fee-ruled', 'notifications.expert.fee-ruled') as ActExecutor<never>,
  'case.expert.authorize-payment': expertAct<{ feeOrderId: string }>('case.expert.authorize-payment', FeeOrderBody, authorizePayment, 'notifications.case.expert-fees-to-pay', 'notifications.expert.fees-ready') as ActExecutor<never>,
  'case.expert.pay-fees': expertAct<{ feeOrderId: string }>('case.expert.pay-fees', FeeOrderBody, payFees, 'notifications.case.expert-fees-paid', 'notifications.expert.fees-paid') as ActExecutor<never>,
}, {
  'auto.hearing.roll': hearingRoll,
  'auto.preparation.month': preparationMonth,
});

const ENVELOPE_EXECUTORS = envelopeActExecutors({
  'envelope.accept': envelopeAccept as EnvelopeActExecutor<never>,
  'envelope.decline': envelopeDecline as EnvelopeActExecutor<never>,
  'envelope.start': envelopeStart as EnvelopeActExecutor<never>,
  'envelope.certificate.file': bailiffFiling as EnvelopeActExecutor<never>,
}, {
  'auto.hearing.roll': hearingRoll,
});

// An executed act informing a target the server cannot resolve yet: refuse to load.
for (const { code, target } of unresolvedNotifyTargets([...EXECUTORS.codes(), ...ENVELOPE_EXECUTORS.codes()])) {
  throw new Error(`executors: ${code} informs ${target}, which the server does not resolve yet`);
}

/** The acts executed from the generic routes, by how they receive their input. */
export function executorKind(code: string): 'json' | 'upload' | null {
  return EXECUTORS.kind(code);
}

/** The acts that have an executor. */
export function executableActs(): readonly string[] {
  return EXECUTORS.codes();
}

/** A unique violation on the key of a request (ActRequest), whatever the driver reports of it. */
function actRequestConflict(error: unknown): boolean {
  const e = error as { code?: unknown; meta?: unknown } | null;
  return e?.code === 'P2002' && /ActRequest/.test(JSON.stringify(e.meta ?? {}));
}

/** A payment that failed or was given up, told once its act is rolled back: of a measure's sum (lot 4د), or of a fee (lot 4ح). */
type FailedPayment =
  | { readonly action: 'case.investigation.deposit-failed'; readonly details: { caseFileId: string; investigationId: string; partyId: string; outcome: 'FAILED' | 'CANCELLED' } }
  | { readonly action: 'case.fee.completion-failed'; readonly details: { caseFileId: string; orderId: string; partyId: string; outcome: 'FAILED' | 'CANCELLED' } }
  | { readonly action: 'case.claims.fee-failed'; readonly details: { caseFileId: string; draftId: string; partyId: string; outcome: 'FAILED' | 'CANCELLED' } };

/** A refusal raised by an executor once inside its transaction: nothing it wrote stays. */
class InputRefused extends Error {
  constructor(
    readonly reason: string,
    readonly status = 422,
    readonly code: ErrorCode = 'INVALID_INPUT',
    /** an event told once the act is rolled back, of what happened outside it (a payment that failed, lot 4د) */
    readonly record: FailedPayment | null = null,
  ) {
    super(reason);
  }
}

/**
 * The hash of a request's body kept with its key (F3-22): the same key with another body is another request. The
 * signing secret is no part of it, so that a retry typed again is the same request and no hash of it is kept.
 */
export function requestBodyHash(body: unknown): string {
  return sha256Hex(new TextEncoder().encode(canonicalJson(withoutSecret(body ?? null))));
}

/**
 * What identifies a request beside its key: its body, and for an upload the fields its header carries and the hash of
 * its bytes, never the signing secret (lot 7, F3-33): the same key with another scan or another date is another
 * request, answered as a reused key.
 */
function uploadShape(input: ExecutorInput): { body: unknown; query: unknown; bytes: string | null } {
  return { body: input.body ?? null, query: input.query, bytes: input.bytes ? sha256Hex(input.bytes) : null };
}

/** The body without its signing secret, at whatever depth it sits (the envelope's route nests it: 6B-R-1). */
function withoutSecret(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecret);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'secret').map(([k, v]) => [k, withoutSecret(v)]));
}

type Keyed = { reused: true } | { data: Record<string, unknown> } | null;

/**
 * The key of the request (L4D-C7), read under the file's lock, so that two requests with the same key, from two tabs or
 * a retry, act once; the second is answered with the first result. A key used otherwise, or with another body (F3-22),
 * is refused.
 */
async function earlierRequest(tx: Tx, key: string, caseFileId: string, code: string, userId: string, bodyHash: string, actor: EventActor): Promise<Keyed> {
  const earlier = await tx.actRequest.findUnique({ where: { key }, select: { caseFileId: true, action: true, userId: true, result: true, bodyHash: true } });
  if (!earlier) return null;
  if (earlier.caseFileId !== caseFileId || earlier.action !== code || earlier.userId !== userId) return { reused: true };
  if (earlier.bodyHash !== null && earlier.bodyHash !== bodyHash) return { reused: true };
  await appendEvent(tx, { action: 'case.action.replayed', details: { caseFileId, action: code }, caseFileId, actor });
  return { data: earlier.result as Record<string, unknown> };
}

/**
 * The first result of a request the core now refuses because it was done (lot 8, F3-24): read before the route's
 * refusal, for the key's author alone, the same act on the same file and the same body. Anything else is no replay,
 * and the route refuses as it would have. The replay is recorded as the executor's own is.
 */
export async function replayedRequest(input: {
  readonly key: string | null;
  readonly code: string;
  readonly caseFileId: string;
  readonly userId: string;
  readonly bodyHash: string;
  readonly actor: EventActor;
}): Promise<Record<string, unknown> | null> {
  if (input.key === null) return null;
  const earlier = await getDb().actRequest.findUnique({ where: { key: input.key }, select: { caseFileId: true, action: true, userId: true, result: true, bodyHash: true } });
  if (!earlier || earlier.caseFileId !== input.caseFileId || earlier.action !== input.code || earlier.userId !== input.userId) return null;
  if (earlier.bodyHash === null || earlier.bodyHash !== input.bodyHash) return null;
  await appendStandaloneEvent({ action: 'case.action.replayed', details: { caseFileId: input.caseFileId, action: input.code }, caseFileId: input.caseFileId, actor: input.actor });
  return earlier.result as Record<string, unknown>;
}

/** The fingerprint an act on an envelope is keyed with, as executeEnvelopeAction computes it for a JSON body. */
function envelopeBodyHash(envelopeId: string, body: unknown): string {
  return requestBodyHash({ envelopeId, body: body ?? null });
}

/** replayedRequest for an act on an envelope: its file is the envelope's, its fingerprint carries the envelope. */
export async function replayedEnvelopeRequest(input: {
  readonly key: string | null;
  readonly code: string;
  readonly envelopeId: string;
  readonly userId: string;
  readonly body: unknown;
  readonly actor: EventActor;
}): Promise<Record<string, unknown> | null> {
  if (input.key === null) return null;
  const envelope = await getDb().envelope.findUnique({ where: { id: input.envelopeId }, select: { caseFileId: true } });
  if (!envelope) return null;
  return replayedRequest({ key: input.key, code: input.code, caseFileId: envelope.caseFileId, userId: input.userId, bodyHash: envelopeBodyHash(input.envelopeId, input.body), actor: input.actor });
}

/** Whether this user used the key for this act: asked before the bytes of a replay are read (review R4A-5). */
export async function requestKeyKnown(key: string, userId: string, code: string): Promise<boolean> {
  const row = await getDb().actRequest.findUnique({ where: { key }, select: { userId: true, action: true } });
  return row !== null && row.userId === userId && row.action === code;
}

/**
 * The first result of an upload already answered (F3-49): the same key, author, act and file, and the same request, read
 * as the act's transaction reads it (the fields of its header without the secret, its name, the hash of its bytes); null
 * otherwise. The route reads the bytes within their limit before asking.
 */
export async function replayedUpload(input: {
  readonly key: string | null;
  readonly code: string;
  readonly target: { readonly caseFileId: string } | { readonly envelopeId: string };
  readonly userId: string;
  readonly bytes: Uint8Array;
  readonly query: Record<string, string>;
  readonly actor: EventActor;
}): Promise<Record<string, unknown> | null> {
  if (input.key === null) return null;
  const shape = uploadShape({ body: null, bytes: input.bytes, query: input.query });
  if ('caseFileId' in input.target) {
    return replayedRequest({ key: input.key, code: input.code, caseFileId: input.target.caseFileId, userId: input.userId, bodyHash: requestBodyHash(shape), actor: input.actor });
  }
  const envelopeId = input.target.envelopeId;
  const envelope = await getDb().envelope.findUnique({ where: { id: envelopeId }, select: { caseFileId: true } });
  if (!envelope) return null;
  return replayedRequest({ key: input.key, code: input.code, caseFileId: envelope.caseFileId, userId: input.userId, bodyHash: requestBodyHash({ envelopeId, ...shape }), actor: input.actor });
}

type Outcome =
  | { reused: true }
  | { data: Record<string, unknown> }
  | { refused: 'NOT_FOUND' | 'ACTION_NO_LONGER_AVAILABLE' }
  | { invalid: string; status: number; code: ErrorCode }
  | { declared: string };

/** The transaction's failures, as the routes answer them; anything else is thrown. */
async function caught(error: unknown, key: string | null, caseFileId: string, code: string, actor: EventActor): Promise<Outcome> {
  // The same key used on another file at the same instant: its row was written first.
  // Only the key's own row: any other unique violation is a fault, never a reused key (review of lot 5د, 5D-R-3).
  if (key !== null && actRequestConflict(error)) return { reused: true };
  // A refusal raised inside the transaction rolls back whatever the act had written.
  if (error instanceof InputRefused) {
    if (error.record) await appendStandaloneEvent({ ...error.record, caseFileId, actor });
    return { invalid: error.reason, status: error.status, code: error.code };
  }
  // A declared effect that cannot be carried out: nothing of the act stays, and the failure is
  // recorded with its cause (V-09). A time-limit table not in force is a declared refusal.
  if (error instanceof DeclaredEffectError) {
    if (error.declaredRefusal) return { declared: error.cause };
    await appendStandaloneEvent({ action: 'case.action.refused', details: { caseFileId, action: code, reason: error.cause }, caseFileId, actor });
  }
  throw error;
}

async function answer(outcome: Outcome, refuse: (reason: string, status: number, code: ErrorCode) => Promise<ExecutionResult>): Promise<ExecutionResult> {
  if ('reused' in outcome) return refuse('IDEMPOTENCY_KEY_REUSED', 409, 'IDEMPOTENCY_KEY_REUSED');
  if ('declared' in outcome) return refuse(outcome.declared, 409, 'NO_TIME_LIMIT_RULE_IN_FORCE');
  if ('refused' in outcome) {
    return outcome.refused === 'NOT_FOUND' ? { ok: false, status: 404, code: 'NOT_FOUND' } : refuse('STATE_CHANGED', 409, 'ACTION_NO_LONGER_AVAILABLE');
  }
  if ('invalid' in outcome) return refuse(outcome.invalid, outcome.status, outcome.code);
  return { ok: true, data: outcome.data };
}

export async function executeCaseAction(
  code: string,
  caseFileId: string,
  subject: UserSubject,
  actor: EventActor,
  input: ExecutorInput,
): Promise<ExecutionResult> {
  if (EXECUTORS.kind(code) === null) return { ok: false, status: 409, code: 'ACTION_NOT_EXECUTABLE_HERE' };
  const refuse = async (reason: string, status: number, errorCode: ErrorCode): Promise<ExecutionResult> => {
    await appendStandaloneEvent({ action: 'case.action.refused', details: { caseFileId, action: code, reason }, caseFileId, actor });
    return { ok: false, status, code: errorCode };
  };

  const prepared = await EXECUTORS.prepare(code, input, caseFileId, clock.now(), subject);
  if (!prepared.ok) return refuse(prepared.reason, prepared.status, prepared.code);

  const env = getEnv();
  const key = input.requestKey ?? null;
  // A request without bytes keeps the fingerprint it had, so that a key sent before a deployment is read alike.
  const bodyHash = requestBodyHash(input.bytes ? uploadShape(input) : input.body);
  const outcome: Outcome = await eventTransaction(async (tx): Promise<Outcome> => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    const now = clock.now();
    if (key !== null) {
      const earlier = await earlierRequest(tx, key, caseFileId, code, subject.userId, bodyHash, actor);
      if (earlier) return earlier;
    }
    const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
    if (!snapshot) return { refused: 'NOT_FOUND' };
    const decision = authorize(subject, code, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now });
    if (!decision.allowed) return { refused: 'ACTION_NO_LONGER_AVAILABLE' };
    const data = await EXECUTORS.execute(code, { tx, caseFileId, snapshot, subject, actor, now, value: prepared.value });
    if (key !== null) await tx.actRequest.create({ data: { key, caseFileId, action: code, userId: subject.userId, result: asJson(data), bodyHash, createdAt: now } });
    return { data };
  }).catch((error: unknown) => caught(error, key, caseFileId, code, actor));
  const result = await answer(outcome, refuse);
  // «تنفيذ» barred by a summons to a hearing no longer the file's: the rapporteur is told he must summon again (F3-02).
  if (!result.ok && code === DISPATCH_ACT && result.code === 'SUMMONS_STALE') await tellRapporteurOfStaleSummons(caseFileId);
  return result;
}

/** The acts on an envelope that have an executor (lot 6أ). */
export function envelopeExecutable(code: string): boolean {
  return ENVELOPE_EXECUTORS.has(code);
}

/** How an act on an envelope receives its input: JSON, or an upload (the certificate's scan, decision 142). */
export function envelopeExecutorKind(code: string): 'json' | 'upload' | null {
  return ENVELOPE_EXECUTORS.kind(code);
}

/**
 * An act of the bailiff on his envelope (lot 6أ, decision 140). The route authorized it on the envelope's snapshot read
 * before the transaction; here the file is locked, then the envelope, both snapshots rebuilt and the core asked again,
 * so that two requests racing on the same envelope cannot both act. An envelope that is not his does not exist for him.
 */
export async function executeEnvelopeAction(
  code: string,
  envelopeId: string,
  subject: UserSubject,
  actor: EventActor,
  input: ExecutorInput,
): Promise<ExecutionResult> {
  if (!ENVELOPE_EXECUTORS.has(code)) return { ok: false, status: 409, code: 'ACTION_NOT_EXECUTABLE_HERE' };
  const located = await getDb().envelope.findUnique({ where: { id: envelopeId }, select: { caseFileId: true } });
  if (!located) return { ok: false, status: 404, code: 'NOT_FOUND' };
  const caseFileId = located.caseFileId;
  const refuse = async (reason: string, status: number, errorCode: ErrorCode): Promise<ExecutionResult> => {
    await appendStandaloneEvent({ action: 'case.action.refused', details: { caseFileId, action: code, reason }, caseFileId, actor });
    return { ok: false, status, code: errorCode };
  };

  const prepared = await ENVELOPE_EXECUTORS.prepare(code, input, envelopeId, clock.now(), subject);
  if (!prepared.ok) return refuse(prepared.reason, prepared.status, prepared.code);

  const env = getEnv();
  const key = input.requestKey ?? null;
  // The envelope is part of the request: the same key on another envelope of the file is another request (6A-R-5).
  const bodyHash = input.bytes ? requestBodyHash({ envelopeId, ...uploadShape(input) }) : envelopeBodyHash(envelopeId, input.body);
  const outcome: Outcome = await eventTransaction(async (tx): Promise<Outcome> => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${envelopeId}::uuid FOR UPDATE`;
    const now = clock.now();
    if (key !== null) {
      const earlier = await earlierRequest(tx, key, caseFileId, code, subject.userId, bodyHash, actor);
      if (earlier) return earlier;
    }
    const envelope = await envelopeSnapshot(envelopeId, tx);
    const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
    if (!envelope || !snapshot || envelope.caseFileId !== caseFileId) return { refused: 'NOT_FOUND' };
    const decision = authorize(subject, code, { kind: 'envelope', snapshot: envelope }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now });
    if (!decision.allowed) return decision.reason === 'NOT_FOUND' ? { refused: 'NOT_FOUND' } : { refused: 'ACTION_NO_LONGER_AVAILABLE' };
    const data = await ENVELOPE_EXECUTORS.execute(code, { tx, caseFileId, snapshot, subject, actor, now, value: prepared.value, envelopeId, envelope });
    if (key !== null) await tx.actRequest.create({ data: { key, caseFileId, action: code, userId: subject.userId, result: asJson(data), bodyHash, createdAt: now } });
    return { data };
  }).catch((error: unknown) => caught(error, key, caseFileId, code, actor));
  return answer(outcome, refuse);
}
