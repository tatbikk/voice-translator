import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  ACTIONS,
  APPEARANCE_RULES,
  addDays,
  appearancePlaceOf,
  formatMoroccoDate,
  formatMoroccoTime,
  moroccoDay,
  originalServiceChannel,
  receivesInstitutionService,
  type DeadlineCode,
  type LegalBasis,
  type OriginalServiceChannel,
  type TimeLimitUncertainty,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { translator } from '@/i18n/translate';
import { USABLE_ROLE, withServiceableAccounts } from '../accounts/usable';
import { clock } from '../clock';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { messaging } from '../messaging';
import { filingName } from '../briefs/claims';
import { createNotification } from '../notifications/service';
import type { LimitStatement, LimitStatements } from './effects';
import type { PrintContext } from './order-print';

// The deposit in the electronic account (art. 629; Phase 3, lot 5د; decision 126). In «تنفيذ»'s transaction, each
// envelope dispatched electronically is deposited in the accounts of its party that receive service now (its counsel,
// the litigant who accepted electronic service, the staff of its organisation: arts. 625 to 627; decision 131), each
// told by a legal notification and by a text message the worker sends once the act committed (information: no code,
// no text of the document). The platform issues its receipt notice at once, once per envelope, and the envelope is
// «سلم». In an account that is not a lawyer's professional account the receipt notice is provisional (open question
// 2), and so is the limit it opens. The worker prints the notice and joins it to the file, for whoever reads the file.
//
// What the receipt notice opens is declared by the order of the envelope (transitions.ts «opensOnService»): the time
// to appear of a summons, by the place of its party (arts. 88 and 89; an unknown place is the longest, marked: open
// question 88), and its party served; the warning's limit by the days the judge fixed (art. 77), its party not
// «مبلغ» (decision 138). Every limit runs from the receipt notice, counted electronically (art. 602, last paragraph).
//
// The summons and its printed copy, the court's until now, become its party's and the court's (visibility ADDRESSEE):
// the summons carries the party's code (memo row 18), which the other party never reads.

type Tx = Prisma.TransactionClient;

const SUMMONS_PURPOSE = 'SUMMONS';
const CURE_PURPOSE = 'CURE_DEFECTS';
const INVESTIGATION_PURPOSE = 'INVESTIGATION_ORDER';
/** The envelopes of the orders of the preparation (lot 4ح). */
export const PREPARATION_PURPOSES: ReadonlySet<string> = new Set(['PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING']);
/** Who reads what proves a service (receipt notice, certificate): the whole file, save for an order of the preparation, its party's and the court's (R4H-2, F4-24). */
export const serviceVisibility = (envelope: { readonly purpose: string; readonly partyId: string }) =>
  PREPARATION_PURPOSES.has(envelope.purpose) ? { visibility: 'ADDRESSEE' as const, addresseePartyId: envelope.partyId } : { visibility: 'CASE' as const };
/** The order whose service opens the limits of an envelope, by its purpose (both summons orders declare the same). */
const ORDER_OF_PURPOSE: Readonly<Record<string, string>> = {
  [SUMMONS_PURPOSE]: 'case.summons.order',
  [CURE_PURPOSE]: 'case.order.cure-defects',
  // Lot 4د: the order granting time to reply (F4-09), and the order of a measure of investigation (art. 119); its
  // counsel's copy opens nothing.
  REPLY_ORDER: 'case.order.reply-deadline',
  INVESTIGATION_ORDER: 'case.investigation.order',
  // Lot 4و: the order that fixes the expert's fees, objected to within ten days of its service (arts. 196 and 197).
  FEE_ORDER: 'case.expert.fix-fees',
  // Lot 4ح: the orders of the preparation (arts. 122, 631 and 619), by the days each fixed.
  PRODUCTION_ORDER: 'case.order.produce-document',
  ORIGINAL_ORDER: 'case.order.produce-original',
  FEE_WARNING: 'case.order.complete-fee',
};

