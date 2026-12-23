import 'server-only';
import { AUTOMATIC_TRANSITIONS, automaticTransitionsAfter, deemedServiceDue, lawArticles, SERVICE_ENVELOPE_PURPOSES, type TimeLimitRule, type TimeLimitUncertainty } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import { log } from '../log';
import { NoRuleInForceError, timeLimitRules } from '../rules/store';
import { serviceStatements } from './deposit';
import { applyDeclaredEffects, DeclaredEffectError, type LimitStatements } from './effects';
import { caseSnapshot } from './snapshot';
import { reachOf, SUMMONS_REACH } from './summons';

// The tenth day after a refusal (art. 85: «يعتبر الاستدعاء مسلما تسليما صحيحا ومنتجا لآثاره القانونية، في اليوم العاشر
// الموالي لتاريخ الرفض»; Phase 3, lot 6ج). The worker, every minute, looks at the envelopes whose refusal the rapporteur
// drew (decision 142) and whose tenth day, counted from the date of that refusal, has come, and applies to each, once, the automatic
// transition the table declares (auto.service.deemed, no actor): the envelope deemed served on that day, the party of
// a summons DEEMED_SERVED, the limit of the tenth day met, and what the service of the envelope opens, from that day,
// marked with what the deemed service relied on (decision 78). Then the transitions that follow it (auto.service.complete).

const DEEMED = 'auto.service.deemed';
const TENTH_DAY = 'DEEMED_SERVICE_AFTER_REFUSAL';
/**
 * The envelopes that serve one document each: another brief or another order served later is not this one, whose refusal
 * keeps its tenth day (F4-10; review of lot 4د, R4D-1). A summons and a warning are replaced by the later one.
 */
const SERVED_BY_DOCUMENT: readonly string[] = ['BRIEF', 'READY_NOTICE', 'REPLY_ORDER', 'INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT', 'FEE_ORDER', 'PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING'];

