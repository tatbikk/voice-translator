import 'server-only';
import { AUTOMATIC_TRANSITIONS, automaticTransitionsAfter, lawArticles, moroccoDay, startOfMoroccoDay, type TimeLimitUncertainty } from '@mahkama/core';
import { getDb } from '../db';
import { appendEvent, eventTransaction } from '../events/append';
import { log } from '../log';
import { NoRuleInForceError, timeLimitRules } from '../rules/store';
import { serviceStatements } from './deposit';
import { applyDeclaredEffects, DeclaredEffectError, type LimitStatements } from './effects';
import { caseSnapshot } from './snapshot';

// The tenth day after a refusal (art. 85: «يعتبر الاستدعاء مسلما تسليما صحيحا ومنتجا لآثاره القانونية، في اليوم العاشر
// الموالي لتاريخ الرفض»; Phase 3, lot 6ج). The worker, every minute, looks at the envelopes whose refusal the rapporteur
// drew (decision 142) and whose limit of the tenth day has come to its day, and applies to each, once, the automatic
// transition the table declares (auto.service.deemed, no actor): the envelope deemed served on that day, the party of
// a summons DEEMED_SERVED, the limit of the tenth day met, and what the service of the envelope opens, from that day,
// marked with what the deemed service relied on (decision 78). Then the transitions that follow it (auto.service.complete).

const DEEMED = 'auto.service.deemed';
const TENTH_DAY = 'DEEMED_SERVICE_AFTER_REFUSAL';

/** Applies the deemed service of every envelope whose tenth day has come; returns how many. */
export async function runDeemedServices(now: Date): Promise<number> {
  const today = moroccoDay(now);
  const due = await getDb().envelope.findMany({
    where: { status: 'REFUSED', deemedServedAt: null, purpose: { in: ['SUMMONS', 'CURE_DEFECTS'] } },
    select: { id: true, caseFileId: true, partyId: true },
    take: 200,
  });
  let done = 0;
  for (const envelope of due) {
    const limit = await getDb().timeLimit.findFirst({
      where: { caseFileId: envelope.caseFileId, partyId: envelope.partyId, ruleCode: TENTH_DAY },
      orderBy: { startsAt: 'desc' },
      select: { lastDay: true },
    });
    if (!limit || limit.lastDay > today) continue;
    try {
      if (await deem(envelope.id, envelope.caseFileId, limit.lastDay, now)) done += 1;
    } catch (error) {
      // One file's failure never stops the others; it is logged with its class, never its content.
      log.warn('deemed service failed', { envelopeId: envelope.id, errorClass: error instanceof DeclaredEffectError ? error.reason : (error as Error).name });
    }
  }
  return done;
}

async function deem(envelopeId: string, caseFileId: string, tenthDay: string, now: Date): Promise<boolean> {
  const transition = AUTOMATIC_TRANSITIONS.find((t) => t.code === DEEMED);
  if (!transition) throw new Error(`${DEEMED} is not a transition of the core`);
  const legalBasis = lawArticles(...transition.articles);
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${envelopeId}::uuid FOR UPDATE`;
    const envelope = await tx.envelope.findUnique({ where: { id: envelopeId }, select: { partyId: true, purpose: true, status: true, deemedServedAt: true, fixedDays: true } });
    if (!envelope || envelope.status !== 'REFUSED' || envelope.deemedServedAt !== null) return false;
    const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
    if (!snapshot || !transition.statuses.includes(snapshot.status)) return false;
    const deemedAt = startOfMoroccoDay(tenthDay);
    await tx.envelope.update({ where: { id: envelopeId }, data: { deemedServedAt: deemedAt } });
    await appendEvent(tx, { action: 'case.service.deemed', details: { caseFileId, envelopeId, partyId: envelope.partyId }, caseFileId, actor: null, legalBasis });
    // The tenth day is a value the text does not settle (decision 78; open question 46): what it opens says so.
    const uncertainties: TimeLimitUncertainty[] = [];
    try {
      const rule = (await timeLimitRules(now)).rules.find((r) => r.code === TENTH_DAY);
      if (rule?.uncertain) uncertainties.push({ kind: 'DEEMED_SERVICE', rule: rule.code });
    } catch (error) {
      if (!(error instanceof NoRuleInForceError)) throw error;
    }
    const opened = await serviceStatements(tx, envelope, deemedAt, { electronic: false, uncertainties });
    const limits: LimitStatements = opened?.limits ?? {};
    await applyDeclaredEffects(tx, {
      caseFileId,
      action: transition,
      before: snapshot,
      actor: null,
      now,
      legalBasis,
      party: envelope.purpose === 'SUMMONS' ? envelope.partyId : null,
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