/** The legal notification of a deposit, by the purpose of its envelope (lot 4ج: a brief, the notice that the case is ready). */
const DEPOSITED_TEMPLATE: Readonly<Record<string, string>> = {
  [SUMMONS_PURPOSE]: 'notifications.case.deposited.summons',
  [CURE_PURPOSE]: 'notifications.case.deposited.warning',
  READY_NOTICE: 'notifications.case.deposited.ready',
  REPLY_ORDER: 'notifications.case.deposited.reply-order',
  INVESTIGATION_ORDER: 'notifications.case.deposited.investigation',
  INVESTIGATION_COUNSEL: 'notifications.case.deposited.investigation-counsel',
  // Lot 4هـ: the expert's summons to a party and to its counsel (art. 127), and his report deposited (art. 124).
  EXPERT_SUMMONS: 'notifications.case.deposited.expert-summons',
  EXPERT_SUMMONS_COUNSEL: 'notifications.case.deposited.expert-summons',
  EXPERT_REPORT: 'notifications.case.deposited.expert-report',
  FEE_ORDER: 'notifications.case.deposited.fee-order',
  PRODUCTION_ORDER: 'notifications.case.deposited.production-order',
  ORIGINAL_ORDER: 'notifications.case.deposited.original-order',
  FEE_WARNING: 'notifications.case.deposited.fee-warning',
};

/** What was served by «تبليغ المذكرة», named for what it is: a brief, or a claim its addressee has to answer (lot 4ط, R4I-6). */
async function briefDeposited(tx: Tx, serviceDocumentId: string | null): Promise<string> {
  const brief = serviceDocumentId === null ? null : await tx.brief.findUnique({ where: { serviceDocumentId }, select: { kind: true, _count: { select: { claims: true } } } });
  return `notifications.case.deposited.${brief ? filingName({ kind: brief.kind, claims: brief._count.claims }) : 'brief'}`;
}

/** What a receipt notice or minutes say was deposited, by the purpose of its envelope. */
export function depositedLabelKey(purpose: string): string {
  const known = ['SUMMONS', 'CURE_DEFECTS', 'BRIEF', 'READY_NOTICE', 'REPLY_ORDER', 'INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT', 'FEE_ORDER', 'PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING'];
  return `documents.receiptNotice.purpose.${known.includes(purpose) ? purpose : 'CURE_DEFECTS'}`;
}

/** The limits the service of an envelope of this purpose opens, as its order declares them. */
export function opensOnServiceOf(purpose: string): readonly DeadlineCode[] {
  const order = ORDER_OF_PURPOSE[purpose];
  return order ? (ACTIONS[order]?.procedure?.opensOnService ?? []) : [];
}

/**
 * The time to appear of a party served with its summons (arts. 88 and 89), from its addresses in force when the envelope
 * was prepared: the one that applies, and the mark of an unknown place taken as the longest (open question 88). A change of
 * address notified since (art. 77; lot 4ي) counts for the envelopes prepared after it: the hearing was fixed by the others.
 */
export async function appearanceOf(db: Pick<Tx, 'partyAddress'>, partyId: string, preparedAt: Date): Promise<{ code: DeadlineCode; uncertainties: TimeLimitUncertainty[] }> {
  const rows = await db.partyAddress.findMany({
    where: { partyId, OR: [{ supersededAt: null }, { supersededAt: { gt: preparedAt } }] },
    select: { kind: true, locality: true, country: true, withinCourtDistrict: true, validFrom: true, supersededAt: true },
  });
  const then = rows.filter((a) => a.validFrom.getTime() <= preparedAt.getTime());
  // None known then (a party whose address was recorded later): those in force now.
  const addresses = then.length > 0 ? then : rows.filter((a) => a.supersededAt === null);
  const place = appearancePlaceOf(addresses);
  if (place.place === 'UNKNOWN') return { code: APPEARANCE_RULES.ABROAD, uncertainties: [{ kind: 'APPEARANCE_PLACE' }] };
  // An address replaced since by one that calls for another time: the time then is kept, and marked (س123, R4J-5).
  const replaced = addresses.some((a) => a.supersededAt !== null) && appearancePlaceOf(rows.filter((a) => a.supersededAt === null)).place !== place.place;
  return { code: APPEARANCE_RULES[place.place], uncertainties: replaced ? [{ kind: 'APPEARANCE_PLACE' }] : [] };
}

