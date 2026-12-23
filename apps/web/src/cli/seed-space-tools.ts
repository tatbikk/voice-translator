// The demo data of Phase 4, lot 4ك that no act writes here: a running time to reply on the lawyer's client of 1250 and on the
// litigant of 1251, stored with its steps as the applier stores it, with its event; and the legal-aid decision of the litigant
// (the register is written by the owner: the runtime role only reads it). Each once.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { addDays, computeTimeLimit, moroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { appendEvent, eventTransaction } from '@/server/events/append';
import { asJson } from '@/server/json';
import { holidayCalendar, timeLimitRules } from '@/server/rules/store';
import { DEMO_SPACE_TOOLS as F } from './seed-data/space-tools';
import type { DemoCourtKey } from './seed-data/accounts';

const DAY = 86_400_000;

async function partyOf(courtId: string, number: number, side: 'PLAINTIFF' | 'DEFENDANT') {
  return getDb().caseParty.findFirst({ where: { side, caseFile: { courtId, number, isDemo: true } }, select: { id: true, caseFileId: true } });
}

async function replyLimit(party: { id: string; caseFileId: string }): Promise<boolean> {
  const db = getDb();
  if ((await db.timeLimit.count({ where: { caseFileId: party.caseFileId, partyId: party.id, ruleCode: 'REPLY' } })) > 0) return false;
  const now = clock.now();
  const trigger = new Date(now.getTime() - DAY);
  const fixedDate = addDays(moroccoDay(now), F.replyInDays);
  const rules = await timeLimitRules(trigger);
  const rule = rules.rules.find((r) => r.code === 'REPLY');
  if (!rule) throw new Error('seed-space-tools: no time-limit rule REPLY');
  const calendar = await holidayCalendar(now);
  const result = computeTimeLimit({ rule, settings: rules.settings, trigger, electronic: true, calendar, fixedDate });
  const ruleSet = await db.ruleSet.findUniqueOrThrow({ where: { kind_version: { kind: 'TIME_LIMITS', version: rules.version } }, select: { id: true } });
  const id = randomUUID();
  await eventTransaction(async (tx) => {
    await tx.timeLimit.create({
      data: {
        id,
        caseFileId: party.caseFileId,
        ruleCode: 'REPLY',
        ruleSetId: ruleSet.id,
        partyId: party.id,
        startsAt: result.startsAt,
        endsAt: result.endsAt,
        lastDay: result.lastDay,
        baseLastDay: result.baseLastDay,
        baseEndsAt: result.endsAt,
        electronic: true,
        status: 'RUNNING',
        computation: asJson({
          action: 'case.order.reply-deadline',
          trigger: trigger.toISOString(),
          fixedDate,
          steps: result.steps,
          articles: result.articles,
          ruleVersion: rules.version,
          calendarVersion: calendar.version,
          coversUntil: calendar.coversUntil,
          uncertainties: result.uncertainties,
        }),
      },
    });
    await appendEvent(tx, {
      action: 'case.time-limit.opened',
      details: {
        caseFileId: party.caseFileId,
        timeLimitId: id,
        action: 'case.order.reply-deadline',
        ruleCode: 'REPLY',
        ruleVersion: rules.version,
        calendarVersion: calendar.version,
        partyId: party.id,
        lastDay: result.lastDay,
        uncertain: result.uncertainties.length > 0,
      },
      caseFileId: party.caseFileId,
    });
  });
  return true;
}

/** Returns how many of the two limits it opened and whether it wrote the legal-aid decision. */
export async function seedSpaceTools(connectionString: string, courtIds: Record<DemoCourtKey, string>): Promise<{ limits: number; legalAid: boolean }> {
  const courtId = courtIds.firstInstance;
  const plaintiff = await partyOf(courtId, F.judged, 'PLAINTIFF');
  const litigant = await partyOf(courtId, F.litigantFile, 'DEFENDANT');
  let limits = 0;
  for (const party of [plaintiff, litigant]) if (party && (await replyLimit(party))) limits += 1;
  if (!litigant) return { limits, legalAid: false };
  const now = clock.now();
  const granted = new Date(now.getTime() - DAY * F.legalAid.grantedDaysAgo).toISOString().slice(0, 10);
  const owner = new pg.Client({ connectionString });
  await owner.connect();
  try {
    const result = await owner.query(
      `INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt")
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::date, $5::timestamptz) ON CONFLICT ("caseFileId", reference) DO NOTHING`,
      [litigant.caseFileId, litigant.id, F.legalAid.reference, granted, now],
    );
    return { limits, legalAid: (result.rowCount ?? 0) > 0 };
  } finally {
    await owner.end();
  }
}
