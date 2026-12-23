// The demo data of the briefs (Phase 4, lots 4ب and 4ج; arts. 103, 628 and 631), written as the platform writes them:
// the defendant's counsel of DEMO_BRIEF.file drafts a reply brief (its text pasted, one exhibit with its type and its nature)
// and files it, signed with his secret, by the act itself. The rapporteur is told; the brief stays «لم تبلغ بعد», so that the
// rapporteur reads it and the plaintiff's counsel does not. File 1226 (DEMO_EXCHANGE) goes further, by the acts themselves:
// its brief is served to the plaintiff and a reply limit is granted to her, dated back so that it has run out («اعتبار القضية
// جاهزة» shows). Idempotent: each step is done once.
import { moroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { addBriefExhibit, createBriefDraft, loadBriefDraft, pasteBriefText } from '@/server/briefs/drafts';
import { DEMO_BRIEF, DEMO_EXCHANGE } from './seed-data/briefs';
import { type DemoCourtKey } from './seed-data/accounts';
import { depositedPdf } from './seed-cases';
import { act, actingAs } from './seed-lot5';

const DAY = 86_400_000;

interface DemoBrief {
  readonly file: number;
  readonly lawyer: string;
  /** the side that files it; the defence's when absent */
  readonly side?: 'PLAINTIFF' | 'DEFENDANT';
  readonly kind: 'REPLY' | 'REJOINDER';
  readonly paragraphs: readonly string[];
  readonly exhibit: { readonly name: string; readonly title: string; readonly nature: 'ORIGINAL' | 'CERTIFIED_COPY' | 'PHOTOCOPY' };
}

/** Files the briefs of the demo and brings file 1226 to its reply limit run out; returns how many acts it did. */
export async function seedBriefs(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const filed = await fileDemoBrief(courtIds, signingSecret, DEMO_BRIEF);
  const exchanged = await seedExchange(courtIds, signingSecret);
  return (filed ? 1 : 0) + exchanged;
}

export async function fileDemoBrief(courtIds: Record<DemoCourtKey, string>, signingSecret: string, demo: DemoBrief): Promise<boolean> {
  const db = getDb();
  const file = await db.caseFile.findFirst({
    where: { courtId: courtIds.firstInstance, number: demo.file, isDemo: true },
    select: { id: true, status: true, _count: { select: { parties: true } } },
  });
  // Not seeded or not filled yet, or the brief is filed already: nothing to do.
  if (!file || file._count.parties === 0 || file.status !== 'IN_PREPARATION') return false;
  if ((await db.brief.count({ where: { caseFileId: file.id, kind: demo.kind } })) > 0) return false;
  const party = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: demo.side ?? 'DEFENDANT' }, select: { id: true } });
  if (!party) return false;
  const who = await actingAs(demo.lawyer, 'LAWYER');
  const now = clock.now();
  const created = await createBriefDraft(who.subject, who.actor, file.id, { partyId: party.id, kind: demo.kind }, now);
  if (!created.ok) throw new Error(`seed-briefs: the draft was refused (${created.code})`);
  const draftId = created.value.draftId;
  const text = await pasteBriefText(await loadOrThrow(draftId), who.actor, demo.paragraphs.join('\n'), now);
  if (!text.ok) throw new Error(`seed-briefs: the text was refused (${text.code})`);
  const exhibit = await addBriefExhibit(
    await loadOrThrow(draftId),
    who.actor,
    { name: demo.exhibit.name, title: demo.exhibit.title, nature: demo.exhibit.nature },
    depositedPdf(demo.exhibit.name),
    now,
  );
  if (!exhibit.ok) throw new Error(`seed-briefs: the exhibit was refused (${exhibit.code})`);
  await act('case.brief.file', file.id, who, { draftId, secret: signingSecret });
  return true;
}

/** File 1226: its brief filed, served to the plaintiff, and a reply limit granted to her that has run out. */
async function seedExchange(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  await fileDemoBrief(courtIds, signingSecret, DEMO_EXCHANGE);
  const file = await db.caseFile.findFirst({ where: { courtId: courtIds.firstInstance, number: DEMO_EXCHANGE.file, isDemo: true }, select: { id: true, status: true } });
  if (!file || file.status !== 'IN_PREPARATION') return 0;
  const plaintiff = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: 'PLAINTIFF' }, select: { id: true } });
  const brief = await db.brief.findFirst({ where: { caseFileId: file.id }, orderBy: { filedAt: 'asc' }, select: { id: true, servedAt: true } });
  if (!plaintiff || !brief) return 0;
  const rapporteur = await actingAs(DEMO_EXCHANGE.rapporteur, 'JUDGE_RAPPORTEUR');
  let done = 0;
  if (brief.servedAt === null) {
    await act('case.brief.serve', file.id, rapporteur, { briefId: brief.id, partyIds: [plaintiff.id], secret: signingSecret });
    done += 1;
  }
  if ((await db.timeLimit.count({ where: { caseFileId: file.id, ruleCode: 'REPLY' } })) === 0) {
    await act('case.order.reply-deadline', file.id, rapporteur, { partyIds: [plaintiff.id], days: DEMO_EXCHANGE.replyDays, secret: signingSecret });
    // The limit the act opened, dated back: it has run out today, as a limit of the register does (seed-cases.ts, timeLimit).
    const now = clock.now();
    const endsAt = new Date(now.getTime() - DEMO_EXCHANGE.replyEndedDaysAgo * DAY);
    await db.timeLimit.updateMany({
      where: { caseFileId: file.id, ruleCode: 'REPLY' },
      data: { startsAt: new Date(now.getTime() - DEMO_EXCHANGE.replyBeganDaysAgo * DAY), endsAt, lastDay: moroccoDay(endsAt), status: 'ELAPSED' },
    });
    done += 1;
  }
  return done;
}

async function loadOrThrow(draftId: string) {
  const draft = await loadBriefDraft(draftId);
  if (!draft) throw new Error('seed-briefs: the draft is missing');
  return draft;
}
