// The demo data of «المذكرة التركيبية» (Phase 8, lot 8ب): the words of the application of file 1800 as its numbered paragraphs,
// then its two briefs, each filed by its act; the reply is served to the plaintiff before she rejoins. Idempotent: each step is
// done once.
import { getDb } from '@/server/db';
import { DEMO_SUMMARY } from './seed-data/ai-summary';
import { type DemoCourtKey } from './seed-data/accounts';
import { fileDemoBrief } from './seed-briefs';
import { act, actingAs } from './seed-lot5';

/** Returns how many steps it did. */
export async function seedAiSummary(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const file = await db.caseFile.findFirst({ where: { courtId: courtIds.firstInstance, number: DEMO_SUMMARY.file, isDemo: true }, select: { id: true, status: true } });
  if (!file) return 0;
  let done = 0;
  const application = await db.document.findFirst({ where: { caseFileId: file.id, docType: 'APPLICATION' }, select: { id: true, _count: { select: { paragraphs: true } } } });
  if (application && application._count.paragraphs === 0) {
    await db.documentParagraph.createMany({ data: DEMO_SUMMARY.application.map((text, i) => ({ documentId: application.id, position: i + 1, text })) });
    done += 1;
  }
  if (await fileDemoBrief(courtIds, signingSecret, DEMO_SUMMARY.reply)) done += 1;
  if (file.status !== 'IN_PREPARATION') return done;
  const plaintiff = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: 'PLAINTIFF' }, select: { id: true } });
  const reply = await db.brief.findFirst({ where: { caseFileId: file.id, kind: 'REPLY' }, select: { id: true, servedAt: true } });
  if (!plaintiff || !reply) return done;
  if (reply.servedAt === null) {
    const rapporteur = await actingAs(DEMO_SUMMARY.rapporteur, 'JUDGE_RAPPORTEUR');
    await act('case.brief.serve', file.id, rapporteur, { briefId: reply.id, partyIds: [plaintiff.id], secret: signingSecret });
    done += 1;
  }
  if (await fileDemoBrief(courtIds, signingSecret, DEMO_SUMMARY.rejoinder)) done += 1;
  return done;
}
