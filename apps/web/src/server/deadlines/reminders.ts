import 'server-only';
import { randomUUID } from 'node:crypto';
import { addDays, DEADLINE_CODES, INSTITUTION_ROLES, isUnitStaffRole, lawArticles, moroccoDay, SECURITY_POLICY, WHOLE_ORGANISATION_ROLES, type DeadlineCode } from '@mahkama/core';
import { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { appendEvent, eventTransaction } from '../events/append';
import { createNotification } from '../notifications/service';

// The reminder of a limit about to run out (conception, line 177: «مع تنبيه قبل انصرامها»; س127, provisional; Phase 4, lot 4ك): sent by
// the worker to whoever stands for the party the limit runs against and may open the file, so many days before its last day, once
// for each last day the limit has (an outage extends it: art. 639). A help to the reader: it opens, extends and excuses nothing, and
// its absence has no effect. A limit of the court is never told here, whether it names a party or none (REMINDED).

/**
 * Whether a limit is a party's own to meet, so that it is reminded of it (PH4-R-3). Every code is classed: one that names a party but
 * binds the court, a clerk or the enforcement agent (the ruling on a challenge, the day a refused service counts as made) is not.
 */
const REMINDED: Readonly<Record<DeadlineCode, boolean>> = {
  APPEAL: true,
  CASSATION: true,
  CURE_DEFECTS: true,
  REPLY: true,
  INVESTIGATION_DEPOSIT: true,
  EXPERT_CHALLENGE: true,
  FEE_OBJECTION: true,
  APPEARANCE_IN_DISTRICT: true,
  APPEARANCE_IN_KINGDOM: true,
  APPEARANCE_ABROAD: true,
  DOCUMENT_PRODUCTION: true,
  ORIGINAL_PRODUCTION: true,
  FEE_COMPLETION: true,
  ENFORCEABILITY: true,
  GARNISHEE_DECLARATION: true,
  GARNISHMENT_DISPUTE: true,
  CHALLENGE_RULING: false,
  EXPERT_REPORT: false,
  EXPERT_SUMMONS_NOTICE: false,
  RETURN_TO_HEARING: false,
  COUNSELLOR_PREPARATION: false,
  DEEMED_SERVICE_AFTER_REFUSAL: false,
  APPEAL_TRANSMISSION: false,
  JUDGMENT_SUBSTITUTE_SIGNATURE: false,
  ENFORCEMENT_DEMAND: false,
  COLLECTION_DEPOSIT: false,
  EXECUTORY_SEIZURE: false,
  GARNISHMENT_NOTICE: false,
  FUNDS_PAYMENT: false,
  PROSECUTION_REVIEW: false,
  INCOMPETENCE_RULING: false,
};
const REMINDED_CODES = DEADLINE_CODES.filter((code) => REMINDED[code]);

/** The most reminders one tick sends: the rest wait for the next. */
const BATCH = 200;

/** Sends the reminders due and not sent yet; returns how many accounts were told. */
export async function runDeadlineReminders(now: Date): Promise<number> {
  const until = addDays(moroccoDay(now), SECURITY_POLICY.deadlineReminder.days);
  // The accounts that stand for the party now, as the core reads them (standsFor; the relation LITIGANT): its lawyers whose
  // representation runs and who practise, its own account once it accepted electronic service, and the staff of the administration it is,
  // within their scope (receivesInstitutionService; F4-29). One already told is not selected, so that a batch is never filled by what
  // was sent.
  const due = await getDb().$queryRaw<{ timeLimitId: string; lastDay: string; ruleCode: string; userId: string; caseFileId: string; number: number; code: number; year: number }[]>`
    SELECT t."id" AS "timeLimitId", t."lastDay", t."ruleCode", w."userId", f."id" AS "caseFileId", f."number", f."code", f."year"
      FROM "TimeLimit" t
      JOIN "CaseFile" f ON f."id" = t."caseFileId"
      JOIN "CaseParty" p ON p."id" = t."partyId"
      JOIN LATERAL (
        SELECT r."lawyerUserId" AS "userId" FROM "Representation" r
         WHERE r."partyId" = p."id" AND r."endedAt" IS NULL
           AND EXISTS (SELECT 1 FROM "RoleAssignment" a WHERE a."userId" = r."lawyerUserId" AND a."role" = 'LAWYER' AND a."revokedAt" IS NULL AND a."barStanding" = 'PRACTISING')
        UNION
        SELECT p."litigantUserId" AS "userId"
         WHERE p."litigantUserId" IS NOT NULL AND (p."eServiceAcceptedAt" IS NOT NULL OR 'E_SERVICE_ACCEPTED' = ANY (p."facts"))
           AND EXISTS (SELECT 1 FROM "RoleAssignment" a WHERE a."userId" = p."litigantUserId" AND a."role" = 'LITIGANT' AND a."revokedAt" IS NULL)
        UNION
        SELECT a."userId" FROM "RoleAssignment" a
          LEFT JOIN "OrganizationCaseAllocation" o ON o."organizationId" = p."organizationId" AND o."caseFileId" = f."id"
         WHERE p."organizationId" IS NOT NULL AND a."organizationId" = p."organizationId" AND a."revokedAt" IS NULL
           AND (a."role"::text = ANY(${[...WHOLE_ORGANISATION_ROLES]}::text[])
                OR (a."role"::text = ANY(${INSTITUTION_ROLES.filter(isUnitStaffRole)}::text[]) AND (a."serviceDeputy" OR a."organizationUnitId" = o."unitId")))
      ) w ON true
      JOIN "User" u ON u."id" = w."userId" AND u."disabledAt" IS NULL
     WHERE t."status" = 'RUNNING' AND t."endsAt" > ${now} AND t."lastDay" <= ${until} AND f."status"::text <> 'CLOSED'
       AND t."ruleCode" IN (${Prisma.join(REMINDED_CODES)})
       AND NOT EXISTS (SELECT 1 FROM "DeadlineReminder" d WHERE d."timeLimitId" = t."id" AND d."userId" = w."userId" AND d."lastDay" = t."lastDay")
     ORDER BY t."endsAt" ASC, t."id" ASC LIMIT ${BATCH}`;
  const byLimit = new Map<string, typeof due>();
  for (const row of due) byLimit.set(row.timeLimitId, [...(byLimit.get(row.timeLimitId) ?? []), row]);
  let told = 0;
  for (const rows of byLimit.values()) {
    const [first] = rows;
    if (!first) continue;
    const { timeLimitId, lastDay, caseFileId } = first;
    told += await eventTransaction(async (tx) => {
      // Locked and read again: a limit met or moved since is not told of; two workers never tell twice.
      const [limit] = await tx.$queryRaw<{ status: string; lastDay: string }[]>`SELECT "status"::text AS "status", "lastDay" FROM "TimeLimit" WHERE id = ${timeLimitId}::uuid FOR UPDATE`;
      if (!limit || limit.status !== 'RUNNING' || limit.lastDay !== lastDay) return 0;
      let sent = 0;
      for (const { userId } of rows) {
        const marked = await tx.deadlineReminder.createMany({ data: [{ id: randomUUID(), timeLimitId, userId, lastDay, sentAt: now }], skipDuplicates: true });
        if (marked.count === 0) continue;
        await createNotification(tx, {
          userId,
          kind: 'REMINDER',
          templateKey: 'notifications.case.deadline-near',
          params: { number: `${String(first.number)}/${String(first.code)}/${String(first.year)}`, ruleKey: `case.deadlines.rule.${first.ruleCode}`, day: lastDay },
          targetPath: `/cases/${caseFileId}`,
          caseFileId,
        });
        sent += 1;
      }
      if (sent > 0) await appendEvent(tx, { action: 'case.time-limit.reminded', details: { caseFileId, timeLimitId, lastDay, recipients: sent }, caseFileId, actor: null, legalBasis: lawArticles(602) });
      return sent;
    });
  }
  return told;
}
