// The demo data of the presentation to the prosecution and of the plea of incompetence (Phase 4, lot 4ز; arts. 20 and 27;
// every name and number is fictitious), written by the acts themselves (executeCaseAction, through seed-lot5.ts), never by
// hand in the tables. Idempotent: a file that has reached its state, or gone past it by the owner or a visitor, is left as it is.
import { getDb } from '@/server/db';
import { fileDemoBrief } from './seed-briefs';
import type { DemoCourtKey } from './seed-data/accounts';
import { DEMO_PROSECUTION_FILES } from './seed-data/prosecution';
import { act, actingAs } from './seed-lot5';

const F = DEMO_PROSECUTION_FILES;

const fileOf = (courtId: string, number: number) =>
  getDb().caseFile.findFirst({ where: { courtId, number, isDemo: true, filingDraft: { is: null }, status: 'IN_PREPARATION', rapporteurUserId: { not: null } }, select: { id: true } });

/** Refers the file to the prosecution by the rapporteur's act, once. */
async function refer(caseFileId: string, secret: string): Promise<boolean> {
  if ((await getDb().caseReferral.count({ where: { caseFileId, target: 'PROSECUTION' } })) > 0) return false;
  await act('case.prosecution.refer', caseFileId, await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR'), { ...F.referral, secret });
  return true;
}

/** Presented, received, and her time asked for: the rapporteur has yet to fix it. */
async function ask(caseFileId: string, secret: string): Promise<boolean> {
  if ((await getDb().prosecutionPresentation.count({ where: { caseFileId } })) > 0) return false;
  await refer(caseFileId, secret);
  await act('case.prosecution.present', caseFileId, await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR'), { secret });
  const prosecutor = await actingAs(F.prosecutor, 'PUBLIC_PROSECUTOR');
  await act('case.prosecution.receive', caseFileId, prosecutor, {});
  await act('case.prosecution.request-time', caseFileId, prosecutor, { days: F.requestedDays });
  return true;
}

/** The plea of the brief confirmed by the rapporteur, which presents the file and opens the eight days. */
async function confirm(caseFileId: string, secret: string): Promise<boolean> {
  const db = getDb();
  if ((await db.incompetencePlea.count({ where: { caseFileId } })) > 0) return false;
  const brief = await db.brief.findFirst({ where: { caseFileId }, orderBy: { filedAt: 'asc' }, select: { id: true } });
  if (!brief) return false;
  await act('case.incompetence.confirm', caseFileId, await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR'), { briefId: brief.id, secret });
  return true;
}

/** Brings the files of lot 4ز to their states; returns how many it moved. */
export async function seedProsecutionFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const courtId = courtIds.firstInstance;
  let moved = 0;
  const referred = await fileOf(courtId, F.referred);
  if (referred && (await refer(referred.id, signingSecret))) moved += 1;
  const asked = await fileOf(courtId, F.asked);
  if (asked && (await ask(asked.id, signingSecret))) moved += 1;
  if (await fileDemoBrief(courtIds, signingSecret, F.pleaded)) moved += 1;
  await fileDemoBrief(courtIds, signingSecret, F.confirmed);
  const confirmed = await fileOf(courtId, F.confirmed.file);
  if (confirmed && (await confirm(confirmed.id, signingSecret))) moved += 1;
  return moved;
}
