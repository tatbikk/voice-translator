// The demo data of the briefs not yet served (Phase 4, lot 4ب; arts. 103, 628 and 631), written as the platform writes them:
// the defendant's counsel of DEMO_BRIEF.file drafts a reply brief (its text pasted, one exhibit with its type and its nature)
// and files it, signed with his secret, by the act itself. The rapporteur is told; the brief stays «لم تبلغ بعد», so that the
// rapporteur reads it and the plaintiff's counsel does not. Idempotent: a file that holds a brief is left as it is.
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { addBriefExhibit, createBriefDraft, loadBriefDraft, pasteBriefText } from '@/server/briefs/drafts';
import { DEMO_BRIEF } from './seed-data/briefs';
import { type DemoCourtKey } from './seed-data/accounts';
import { depositedPdf } from './seed-cases';
import { act, actingAs } from './seed-lot5';

/** Files the brief of the demo; returns how many it filed. */
export async function seedBriefs(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const db = getDb();
  const file = await db.caseFile.findFirst({
    where: { courtId: courtIds.firstInstance, number: DEMO_BRIEF.file, isDemo: true },
    select: { id: true, status: true, _count: { select: { parties: true } } },
  });
  // Not seeded or not filled yet, or the brief is filed already: nothing to do.
  if (!file || file._count.parties === 0 || file.status !== 'IN_PREPARATION') return 0;
  if ((await db.brief.count({ where: { caseFileId: file.id } })) > 0) return 0;
  const party = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: 'DEFENDANT' }, select: { id: true } });
  if (!party) return 0;
  const who = await actingAs(DEMO_BRIEF.lawyer, 'LAWYER');
  const now = clock.now();
  const created = await createBriefDraft(who.subject, who.actor, file.id, { partyId: party.id, kind: DEMO_BRIEF.kind }, now);
  if (!created.ok) throw new Error(`seed-briefs: the draft was refused (${created.code})`);
  const draftId = created.value.draftId;
  const text = await pasteBriefText(await loadOrThrow(draftId), who.actor, DEMO_BRIEF.paragraphs.join('\n'), now);
  if (!text.ok) throw new Error(`seed-briefs: the text was refused (${text.code})`);
  const exhibit = await addBriefExhibit(
    await loadOrThrow(draftId),
    who.actor,
    { name: DEMO_BRIEF.exhibit.name, title: DEMO_BRIEF.exhibit.title, nature: DEMO_BRIEF.exhibit.nature },
    depositedPdf(DEMO_BRIEF.exhibit.name),
    now,
  );
  if (!exhibit.ok) throw new Error(`seed-briefs: the exhibit was refused (${exhibit.code})`);
  await act('case.brief.file', file.id, who, { draftId, secret: signingSecret });
  return 1;
}

async function loadOrThrow(draftId: string) {
  const draft = await loadBriefDraft(draftId);
  if (!draft) throw new Error('seed-briefs: the draft is missing');
  return draft;
}
