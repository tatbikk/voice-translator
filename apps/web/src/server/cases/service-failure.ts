import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ACTIONS, addressWithinDistrict, caseConditionHolds, formatMoroccoDate, formatMoroccoTime, type CaseSnapshot, type LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { translator } from '@/i18n/translate';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { isCardNumber, nationalIdDatabase } from '../registers/national-id';
import { districtRules } from '../rules/store';
import { clock } from '../clock';
import type { PrintContext } from './order-print';
import { depositedLabelKey, PREPARATION_PURPOSES } from './deposit';

// Impossible service (art. 86; Phase 3, lot 6ج; decision 105):
//   - «الاستعلام عن العنوان»: at the rapporteur's order, the address of a party whose service failed is looked up in the
//     database of the national identity card (arts. 86 and 610), through its replaceable interface, by its full card
//     number; the address found is added to the party, from that database; the events say only whether one came;
//   - «تحرير محضر تعذر التبليغ»: the notification clerk writes, signed, the minutes of the procedures done (art. 86,
//     third paragraph: «رقم الملف وطبيعة الطي ونتيجة الإجراءات المتخذة»); the worker prints them from the procedures
//     recorded, once per party;
//   - «إثبات استنفاد إجراءات التبليغ»: the rapporteur establishes it, signed, for a party not served (art. 86, fourth
//     paragraph: «بتت المحكمة»).
// Each act names its party; the core decided the act on the file, and the party must meet the act's conditions itself.

type Tx = Prisma.TransactionClient;

export const PartyBody = z.strictObject({ partyId: z.uuid() });
export const SignedPartyBody = z.strictObject({ partyId: z.uuid(), secret: z.string().min(1).max(200).optional() });

/** Whether the named party meets, alone, the conditions on parties of the act (the core's table). */
export function partyMeets(code: string, snapshot: CaseSnapshot, partyId: string, now: Date): boolean {
  const action = ACTIONS[code]?.procedure;
  const party = snapshot.parties.find((p) => p.partyId === partyId);
  if (!action || !party) return false;
  const alone: CaseSnapshot = { ...snapshot, parties: [party] };
  return action.when.filter((c) => 'anyParty' in c).every((c) => caseConditionHolds(c, alone, now));
}

export type LookupResult = 'FOUND' | 'NOT_FOUND' | 'NO_CARD';

/**
 * «الاستعلام عن العنوان»: returns what came of it. The database answers the full number of a national card only: a
 * party without one (a legal person, no number, or a number not in the card's form) is not looked up, and the
 * look-up is recorded as impossible, which the minutes say, never as «no address found» (review of lot 6ج, R6C-1).
 */
export async function lookUpAddress(
  tx: Tx,
  input: { caseFileId: string; partyId: string; actor: EventActor; now: Date; legalBasis: LegalBasis },
): Promise<{ found: boolean; result: LookupResult }> {
  const { caseFileId, partyId, actor, now, legalBasis } = input;
  const party = await tx.caseParty.findFirstOrThrow({ where: { id: partyId, caseFileId }, select: { idNumber: true, personKind: true } });
  const card = party.personKind === 'NATURAL' && party.idNumber && isCardNumber(party.idNumber) ? party.idNumber : null;
  const found = card ? await nationalIdDatabase().lookup(card) : null;
  if (found) {
    // Whether it lies within the district of the file's court, from the districts table in force, as at registration
    // (IR-08; lot 7, F3-38): unknown when the table does not hold the locality.
    const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { court: { select: { code: true } } } });
    const districts = await districtRules(now);
    const withinCourtDistrict = found.locality ? addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality: found.locality } }) : null;
    await tx.partyAddress.create({
      data: { id: randomUUID(), partyId, kind: 'DOMICILE', value: found.address, source: 'NATIONAL_ID_DATABASE', locality: found.locality, withinCourtDistrict, validFrom: now },
    });
  }
  const result: LookupResult = !card ? 'NO_CARD' : found ? 'FOUND' : 'NOT_FOUND';
  await appendEvent(tx, { action: 'case.address.looked-up', details: { caseFileId, partyId, result }, caseFileId, actor, legalBasis });
  return { found: found !== null, result };
}

