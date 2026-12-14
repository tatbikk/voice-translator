import 'server-only';
import { randomInt } from 'node:crypto';
import { SECURITY_POLICY, formatMoroccoDate, formatMoroccoTime, lawArticles } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { revokeSession } from '../auth/sessions';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { hmacHex, sessionKey } from '../keys';
import { log } from '../log';
import { messaging } from '../messaging';
import { createNotification } from '../notifications/service';

// The litigant's space (art. 627; conception, line 399; Phase 3, lot 7):
//   - a confirmation code of six digits verifies an e-mail or a phone: sent through the messaging interface, kept as
//     its MAC only, valid for minutes, a few attempts per code, a few sends per hour and day; a newer code voids the
//     older; it never reaches an answer, an event or the log;
//   - «قبول التبليغ الإلكتروني» once from the account, carried to every party linked to it that had not accepted;
//   - «تغيير العنوان أو الهاتف»: nothing changes before the code sent to the new value is confirmed; then the account,
//     the platform address of its linked parties (the former superseded), a receipt with its instant, and a word to
//     the former value (art. 627, paragraph 2: «لا يعتد بأي تغيير… لم يتم الإشعار به… بالمنصة الإلكترونية»).

type Tx = Prisma.TransactionClient;
export type ContactChannel = 'EMAIL' | 'PHONE';
type Purpose = 'VERIFY' | 'CHANGE' | 'ORGANIZATION';

const P = SECURITY_POLICY.contactVerification;
const HOUR = 3_600_000;
const messageChannel = (channel: ContactChannel): 'EMAIL' | 'SMS' => (channel === 'EMAIL' ? 'EMAIL' : 'SMS');
const codeMac = (verificationId: string, code: string) => hmacHex(sessionKey('contact-code'), `${verificationId}|${code}`);
export const normaliseContact = (channel: ContactChannel, value: string) => (channel === 'EMAIL' ? value.trim().toLowerCase() : value.trim());

export type IssueOutcome =
  | { readonly ok: true; readonly verificationId: string; readonly organizationContactId?: string }
  | { readonly ok: false; readonly refusal: 'TOO_MANY_CODES' };

/**
 * Issues a code for the value given, after voiding the pending codes of the same account, purpose and channel; the
 * message goes out once the transaction is written. The caller has authorized the act.
 */
