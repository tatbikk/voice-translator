// The demo data of «فضاء الخبير» (Phase 4, lot 4هـ; arts. 119, 124 to 127 and 625; every name and number is fictitious),
// written by the platform's own functions, never by hand in the tables. The files 1229 and 1230 go by the acts themselves
// (executeCaseAction, through seed-lot5.ts). The meeting of 1231 is past: its steps call the same domain functions with the
// past moment of each, and apply what the core's table declares for the act (applyDeclaredEffects), so that the statuses,
// the facts and the limits are those the acts would have written then. Idempotent: a file that already has a measure is
// left as the seed, the owner or a visitor brought it, for an act refused there would stop the release.
import { lawArticles, moroccoDay, PROCEDURE_ACTIONS, type CaseSnapshot, type LegalBasis, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { applyDeclaredEffects, type ApplyInput } from '@/server/cases/effects';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { eventTransaction, type EventActor } from '@/server/events/append';
import { randomUUID } from 'node:crypto';
import { sha256Hex } from '@/server/documents/service';
import { documentStore } from '@/server/documents/store';
import { acceptMission, depositReport, fileMinutes, summonParties, transmitMission } from '@/server/expert/acts';
import { fixFees } from '@/server/expert/fees';
import { createReportDraft, pasteReportText } from '@/server/expert/report-drafts';
import { depositSum, orderInvestigation } from '@/server/investigations/order';
import { demoEmail, type DemoCourtKey } from './seed-data/accounts';
import { DEMO_EXPERT_FILES, DEMO_INCIDENT_FILES } from './seed-data/investigations';
import { DEMO_MODEL_CASE } from './seed-data/model-case';
import { depositedPdf } from './seed-cases';
import { act, actingAs, type Acting } from './seed-lot5';

const DAY = 86_400_000;
type Tx = Prisma.TransactionClient;

interface Stage {
  readonly id: string;
  readonly plaintiffPartyId: string;
}

async function stageOf(courtId: string, spec: { readonly file: number; readonly plaintiff: string }): Promise<Stage | null> {
  const db = getDb();
  const file = await db.caseFile.findFirst({ where: { courtId, number: spec.file, isDemo: true }, select: { id: true } });
  if (!file) return null;
  const party = await db.caseParty.findFirst({ where: { caseFileId: file.id, side: 'PLAINTIFF', displayName: spec.plaintiff }, select: { id: true } });
  return party ? { id: file.id, plaintiffPartyId: party.id } : null;
}

const hasMeasure = async (caseFileId: string) => (await getDb().investigation.count({ where: { caseFileId } })) > 0;

/** Who acts in an expertise seeded, and what it says. */
interface Cast {
  readonly rapporteur: string;
  readonly expert: string;
  readonly depositor: string;
  readonly points: readonly string[];
  readonly place: string;
  readonly report: string;
}

const DEMO_CAST: Cast = {
  rapporteur: DEMO_EXPERT_FILES.rapporteur,
  expert: DEMO_EXPERT_FILES.expert,
  depositor: DEMO_EXPERT_FILES.depositor,
  points: DEMO_EXPERT_FILES.points,
  place: DEMO_EXPERT_FILES.place,
  report: DEMO_INCIDENT_FILES.report,
};

/** The model case (lot 4ل): its own actors. */
const MODEL_CAST: Cast = {
  rapporteur: DEMO_MODEL_CASE.rapporteur,
  expert: DEMO_MODEL_CASE.expert,
  depositor: DEMO_MODEL_CASE.plaintiffCounsel,
  points: DEMO_MODEL_CASE.points,
  place: DEMO_MODEL_CASE.place,
  report: DEMO_MODEL_CASE.report,
};

async function expertEntryId(cast: Cast): Promise<string> {
  const user = await getDb().user.findUniqueOrThrow({ where: { email: demoEmail(cast.expert) }, select: { id: true } });
  return (await getDb().expertRollEntry.findFirstOrThrow({ where: { userId: user.id }, select: { id: true } })).id;
}

const documentsOfMission = async (caseFileId: string) =>
  (await getDb().document.findMany({ where: { caseFileId, docType: { in: ['APPLICATION', 'EXHIBIT'] }, visibility: 'CASE', mediaType: 'application/pdf' }, select: { id: true } })).map((d) => d.id);

const orderBody = async (stage: Stage, secret: string, cast: Cast = DEMO_CAST) => ({
  kind: 'EXPERTISE',
  source: 'ORDER',
  requestedByPartyId: stage.plaintiffPartyId,
  points: [...cast.points],
  expertEntryId: await expertEntryId(cast),
  amountCents: DEMO_EXPERT_FILES.depositCents,
  depositPartyId: stage.plaintiffPartyId,
  secret,
});

/** Ordered, deposited, accepted and, for the open file, its mission served: by the acts themselves, now. */
async function seedNow(stage: Stage, serveMission: boolean, secret: string): Promise<boolean> {
  if (await hasMeasure(stage.id)) return false;
  const rapporteur = await actingAs(DEMO_EXPERT_FILES.rapporteur, 'JUDGE_RAPPORTEUR');
  const expert = await actingAs(DEMO_EXPERT_FILES.expert, 'EXPERT');
  await act('case.investigation.order', stage.id, rapporteur, await orderBody(stage, secret));
  await act('case.investigation.deposit', stage.id, await actingAs(DEMO_EXPERT_FILES.depositor, 'LAWYER'), { outcome: 'SUCCEEDED' });
  await act('case.expert.accept', stage.id, expert, { noGround: true, secret });
  if (serveMission) await act('case.expert.transmit-mission', stage.id, rapporteur, { documentIds: await documentsOfMission(stage.id), briefIds: [], reportDays: DEMO_EXPERT_FILES.reportDays, secret });
  return true;
}

export interface PastInput {
  readonly tx: Tx;
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly legalBasis: LegalBasis;
}

/** One act as it would have been taken at `now`: its domain function, then what the table declares for it. */
export async function past(
  code: string,
  caseFileId: string,
  who: Acting,
  now: Date,
  run: (input: PastInput) => Promise<{ ok: boolean; reason?: string; limits?: ApplyInput['limits']; onService?: ApplyInput['onService'] }>,
): Promise<void> {
  const action = PROCEDURE_ACTIONS.find((a) => a.code === code);
  if (!action) throw new Error(`seed-expert: unknown act ${code}`);
  const legalBasis = lawArticles(...action.articles);
  await eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    const snapshot = await caseSnapshot(caseFileId, now, { db: tx });
    if (!snapshot) throw new Error('seed-expert: no file');
    const outcome = await run({ tx, caseFileId, snapshot, subject: who.subject, actor: who.actor, now, legalBasis });
    if (!outcome.ok) throw new Error(`seed-expert: ${code} refused (${outcome.reason ?? 'unknown'})`);
    await applyDeclaredEffects(tx, {
      caseFileId,
      action,
      before: snapshot,
      actor: who.actor,
      now,
      legalBasis,
      ...(outcome.limits ? { limits: outcome.limits } : {}),
      ...(outcome.onService ? { onService: outcome.onService } : {}),
    });
  });
}

