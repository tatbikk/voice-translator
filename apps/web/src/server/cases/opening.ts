import 'server-only';
import type { UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';

// «ملفات جديدة» (the conception, line 345): a file stays new to its rapporteur, «لم يفتح بعد», until he
// opens it from the box. The opening is written once since his latest assignment to the file, in a
// record never changed nor erased, with its event (Phase 3, lot 4a). Only this POST writes it: a page
// read with GET writes nothing (P3-PRE-05). The route has checked, through the core, that the subject
// is the file's current rapporteur.

/** The latest assignment of the user to the file, or the epoch for a file assigned before the log existed. */
async function assignedSince(tx: Parameters<Parameters<typeof eventTransaction>[0]>[0], caseFileId: string, userId: string): Promise<Date> {
  const latest = await tx.rapporteurAssignment.findFirst({
    where: { caseFileId, assignedUserId: userId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return latest?.createdAt ?? new Date(0);
}

export async function openCaseFile(input: { readonly subject: UserSubject; readonly actor: EventActor; readonly caseFileId: string }): Promise<{ opened: boolean }> {
  const { subject, actor, caseFileId } = input;
  return eventTransaction(async (tx) => {
    // One opening at a time per file: two clicks write one.
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    const since = await assignedSince(tx, caseFileId, subject.userId);
    const existing = await tx.caseOpening.findFirst({ where: { caseFileId, userId: subject.userId, openedAt: { gte: since } }, select: { id: true } });
    if (existing) return { opened: false };
    await tx.caseOpening.create({ data: { caseFileId, userId: subject.userId, openedAt: clock.now() } });
    await appendEvent(tx, { action: 'case.file.opened', caseFileId, actor, details: { caseFileId } });
    return { opened: true };
  });
}
