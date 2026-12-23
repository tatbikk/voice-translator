import 'server-only';
import { assistsOpponents, delegatingLawyers, limitSideOf, organisationReach, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';

// The limits a list may show a subject, beside the files he may open (Phase 4, lot 4ز; reviews R4C-1 and R4F-8): the list's
// own form of what the case page shows (view.ts). The court's side reads every limit. A party's side reads its own time to
// reply and to object to fees, never another's; never the month counter nor the prosecution's time; and the court's eight days
// on its jurisdiction only once it may know of the plea (core, incompetenceVisible): raised by the court, ruled on, or made in
// a brief served or its own. The prosecution reads her time, and those eight days: the file is presented to her with the plea.

/**
 * The limits of one party alone: another party's state would tell of a brief, or of an order, it may not read (lot 4ح: the
 * orders of the preparation; one given to another than the parties is the court's to follow).
 */
export const OF_ONE_PARTY: readonly string[] = ['REPLY', 'FEE_OBJECTION', 'DOCUMENT_PRODUCTION', 'ORIGINAL_PRODUCTION', 'FEE_COMPLETION'];

/** The parties the subject stands for (core, standsFor): by counsel, by his own account, or within his organisation. */
export async function ownParty(subject: UserSubject): Promise<Prisma.CasePartyWhereInput> {
  const reach = organisationReach(subject);
  const between = await filesBetweenOpponents(subject);
  return {
    ...(between.length > 0 ? { caseFileId: { notIn: between } } : {}),
    OR: [
      { representations: { some: { lawyerUserId: { in: [subject.userId, ...delegatingLawyers(subject)] }, endedAt: null } } },
      { litigantUserId: subject.userId },
      ...(reach.kind === 'NONE' ? [] : [{ organizationId: reach.organizationId }]),
    ],
  };
}

/**
 * The files where the subject assists two lawyers who oppose each other (R4J-7, R4K-2): he stands there for neither, as the core
 * says of each (assistsOpponents). Only an assistant of two lawyers or more can have one.
 */
async function filesBetweenOpponents(subject: UserSubject): Promise<string[]> {
  const lawyers = [...delegatingLawyers(subject)];
  if (lawyers.length < 2) return [];
  const rows = await getDb().$queryRaw<{ caseFileId: string; parties: { side: string; counselUserIds: string[] }[] }[]>`
    SELECT p."caseFileId", json_agg(json_build_object('side', p."side", 'counselUserIds', r."lawyers")) AS "parties"
      FROM "CaseParty" p
      JOIN LATERAL (SELECT array_agg(x."lawyerUserId") AS "lawyers" FROM "Representation" x WHERE x."partyId" = p."id" AND x."endedAt" IS NULL AND x."lawyerUserId" = ANY (${lawyers}::uuid[])) r ON r."lawyers" IS NOT NULL
     GROUP BY p."caseFileId" HAVING count(DISTINCT p."side") > 1`;
  return rows.filter((f) => assistsOpponents(subject, f.parties)).map((f) => f.caseFileId);
}

export async function limitsReadable(subject: UserSubject): Promise<Prisma.TimeLimitWhereInput> {
  const side = limitSideOf(subject);
  if (side === 'COURT') return {};
  const own = await ownParty(subject);
  const plea: Prisma.TimeLimitWhereInput = {
    ruleCode: 'INCOMPETENCE_RULING',
    caseFile: { incompetencePlea: { is: { OR: [{ briefId: null }, { judgedAt: { not: null } }, { brief: { is: { OR: [{ servedAt: { not: null } }, { party: { is: own } }] } } }] } } },
  };
  return {
    OR: [
      { ruleCode: { notIn: [...OF_ONE_PARTY, 'RETURN_TO_HEARING', 'PROSECUTION_REVIEW', 'INCOMPETENCE_RULING'] } },
      { ruleCode: { in: [...OF_ONE_PARTY] }, party: { is: own } },
      ...(side === 'PROSECUTION' ? [{ ruleCode: { in: ['PROSECUTION_REVIEW', 'INCOMPETENCE_RULING'] } }] : [plea]),
    ],
  };
}
