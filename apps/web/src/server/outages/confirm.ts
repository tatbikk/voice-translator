import 'server-only';
import type { LegalBasis } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { provisionalExtension } from '../cases/snapshot';
import { appendEvent, type EventActor } from '../events/append';
import { withOutageUncertainty } from './register';

// «تأكيد التمديد» (decision 111; open question 95): the judge rapporteur confirms in the file the extension of one of
// its limits by recorded outages; it is final from then on, whatever the bulletins. He confirms only a limit of this
// file whose extension is still provisional; the act's authorization (the core's table) made him its rapporteur.

type Tx = Prisma.TransactionClient;

export type ConfirmRefusal = 'NO_CHANGE';

export async function confirmExtension(
  tx: Tx,
  input: { caseFileId: string; timeLimitId: string; actor: EventActor; now: Date; legalBasis: LegalBasis },
): Promise<{ ok: true; lastDay: string } | { ok: false; refusal: ConfirmRefusal }> {
  const { caseFileId, timeLimitId, actor, now, legalBasis } = input;
  await tx.$queryRaw`SELECT id FROM "TimeLimit" WHERE id = ${timeLimitId}::uuid AND "caseFileId" = ${caseFileId}::uuid FOR UPDATE`;
  const limit = await tx.timeLimit.findFirst({
    where: { id: timeLimitId, caseFileId },
    select: { lastDay: true, outageIds: true, computation: true, extensionConfirmedAt: true },
  });
  if (!limit || limit.extensionConfirmedAt !== null || limit.outageIds.length === 0 || !provisionalExtension(limit.computation)) {
    return { ok: false, refusal: 'NO_CHANGE' };
  }
  await tx.timeLimit.update({
    where: { id: timeLimitId },
    data: {
      extensionConfirmedAt: now,
      extensionConfirmedByUserId: actor.userId,
      computation: withOutageUncertainty(limit.computation, limit.outageIds, false),
    },
  });
  await appendEvent(tx, {
    action: 'case.time-limit.extension-confirmed',
    details: { caseFileId, timeLimitId, lastDay: limit.lastDay, outages: limit.outageIds.length },
    caseFileId,
    actor,
    legalBasis,
  });
  return { ok: true, lastDay: limit.lastDay };
}