export async function issueContactCode(input: {
  readonly userId: string;
  readonly purpose: Purpose;
  readonly channel: ContactChannel;
  readonly value: string;
  readonly organizationContactId?: string | null;
  /**
   * A new contact of this organisation, created in the code's own transaction once the limit of sends is checked, and
   * recorded by its own event with identifiers alone (lot 8, F3-44): past the limit, nothing is written.
   */
  readonly newOrganizationContact?: { readonly organizationId: string };
  readonly actor: EventActor;
  readonly clientIdHash?: string | null;
  /** the session that asked: the simulated outbox shows a non-demo account's code to it alone */
  readonly sessionId?: string | null;
}): Promise<IssueOutcome> {
  const now = clock.now();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const value = normaliseContact(input.channel, input.value);
  const issued = await eventTransaction(async (tx): Promise<IssueOutcome & { expiresAt?: Date }> => {
    // One account's sends are serialised, so that the limit is not passed by requests at the same instant.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId}::uuid FOR UPDATE`;
    const lastHour = await tx.contactVerification.count({ where: { userId: input.userId, createdAt: { gte: new Date(now.getTime() - HOUR) } } });
    const lastDay = await tx.contactVerification.count({ where: { userId: input.userId, createdAt: { gte: new Date(now.getTime() - 24 * HOUR) } } });
    if (lastHour >= P.sendsPerHour || lastDay >= P.sendsPerDay) return { ok: false, refusal: 'TOO_MANY_CODES' };
    let organizationContactId = input.organizationContactId ?? null;
    if (input.newOrganizationContact) {
      const { organizationId } = input.newOrganizationContact;
      const contact = await tx.organizationContact.create({
        data: { organizationId, channel: input.channel === 'EMAIL' ? 'EMAIL' : 'SMS', value, createdByUserId: input.userId, createdAt: now },
      });
      organizationContactId = contact.id;
      await appendEvent(tx, {
        action: 'organization.contact.added',
        details: { organizationId, contactId: contact.id, channel: input.channel },
        actor: input.actor,
        clientIdHash: input.clientIdHash ?? null,
        legalBasis: lawArticles(626),
      });
    }
    await tx.contactVerification.updateMany({
      where: { userId: input.userId, purpose: input.purpose, channel: messageChannel(input.channel), consumedAt: null, voidedAt: null },
      data: { voidedAt: now },
    });
    const row = await tx.contactVerification.create({
      data: {
        userId: input.userId,
        purpose: input.purpose,
        channel: messageChannel(input.channel),
        value,
        organizationContactId,
        codeMac: '0'.repeat(64),
        createdAt: now,
        expiresAt: new Date(now.getTime() + P.ttlMs),
      },
    });
    await tx.contactVerification.update({ where: { id: row.id }, data: { codeMac: codeMac(row.id, code) } });
    await appendEvent(tx, {
      action: 'account.contact.code-sent',
      details: { userId: input.userId, purpose: input.purpose, channel: input.channel },
      actor: input.actor,
      clientIdHash: input.clientIdHash ?? null,
    });
    return { ok: true, verificationId: row.id, expiresAt: row.expiresAt, ...(organizationContactId !== null ? { organizationContactId } : {}) };
  });
  if (!issued.ok) return issued;
  await messaging().send({
    channel: messageChannel(input.channel),
    recipientUserId: input.userId,
    recipientAddress: value,
    templateKey: input.channel === 'EMAIL' ? 'messages.email.contactCode' : 'messages.sms.contactCode',
    params: { code },
    holdsSecret: true,
    expiresAt: issued.expiresAt ?? null,
    visibleToSessionId: input.sessionId ?? null,
  });
  return { ok: true, verificationId: issued.verificationId, ...(issued.organizationContactId ? { organizationContactId: issued.organizationContactId } : {}) };
}

export type CheckOutcome = { readonly ok: true; readonly value: string; readonly organizationContactId: string | null } | { readonly ok: false; readonly refusal: 'CONTACT_CODE_INVALID' };

/**
 * Checks a code against the newest pending verification of the account, purpose and channel, in the caller's
 * transaction: a wrong code counts an attempt, which stays written though the act fails. A code expired, voided,
 * used, or past its attempts is invalid; the answer never says which.
 */
