import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import type { EventActor } from '../events/append';
import { stillWrites } from '../office/service';

type Tx = Prisma.TransactionClient;

/** Locks the draft and checks, in the transaction that writes it, that it is not filed and that the actor still writes it (R4J-3). */
export async function lockBriefDraft(tx: Tx, draftId: string, actor: EventActor): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM "BriefDraft" WHERE id = ${draftId}::uuid FOR UPDATE`;
  const draft = await tx.briefDraft.findUnique({ where: { id: draftId }, select: { filedAt: true, ownerUserId: true, preparedByUserId: true } });
  return draft !== null && draft.filedAt === null && (await stillWrites(tx, draft, actor));
}