/** Applies the deemed service of every envelope whose tenth day has come; returns how many. */
export async function runDeemedServices(now: Date): Promise<number> {
  // The oldest refusals first, so that the due are never held back by the not yet due (review of lot 6ج, R6C-7); never
  // for a party whose service was exhausted (R6C-3), nor one served by an envelope of the same purpose AFTER this
  // refusal (lot 7, F3-36; a service before it holds nothing back: review of lot 7, R7-1), nor in a file whose status
  // the transition does not take (R7-4): the core would refuse them each minute, and they would hold back the others.
  // Never a summons superseded by «إعادة الاستدعاء», nor one whose hearing the file left before its time (lot 4أ, F3-47); nor, once its
  // hearing came, one whose tenth day did not come before it (F4-03): the nine days leave out all the core would refuse each minute, save a refusal
  // whose tenth day falls less than a day after the hearing's hour.
  const transition = AUTOMATIC_TRANSITIONS.find((t) => t.code === DEEMED);
  if (!transition) throw new Error(`${DEEMED} is not a transition of the core`);
  const statuses = [...transition.statuses];
  const rows = await getDb().$queryRaw<{ id: string; caseFileId: string; partyId: string; purpose: string; documentId: string | null; occurredAt: Date }[]>`
    SELECT e."id", e."caseFileId", e."partyId", e."purpose", e."documentId", c."occurredAt"
      FROM "Envelope" e
      JOIN "DeliveryCertificate" c ON c."envelopeId" = e."id"
      JOIN "CaseParty" p ON p."id" = e."partyId"
      JOIN "CaseFile" f ON f."id" = e."caseFileId"
     WHERE e."status" = 'REFUSED'
       AND e."deemedServedAt" IS NULL
       AND e."purpose" = ANY(${[...SERVICE_ENVELOPE_PURPOSES]}::text[])
       AND c."occurredAt" IS NOT NULL
       AND NOT ('SERVICE_EXHAUSTED' = ANY(p."facts"))
       AND e."supersededAt" IS NULL
       AND NOT e."hearingLeft"
       AND NOT EXISTS (SELECT 1 FROM "Hearing" h WHERE h."id" = e."hearingId" AND h."startsAt" <= ${now} AND c."occurredAt" + interval '9 days' >= h."startsAt")
       AND f."status"::text = ANY(${statuses}::text[])
       AND NOT EXISTS (
         SELECT 1 FROM "Envelope" later
          WHERE later."partyId" = e."partyId" AND later."purpose" = e."purpose"
            AND (e."purpose" <> ALL(${[...SERVED_BY_DOCUMENT]}::text[]) OR later."documentId" = e."documentId")
            AND (later."servedAt" > c."occurredAt" OR later."deemedServedAt" > c."occurredAt"))
     ORDER BY c."occurredAt" ASC, e."id" ASC
     LIMIT 200`;
  let done = 0;
  for (const envelope of rows) {
    const refusedAt = envelope.occurredAt;
    try {
      // The tenth day from the date of this refusal, by the rule in force on it, never extended (decision 78; review
      // of lot 6ج, R6C-2 and R6C-6).
      const rule = (await timeLimitRules(refusedAt)).rules.find((r) => r.code === TENTH_DAY);
      if (!rule) continue;
      // Whether it is due is the core's (F3-41): on the tenth day, never for a party served by a later envelope before
      // it (F3-36), whose time to appear already runs from that service.
      const servedAfterRefusal = await servedLater(getDb(), { ...envelope, refusedAt });
      if (!deemedServiceDue({ refusedAt, rule, now, partyFacts: [], servedAfterRefusal }).due) continue;
      if (await deem(envelope.id, envelope.caseFileId, refusedAt, rule, now)) done += 1;
    } catch (error) {
      // One file's failure never stops the others; it is logged with its class, never its content, and recorded once
      // in the event log of the file, so that the court sees it (F3-37).
      const reason = error instanceof DeclaredEffectError ? error.reason : error instanceof NoRuleInForceError ? 'NO_RULE_IN_FORCE' : (error as Error).name;
      log.warn('deemed service failed', { envelopeId: envelope.id, errorClass: reason });
      await recordFailureOnce(envelope.caseFileId, envelope.id, reason);
    }
  }
  return done;
}

/** Whether the party was served after the refusal by another envelope of the same purpose (F3-36), of the same document where each serves one (F4-10). */
async function servedLater(
  db: Pick<Prisma.TransactionClient, 'envelope'>,
  refused: { readonly caseFileId: string; readonly partyId: string; readonly purpose: string; readonly documentId: string | null; readonly refusedAt: Date },
): Promise<boolean> {
  const { caseFileId, partyId, purpose, documentId, refusedAt } = refused;
  const later = await db.envelope.findFirst({
    where: { caseFileId, partyId, purpose, ...(SERVED_BY_DOCUMENT.includes(purpose) ? { documentId } : {}), OR: [{ servedAt: { gt: refusedAt } }, { deemedServedAt: { gt: refusedAt } }] },
    select: { id: true },
  });
  return later !== null;
}

/** The failure of an envelope's deemed service, recorded once in the file's event log (F3-37). */
async function recordFailureOnce(caseFileId: string, envelopeId: string, reason: string): Promise<void> {
  try {
    const already = await getDb().event.findFirst({ where: { action: 'case.service.deemed-failed', caseFileId, details: { path: ['envelopeId'], equals: envelopeId } }, select: { seq: true } });
    if (already) return;
    await appendStandaloneEvent({ action: 'case.service.deemed-failed', details: { caseFileId, envelopeId, reason: reason.slice(0, 96).replace(/[^A-Za-z0-9_.:\-/[\]]/g, '_') }, caseFileId });
  } catch (error) {
    log.warn('deemed service failure not recorded', { envelopeId, errorClass: (error as Error).name });
  }
}