/**
 * What the service of an envelope opens, from the moment of its service: the codes its order declares that apply,
 * and how each runs. A summons opens the time to appear of its party; a warning its limit, by the days fixed.
 */
export async function serviceStatements(
  db: Pick<Tx, 'partyAddress' | 'investigation' | 'expertFeeOrder' | 'preparationOrder'>,
  envelope: {
    readonly partyId: string;
    readonly purpose: string;
    readonly fixedDays: number | null;
    readonly documentId?: string | null;
    /** served on the party itself, not at its counsel's office (art. 78; lot 4د) */
    readonly personal?: boolean;
    /** when it was prepared: its party's place is the one of that moment (lot 4ي) */
    readonly createdAt: Date;
  },
  servedAt: Date,
  options: { readonly electronic: boolean; readonly uncertainties?: readonly TimeLimitUncertainty[] },
): Promise<{ codes: DeadlineCode[]; limits: LimitStatements } | null> {
  const declared = opensOnServiceOf(envelope.purpose);
  const base = { partyId: envelope.partyId, trigger: servedAt, electronic: options.electronic };
  const extra = options.uncertainties ?? [];
  if (envelope.purpose === SUMMONS_PURPOSE) {
    const appearance = await appearanceOf(db, envelope.partyId, envelope.createdAt);
    if (!declared.includes(appearance.code)) return { codes: [], limits: {} };
    const uncertainties = [...appearance.uncertainties, ...extra];
    const statement: LimitStatement = { ...base, ...(uncertainties.length > 0 ? { uncertainties } : {}) };
    return { codes: [appearance.code], limits: { [appearance.code]: [statement] } };
  }
  if (declared.length === 0) return { codes: [], limits: {} };
  if (envelope.purpose === INVESTIGATION_PURPOSE) {
    // The order of a measure (lot 4د): the deposit limit against the party charged with the sum, from its own service
    // (art. 119: «من تاريخ تبليغه الأمر»; س106), unless it benefits from legal aid; the challenge limit against each
    // party served with an expertise (art. 126). Each by its length in the table.
    const investigation = envelope.documentId
      ? await db.investigation.findUnique({ where: { orderDocumentId: envelope.documentId }, select: { id: true, kind: true, depositPartyId: true, legalAidGrantId: true, depositedAt: true, depositDueFrom: true, abandonedAt: true, withdrawnAt: true, heldAt: true, latest: true, byAgreement: true, challengeUpheldAt: true, declinedAt: true, recusedAt: true, depositDays: true } })
      : null;
    if (!investigation) return null;
    // An order served after its measure ended (abandoned, withdrawn or held), or after its expert was replaced or another
    // measure ordered (lot 4و), opens nothing.
    if (!investigation.latest || investigation.abandonedAt !== null || investigation.withdrawnAt !== null || investigation.heldAt !== null) return { codes: [], limits: {} };
    const statement: LimitStatement = { ...base, investigationId: investigation.id, ...(extra.length > 0 ? { uncertainties: [...extra] } : {}) };
    const codes: DeadlineCode[] = [];
    if (envelope.personal === true && investigation.depositPartyId === envelope.partyId && investigation.legalAidGrantId === null && investigation.depositedAt === null && investigation.depositDueFrom === null) {
      codes.push('INVESTIGATION_DEPOSIT');
      // The sum is due from this service, of this measure (the fact DEPOSIT_DUE, snapshot.ts): written once, and carried by
      // the measure that replaces its expert, whose order opens no second limit (lot 4و).
      await db.investigation.update({ where: { id: investigation.id }, data: { depositDueFrom: servedAt } });
    }
    // Never against an expert the parties agreed on, nor one who is gone already (art. 126; lot 4و).
    const challengeable = investigation.kind === 'EXPERTISE' && !investigation.byAgreement && investigation.challengeUpheldAt === null && investigation.declinedAt === null && investigation.recusedAt === null;
    if (challengeable) codes.push('EXPERT_CHALLENGE');
    const limits: LimitStatements = {};
    // The deposit runs by the days its order fixed (IR-22).
    const ofDeposit: LimitStatement = investigation.depositDays === null ? statement : { ...statement, days: investigation.depositDays };
    for (const code of codes.filter((c) => declared.includes(c))) (limits as Record<string, LimitStatement[]>)[code] = [code === 'INVESTIGATION_DEPOSIT' ? ofDeposit : statement];
    return { codes: codes.filter((c) => declared.includes(c)), limits };
  }
  if (envelope.purpose === 'FEE_ORDER') {
    // The ten days of each party to object to the fees, from its own service (art. 197), while they are not paid out.
    const order = envelope.documentId ? await db.expertFeeOrder.findUnique({ where: { documentId: envelope.documentId }, select: { investigationId: true, authorizedAt: true } }) : null;
    if (!order) return null;
    if (order.authorizedAt !== null) return { codes: [], limits: {} };
    return { codes: ['FEE_OBJECTION'], limits: { FEE_OBJECTION: [{ ...base, investigationId: order.investigationId, ...(extra.length > 0 ? { uncertainties: [...extra] } : {}) }] } };
  }
  // A limit the judge fixed runs by the days he fixed, from the day of the service (art. 77).
  if (envelope.fixedDays === null) return null;
  const fixedDate = addDays(moroccoDay(servedAt), envelope.fixedDays);
  // An order of the preparation (lot 4ح): its limit is its own, and none opens once it was met before its service was known.
  let ofOrder: Pick<LimitStatement, 'preparationOrderId'> = {};
  if (PREPARATION_PURPOSES.has(envelope.purpose)) {
    const order = envelope.documentId ? await db.preparationOrder.findUnique({ where: { documentId: envelope.documentId }, select: { id: true, completedAt: true, supersededAt: true } }) : null;
    if (!order) return null;
    if (order.completedAt !== null || order.supersededAt !== null) return { codes: [], limits: {} };
    ofOrder = { preparationOrderId: order.id };
  }
  const statement: LimitStatement = { ...base, ...ofOrder, fixedDate, ...(extra.length > 0 ? { uncertainties: [...extra] } : {}) };
  const limits: LimitStatements = {};
  for (const code of declared) (limits as Record<string, LimitStatement[]>)[code] = [statement];
  return { codes: [...declared], limits };
}

