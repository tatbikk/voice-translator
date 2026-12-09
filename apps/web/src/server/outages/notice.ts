import 'server-only';
import { getDb } from '../db';
import { outageRegister } from './register';

// The notice of an outage on the start page (conception, line 291: the judges, the registry and the lawyers are told):
// an outage ongoing, or ended in the last seven days. Read only; the platform time is the caller's.

const SEVEN_DAYS = 7 * 24 * 3_600_000;

export interface OutageNotice {
  readonly id: string;
  readonly startedAt: Date;
  /** null while the outage is ongoing */
  readonly endedAt: Date | null;
}

export async function recentOutages(now: Date): Promise<OutageNotice[]> {
  const since = new Date(now.getTime() - SEVEN_DAYS);
  return getDb().platformOutage.findMany({
    where: { OR: [{ endedAt: null }, { endedAt: { gte: since } }] },
    orderBy: { startedAt: 'desc' },
    take: 3,
    select: { id: true, startedAt: true, endedAt: true },
  });
}

/** The register for the administrator's page: newest first, with the count of limits each outage extended. */
export const registerRows = () => outageRegister(getDb());