interface PastDays {
  readonly order: number;
  readonly deposit: number;
  readonly accept: number;
  readonly mission: number;
  readonly summons: number;
  readonly meeting: number;
}

/** The file whose meeting was held, every party and its counsel served in their accounts before it. */
async function seedMet(stage: Stage, daysAgo: PastDays = DEMO_EXPERT_FILES.met.daysAgo, cast: Cast = DEMO_CAST): Promise<boolean> {
  if (await hasMeasure(stage.id)) return false;
  const { meetingTime } = DEMO_EXPERT_FILES.met;
  const now = clock.now();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const rapporteur = await actingAs(cast.rapporteur, 'JUDGE_RAPPORTEUR');
  const expert = await actingAs(cast.expert, 'EXPERT');
  const body = await orderBody(stage, '', cast);
  await past('case.investigation.order', stage.id, rapporteur, ago(daysAgo.order), (input) =>
    orderInvestigation(input.tx, {
      ...input,
      value: { kind: 'EXPERTISE', source: 'ORDER', requestedByPartyId: body.requestedByPartyId, points: body.points, expertEntryId: body.expertEntryId, amountCents: body.amountCents, depositPartyId: body.depositPartyId },
    }),
  );
  await past('case.investigation.deposit', stage.id, await actingAs(cast.depositor, 'LAWYER'), ago(daysAgo.deposit), (input) => depositSum(input.tx, { ...input, value: { outcome: 'SUCCEEDED' } }));
  await past('case.expert.accept', stage.id, expert, ago(daysAgo.accept), (input) => acceptMission(input.tx, input));
  const documentIds = await documentsOfMission(stage.id);
  await past('case.expert.transmit-mission', stage.id, rapporteur, ago(daysAgo.mission), (input) =>
    transmitMission(input.tx, { ...input, value: { documentIds, briefIds: [], reportDays: DEMO_EXPERT_FILES.reportDays } }),
  );
  await past('case.expert.summon-parties', stage.id, expert, ago(daysAgo.summons), (input) =>
    summonParties(input.tx, { ...input, value: { date: moroccoDay(ago(daysAgo.meeting)), time: meetingTime, place: cast.place } }),
  );
  return true;
}