/** What the minutes say of a look-up, by what came of it. */
export function lookupResultKey(result: unknown): string {
  return result === 'FOUND' ? 'documents.serviceMinutes.lookupFound' : result === 'NO_CARD' ? 'documents.serviceMinutes.lookupImpossible' : 'documents.serviceMinutes.lookupNone';
}

/** «تحرير محضر تعذر التبليغ»: recorded now, printed by the worker. */
export async function writeMinutes(tx: Tx, input: { caseFileId: string; partyId: string; actor: EventActor; legalBasis: LegalBasis }): Promise<void> {
  const { caseFileId, partyId, actor, legalBasis } = input;
  await appendEvent(tx, { action: 'case.service.minuted', details: { caseFileId, partyId }, caseFileId, actor, legalBasis });
  await enqueue(tx, 'case.service-minutes.print', { caseFileId, partyId, legalBasis });
}

/** «إثبات استنفاد إجراءات التبليغ». */
export async function establishExhausted(tx: Tx, input: { caseFileId: string; partyId: string; actor: EventActor; legalBasis: LegalBasis }): Promise<void> {
  await appendEvent(tx, { action: 'case.service.exhausted', details: { caseFileId: input.caseFileId, partyId: input.partyId }, caseFileId: input.caseFileId, actor: input.actor, legalBasis: input.legalBasis });
}

const t = translator('ar');

const RESULT_KEY: Readonly<Record<string, string>> = {
  SERVED: 'documents.serviceMinutes.result.SERVED',
  REFUSED: 'documents.serviceMinutes.result.REFUSED',
  FAILED_UNKNOWN: 'documents.serviceMinutes.result.FAILED_UNKNOWN',
  FAILED_MOVED: 'documents.serviceMinutes.result.FAILED_MOVED',
  CERTIFICATE_FILED: 'documents.serviceMinutes.result.CERTIFICATE_FILED',
};

/**
 * Prints the minutes of impossible service of a party once, from the procedures recorded, and joins them to the file:
 * the file's number, the nature of each envelope, its channel and the result of each procedure (the certificates as
 * the rapporteur drew them, the look-up of the address and whether one came). No name of a recipient, no address.
 */