/** Adds what one envelope opens to what the act opens already. */
export function mergeStatements(into: { codes: DeadlineCode[]; limits: LimitStatements }, add: { codes: readonly DeadlineCode[]; limits: LimitStatements }): void {
  for (const code of add.codes) if (!into.codes.includes(code)) into.codes.push(code);
  for (const [code, statements] of Object.entries(add.limits) as [DeadlineCode, readonly LimitStatement[]][]) {
    (into.limits as Record<string, LimitStatement[]>)[code] = [...(into.limits[code] ?? []), ...statements];
  }
}

/**
 * The staff of an organisation told of what concerns it in a file: those whose role stands and whose account is enabled
 * (IR-42), within their scope: its supervisor, his deputy for service, and the staff of the unit the file is allocated to
 * (Phase 3, lot 7).
 */
export async function institutionStaff(tx: Tx, organizationId: string, caseFileId: string): Promise<string[]> {
  const allocation = await tx.organizationCaseAllocation.findUnique({ where: { organizationId_caseFileId: { organizationId, caseFileId } }, select: { unitId: true } });
  const staff = await tx.roleAssignment.findMany({ where: { ...USABLE_ROLE, organizationId }, select: { userId: true, role: true, organizationUnitId: true, serviceDeputy: true } });
  return [...new Set(staff.filter((s) => receivesInstitutionService(s, allocation?.unitId ?? null)).map((s) => s.userId))];
}