export async function checkContactCode(
  tx: Tx,
  input: { readonly userId: string; readonly purpose: Purpose; readonly channel: ContactChannel; readonly code: string; readonly organizationContactId?: string; readonly actor: EventActor },
): Promise<CheckOutcome> {
  const now = clock.now();
  const pending = await tx.contactVerification.findFirst({
    where: {
      userId: input.userId,
      purpose: input.purpose,
      channel: messageChannel(input.channel),
      consumedAt: null,
      voidedAt: null,
      ...(input.organizationContactId ? { organizationContactId: input.organizationContactId } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!pending) return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
  await tx.$queryRaw`SELECT id FROM "ContactVerification" WHERE id = ${pending.id}::uuid FOR UPDATE`;
  const row = await tx.contactVerification.findUniqueOrThrow({ where: { id: pending.id } });
  const usable = row.consumedAt === null && row.voidedAt === null && row.expiresAt.getTime() > now.getTime() && row.attempts < P.maxAttempts;
  // A code spent, expired or voided is refused without a write nor an event: a flood of guesses fills nothing (R7-3).
  if (!usable) return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
  if (!safeEqualHex(codeMac(row.id, input.code), row.codeMac)) {
    const attempts = row.attempts + 1;
    await tx.contactVerification.update({ where: { id: row.id }, data: { attempts } });
    await appendEvent(tx, {
      action: 'account.contact.code-refused',
      details: { userId: input.userId, purpose: input.purpose, channel: input.channel, attempts },
      actor: input.actor,
    });
    return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
  }
  await tx.contactVerification.update({ where: { id: row.id }, data: { consumedAt: now } });
  return { ok: true, value: row.value, organizationContactId: row.organizationContactId };
}

/**
 * Whether a code of the account, purpose and channel can still be tried, read before the transaction: a request that
 * cannot succeed takes no lock of the event log (review of lot 7, R7-3).
 */
export async function codeOpen(userId: string, purpose: Purpose, channel: ContactChannel, organizationContactId?: string): Promise<boolean> {
  const row = await getDb().contactVerification.findFirst({
    where: {
      userId,
      purpose,
      channel: messageChannel(channel),
      consumedAt: null,
      voidedAt: null,
      expiresAt: { gt: clock.now() },
      attempts: { lt: P.maxAttempts },
      ...(organizationContactId ? { organizationContactId } : {}),
    },
    select: { id: true },
  });
  return row !== null;
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// The account's own contact details

/** Sends a code to the account's current e-mail or phone. */
export async function sendVerification(userId: string, channel: ContactChannel, actor: EventActor, clientIdHash: string, sessionId: string): Promise<IssueOutcome> {
  const user = await getDb().user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, phone: true } });
  return issueContactCode({ userId, purpose: 'VERIFY', channel, value: channel === 'EMAIL' ? user.email : user.phone, actor, clientIdHash, sessionId });
}

/** Confirms the code of the account's current e-mail or phone: it is verified, unless it changed in between. */
export async function confirmVerification(userId: string, channel: ContactChannel, code: string, actor: EventActor): Promise<{ ok: true } | { ok: false; refusal: 'CONTACT_CODE_INVALID' }> {
  if (!(await codeOpen(userId, 'VERIFY', channel))) return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const checked = await checkContactCode(tx, { userId, purpose: 'VERIFY', channel, code, actor });
    if (!checked.ok) return checked;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, phone: true } });
    const current = normaliseContact(channel, channel === 'EMAIL' ? user.email : user.phone);
    if (current !== checked.value) return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
    const now = clock.now();
    await tx.user.update({ where: { id: userId }, data: channel === 'EMAIL' ? { emailVerifiedAt: now } : { phoneVerifiedAt: now } });
    await appendEvent(tx, { action: 'account.contact.verified', details: { userId, channel }, actor });
    return { ok: true };
  });
}

export type AcceptOutcome = { readonly ok: true; readonly acceptedAt: Date; readonly parties: number } | { readonly ok: false; readonly refusal: 'CONTACT_NOT_VERIFIED' | 'E_SERVICE_ALREADY_ACCEPTED' };

/**
 * «قبول التبليغ الإلكتروني» (art. 627), once from the account, after both channels are verified: written in the
 * account and in every party linked to it that had not accepted, with the same instant. Envelopes already prepared
 * keep the channel they were prepared for.
 */
export async function acceptElectronicService(userId: string, actor: EventActor, clientIdHash: string): Promise<AcceptOutcome> {
  return eventTransaction(async (tx) => {
    // Under the lock «تنفيذ» takes in share on the accounts it serves in (dispatch.ts).
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerifiedAt: true, phoneVerifiedAt: true, eServiceAcceptedAt: true } });
    if (user.eServiceAcceptedAt) return { ok: false, refusal: 'E_SERVICE_ALREADY_ACCEPTED' };
    if (!user.emailVerifiedAt || !user.phoneVerifiedAt) return { ok: false, refusal: 'CONTACT_NOT_VERIFIED' };
    const now = clock.now();
    await tx.user.update({ where: { id: userId }, data: { eServiceAcceptedAt: now } });
    const { count } = await tx.caseParty.updateMany({ where: { litigantUserId: userId, eServiceAcceptedAt: null }, data: { eServiceAcceptedAt: now } });
    await appendEvent(tx, { action: 'litigant.e-service.accepted', details: { userId, parties: count }, actor, clientIdHash, legalBasis: lawArticles(627) });
    return { ok: true, acceptedAt: now, parties: count };
  });
}