export async function printServiceMinutes(caseFileId: string, partyId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const printed = await db.event.findFirst({ where: { caseFileId, action: 'case.service-minutes.printed', details: { path: ['partyId'], equals: partyId } }, select: { id: true } });
  if (printed) return;
  const file = await db.caseFile.findUnique({ where: { id: caseFileId }, select: { number: true, code: true, year: true, nationalRef: true, court: { select: { name: true } } } });
  const party = await db.caseParty.findFirst({ where: { id: partyId, caseFileId }, select: { displayName: true } });
  if (!file || !party) return;
  const envelopes = await db.envelope.findMany({
    where: { caseFileId, partyId, status: { notIn: ['READY', 'SUPERSEDED'] } },
    orderBy: [{ dispatchedAt: 'asc' }, { id: 'asc' }],
    select: { purpose: true, channel: true, status: true, dispatchedAt: true, certificate: { select: { occurredAt: true } } },
  });
  const lookups = await db.event.findMany({ where: { caseFileId, action: 'case.address.looked-up', details: { path: ['partyId'], equals: partyId } }, orderBy: { occurredAt: 'asc' }, select: { occurredAt: true, details: true } });
  // The minutes bear the date of their signature and the name of their signer, not the date of their printing (lot 7, F3-39).
  const minuted = await db.event.findFirst({ where: { caseFileId, action: 'case.service.minuted', details: { path: ['partyId'], equals: partyId } }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true, actorUserId: true } });
  const signer = minuted?.actorUserId ? await db.user.findUnique({ where: { id: minuted.actorUserId }, select: { fullName: true } }) : null;
  // A look-up asked of the simulated database is marked so (F3-39).
  const simulatedLookup = lookups.some((l) => (l.details as { result?: unknown } | null)?.result !== 'NO_CARD') && nationalIdDatabase().component.implementation === 'simulated';
  const at = (d: Date) => t('documents.signedAt', { date: formatMoroccoDate(d), time: formatMoroccoTime(d) });
  const rows: { label: string; value: string }[] = [{ label: t('documents.serviceMinutes.party'), value: party.displayName }];
  for (const e of envelopes) {
    rows.push({
      // The minutes are read by every party: an order of the preparation is named no further (PH4-R-2).
      label: `${t(PREPARATION_PURPOSES.has(e.purpose) ? 'documents.serviceMinutes.preparationOrder' : depositedLabelKey(e.purpose))} — ${t(`documents.serviceMinutes.channel.${e.channel}`)}`,
      value: `${e.dispatchedAt ? at(e.dispatchedAt) : ''} — ${t(RESULT_KEY[e.status] ?? 'documents.serviceMinutes.result.PENDING')}${e.certificate?.occurredAt ? ` (${at(e.certificate.occurredAt)})` : ''}`,
    });
  }
  for (const lookup of lookups) {
    const result = (lookup.details as { result?: unknown } | null)?.result;
    const marked = result !== 'NO_CARD' && simulatedLookup ? ` (${t('documents.serviceMinutes.simulatedSource')})` : '';
    rows.push({ label: t('documents.serviceMinutes.lookup'), value: `${at(lookup.occurredAt)} — ${t(lookupResultKey(result))}${marked}` });
  }
  if (signer) rows.push({ label: t('documents.serviceMinutes.signer'), value: signer.fullName });
  const signedAt = minuted?.occurredAt ?? clock.now();
  const title = t('documents.title.service-minutes');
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
      date: formatMoroccoDate(signedAt),
    },
    data: { intro: t('documents.serviceMinutes.intro'), paragraphs: [], rows, hashLabel: '', hash: '', closing: t('documents.serviceMinutes.closing') },
    signatures: [],
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(generate, context.signal);
  } catch (error) {
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'service-minutes', errorClass: error.stage }, caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The file is locked: the minutes of a party are printed once, whatever runs at the same time.
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    const again = await tx.event.findFirst({ where: { caseFileId, action: 'case.service-minutes.printed', details: { path: ['partyId'], equals: partyId } }, select: { id: true } });
    if (again) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'SERVICE_MINUTES',
        title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: simulatedLookup,
        visibility: 'CASE',
      },
      { legalBasis },
    );
    await appendEvent(tx, { action: 'case.service-minutes.printed', details: { caseFileId, partyId, documentId: id }, caseFileId, legalBasis });
  });
}

/**
 * The minutes signed and never printed, after their printing failed for good (lot 7, F3-39): put back in the queue, once
 * no job of theirs is waiting or running. The worker runs it on a slow period, so that a lasting failure is not retried
 * every minute.
 */
export async function reprintMissingMinutes(limit = 25): Promise<number> {
  const db = getDb();
  const minuted = await db.event.findMany({
    where: { action: 'case.service.minuted', occurredAt: { lt: new Date(clock.now().getTime() - 10 * 60_000) } },
    orderBy: { seq: 'desc' },
    take: 500,
    select: { caseFileId: true, details: true, legalBasis: true },
  });
  let queued = 0;
  for (const event of minuted) {
    if (queued >= limit) break;
    const partyId = (event.details as { partyId?: unknown } | null)?.partyId;
    if (!event.caseFileId || typeof partyId !== 'string') continue;
    const printed = await db.event.findFirst({ where: { caseFileId: event.caseFileId, action: 'case.service-minutes.printed', details: { path: ['partyId'], equals: partyId } }, select: { seq: true } });
    if (printed) continue;
    const live = await db.job.findFirst({
      where: { type: 'case.service-minutes.print', status: { in: ['PENDING', 'RUNNING'] }, payload: { path: ['partyId'], equals: partyId } },
      select: { id: true },
    });
    if (live) continue;
    const legalBasis = (event.legalBasis as LegalBasis | null) ?? undefined;
    await enqueue(null, 'case.service-minutes.print', { caseFileId: event.caseFileId, partyId, ...(legalBasis ? { legalBasis } : {}) });
    queued += 1;
  }
  return queued;
}