/** The accounts of a party that receive service now, and of which kind (arts. 625 to 627; decision 131). */
async function serviceAccounts(tx: Tx, caseFileId: string, partyId: string, personal = false): Promise<{ kind: OriginalServiceChannel; userIds: string[] }> {
  const p = await tx.caseParty.findFirstOrThrow({
    where: { id: partyId, caseFileId },
    select: {
      litigantUserId: true,
      eServiceAcceptedAt: true,
      organizationId: true,
      publicEntityKind: true,
      representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
    },
  });
  const party = await withServiceableAccounts(tx, {
    // Served on the party itself (art. 78; س106; lot 4د): never in its counsel's account.
    counselUserIds: personal ? [] : p.representations.map((r) => r.lawyerUserId),
    litigantUserId: p.litigantUserId,
    eServiceAccepted: p.eServiceAcceptedAt !== null,
    organizationId: p.organizationId,
    publicEntityKind: p.publicEntityKind,
  });
  const kind = originalServiceChannel(party);
  if (kind === 'COUNSEL_ACCOUNT') return { kind, userIds: [...new Set(party.counselUserIds)] };
  if (kind === 'LITIGANT_ACCOUNT' && party.litigantUserId) return { kind, userIds: [party.litigantUserId] };
  if (kind === 'INSTITUTION_ACCOUNT' && party.organizationId) {
    // Service is the deposit in the institutional account itself (art. 629), whoever is informed of it.
    return { kind, userIds: await institutionStaff(tx, party.organizationId, caseFileId) };
  }
  return { kind: 'BAILIFF', userIds: [] };
}

export interface DepositedEnvelope {
  readonly id: string;
  readonly partyId: string;
  readonly purpose: string;
  readonly documentId: string;
  readonly fixedDays: number | null;
  readonly personal?: boolean;
  readonly createdAt: Date;
}

export type DepositOutcome =
  | {
      readonly ok: true;
      /** the parties a summons was served on (setsParty) */
      readonly served: readonly string[];
      readonly onService: readonly DeadlineCode[];
      readonly limits: LimitStatements;
      readonly receipts: number;
    }
  | { readonly ok: false; readonly refusal: 'ACCOUNT_UNAVAILABLE' | 'SUMMONS_UNSIGNABLE' };

