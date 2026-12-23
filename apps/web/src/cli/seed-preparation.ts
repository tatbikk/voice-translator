// The demo data of the orders of the preparation (Phase 4, lot 4ح; arts. 105, 122, 619 and 631; every name and number is
// fictitious), written by the acts themselves (executeCaseAction, through seed-lot5.ts), never by hand in the tables.
// Idempotent: a file that already has a request or an order, the owner's or a visitor's included, is left as it is.
import { getDb } from '@/server/db';
import type { DemoCourtKey } from './seed-data/accounts';
import { DEMO_PREPARATION_FILES } from './seed-data/preparation';
import { act, actingAs } from './seed-lot5';

const F = DEMO_PREPARATION_FILES;

const fileOf = (courtId: string, number: number) =>
  getDb().caseFile.findFirst({
    where: { courtId, number, isDemo: true, filingDraft: { is: null }, status: 'IN_PREPARATION', rapporteurUserId: { not: null } },
    select: { id: true, parties: { select: { id: true, side: true } }, _count: { select: { productionRequests: true, preparationOrders: true } } },
  });

/** Brings the files of lot 4ح to their states; returns how many it moved. */
export async function seedPreparationFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const courtId = courtIds.firstInstance;
  let moved = 0;
  for (const number of [F.requested, F.ordered, F.original, F.warned]) {
    const file = await fileOf(courtId, number);
    const plaintiff = file?.parties.find((p) => p.side === 'PLAINTIFF');
    const defendant = file?.parties.find((p) => p.side === 'DEFENDANT');
    if (!file || !plaintiff || !defendant || file._count.productionRequests > 0 || file._count.preparationOrders > 0) continue;
    const rapporteur = () => actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR');
    if (number === F.original) {
      const exhibit = await getDb().document.findFirst({ where: { caseFileId: file.id, docType: 'EXHIBIT', depositedByPartyId: plaintiff.id, generated: false, channel: 'ELECTRONIC' }, select: { id: true } });
      if (!exhibit) continue;
      await act('case.order.produce-original', file.id, await rapporteur(), { documentIds: [exhibit.id], reason: F.originalReason, days: F.days, secret: signingSecret });
    } else if (number === F.warned) {
      await act('case.order.complete-fee', file.id, await rapporteur(), { partyId: plaintiff.id, ...F.fee, days: F.days, secret: signingSecret });
    } else {
      await act('case.production.request', file.id, await actingAs(F.plaintiffCounsel, 'LAWYER'), { partyId: plaintiff.id, holderPartyId: defendant.id, documentKind: F.documentKind, reason: F.requestReason });
      if (number === F.ordered) {
        const request = await getDb().productionRequest.findFirstOrThrow({ where: { caseFileId: file.id }, select: { id: true } });
        await act('case.order.produce-document', file.id, await rapporteur(), { requestId: request.id, days: F.days, secret: signingSecret });
      }
    }
    moved += 1;
  }
  return moved;
}
