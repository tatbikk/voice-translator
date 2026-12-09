import 'server-only';
import type { TimeLimitUncertainty } from '@mahkama/core';
import { getDb } from '../db';

// «ملفات صادف يومها الأخير عطبا» (conception, line 291: «أن تُظهر الواجهة الملفات التي يصادف يومها الأخير مدة العطب،
// ليتحقق منها القاضي وفق المادة 639»; decision 111). The judge's own files only, by relation: those he is the
// rapporteur of. Every limit an outage extended is listed, whatever became of it since, so that he verifies an act
// done in the extended days too; each says whether its extension is still provisional.

export interface AffectedLimit {
  readonly timeLimitId: string;
  readonly ruleCode: string;
  readonly partyId: string | null;
  /** the last day before the outages */
  readonly baseLastDay: string;
  readonly lastDay: string;
  readonly status: 'RUNNING' | 'MET' | 'ELAPSED' | 'CLOSED';
  readonly provisional: boolean;
  readonly confirmedAt: Date | null;
}

export interface AffectedFile {
  readonly caseFileId: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly limits: readonly AffectedLimit[];
}

const provisionalOf = (computation: unknown) => {
  const list = (computation as { uncertainties?: unknown } | null)?.uncertainties;
  return Array.isArray(list) && (list as TimeLimitUncertainty[]).some((u) => u.kind === 'OUTAGE');
};

export async function affectedFiles(userId: string, _now: Date): Promise<AffectedFile[]> {
  const files = await getDb().caseFile.findMany({
    where: { rapporteurUserId: userId, timeLimits: { some: { NOT: { outageIds: { isEmpty: true } } } } },
    orderBy: [{ year: 'desc' }, { number: 'desc' }],
    take: 200,
    select: {
      id: true,
      number: true,
      code: true,
      year: true,
      timeLimits: {
        where: { NOT: { outageIds: { isEmpty: true } } },
        orderBy: { lastDay: 'asc' },
        select: { id: true, ruleCode: true, partyId: true, lastDay: true, baseLastDay: true, status: true, computation: true, extensionConfirmedAt: true },
      },
    },
  });
  return files.map((f) => ({
    caseFileId: f.id,
    number: f.number,
    code: f.code,
    year: f.year,
    limits: f.timeLimits.map((l) => ({
      timeLimitId: l.id,
      ruleCode: l.ruleCode,
      partyId: l.partyId,
      baseLastDay: l.baseLastDay ?? l.lastDay,
      lastDay: l.lastDay,
      status: l.status,
      provisional: provisionalOf(l.computation),
      confirmedAt: l.extensionConfirmedAt,
    })),
  }));
}
