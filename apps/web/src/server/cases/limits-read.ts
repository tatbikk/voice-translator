import 'server-only';
import { delegatingLawyers, limitSideOf, organisationReach, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';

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
export function ownParty(subject: UserSubject): Prisma.CasePartyWhereInput {
  const reach = organisationReach(subject);
  return {
    OR: [
      { representations: { some: { lawyerUserId: { in: [subject.userId, ...delegatingLawyers(subject)] }, endedAt: null } } },
      { litigantUserId: subject.userId },
      ...(reach.kind === 'NONE' ? [] : [{ organizationId: reach.organizationId }]),
    ],
  };
}

export function limitsReadable(subject: UserSubject): Prisma.TimeLimitWhereInput {
  const side = limitSideOf(subject);
  if (side === 'COURT') return {};
  const own = ownParty(subject);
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