/** Sends a code to the new value of the account's e-mail or phone; nothing changes yet. */
export async function sendChange(userId: string, channel: ContactChannel, value: string, actor: EventActor, clientIdHash: string, sessionId: string): Promise<IssueOutcome> {
  return issueContactCode({ userId, purpose: 'CHANGE', channel, value, actor, clientIdHash, sessionId });
}

export type ChangeOutcome = { readonly ok: true; readonly changedAt: Date } | { readonly ok: false; readonly refusal: 'CONTACT_CODE_INVALID' | 'EMAIL_TAKEN' };

/** Confirms the code of the new value: the change, its receipt, the parties' platform address, the former value told. */
export async function confirmChange(userId: string, channel: ContactChannel, code: string, actor: EventActor, clientIdHash: string, sessionId: string): Promise<ChangeOutcome> {
  if (!(await codeOpen(userId, 'CHANGE', channel))) return { ok: false, refusal: 'CONTACT_CODE_INVALID' };
  const outcome = await eventTransaction(async (tx): Promise<ChangeOutcome & { former?: string }> => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const checked = await checkContactCode(tx, { userId, purpose: 'CHANGE', channel, code, actor });
    if (!checked.ok) return checked;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, phone: true } });
    const former = channel === 'EMAIL' ? user.email : user.phone;
    if (channel === 'EMAIL') {
      const taken = await tx.user.findFirst({ where: { email: { equals: checked.value, mode: 'insensitive' }, NOT: { id: userId } }, select: { id: true } });
      if (taken) return { ok: false, refusal: 'EMAIL_TAKEN' };
    }
    const now = clock.now();
    await tx.user.update({
      where: { id: userId },
      data: channel === 'EMAIL' ? { email: checked.value, emailVerifiedAt: now } : { phone: checked.value, phoneVerifiedAt: now },
    });
    // The platform address of the linked parties: the former superseded, the new one from now (art. 627, paragraph 2).
    const kind = channel === 'EMAIL' ? 'ELECTRONIC' : 'PHONE';
    const parties = await tx.caseParty.findMany({ where: { litigantUserId: userId }, select: { id: true } });
    for (const party of parties) {
      await tx.partyAddress.updateMany({ where: { partyId: party.id, kind, source: 'PLATFORM', supersededAt: null }, data: { supersededAt: now } });
      await tx.partyAddress.create({ data: { partyId: party.id, kind, value: checked.value, source: 'PLATFORM', validFrom: now } });
    }
    await createNotification(tx, {
      userId,
      kind: 'INFORMATION',
      templateKey: 'notifications.contactChanged',
      params: { date: formatMoroccoDate(now), time: formatMoroccoTime(now) },
      targetPath: '/account',
    });
    await appendEvent(tx, { action: 'account.contact.changed', details: { userId, channel, parties: parties.length }, actor, clientIdHash, legalBasis: lawArticles(627) });
    // Every other session of the account ends: whoever changed the second factor or the login from a session left open
    // elsewhere does not keep the others (review of lot 7, R7-2).
    const others = await tx.session.findMany({ where: { userId, revokedAt: null, NOT: { id: sessionId } }, select: { id: true } });
    for (const other of others) await revokeSession(tx, other.id, 'CONTACT_CHANGED');
    return { ok: true, changedAt: now, former };
  });
  if (outcome.ok && outcome.former) {
    // A word to the former value, so that a change made by another is known to the holder.
    try {
      await messaging().send({
        channel: messageChannel(channel),
        recipientUserId: userId,
        recipientAddress: outcome.former,
        templateKey: channel === 'EMAIL' ? 'messages.email.contactChanged' : 'messages.sms.contactChanged',
        params: { date: formatMoroccoDate(outcome.changedAt), time: formatMoroccoTime(outcome.changedAt) },
        holdsSecret: false,
      });
    } catch (error) {
      log.warn('contact change notice failed', { userId, errorClass: (error as Error).name });
    }
  }
  return outcome.ok ? { ok: true, changedAt: outcome.changedAt } : outcome;
}