/** After the meeting: its minutes and the report, `report` days ago; then, for `withFees`, the order of the fees. */
async function seedReported(stage: Stage, withFees: boolean, cast: Cast = DEMO_CAST): Promise<boolean> {
  const { daysAgo } = DEMO_INCIDENT_FILES;
  if (!(await seedMet(stage, daysAgo, cast))) return false;
  const now = clock.now();
  const at = new Date(now.getTime() - daysAgo.report * DAY);
  const rapporteur = await actingAs(cast.rapporteur, 'JUDGE_RAPPORTEUR');
  const expert = await actingAs(cast.expert, 'EXPERT');
  const bytes = depositedPdf('expert-minutes');
  const documentId = randomUUID();
  const storageKey = `cases/${stage.id}/${documentId}`;
  await documentStore().put(storageKey, bytes, 'application/pdf');
  const parties = (await getDb().caseParty.findMany({ where: { caseFileId: stage.id }, select: { id: true } })).map((p) => p.id);
  await past('case.expert.attendance-minutes', stage.id, expert, at, (input) =>
    fileMinutes(input.tx, {
      ...input,
      value: { conciliation: 'NOT_RECONCILED', attended: parties, attendedCounsel: parties, scan: { documentId, storageKey, sha256: sha256Hex(bytes), byteSize: bytes.byteLength, mediaType: 'application/pdf', title: null } },
    }),
  );
  const draft = await createReportDraft(expert.subject, expert.actor, stage.id, at);
  if (!draft.ok) throw new Error('seed-expert: no draft of the report');
  const written = await pasteReportText(draft.value.draftId, expert.actor, cast.report, at);
  if (!written.ok) throw new Error('seed-expert: the draft was not written');
  await past('case.expert.deposit-report', stage.id, expert, at, (input) => depositReport(input.tx, { ...input, value: { draftId: draft.value.draftId } }));
  if (withFees) {
    const measure = await getDb().investigation.findFirstOrThrow({ where: { caseFileId: stage.id, latest: true }, select: { id: true } });
    await past('case.expert.fix-fees', stage.id, rapporteur, new Date(now.getTime() - daysAgo.fees * DAY), (input) =>
      fixFees(input.tx, { ...input, value: { investigationId: measure.id, amountCents: DEMO_INCIDENT_FILES.feesCents, reason: DEMO_INCIDENT_FILES.feesReason } }),
    );
  }
  return true;
}

/** The expertise served now, and on it the challenge of the defendant's counsel. */
async function seedChallenged(stage: Stage, secret: string): Promise<boolean> {
  if (!(await seedNow(stage, true, secret))) return false;
  const party = await getDb().caseParty.findFirstOrThrow({ where: { caseFileId: stage.id, side: 'DEFENDANT' }, select: { id: true } });
  const { grounds, statement } = DEMO_INCIDENT_FILES.challenge;
  await act('case.expert.challenge', stage.id, await actingAs(DEMO_INCIDENT_FILES.challenger, 'LAWYER'), { partyId: party.id, grounds: [...grounds], statement, secret });
  return true;
}

/** The expertise ordered now and nothing deposited: its limit runs. */
async function seedUnpaid(stage: Stage, secret: string): Promise<boolean> {
  if (await hasMeasure(stage.id)) return false;
  await act('case.investigation.order', stage.id, await actingAs(DEMO_EXPERT_FILES.rapporteur, 'JUDGE_RAPPORTEUR'), await orderBody(stage, secret));
  return true;
}

/** Brings the files of «فضاء الخبير» and of its incidents to their states; returns how many it moved. */
export async function seedExpertFiles(courtIds: Record<DemoCourtKey, string>, signingSecret: string): Promise<number> {
  const courtId = courtIds.firstInstance;
  let moved = 0;
  const accepted = await stageOf(courtId, DEMO_EXPERT_FILES.accepted);
  if (accepted && (await seedNow(accepted, false, signingSecret))) moved += 1;
  const open = await stageOf(courtId, DEMO_EXPERT_FILES.open);
  if (open && (await seedNow(open, true, signingSecret))) moved += 1;
  const met = await stageOf(courtId, DEMO_EXPERT_FILES.met);
  if (met && (await seedMet(met))) moved += 1;
  const served = await stageOf(courtId, DEMO_INCIDENT_FILES.served);
  if (served && (await seedNow(served, true, signingSecret))) moved += 1;
  const challenged = await stageOf(courtId, DEMO_INCIDENT_FILES.challenged);
  if (challenged && (await seedChallenged(challenged, signingSecret))) moved += 1;
  const reported = await stageOf(courtId, DEMO_INCIDENT_FILES.reported);
  if (reported && (await seedReported(reported, false))) moved += 1;
  const ordered = await stageOf(courtId, DEMO_INCIDENT_FILES.ordered);
  if (ordered && (await seedReported(ordered, true))) moved += 1;
  const unpaid = await stageOf(courtId, DEMO_INCIDENT_FILES.unpaid);
  if (unpaid && (await seedUnpaid(unpaid, signingSecret))) moved += 1;
  const model = await stageOf(courtId, { file: DEMO_MODEL_CASE.afterExpertise, plaintiff: DEMO_MODEL_CASE.plaintiff });
  if (model && (await seedReported(model, true, MODEL_CAST))) moved += 1;
  return moved;
}