/** Deposits the envelopes given, dispatched electronically by «تنفيذ» in this transaction (art. 629). */
export async function depositElectronic(
  tx: Tx,
  input: { caseFileId: string; actor: EventActor; now: Date; legalBasis: LegalBasis; envelopes: readonly DepositedEnvelope[] },
): Promise<DepositOutcome> {
  const { caseFileId, actor, now, legalBasis } = input;
  const served: string[] = [];
  const opened = { codes: [] as DeadlineCode[], limits: {} as LimitStatements };
  if (input.envelopes.length === 0) return { ok: true, served, onService: [], limits: {}, receipts: 0 };
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  const number = `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
  for (const envelope of input.envelopes) {
    const accounts = await serviceAccounts(tx, caseFileId, envelope.partyId, envelope.personal ?? false);
    // «تنفيذ» checked it under a shared lock; an account lost since is refused, never served by a channel it has not.
    if (accounts.kind === 'BAILIFF' || accounts.userIds.length === 0) return { ok: false, refusal: 'ACCOUNT_UNAVAILABLE' };
    const provisional = accounts.kind !== 'COUNSEL_ACCOUNT';
    const changed = await tx.envelope.updateMany({ where: { id: envelope.id, status: 'DISPATCHED', channel: 'ELECTRONIC' }, data: { status: 'SERVED', servedAt: now } });
    if (changed.count !== 1) return { ok: false, refusal: 'SUMMONS_UNSIGNABLE' };
    const receiptNoticeId = randomUUID();
    // The kind of account it is issued in, written with it (F3-23): what the printed notice says.
    await tx.receiptNotice.create({ data: { id: receiptNoticeId, envelopeId: envelope.id, issuedAt: now, provisional, accountKind: accounts.kind } });
    await appendEvent(tx, {
      action: 'case.receipt-notice.issued',
      details: { caseFileId, envelopeId: envelope.id, partyId: envelope.partyId, receiptNoticeId, provisional, accounts: accounts.userIds.length },
      caseFileId,
      actor,
      legalBasis,
    });
    for (const userId of accounts.userIds) {
      await createNotification(tx, {
        userId,
        kind: 'LEGAL_NOTIFICATION',
        templateKey: envelope.purpose === 'BRIEF' ? await briefDeposited(tx, envelope.documentId) : (DEPOSITED_TEMPLATE[envelope.purpose] ?? 'notifications.case.deposited.warning'),
        params: { number },
        targetPath: `/cases/${caseFileId}`,
        caseFileId,
      });
      // Sent by the worker once the act committed: a message never tells of a deposit that did not happen.
      await enqueue(tx, 'case.deposit.sms', { userId, caseFileId });
    }
    await enqueue(tx, 'case.receipt-notice.print', { receiptNoticeId, legalBasis });

    if (envelope.purpose === SUMMONS_PURPOSE) {
      // The summons and its printed copy, if printed already, become the party's and the court's.
      const documents = await tx.document.findMany({
        where: { caseFileId, OR: [{ id: envelope.documentId }, { attestsDocumentId: envelope.documentId, docType: 'SUMMONS_COPY' }] },
        select: { id: true },
      });
      for (const doc of documents) {
        await tx.document.update({ where: { id: doc.id }, data: { visibility: 'ADDRESSEE', addresseePartyId: envelope.partyId } });
        await appendEvent(tx, { action: 'case.document.addressed', details: { caseFileId, documentId: doc.id, partyId: envelope.partyId }, caseFileId, actor, legalBasis });
      }
      served.push(envelope.partyId);
    }
    const statements = await serviceStatements(tx, envelope, now, { electronic: true, ...(provisional ? { uncertainties: [{ kind: 'RECEIPT_NOTICE' }] } : {}) });
    if (!statements) return { ok: false, refusal: 'SUMMONS_UNSIGNABLE' };
    mergeStatements(opened, statements);
  }
  return { ok: true, served, onService: opened.codes, limits: opened.limits, receipts: input.envelopes.length };
}

// ---------------------------------------------------------------------------
// The worker: the text message, and the receipt notice printed.

const t = translator('ar');

/** Sends the text message telling the holder of an account of a deposit in it (art. 629): information only. */
export async function sendDepositMessage(userId: string, caseFileId: string, context: { lastAttempt: boolean } = { lastAttempt: true }): Promise<void> {
  const db = getDb();
  const user = await db.user.findUnique({ where: { id: userId }, select: { phone: true, disabledAt: true } });
  const file = await db.caseFile.findUnique({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  if (!user || !file) return;
  // A message left unsent, for an account disabled or without a phone, is recorded too (lot 7, F3-40).
  if (user.disabledAt !== null || user.phone.trim() === '') {
    await appendStandaloneEvent({ action: 'case.deposit.sms.skipped', details: { caseFileId, userId, reason: user.disabledAt !== null ? 'ACCOUNT_DISABLED' : 'NO_PHONE' }, caseFileId });
    return;
  }
  // Its result is recorded (F3-21): the receipt notice does not say a message was sent before it was.
  try {
    await messaging().send({
      channel: 'SMS',
      recipientUserId: userId,
      recipientAddress: user.phone,
      templateKey: 'messages.sms.deposit',
      params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}` },
      holdsSecret: false,
    });
  } catch (error) {
    // One failure recorded, at the last attempt, not one per retry (F3-40).
    if (context.lastAttempt) await appendStandaloneEvent({ action: 'case.deposit.sms.failed', details: { caseFileId, userId }, caseFileId });
    throw error;
  }
  await appendStandaloneEvent({ action: 'case.deposit.sms.sent', details: { caseFileId, userId }, caseFileId });
}

const ACCOUNT_KIND: Readonly<Record<string, string>> = {
  COUNSEL_ACCOUNT: 'documents.receiptNotice.account.COUNSEL_ACCOUNT',
  LITIGANT_ACCOUNT: 'documents.receiptNotice.account.LITIGANT_ACCOUNT',
  INSTITUTION_ACCOUNT: 'documents.receiptNotice.account.INSTITUTION_ACCOUNT',
};