async function deem(envelopeId: string, caseFileId: string, refusedAt: Date, rule: TimeLimitRule, now: Date): Promise<boolean> {
  const transition = AUTOMATIC_TRANSITIONS.find((t) => t.code === DEEMED);
  if (!transition) throw new Error(`${DEEMED} is not a transition of the core`);
  const legalBasis = lawArticles(...transition.articles);
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${envelopeId}::uuid FOR UPDATE`;
    const envelope = await tx.envelope.findUnique({
      where: { id: envelopeId },
      select: { partyId: true, status: true, createdAt: true, deemedServedAt: true, fixedDays: true, documentId: true, personal: true, ...SUMMONS_REACH },
    });
    if (!envelope || envelope.status !== 'REFUSED' || envelope.deemedServedAt !== null) return false;
    // Read again under the locks: no effect from a summons superseded or whose hearing the file left before its time (F3-47).
    const reach = reachOf(envelope, now);
    if (reach === 'BARRED') return false;
    const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
    if (!snapshot || !transition.statuses.includes(snapshot.status)) return false;
    // Never a party whose service the rapporteur established exhausted (review of lot 6ج, R6C-3), nor one served after
    // the refusal (F3-36): read again under the lock, the core deciding.
    const partyFacts = snapshot.parties.find((p) => p.partyId === envelope.partyId)?.facts ?? [];
    const servedAfterRefusal = await servedLater(tx, { ...envelope, caseFileId, refusedAt });
    const due = deemedServiceDue({ refusedAt, rule, now, partyFacts, servedAfterRefusal });
    if (!due.due) return false;
    const tenth = due.tenth;
    const deemedAt = tenth.at;
    // Its hearing came: the tenth day counts if it came first, and opens no time to appear at it (F4-03; art. 88; س128).
    if (reach === 'PAST' && envelope.hearing && deemedAt.getTime() >= envelope.hearing.startsAt.getTime()) return false;
    await tx.envelope.update({ where: { id: envelopeId }, data: { deemedServedAt: deemedAt } });
    await appendEvent(tx, { action: 'case.service.deemed', details: { caseFileId, envelopeId, partyId: envelope.partyId }, caseFileId, actor: null, legalBasis });
    // The tenth day is a value the text does not settle (decision 78; open question 46): what it opens says so, by the
    // rule in force on the refusal.
    const uncertainties: TimeLimitUncertainty[] = [...tenth.uncertainties];
    const opened = reach === 'PAST' ? null : await serviceStatements(tx, envelope, deemedAt, { electronic: false, uncertainties });
    const limits: LimitStatements = opened?.limits ?? {};
    await applyDeclaredEffects(tx, {
      caseFileId,
      action: transition,
      before: snapshot,
      actor: null,
      now,
      legalBasis,
      party: envelope.purpose === 'SUMMONS' ? envelope.partyId : null,
      // The tenth day of this party alone (F3-35).
      endsLimitsOf: [envelope.partyId],
      ...(opened && opened.codes.length > 0 ? { onService: opened.codes, limits } : {}),
    });
    // The transitions that follow it, each applied and verified as after an act (effects.ts).
    let left = await caseSnapshot(caseFileId, now, { db: tx });
    if (!left) throw new DeclaredEffectError(DEEMED, 'NO_FILE');
    for (const next of automaticTransitionsAfter(DEEMED, left, now)) {
      const basis = lawArticles(...next.articles);
      await appendEvent(tx, { action: 'case.transition.automatic', details: { caseFileId, transition: next.code, after: DEEMED }, caseFileId, actor: null, legalBasis: basis });
      await applyDeclaredEffects(tx, { caseFileId, action: next, before: left, actor: null, now, legalBasis: basis });
      left = await caseSnapshot(caseFileId, now, { db: tx });
      if (!left) throw new DeclaredEffectError(next.code, 'NO_FILE');
    }
    return true;
  });
}
