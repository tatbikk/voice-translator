// The demo data of the claims filed in the course of a case (Phase 4, lot 4ط; arts. 26, 69, 176 and 619; every name and number
// is fictitious), written as the platform writes them: a draft of the defendant's counsel, its text, its claims and the fee the
// platform computes, paid with the filing (executeCaseAction, through seed-lot5.ts), then served by the rapporteur in one file.
// A file a visitor registered under one of these numbers is not theirs, and
// is left alone (R4I-4). Idempotent: a file that already has a brief, the owner's or a visitor's included, keeps it.
import { claimsFee } from '@/server/briefs/claims';
import { createBriefDraft, loadBriefDraft, pasteBriefText, replaceBriefClaims } from '@/server/briefs/drafts';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { DEMO_CLAIM_FILES as F } from './seed-data/claims';
import type { DemoCourtKey } from './seed-data/accounts';
import { act, actingAs } from './seed-lot5';

const fileOf = (courtId: string, number: number) =>
  getDb().caseFile.findFirst({
    where: { courtId, number, isDemo: true, filingDraft: { is: null }, status: 'IN_PREPARATION' },
    select: { id: true, parties: { select: { id: true, side: true } }, _count: { select: { briefs: true } } },
  });

async function fileCounterClaim(caseFileId: string, defendantPartyId: string, signingSecret: string): Promise<void> {
  const who = await actingAs(F.defendantCounsel, 'LAWYER');
  const now = clock.now();
  const created = await createBriefDraft(who.subject, who.actor, caseFileId, { partyId: defendantPartyId, kind: 'COUNTER_CLAIM' }, now);
  if (!created.ok) throw new Error(`seed-claims: the draft was refused (${created.code})`);
  const load = async () => {
    const draft = await loadBriefDraft(created.value.draftId);
    if (!draft) throw new Error('seed-claims: the draft is missing');
    return draft;
  };
  const text = await pasteBriefText(await load(), who.actor, F.paragraphs.join('\n'), now);
  if (!text.ok) throw new Error(`seed-claims: the text was refused (${text.code})`);
  const claims = [F.claim];
  const stated = await replaceBriefClaims(await load(), who.actor, claims, now);
  if (!stated.ok) throw new Error(`seed-claims: the claims were refused (${stated.code})`);
  const fee = await claimsFee(claims, now);
  if (!fee) throw new Error('seed-claims: no fee table in force');
  await act('case.brief.file', caseFileId, who, {
    draftId: created.value.draftId,
    payment: { outcome: 'SUCCEEDED', amountCents: fee.totalCents, claimsSha256: fee.claimsSha256 },
    secret: signingSecret,
  });
}

/** Brings the files of lot 4ط to their states; returns how many acts it did. */
export async function seedClaimFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const courtId = courtIds.firstInstance;
  let done = 0;
  for (const number of [F.filed, F.served]) {
    const file = await fileOf(courtId, number);
    const plaintiff = file?.parties.find((p) => p.side === 'PLAINTIFF');
    const defendant = file?.parties.find((p) => p.side === 'DEFENDANT');
    if (!file || !plaintiff || !defendant) continue;
    if (file._count.briefs === 0) {
      await fileCounterClaim(file.id, defendant.id, signingSecret);
      done += 1;
    }
    if (number !== F.served) continue;
    const brief = await getDb().brief.findFirst({ where: { caseFileId: file.id, kind: 'COUNTER_CLAIM' }, select: { id: true, servedAt: true } });
    if (brief && brief.servedAt === null) {
      await act('case.brief.serve', file.id, await actingAs(F.rapporteur, 'JUDGE_RAPPORTEUR'), { briefId: brief.id, partyIds: [plaintiff.id], secret: signingSecret });
      done += 1;
    }
  }
  return done;
}