/**
 * Prints the receipt notice `receiptNoticeId` once, and joins it to the file for whoever reads the file, as a
 * delivery certificate is (art. 85; conception, line 263): the party, the document deposited, the kind of account,
 * the date and hour of the deposit, the hash of the document, and the provisional mark where it applies. No name of
 * an account holder, no code.
 */
export async function printReceiptNotice(receiptNoticeId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const notice = await db.receiptNotice.findUnique({
    where: { id: receiptNoticeId },
    select: {
      id: true,
      issuedAt: true,
      provisional: true,
      accountKind: true,
      documentId: true,
      envelope: {
        select: {
          caseFileId: true,
          partyId: true,
          purpose: true,
          documentId: true,
          party: { select: { displayName: true } },
          caseFile: { select: { number: true, code: true, year: true, nationalRef: true, court: { select: { name: true } } } },
        },
      },
    },
  });
  const depositedId = notice?.envelope.documentId;
  if (!notice || notice.documentId !== null || !depositedId) return;
  const { envelope } = notice;
  const deposited = await db.document.findUnique({ where: { id: depositedId }, select: { sha256: true } });
  if (!deposited) return;
  const file = envelope.caseFile;
  // As issued (F3-23); a notice issued before lot 6ج, from the account as it is now.
  const kind = notice.accountKind ?? (notice.provisional ? await accountKindAt(envelope.caseFileId, envelope.partyId) : 'COUNSEL_ACCOUNT');
  const when = t('documents.signedAt', { date: formatMoroccoDate(notice.issuedAt), time: formatMoroccoTime(notice.issuedAt) });
  const title = t('documents.title.receipt-notice');
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [file.court.name],
      title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(file.number)}/${String(file.code)}/${String(file.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: file.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(notice.issuedAt),
    },
    data: {
      intro: t('documents.receiptNotice.intro'),
      paragraphs: notice.provisional ? [{ text: t('documents.receiptNotice.provisional', { mark: t('common.provisionalValue') }) }] : [],
      rows: [
        { label: t('documents.receiptNotice.party'), value: envelope.party.displayName },
        { label: t('documents.receiptNotice.deposited'), value: t(depositedLabelKey(envelope.purpose)) },
        { label: t('documents.receiptNotice.account'), value: t(ACCOUNT_KIND[kind] ?? 'documents.receiptNotice.account.COUNSEL_ACCOUNT') },
        { label: t('documents.receiptNotice.at'), value: when },
      ],
      hashLabel: t('documents.receiptNotice.hash'),
      hash: deposited.sha256,
      closing: t('documents.receiptNotice.closing'),
    },
    signatures: [],
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(generate, context.signal);
  } catch (error) {
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'receipt-notice', errorClass: error.stage }, caseFileId: envelope.caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${envelope.caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The notice is locked: printed once, whatever runs at the same time.
    const [row] = await tx.$queryRaw<{ documentId: string | null }[]>`SELECT "documentId" FROM "ReceiptNotice" WHERE id = ${notice.id}::uuid FOR UPDATE`;
    if (!row || row.documentId !== null) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: envelope.caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'RECEIPT_NOTICE',
        title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: false,
        // The service of an order of the preparation is its party's and the court's (R4H-2; F4-24).
        ...serviceVisibility(envelope),
      },
      { legalBasis },
    );
    await tx.receiptNotice.update({ where: { id: notice.id }, data: { documentId: id } });
    await appendEvent(tx, { action: 'case.receipt-notice.printed', details: { caseFileId: envelope.caseFileId, receiptNoticeId: notice.id, documentId: id }, caseFileId: envelope.caseFileId, legalBasis });
  });
}

/** The kind of account a provisional receipt notice was issued in: the litigant's or the institution's. */
async function accountKindAt(caseFileId: string, partyId: string): Promise<string> {
  const party = await getDb().caseParty.findFirst({ where: { id: partyId, caseFileId }, select: { litigantUserId: true, eServiceAcceptedAt: true } });
  return party?.litigantUserId && party.eServiceAcceptedAt ? 'LITIGANT_ACCOUNT' : 'INSTITUTION_ACCOUNT';
}
