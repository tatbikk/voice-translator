// Independent review IR-10: what packages/core/src/procedure/transitions.ts
// declares for an act (its next status, the facts it sets, the time limits it
// closes and opens) is applied by one applier, inside the act's transaction,
// after the act's own executor, and verified on the snapshot rebuilt after it
// (decision 73). Written before the code:
//   (a) for every act that has an executor, executed through its route, the
//       state after execution is the declaration's: each declared fact true,
//       the status as declared (unchanged when none is declared);
//   (b) the applier itself, called directly on constructed files, on acts the
//       next phase will execute: a next status (the status changes and the
//       event records it); a time limit opened (a row with its start, end and
//       rule version, computed with the tables in force on the day of its
//       trigger, not today's); a declared fact the snapshot derives from
//       nothing (stored, then read back by the snapshot); a time limit closed;
//       and the refusals: a declared effect that does not hold, a limit opened
//       without what it runs from, a limit the act does not declare;
//   (c) is structural (tests/architecture/act-effects.test.ts).
// The review of the fix added, before its code: the facts of the investigation
// and of the envelopes read from their rows; a stored fact retracted by a
// declaration (clears); a limit met by the act it awaited (meets) apart from one
// closed; a trigger bounded by the file's registration and the act, a judge's day
// not before the trigger; the calendar of the day of the computation with the
// time-limit table of the trigger's day. The route's side of a declared effect
// that does not hold is in tests/integration/act-effects-route.test.ts.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACTIONS,
  addDays,
  computeTimeLimit,
  moroccoDay,
  moroccoInstant,
  resolveLegalBasis,
  type CaseFact,
  type CaseSnapshot,
  type LegalBasis,
  type ProcedureAction,
} from '@mahkama/core';
import { proposalFor } from '@/server/assignment/proposal';
import { executableActs } from '@/server/cases/executors';
import { applyDeclaredEffects, DeclaredEffectError, type LimitStatement, type LimitStatements } from '@/server/cases/effects';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { storeDocument } from '@/server/documents/service';
import { eventTransaction, type EventActor } from '@/server/events/append';
import { forgetRuleCache, holidayCalendar, timeLimitRules } from '@/server/rules/store';
import { PUBLIC_DEFENDANT_CASE, PUBLIC_ESTABLISHMENT, withParties } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, theCourt, type TestUser } from '../helpers/factories';
import { fileCase, giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { draftMinutes, giveBackInHearing, HEARING_SECRET, sittingFile, textToSign, type SittingFile } from '../helpers/hearings';
import { useFreshDatabase } from '../helpers/reset';
import { pdfBytes } from '../helpers/samples';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

function declaration(code: string): ProcedureAction {
  const procedure = ACTIONS[code]?.procedure;
  if (!procedure) throw new Error(`no procedural act ${code}`);
  return procedure;
}

function basisOf(code: string): LegalBasis {
  const rule = ACTIONS[code];
  if (!rule) throw new Error(`no action ${code}`);
  return resolveLegalBasis(rule);
}

async function snapshotOf(caseFileId: string): Promise<CaseSnapshot> {
  const snapshot = await caseSnapshot(caseFileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  return snapshot;
}

const actorOf = (user: TestUser, role: string): EventActor => ({ userId: user.id, roleAssignmentId: user.roleAssignmentId, role, viaDemoSwitch: false });

/** Calls the applier alone, inside a transaction of the event log, as the executor's transaction would. */
async function apply(caseFileId: string, action: ProcedureAction, actor: EventActor, limits?: LimitStatements) {
  const before = await snapshotOf(caseFileId);
  return eventTransaction((tx) => applyDeclaredEffects(tx, { caseFileId, action, before, actor, now: clock.now(), ...(limits ? { limits } : {}) }));
}

const fileStatus = async (caseFileId: string) => (await one<{ status: string }>('SELECT status::text FROM "CaseFile" WHERE id = $1', [caseFileId])).status;
const storedFacts = async (caseFileId: string) => (await one<{ facts: string[] }>('SELECT facts FROM "CaseFile" WHERE id = $1', [caseFileId])).facts;

let lawyerUser: TestUser;
let registryUser: TestUser;
let prosecutorUser: TestUser;
let secret: string;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  forgetRuleCache();
  await makeModelCourt(court.id);
  lawyerUser = await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' });
  registryUser = await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registry' });
  prosecutorUser = await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor' });
  await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  secret = await giveSigningSecret(lawyerUser.id);
}, 120_000);

// ---------------------------------------------------------------------------
// (a) Every act that has an executor does what it declares.

interface ActRun {
  /** the file the act runs on, ready for it */
  readonly file: () => Promise<string>;
  readonly as: () => Promise<Client>;
  readonly run: (client: Client, caseFileId: string) => Promise<ApiResponse>;
}

const upload = (code: string) => (client: Client, caseFileId: string) =>
  client.post(`/api/v1/cases/${caseFileId}/uploads/${code}`, undefined, {
    query: { name: 'piece.pdf' },
    rawBody: Buffer.from(pdfBytes(code)),
    headers: { 'content-type': 'application/octet-stream' },
  });
/** An upload whose fields travel in its header, as the browser sends them. */
const produced = (code: string, fields: Record<string, string>) => (client: Client, caseFileId: string) =>
  client.post(`/api/v1/cases/${caseFileId}/uploads/${code}`, undefined, {
    query: { name: 'piece.pdf' },
    rawBody: Buffer.from(pdfBytes(code)),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': Buffer.from(JSON.stringify(fields)).toString('base64url') },
  });
const preparationOrderOf = async (caseFileId: string) => (await one<{ id: string }>(`SELECT id FROM "PreparationOrder" WHERE "caseFileId" = $1`, [caseFileId])).id;
const json = (code: string, body: Record<string, unknown> = {}) => (client: Client, caseFileId: string) =>
  client.post(`/api/v1/cases/${caseFileId}/actions/${code}`, body);

let registered: Promise<string> | null = null;
/** One registered model case for the three buttons of the registry, run in the table's order. */
const registeredCase = () => (registered ??= login(lawyerUser).then((c) => fileCase(c, secret, { exhibits: 1 })).then((f) => f.caseFileId));

async function administrativeCase(): Promise<{ caseFileId: string; commissioner: TestUser }> {
  const court = await createCourt();
  await sql(`UPDATE "Court" SET specialty = 'ADMINISTRATIVE' WHERE id = $1`, [court.id]);
  const file = await createCaseFile({ courtId: court.id, status: 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET "referredToCommissionerAt" = now(), "registeredAt" = now() WHERE id = $1`, [file.id]);
  const commissioner = await createUser({ roles: [{ role: 'ROYAL_COMMISSIONER', courtId: court.id }], label: 'commissioner' });
  return { caseFileId: file.id, commissioner };
}
let administrative: Promise<{ caseFileId: string; commissioner: TestUser }> | null = null;

/** Station 3 (lot 3c): a president with his signing secret and two rapporteurs of the court. */
interface Assigning {
  readonly president: TestUser;
  readonly secret: string;
  readonly judges: readonly [TestUser, TestUser];
}
let assigning: Promise<Assigning> | null = null;
const assigners = () =>
  (assigning ??= (async () => {
    const court = await theCourt();
    const president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'assigning-president' });
    const judges = [
      await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }], label: 'assigned-a' }),
      await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }], label: 'assigned-b' }),
    ] as const;
    return { president, secret: await giveSigningSecret(president.id, 'Assigning-secret-2026'), judges };
  })());
/** A registered file of the model court, waiting for its rapporteur; assigned to the judge when one is given. */
async function waitingFile(assignedTo?: TestUser): Promise<string> {
  const file = await createCaseFile({ courtId: (await theCourt()).id, status: assignedTo ? 'RAPPORTEUR_ASSIGNED' : 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "registeredAt" = now(), "rapporteurUserId" = $2 WHERE id = $1`, [file.id, assignedTo?.id ?? null]);
  return file.id;
}
const proposedFor = async (caseFileId: string): Promise<string> => {
  const userId = (await proposalFor(caseFileId, new Date()))?.proposal.userId;
  if (!userId) throw new Error('no proposal');
  return userId;
};

/** The hearing of its panel each file of «تعيين الجلسة» is set to (lot 4هـ). */
const hearingOf = new Map<string, string>();

/** The file of the act running, listed in a hearing that sits (lot 5ب). */
let inSession: SittingFile | null = null;
const sittingNow = (): SittingFile => {
  if (!inSession) throw new Error('no file in session');
  return inSession;
};
async function inHearing(marked: boolean): Promise<string> {
  inSession = await sittingFile({ marked });
  return inSession.caseFileId;
}
/** Decided on in the hearing, its minutes drafted by the clerk (lot 5ج). */
async function minutedFile(): Promise<string> {
  const caseFileId = await inHearing(true);
  const { listingId, president, clerk } = sittingNow();
  await giveBackInHearing(caseFileId, president);
  await draftMinutes(caseFileId, listingId, clerk);
  return caseFileId;
}
const minutesRow = (caseFileId: string) => one<{ id: string; sha256: string | null }>(`SELECT m.id, d.sha256 FROM "HearingMinutes" m LEFT JOIN "Document" d ON d.id = m."documentId" WHERE m."caseFileId" = $1 AND m.position = 0`, [caseFileId]);
function hearingDecision(code: string, body: () => Record<string, unknown>): ActRun {
  return {
    file: () => inHearing(true),
    as: () => login(sittingNow().president),
    run: (client: Client, caseFileId: string) => json(code, { attendanceVersion: 1, secret: HEARING_SECRET, ...body() })(client, caseFileId),
  };
}

const RUNS: Readonly<Record<string, ActRun>> = {
  'case.registration.stamp': { file: registeredCase, as: () => login(registryUser), run: json('case.registration.stamp') },
  'case.registration.note-to-judge': {
    file: registeredCase,
    as: () => login(registryUser),
    run: json('case.registration.note-to-judge', { reason: 'OTHER', text: 'ملاحظة للاختبار.' }),
  },
  'case.prosecution.conclusions': {
    file: async () => (await fileCase(await login(lawyerUser), secret, { card: withParties(PUBLIC_DEFENDANT_CASE, [PUBLIC_ESTABLISHMENT]), exhibits: 1 })).caseFileId,
    as: () => login(prosecutorUser),
    run: upload('case.prosecution.conclusions'),
  },
  'case.commissioner.opinion': {
    file: async () => (await (administrative ??= administrativeCase())).caseFileId,
    as: async () => login((await (administrative ??= administrativeCase())).commissioner),
    run: upload('case.commissioner.opinion'),
  },
  'case.rapporteur.confirm': {
    file: () => waitingFile(),
    as: async () => login((await assigners()).president),
    run: async (client, caseFileId) => json('case.rapporteur.confirm', { proposedUserId: await proposedFor(caseFileId), secret: (await assigners()).secret })(client, caseFileId),
  },
  'case.rapporteur.assign-other': {
    file: () => waitingFile(),
    as: async () => login((await assigners()).president),
    run: async (client, caseFileId) => {
      const { judges, secret: signing } = await assigners();
      const proposal = await proposedFor(caseFileId);
      const other = judges.find((j) => j.id !== proposal) as TestUser;
      return json('case.rapporteur.assign-other', { judgeUserId: other.id, reason: 'تعليل للاختبار', secret: signing })(client, caseFileId);
    },
  },
  'case.rapporteur.change': {
    file: async () => waitingFile((await assigners()).judges[0]),
    as: async () => login((await assigners()).president),
    run: async (client, caseFileId) => {
      const { judges, secret: signing } = await assigners();
      return json('case.rapporteur.change', { judgeUserId: judges[1].id, reason: 'تعليل للاختبار', secret: signing })(client, caseFileId);
    },
  },
  // Station 4 (lot 4d): «إنذار بتصحيح المسطرة» by the rapporteur, to the claimant the checklist names (decision 124).
  'case.order.cure-defects': {
    file: async () => {
      const caseFileId = await waitingFile((await assigners()).judges[1]);
      await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES (gen_random_uuid(), $1, 'PLAINTIFF', 'LEGAL', 'شركة للاختبار', 1)`, [caseFileId]);
      return caseFileId;
    },
    as: async () => login((await assigners()).judges[1]),
    run: async (client, caseFileId) => {
      const judge = (await assigners()).judges[1];
      return json('case.order.cure-defects', { grounds: ['STATEMENTS'], text: 'نص الإنذار للاختبار', days: 10, secret: await giveSigningSecret(judge.id, 'Cure-secret-2026') })(client, caseFileId);
    },
  },
  // Station 4 (lot 4هـ): «تعيين الجلسة» by the rapporteur, a hearing of the file's panel; no signature.
  'case.hearing.set': {
    file: async () => {
      const caseFileId = await waitingFile((await assigners()).judges[1]);
      const court = await theCourt();
      const panelId = await createPanel(court.id);
      await sql(`UPDATE "CaseFile" SET "panelId" = $2 WHERE id = $1`, [caseFileId, panelId]);
      const hearingId = randomUUID();
      await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 1', now() + interval '40 days')`, [hearingId, court.id, panelId]);
      hearingOf.set(caseFileId, hearingId);
      return caseFileId;
    },
    as: async () => login((await assigners()).judges[1]),
    run: (client, caseFileId) => json('case.hearing.set', { hearingId: hearingOf.get(caseFileId) })(client, caseFileId),
  },
  // Station 4 (lot 4و): «استدعاء الأطراف وتبليغ المقال الافتتاحي», signed, once the hearing is set.
  'case.summons.order': {
    file: () => summonedFile('RAPPORTEUR_ASSIGNED'),
    as: async () => login((await assigners()).judges[1]),
    run: async (client, caseFileId) => json('case.summons.order', { secret: await rapporteurSecret() })(client, caseFileId),
  },
  // «إعادة الاستدعاء» for one party, in notification.
  'case.summons.reissue': {
    file: () => summonedFile('IN_NOTIFICATION'),
    as: async () => login((await assigners()).judges[1]),
    run: async (client, caseFileId) => json('case.summons.reissue', { partyIds: [partyOf.get(caseFileId)], secret: await rapporteurSecret() })(client, caseFileId),
  },
  // «الأمر بالتبليغ بطريقة أخرى»: the clerk, signed and reasoned (art. 83, decision 86).
  'case.service.order-channel': {
    file: () => summonedFile('RAPPORTEUR_ASSIGNED'),
    as: async () => login((await assigners()).judges[1]),
    run: async (client, caseFileId) =>
      json('case.service.order-channel', { partyIds: [partyOf.get(caseFileId)], channel: 'CLERK', reason: 'تعليل للاختبار', secret: await rapporteurSecret() })(client, caseFileId),
  },
  // Station 4 (lot 4ز): «إحالة على النيابة العامة», a ground of the referral table in force, reasoned and signed (decision 122).
  // A rapporteur of its own: the second factor caps the codes issued to one account in a window.
  'case.prosecution.refer': {
    file: async () => waitingFile(await referringJudge()),
    as: async () => login(await referringJudge()),
    run: async (client, caseFileId) =>
      json('case.prosecution.refer', { ground: 'PRINCIPAL_PARTY', item: 4, reason: 'تعليل للاختبار', secret: await giveSigningSecret((await referringJudge()).id, 'Referral-secret-2026') })(client, caseFileId),
  },
  // Station 4 at the notification office (شطر 5أ): «تنفيذ» of a file summoned, signed by the clerk of the court.
  'case.envelopes.dispatch': {
    file: async () => {
      // A rapporteur of its own: the second factor caps the codes issued to one account in a window.
      const caseFileId = await summonedFile('RAPPORTEUR_ASSIGNED');
      const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: (await theCourt()).id }], label: 'dispatch-judge' });
      await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [caseFileId, judge.id]);
      const res = await (await login(judge)).post(`/api/v1/cases/${caseFileId}/actions/case.summons.order`, { secret: await giveSigningSecret(judge.id, 'Dispatch-judge-2026') });
      if (res.status !== 200) throw new Error(`summons refused: ${String(res.status)}`);
      return caseFileId;
    },
    as: async () => login(await notificationClerk()),
    run: async (client, caseFileId) =>
      json('case.envelopes.dispatch', {
        envelopeIds: (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY'`, [caseFileId])).map((e) => e.id),
        secret: await giveSigningSecret((await notificationClerk()).id, 'Dispatch-secret-2026'),
      })(client, caseFileId),
  },
  // «تعيين المفوض القضائي» (lot 6أ, decision 140): the plaintiff's lawyer names a bailiff of the court for the envelope
  // dispatched by the bailiff that waits for one.
  'case.bailiff.designate': {
    file: async () => {
      const caseFileId = await summonedFile('IN_NOTIFICATION');
      const lawyer = await designatingLawyer();
      const plaintiff = randomUUID();
      await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة مدعية للاختبار', 0)`, [plaintiff, caseFileId]);
      await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES (gen_random_uuid(), $1, $2, now())`, [plaintiff, lawyer.id]);
      await sql(
        `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "createdAt") VALUES (gen_random_uuid(), $1, $2, 'SUMMONS', 'BAILIFF', 'DISPATCHED', now(), now())`,
        [caseFileId, partyOf.get(caseFileId)],
      );
      return caseFileId;
    },
    as: async () => login(await designatingLawyer()),
    run: async (client, caseFileId) => json('case.bailiff.designate', { bailiffUserId: (await designatedBailiff()).id })(client, caseFileId),
  },
  // «تأكيد التمديد» (lot «سجل الأعطال والشهادة الورقية»; decision 111): a limit of the rapporteur's file extended
  // provisionally by a recorded outage, confirmed signed.
  'case.time-limit.confirm-extension': {
    file: async () => {
      const caseFileId = await waitingFile(await referringJudge());
      const admin = await createUser({ roles: ['SYSTEM_ADMIN'], label: 'outage-admin' });
      const outageId = randomUUID();
      await sql(
        `INSERT INTO "PlatformOutage" (id, "startedAt", "endedAt", "recordedByUserId", "recordedAt", "endedByUserId", "endRecordedAt")
         VALUES ($1, now() - interval '400 days 2 hours', now() - interval '400 days 1 hour', $2, now(), $2, now())`,
        [outageId, admin.id],
      );
      const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY id LIMIT 1`);
      await sql(
        `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "startsAt", "endsAt", "lastDay", "baseEndsAt", "baseLastDay", "outageIds", status, computation)
         VALUES (gen_random_uuid(), $1, 'REPLY', $2, now(), now() + interval '30 days', '2099-01-02', now() + interval '29 days', '2099-01-01', ARRAY[$3::uuid], 'RUNNING', $4::jsonb)`,
        [caseFileId, ruleSet.id, outageId, JSON.stringify({ uncertainties: [{ kind: 'OUTAGE', outageIds: [outageId] }] })],
      );
      return caseFileId;
    },
    as: async () => login(await referringJudge()),
    run: async (client, caseFileId) =>
      json('case.time-limit.confirm-extension', {
        timeLimitId: (await one<{ id: string }>(`SELECT id FROM "TimeLimit" WHERE "caseFileId" = $1`, [caseFileId])).id,
        secret: await giveSigningSecret((await referringJudge()).id, 'Referral-secret-2026'),
      })(client, caseFileId),
  },
  // The paper certificate of an envelope dispatched by the clerk: its scan filed, signed (art. 85; decision 142).
  'case.certificate.record-paper': {
    file: async () => paperFile(),
    as: async () => login(await notificationClerk()),
    run: async (client: Client, caseFileId: string) =>
      client.post(`/api/v1/cases/${caseFileId}/uploads/case.certificate.record-paper`, undefined, {
        query: { name: 'certificate.pdf' },
        rawBody: Buffer.from(pdfBytes('paper certificate')),
        headers: {
          'content-type': 'application/octet-stream',
          'x-certificate': Buffer.from(
            JSON.stringify({
              envelopeId: (await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1`, [caseFileId])).id,
              secret: await giveSigningSecret((await notificationClerk()).id, 'Paper-secret-2026'),
            }),
            'utf8',
          ).toString('base64url'),
        },
      }),
  },
  // Impossible service (art. 86; lot 6ج): the address looked up, the minutes, exhaustion, each for the party named.
  'case.address.lookup': {
    file: async () => failedFile(['SERVICE_FAILED']),
    as: async () => login(await assessingJudge()),
    run: async (client: Client, caseFileId: string) => json('case.address.lookup', { partyId: partyOf.get(caseFileId) })(client, caseFileId),
  },
  'case.service.failure-minutes': {
    file: async () => failedFile(['SERVICE_FAILED', 'ADDRESS_LOOKED_UP']),
    as: async () => login(await notificationClerk()),
    run: async (client: Client, caseFileId: string) =>
      json('case.service.failure-minutes', { partyId: partyOf.get(caseFileId), secret: await giveSigningSecret((await notificationClerk()).id, 'Minutes-secret-2026') })(client, caseFileId),
  },
  'case.service.exhausted': {
    file: async () => failedFile(['SERVICE_FAILED', 'ADDRESS_LOOKED_UP', 'SERVICE_MINUTED']),
    as: async () => login(await assessingJudge()),
    run: async (client: Client, caseFileId: string) =>
      json('case.service.exhausted', { partyId: partyOf.get(caseFileId), secret: await giveSigningSecret((await assessingJudge()).id, 'Assessing-secret-2026') })(client, caseFileId),
  },
  // Lot 4ب: a brief filed by counsel from his draft, on paper by the registry, and «إنهاء النيابة» by the rapporteur.
  'case.brief.file': {
    file: async () => briefFile(),
    as: async () => login(lawyerUser),
    run: async (client: Client, caseFileId: string) => {
      const created = await client.post<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId: partyOf.get(caseFileId), kind: 'REPLY' });
      const draftId = created.data?.draftId ?? '';
      await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: في الشكل.\nثانيا: في الموضوع.' });
      return json('case.brief.file', { draftId, secret })(client, caseFileId);
    },
  },
  'case.brief.file-paper': {
    file: async () => briefFile(),
    as: () => registryClient(),
    run: async (client: Client, caseFileId: string) => {
      const created = await client.post<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId: partyOf.get(caseFileId), kind: 'REJOINDER' });
      const draftId = created.data?.draftId ?? '';
      await client.post(`/api/v1/brief-drafts/${draftId}/main`, undefined, { query: { name: 'scan.pdf' }, rawBody: Buffer.from(pdfBytes('paper brief')), headers: { 'content-type': 'application/octet-stream' } });
      return json('case.brief.file-paper', { draftId, originalLocation: 'الرف 3', secret: await giveSigningSecret(registryUser.id, 'Registry-secret-2026') })(client, caseFileId);
    },
  },
  'case.counsel.end': {
    file: async () => briefFile(),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) => {
      const representationId = (await one<{ id: string }>(`SELECT id FROM "Representation" WHERE "partyId" = $1`, [partyOf.get(caseFileId)])).id;
      return json('case.counsel.end', { representationId, reason: 'سبب الإنهاء', secret: await giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026') })(client, caseFileId);
    },
  },
  // Lot 4ج: «تبليغ المذكرة», «منح أجل للتعقيب» and «اعتبار القضية جاهزة», the rapporteur's, signed.
  'case.brief.serve': {
    file: async () => exchangeFile({ brief: true }),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.brief.serve', { briefId: briefOf.get(caseFileId), partyIds: [opponentOf.get(caseFileId)], secret: await giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026') })(client, caseFileId),
  },
  'case.order.reply-deadline': {
    file: async () => exchangeFile({ brief: false }),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.order.reply-deadline', { partyIds: [opponentOf.get(caseFileId)], days: 10, secret: await giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026') })(client, caseFileId),
  },
  'case.declare-ready': {
    file: async () => {
      const caseFileId = await exchangeFile({ brief: false });
      // A reply limit granted, then run out: «انقضت آجال تقديم الردود» (art. 106).
      const judge = await judgeClient();
      const granted = await json('case.order.reply-deadline', { partyIds: [partyOf.get(caseFileId)], days: 5, secret: await giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026') })(judge, caseFileId);
      if (granted.status !== 200) throw new Error(describeResponse(granted));
      await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY'`, [caseFileId]);
      return caseFileId;
    },
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.declare-ready', { hearingId: readyHearingOf.get(caseFileId), secret: await giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026') })(client, caseFileId),
  },
  // Lot 4د: the measures of investigation, the rapporteur's, signed; the deposit, the charged party's counsel's.
  'case.investigation.order': {
    file: async () => exchangeFile({ brief: false }),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.investigation.order', { ...measure(caseFileId), secret: await judgeSecret() })(client, caseFileId),
  },
  'case.investigation.deposit': {
    file: async () => measureFile(),
    as: async () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.investigation.deposit', { outcome: 'SUCCEEDED' })(client, caseFileId),
  },
  'case.investigation.authorize-other-party': {
    file: async () => measureFile('LAPSED'),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.investigation.authorize-other-party', { partyId: opponentOf.get(caseFileId), secret: await judgeSecret() })(client, caseFileId),
  },
  'case.investigation.abandon': {
    file: async () => measureFile('LAPSED'),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.investigation.abandon', { secret: await judgeSecret() })(client, caseFileId),
  },
  'case.investigation.withdraw': {
    file: async () => measureFile(),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.investigation.withdraw', { reason: 'تبين وجه الحكم في القضية', secret: await judgeSecret() })(client, caseFileId),
  },
  'case.investigation.held': {
    file: async () => measureFile('DEPOSITED'),
    as: async () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      client.post(`/api/v1/cases/${caseFileId}/uploads/case.investigation.held`, undefined, {
        query: { name: 'minutes.pdf' },
        rawBody: Buffer.from(pdfBytes('minutes')),
        headers: {
          'content-type': 'application/octet-stream',
          'x-certificate': Buffer.from(JSON.stringify({ heldOn: moroccoDay(clock.now()), secret: await judgeSecret() }), 'utf8').toString('base64url'),
        },
      }),
  },
  // Lot 4هـ: the expert's acts from his own space, and the rapporteur's towards him.
  'case.expert.accept': { file: () => expertFile('APPOINTED'), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.accept', { noGround: true, secret: await expertSecret() })(client, caseFileId) },
  'case.expert.decline': { file: () => expertFile('APPOINTED'), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.decline', { reason: 'تعذر الإنجاز', secret: await expertSecret() })(client, caseFileId) },
  'case.expert.transmit-mission': { file: () => expertFile('ACCEPTED'), as: async () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.transmit-mission', { documentIds: [], briefIds: [], reportDays: 30, secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.authorize-short-notice': { file: () => expertFile('OPEN'), as: async () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.authorize-short-notice', { reason: 'خطر تلف الدفاتر', secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.request-fee-raise': { file: () => expertFile('OPEN'), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.request-fee-raise', { amountCents: 900_000_000, reason: 'تعدد الحسابات', secret: await expertSecret() })(client, caseFileId) },
  'case.expert.summon-parties': {
    file: () => expertFile('OPEN'),
    as: () => expertClient(),
    run: async (client: Client, caseFileId: string) => json('case.expert.summon-parties', { date: moroccoDay(new Date(clock.now().getTime() + 20 * 86_400_000)), time: '10:00', place: 'مكتب الخبير', secret: await expertSecret() })(client, caseFileId),
  },
  'case.expert.attendance-minutes': { file: () => expertFile('MET'), as: () => expertClient(), run: (client: Client, caseFileId: string) => fileExpertMinutes(client, caseFileId) },
  'case.expert.deposit-report': {
    file: async () => {
      const caseFileId = await expertFile('MET');
      const filed = await fileExpertMinutes(await expertClient(), caseFileId);
      if (filed.status !== 200) throw new Error(describeResponse(filed));
      return caseFileId;
    },
    as: () => expertClient(),
    run: async (client: Client, caseFileId: string) => {
      const created = await client.post<{ draftId: string }>(`/api/v1/expert/missions/${caseFileId}/report-drafts`, {});
      if (!created.data) throw new Error(describeResponse(created));
      await client.post(`/api/v1/report-drafts/${created.data.draftId}/text`, { text: 'خلاصة الخبرة.' });
      return json('case.expert.deposit-report', { draftId: created.data.draftId, secret: await expertSecret() })(client, caseFileId);
    },
  },
  // Lot 4و: the expert challenged, replaced, his report returned, his fees.
  'case.expert.challenge': { file: () => expertFile('OPEN'), as: () => lawyerClient(), run: async (client: Client, caseFileId: string) => json('case.expert.challenge', challengeOf(caseFileId))(client, caseFileId) },
  'case.expert.challenge.dismiss': { file: () => challengedFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.challenge.dismiss', await rulingOf(caseFileId))(client, caseFileId) },
  'case.expert.challenge.uphold': { file: () => challengedFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.challenge.uphold', await rulingOf(caseFileId))(client, caseFileId) },
  'case.expert.recuse': { file: () => expertFile('OPEN'), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.recuse', { grounds: ['DEBT'], reason: 'سبب طرأ', secret: await expertSecret() })(client, caseFileId) },
  'case.expert.replace': { file: () => expertFile('OPEN'), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.replace', { ground: 'IMPEDED', expertEntryId: await otherExpertEntry(), reason: 'تعذر الإنجاز', secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.request-extension': { file: () => expertFile('OPEN'), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.request-extension', { days: 300, reason: 'وثائق كثيرة', secret: await expertSecret() })(client, caseFileId) },
  'case.expert.extend-deadline': { file: () => expertFile('OPEN'), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.extend-deadline', { days: 300, reason: 'وثائق كثيرة', secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.refuse-extension': {
    file: async () => step(await expertFile('OPEN'), 'case.expert.request-extension'),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.expert.refuse-extension', { reason: 'الأجل كاف', secret: await judgeSecret() })(client, caseFileId),
  },
  'case.expert.return-report': { file: () => reportedFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.return-report', { reason: 'نقص في الجواب', reportDays: 15, secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.supplement': {
    file: async () => step(await reportedFile(), 'case.expert.return-report'),
    as: () => expertClient(),
    run: async (client: Client, caseFileId: string) => {
      const created = await client.post<{ draftId: string }>(`/api/v1/expert/missions/${caseFileId}/report-drafts`, {});
      if (!created.data) throw new Error(describeResponse(created));
      await client.post(`/api/v1/report-drafts/${created.data.draftId}/text`, { text: 'تدارك النقص.' });
      return json('case.expert.supplement', { draftId: created.data.draftId, secret: await expertSecret() })(client, caseFileId);
    },
  },
  'case.investigation.serve-again': { file: () => unservedFile(), as: () => judgeClient(), run: (client: Client, caseFileId: string) => json('case.investigation.serve-again', { partyId: opponentOf.get(caseFileId) })(client, caseFileId) },
  'case.expert.service-exhausted': { file: () => unservedFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.service-exhausted', { partyId: opponentOf.get(caseFileId), reason: 'مجهول بالعنوان', secret: await judgeSecret() })(client, caseFileId) },
  'case.investigation.record-deposit': {
    file: () => measureFile(),
    as: async () => login(await officerOf('CLERK_CASHIER')),
    run: async (client: Client, caseFileId: string) => json('case.investigation.record-deposit', { partyId: partyOf.get(caseFileId), receiptReference: 'ACT-1', paidOn: moroccoDay(clock.now()), secret: await officerSecret('CLERK_CASHIER') })(client, caseFileId),
  },
  'case.expert.decide-fee-raise': {
    file: async () => step(await expertFile('OPEN'), 'case.expert.request-fee-raise'),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.expert.decide-fee-raise', { investigationId: await measureIdOf(caseFileId), grantedCents: null, reason: 'المبلغ كاف', secret: await judgeSecret() })(client, caseFileId),
  },
  'case.expert.fee-statement': { file: () => reportedFile(), as: () => expertClient(), run: async (client: Client, caseFileId: string) => json('case.expert.fee-statement', { amountCents: 100_000, detail: 'عمل أسبوعين', secret: await expertSecret() })(client, caseFileId) },
  'case.expert.fix-fees': { file: () => reportedFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.fix-fees', { investigationId: await measureIdOf(caseFileId), amountCents: 100_000, reason: 'بحسب العمل', secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.object-fees': {
    file: async () => step(await reportedFile(), 'case.expert.fix-fees'),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.expert.object-fees', { feeOrderId: await feeOrderIdOf(caseFileId), partyId: partyOf.get(caseFileId), reason: 'مبالغ فيها', secret })(client, caseFileId),
  },
  'case.expert.object-own-fees': {
    file: async () => step(await reportedFile(), 'case.expert.fix-fees'),
    as: () => expertClient(),
    run: async (client: Client, caseFileId: string) => json('case.expert.object-own-fees', { feeOrderId: await feeOrderIdOf(caseFileId), reason: 'أقل من العمل', secret: await expertSecret() })(client, caseFileId),
  },
  'case.expert.rule-fee-objection': {
    file: async () => step(await step(await reportedFile(), 'case.expert.fix-fees'), 'case.expert.object-fees'),
    as: async () => login(await officerOf('COURT_PRESIDENT')),
    run: async (client: Client, caseFileId: string) => json('case.expert.rule-fee-objection', { feeOrderId: await feeOrderIdOf(caseFileId), amountCents: 90_000, reason: 'تخفيض', secret: await officerSecret('COURT_PRESIDENT') })(client, caseFileId),
  },
  'case.expert.authorize-payment': { file: () => settledFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.expert.authorize-payment', { feeOrderId: await feeOrderIdOf(caseFileId), secret: await judgeSecret() })(client, caseFileId) },
  'case.expert.pay-fees': {
    file: async () => step(await settledFile(), 'case.expert.authorize-payment'),
    as: async () => login(await officerOf('CLERK_CASHIER')),
    run: async (client: Client, caseFileId: string) => json('case.expert.pay-fees', { feeOrderId: await feeOrderIdOf(caseFileId), secret: await officerSecret('CLERK_CASHIER') })(client, caseFileId),
  },
  // Lot 4ز: the file presented to the prosecution and her time; the plea of incompetence.
  'case.prosecution.present': { file: () => referredFile(), as: () => judgeClient(), run: async (client: Client, caseFileId: string) => json('case.prosecution.present', { secret: await judgeSecret() })(client, caseFileId) },
  'case.prosecution.receive': { file: async () => step(await referredFile(), 'case.prosecution.present'), as: () => prosecutorClient(), run: json('case.prosecution.receive', {}) },
  'case.prosecution.request-time': {
    file: async () => step(await step(await referredFile(), 'case.prosecution.present'), 'case.prosecution.receive'),
    as: () => prosecutorClient(),
    run: json('case.prosecution.request-time', { days: 10 }),
  },
  'case.prosecution.grant-time': {
    file: async () => step(await step(await step(await referredFile(), 'case.prosecution.present'), 'case.prosecution.receive'), 'case.prosecution.request-time'),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.prosecution.grant-time', { days: 10, secret: await judgeSecret() })(client, caseFileId),
  },
  'case.incompetence.confirm': {
    file: () => exchangeFile({ brief: true }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.incompetence.confirm', { briefId: briefOf.get(caseFileId), secret: await judgeSecret() })(client, caseFileId),
  },
  'case.incompetence.raise': {
    file: () => exchangeFile({ brief: false }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.incompetence.raise', { raisedOn: moroccoDay(clock.now()), reason: 'النزاع إداري', secret: await judgeSecret() })(client, caseFileId),
  },
  // Lot 5ب: the presences and the four decisions, each on a file of its own listed in a hearing that sits.
  'case.hearing.attendance': {
    file: () => inHearing(false),
    as: async () => login(sittingNow().clerk),
    run: (client: Client, caseFileId: string) => json('case.hearing.attendance', { expectedVersion: 0, parties: sittingNow().partyIds.map((partyId) => ({ partyId, state: 'IN_PERSON' })) })(client, caseFileId),
  },
  'case.hearing.adjourn': hearingDecision('case.hearing.adjourn', () => ({ hearingId: sittingNow().nextHearingId, reason: 'DEFENCE_TIME' })),
  'case.hearing.return-to-rapporteur': hearingDecision('case.hearing.return-to-rapporteur', () => ({ reason: 'تعليل للاختبار' })),
  'case.hearing.reserve': hearingDecision('case.hearing.reserve', () => ({ hearingId: sittingNow().nextHearingId })),
  'case.hearing.reopen': hearingDecision('case.hearing.reopen', () => ({ ground: 'NEW_FACT', reason: 'تعليل للاختبار' })),
  // Lot 5ج: the minutes of a file decided on, drafted, signed by the clerk, given back, and corrected once both signed.
  'case.minutes.record': {
    file: () => inHearing(true),
    as: () => login(sittingNow().clerk),
    run: (client: Client, caseFileId: string) => json('case.minutes.record', { listingId: sittingNow().listingId, expectedVersion: 0, proceedings: 'نودي على القضية', submissions: '', declarations: [] })(client, caseFileId),
  },
  'case.minutes.sign': {
    file: () => minutedFile(),
    as: () => login(sittingNow().clerk),
    run: async (client: Client, caseFileId: string) => json('case.minutes.sign', { minutesId: (await minutesRow(caseFileId)).id, expectedVersion: 1, contentSha256: await textToSign(caseFileId, sittingNow().clerk), secret: HEARING_SECRET })(client, caseFileId),
  },
  'case.minutes.return': {
    file: async () => step(await minutedFile(), 'case.minutes.sign'),
    as: () => login(sittingNow().president),
    run: async (client: Client, caseFileId: string) => {
      const { id, sha256 } = await minutesRow(caseFileId);
      return json('case.minutes.return', { minutesId: id, sha256, reason: 'ملاحظة للاختبار' })(client, caseFileId);
    },
  },
  'case.minutes.correct': {
    file: async () => {
      const caseFileId = await step(await minutedFile(), 'case.minutes.sign');
      const { id, sha256 } = await minutesRow(caseFileId);
      const signed = await json('case.minutes.sign', { minutesId: id, sha256, secret: HEARING_SECRET })(await login(sittingNow().president), caseFileId);
      if (signed.status !== 200) throw new Error(describeResponse(signed));
      return caseFileId;
    },
    as: () => login(sittingNow().clerk),
    run: async (client: Client, caseFileId: string) => json('case.minutes.correct', { minutesId: (await minutesRow(caseFileId)).id, text: 'تصحيح للاختبار', secret: HEARING_SECRET })(client, caseFileId),
  },
  'case.incompetence.record-judgment': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.incompetence.raise'),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.incompetence.record-judgment', { judgmentDate: moroccoDay(clock.now()), competent: false, operative: 'حكمت المحكمة بعدم اختصاصها النوعي', secret: await judgeSecret() })(client, caseFileId),
  },
  // Lot 4ح: the orders of the preparation. The lawyer stands for the defendant, who asks the plaintiff's document of the court or
  // is ordered to produce his own.
  'case.production.request': {
    file: () => exchangeFile({ brief: false }),
    as: () => lawyerClient(),
    run: (client: Client, caseFileId: string) => json('case.production.request', { partyId: partyOf.get(caseFileId), holderPartyId: opponentOf.get(caseFileId), documentKind: 'سجل المحاسبة' })(client, caseFileId),
  },
  // The address of a client and the place of correspondence, by his counsel (lot 4ي).
  'case.address.change-notice': {
    file: () => exchangeFile({ brief: false }),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.address.change-notice', { partyId: partyOf.get(caseFileId), change: { kind: 'EMAIL', value: 'effects@example.test' } })(client, caseFileId),
  },
  'case.address.elect': {
    file: () => exchangeFile({ brief: false }),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.address.elect', { partyId: partyOf.get(caseFileId), value: 'مكتب المحامي', locality: 'casablanca' })(client, caseFileId),
  },
  // An order in the judge's own words, and what became of it, by the office he named (lot 4ك).
  'case.order.written': {
    file: () => exchangeFile({ brief: false }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.order.written', { template: 'BLANK', text: 'يضم الملف المستعار إلى هذا الملف', office: 'CLERK_REGISTRATION', openToParties: false, secret: await judgeSecret() })(client, caseFileId),
  },
  'case.order.record-execution': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.written'),
    as: () => registryClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.order.record-execution', {
        orderId: (await one<{ id: string }>(`SELECT id FROM "WrittenOrder" WHERE "caseFileId" = $1`, [caseFileId])).id,
        outcome: 'EXECUTED',
        on: moroccoDay(clock.now()),
        note: 'ضم الملف',
        secret: await giveSigningSecret(registryUser.id, 'Registry-secret-2026'),
      })(client, caseFileId),
  },
  'case.order.produce-document': {
    file: () => exchangeFile({ brief: false }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.order.produce-document', { holderPartyId: partyOf.get(caseFileId), documentKind: 'سند التسليم', days: 10, secret: await judgeSecret() })(client, caseFileId),
  },
  'case.production.refuse': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.production.request'),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) =>
      json('case.production.refuse', { requestId: (await one<{ id: string }>(`SELECT id FROM "ProductionRequest" WHERE "caseFileId" = $1`, [caseFileId])).id, reason: 'لا أثر له في النزاع', secret: await judgeSecret() })(client, caseFileId),
  },
  'case.production.record-third-service': {
    file: async () => {
      const caseFileId = await exchangeFile({ brief: false });
      const asked = await json('case.production.request', { partyId: partyOf.get(caseFileId), thirdPartyName: 'بنك مفترض', thirdPartyAddress: 'شارع مفترض', documentKind: 'كشف حساب' })(await lawyerClient(), caseFileId);
      const ordered = await json('case.order.produce-document', { requestId: (asked.data as { requestId?: string } | undefined)?.requestId, days: 10, secret: await judgeSecret() })(await judgeClient(), caseFileId);
      if (ordered.status !== 200) throw new Error(describeResponse(ordered));
      return caseFileId;
    },
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.production.record-third-service', { orderId: await preparationOrderOf(caseFileId), servedOn: moroccoDay(clock.now()), secret: await judgeSecret() })(client, caseFileId),
  },
  'case.production.file': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.produce-document'),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => produced('case.production.file', { orderId: await preparationOrderOf(caseFileId), nature: 'PHOTOCOPY', secret })(client, caseFileId),
  },
  'case.production.impediment': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.produce-document'),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.production.impediment', { orderId: await preparationOrderOf(caseFileId), reason: 'سر مهني' })(client, caseFileId),
  },
  'case.production.record-paper': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.produce-document'),
    as: () => registryClient(),
    run: async (client: Client, caseFileId: string) =>
      produced('case.production.record-paper', { orderId: await preparationOrderOf(caseFileId), nature: 'ORIGINAL', location: 'الخزانة 1', secret: await giveSigningSecret(registryUser.id, 'Registry-secret-2026') })(client, caseFileId),
  },
  'case.order.produce-original': {
    file: () => exchangeFile({ brief: false }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => {
      const { id } = await storeDocument({ caseFileId, bytes: pdfBytes(caseFileId), mediaType: 'application/pdf', docType: 'EXHIBIT', visibility: 'CASE', channel: 'ELECTRONIC', declaredNature: 'PHOTOCOPY', generated: false, depositedByUserId: lawyerUser.id, depositedByPartyId: partyOf.get(caseFileId) ?? null });
      return json('case.order.produce-original', { documentIds: [id], days: 10, secret: await judgeSecret() })(client, caseFileId);
    },
  },
  'case.original.answer': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.produce-original'),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.original.answer', { orderId: await preparationOrderOf(caseFileId), mode: 'REGISTRY', on: moroccoDay(clock.now()) })(client, caseFileId),
  },
  'case.original.receive': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.produce-original'),
    as: () => registryClient(),
    run: async (client: Client, caseFileId: string) => json('case.original.receive', { orderId: await preparationOrderOf(caseFileId), location: 'الخزانة 1', secret: await giveSigningSecret(registryUser.id, 'Registry-secret-2026') })(client, caseFileId),
  },
  'case.order.complete-fee': {
    file: () => exchangeFile({ brief: false }),
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.order.complete-fee', { partyId: partyOf.get(caseFileId), amountCents: 25_000, reason: 'نقص في الرسم', days: 10, secret: await judgeSecret() })(client, caseFileId),
  },
  'case.preparation-order.serve-again': {
    file: async () => {
      const caseFileId = await step(await exchangeFile({ brief: false }), 'case.order.produce-document');
      // Its service failed by the bailiff before; the party is served in its counsel's account now.
      await sql(`DELETE FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'DOCUMENT_PRODUCTION'`, [caseFileId]);
      const order = await one<{ id: string; documentId: string; partyId: string }>(`SELECT id, "documentId", "partyId" FROM "PreparationOrder" WHERE "caseFileId" = $1`, [caseFileId]);
      await sql(`UPDATE "Envelope" SET "preparationOrderId" = NULL WHERE "caseFileId" = $1`, [caseFileId]);
      await sql(
        `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "fixedDays", "preparationOrderId", "createdAt") VALUES (gen_random_uuid(), $1, $2, 'PRODUCTION_ORDER', 'BAILIFF', 'FAILED_MOVED', now(), $3, 10, $4, now())`,
        [caseFileId, order.partyId, order.documentId, order.id],
      );
      return caseFileId;
    },
    as: () => judgeClient(),
    run: async (client: Client, caseFileId: string) => json('case.preparation-order.serve-again', { orderId: await preparationOrderOf(caseFileId) })(client, caseFileId),
  },
  'case.fee.complete': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.complete-fee'),
    as: () => lawyerClient(),
    run: async (client: Client, caseFileId: string) => json('case.fee.complete', { orderId: await preparationOrderOf(caseFileId), outcome: 'SUCCEEDED' })(client, caseFileId),
  },
  'case.fee.record-completion': {
    file: async () => step(await exchangeFile({ brief: false }), 'case.order.complete-fee'),
    as: async () => login(await officerOf('CLERK_CASHIER')),
    run: async (client: Client, caseFileId: string) =>
      json('case.fee.record-completion', { orderId: await preparationOrderOf(caseFileId), receiptReference: `F-${caseFileId.slice(0, 8)}`, paidOn: moroccoDay(clock.now()), secret: await officerSecret('CLERK_CASHIER') })(client, caseFileId),
  },
  // The rapporteur draws its effect (decision 142).
  ...Object.fromEntries(
    (['served', 'refused', 'failed'] as const).map((outcome) => [
      `case.certificate.assess.${outcome}`,
      {
        file: async () => filedFile(),
        as: async () => login(await assessingJudge()),
        run: async (client: Client, caseFileId: string) =>
          json(`case.certificate.assess.${outcome}`, {
            envelopeId: (await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1`, [caseFileId])).id,
            occurredAt: new Date(clock.now().getTime() - 3_600_000).toISOString(),
            ...(outcome === 'failed' ? { ground: 'MOVED' } : {}),
            secret: await giveSigningSecret((await assessingJudge()).id, 'Assessing-secret-2026'),
          })(client, caseFileId),
      } satisfies ActRun,
    ]),
  ),
};

/** A file in notification whose defendant's service failed so far as the facts given (lot 6ج), of its own rapporteur. */
async function failedFile(facts: readonly string[]): Promise<string> {
  const caseFileId = await summonedFile('IN_NOTIFICATION');
  await sql(`UPDATE "CaseParty" SET facts = $2::text[] WHERE id = $1`, [partyOf.get(caseFileId), facts]);
  // A second defendant not yet served, so that the file stays in notification.
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES (gen_random_uuid(), $1, 'DEFENDANT', 'LEGAL', 'شركة ثانية للاختبار', 2)`, [caseFileId]);
  await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [caseFileId, (await assessingJudge()).id]);
  return caseFileId;
}

/** A file whose paper certificate is filed, its effect not drawn (decision 142). */
async function filedFile(): Promise<string> {
  const caseFileId = await paperFile();
  const envelope = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1`, [caseFileId]);
  await sql(`INSERT INTO "DeliveryCertificate" (id, "envelopeId", "recordedByUserId", "recordedAt", source) VALUES (gen_random_uuid(), $1, $2, now(), 'PAPER')`, [envelope.id, (await notificationClerk()).id]);
  await sql(`UPDATE "Envelope" SET status = 'CERTIFICATE_FILED' WHERE id = $1`, [envelope.id]);
  // Its own rapporteur, so that the judges of the other runs are not signed in once too often.
  await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [caseFileId, (await assessingJudge()).id]);
  return caseFileId;
}
let assessing: Promise<TestUser> | undefined;
/** The rapporteur who draws the effect of the certificates (decision 142). */
const assessingJudge = () => (assessing ??= (async () => createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: (await theCourt()).id }], label: 'assessing-judge' }))());

/** A file in notification whose one defendant's summons the clerk dispatched on paper yesterday. */
async function paperFile(): Promise<string> {
  const caseFileId = await summonedFile('IN_NOTIFICATION');
  const partyId = partyOf.get(caseFileId) ?? '';
  // Registered before the dispatch; a second defendant not yet served, so that the file stays in notification.
  await sql(`UPDATE "CaseFile" SET "registeredAt" = now() - interval '10 days' WHERE id = $1`, [caseFileId]);
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES (gen_random_uuid(), $1, 'DEFENDANT', 'LEGAL', 'شركة ثانية للاختبار', 2)`, [caseFileId]);
  const doc = randomUUID();
  await sql(
    `INSERT INTO "Document" (id, "caseFileId", "docType", title, "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt")
     VALUES ($1, $2, 'SUMMONS', 'استدعاء', 'application/pdf', 10, repeat('a', 64), $3, 'DEPOSITOR_AND_COURT', 'ELECTRONIC', true, now())`,
    [doc, caseFileId, `test/${doc}`],
  );
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "createdAt")
     VALUES (gen_random_uuid(), $1, $2, 'SUMMONS', 'CLERK', 'DISPATCHED', now() - interval '1 day', $3, now() - interval '2 days')`,
    [caseFileId, partyId, doc],
  );
  return caseFileId;
}

let clerkOfNotification: Promise<TestUser> | undefined;
/** The notification clerk of the court (شطر 5أ). */
const notificationClerk = () => (clerkOfNotification ??= (async () => createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: (await theCourt()).id }], label: 'dispatch-clerk' }))());
let designating: Promise<TestUser> | undefined;
/** The plaintiff's lawyer who designates the bailiff, and the bailiff of the court (lot 6أ). */
const designatingLawyer = () => (designating ??= createUser({ roles: ['LAWYER'], label: 'designating-lawyer' }));
let bailiffOfCourt: Promise<TestUser> | undefined;
const designatedBailiff = () => (bailiffOfCourt ??= (async () => createUser({ roles: [{ role: 'BAILIFF', courtId: (await theCourt()).id }], label: 'designated-bailiff' }))());
let referring: Promise<TestUser> | undefined;
/** The rapporteur of the referral's file (lot 4ز). */
const referringJudge = () => (referring ??= (async () => createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: (await theCourt()).id }], label: 'referring-judge' }))());
/** The party of each file of lot 4و. */
const partyOf = new Map<string, string>();
/** Lot 4ب: the rapporteur of its files, apart from the assessing judge, whose logins the other runs spend. */
let briefJudging: Promise<TestUser> | null = null;
const briefJudge = () => (briefJudging ??= (async () => createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: (await theCourt()).id }], label: 'brief-judge' }))());
/** Lot 4ب: a file in preparation of its rapporteur, its defendant represented by the lawyer. */
async function briefFile(): Promise<string> {
  const file = await createCaseFile({ courtId: (await theCourt()).id, status: 'IN_PREPARATION' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "registeredAt" = now(), "rapporteurUserId" = $2 WHERE id = $1`, [file.id, (await briefJudge()).id]);
  const partyId = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة باء للصناعة', 1)`, [partyId, file.id]);
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyerUser.id]);
  partyOf.set(file.id, partyId);
  return file.id;
}
const briefOf = new Map<string, string>();
const opponentOf = new Map<string, string>();
const readyHearingOf = new Map<string, string>();
/** Lot 4ج: a brief file with a panel, a hearing to come, a plaintiff without counsel, and a reply brief of the defendant. */
async function exchangeFile(options: { brief: boolean }): Promise<string> {
  const caseFileId = await briefFile();
  const court = await theCourt();
  const panelId = await createPanel(court.id);
  const hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 1', now() + interval '40 days')`, [hearingId, court.id, panelId]);
  await sql(`UPDATE "CaseFile" SET "panelId" = $2 WHERE id = $1`, [caseFileId, panelId]);
  readyHearingOf.set(caseFileId, hearingId);
  const plaintiff = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة ألف للتوريدات', 0)`, [plaintiff, caseFileId]);
  opponentOf.set(caseFileId, plaintiff);
  if (options.brief) {
    // One session for every brief: an account signed in too often within the window is locked.
    const client = await lawyerClient();
    const created = await client.post<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId: partyOf.get(caseFileId), kind: 'REPLY' });
    const draftId = created.data?.draftId ?? '';
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: في الشكل.\nثانيا: في الموضوع.' });
    const filed = await json('case.brief.file', { draftId, secret })(client, caseFileId);
    const briefId = (filed.data as { briefId?: string } | undefined)?.briefId;
    if (!briefId) throw new Error(describeResponse(filed));
    briefOf.set(caseFileId, briefId);
  }
  return caseFileId;
}
const judgeSecret = async () => giveSigningSecret((await briefJudge()).id, 'Brief-judge-secret-2026');
/** One session each for the acts of lot 4د: an account signed in too often within the window is locked. */
let judgeSession: Client | null = null;
const judgeClient = async (): Promise<Client> => (judgeSession ??= await login(await briefJudge()));
let registrySession: Client | null = null;
const registryClient = async (): Promise<Client> => (registrySession ??= await login(registryUser));
let prosecutorSession: Client | null = null;
const prosecutorClient = async (): Promise<Client> => (prosecutorSession ??= await login(prosecutorUser));
/** Lot 4ز: a file of the exchange referred to the prosecution of the court. */
async function referredFile(): Promise<string> {
  const caseFileId = await exchangeFile({ brief: true });
  await sql(`UPDATE "CaseFile" SET "referredToProsecutionAt" = now() WHERE id = $1`, [caseFileId]);
  return caseFileId;
}
let lawyerSession: Client | null = null;
const lawyerClient = async (): Promise<Client> => (lawyerSession ??= await login(lawyerUser));
/** Lot 4د: a site visit ordered on the court's own motion, its sum charged on the defendant. */
const measure = (caseFileId: string) => ({
  kind: 'SITE_VISIT',
  source: 'ORDER',
  requestedByPartyId: null,
  points: ['الوقوف على حالة المحل موضوع النزاع.'],
  amountCents: 150_000,
  depositPartyId: partyOf.get(caseFileId),
});
/** The same, ordered and served on the defendant itself in its own account; its limit run out, or its sum deposited. */
async function measureFile(state?: 'LAPSED' | 'DEPOSITED'): Promise<string> {
  const caseFileId = await exchangeFile({ brief: false });
  const litigant = await createUser({ roles: ['LITIGANT'], label: 'charged-party' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [litigant.id, partyOf.get(caseFileId)]);
  const ordered = await json('case.investigation.order', { ...measure(caseFileId), secret: await judgeSecret() })(await judgeClient(), caseFileId);
  if (ordered.status !== 200) throw new Error(describeResponse(ordered));
  if (state === 'LAPSED') await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'INVESTIGATION_DEPOSIT'`, [caseFileId]);
  if (state === 'DEPOSITED') {
    const deposited = await json('case.investigation.deposit', { outcome: 'SUCCEEDED' })(await lawyerClient(), caseFileId);
    if (deposited.status !== 200) throw new Error(describeResponse(deposited));
  }
  return caseFileId;
}
// Lot 4و: the files its acts run on, each left there by the runs before it.
/** Runs another act of the table on the file, as whoever holds it. */
async function step(caseFileId: string, code: string): Promise<string> {
  const run = RUNS[code];
  if (!run) throw new Error(`no run for ${code}`);
  const res = await run.run(await run.as(), caseFileId);
  if (res.status !== 200) throw new Error(`${code}: ${describeResponse(res)}`);
  return caseFileId;
}
const measureIdOf = async (caseFileId: string) => (await one<{ id: string }>(`SELECT id FROM "Investigation" WHERE "caseFileId" = $1 AND latest`, [caseFileId])).id;
const feeOrderIdOf = async (caseFileId: string) => (await one<{ id: string }>(`SELECT id FROM "ExpertFeeOrder" WHERE "caseFileId" = $1`, [caseFileId])).id;
const challengeOf = (caseFileId: string) => ({ partyId: partyOf.get(caseFileId), grounds: ['KINSHIP'], statement: 'قرابة بين الخبير والطرف الآخر', secret });
const challengedFile = async () => step(await expertFile('OPEN'), 'case.expert.challenge');
const rulingOf = async (caseFileId: string) => ({
  challengeId: (await one<{ id: string }>(`SELECT id FROM "ExpertChallenge" WHERE "caseFileId" = $1`, [caseFileId])).id,
  rulingDate: moroccoDay(clock.now()),
  operative: 'قررت المحكمة بغرفة المشورة',
  secret: await judgeSecret(),
});
/** A file whose expert deposited his report. */
const reportedFile = async () => {
  const run = RUNS['case.expert.deposit-report'];
  if (!run) throw new Error('no run for the report');
  const caseFileId = await step(await run.file(), 'case.expert.deposit-report');
  // Nobody may challenge him any more: no fees are fixed before (art. 126; review of lot 4و, R4F-2).
  await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_CHALLENGE'`, [caseFileId]);
  await sql(`UPDATE "Envelope" SET status = 'SERVED', "dispatchedAt" = now(), "servedAt" = now() WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_ORDER' AND status = 'READY'`, [caseFileId]);
  return caseFileId;
};
/** The same, its fees fixed, every time to object run out and every service of the order done. */
async function settledFile(): Promise<string> {
  const caseFileId = await step(await reportedFile(), 'case.expert.fix-fees');
  await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'FEE_OBJECTION'`, [caseFileId]);
  await sql(`UPDATE "Envelope" SET status = 'SERVED', "dispatchedAt" = now(), "servedAt" = now() WHERE "caseFileId" = $1 AND purpose = 'FEE_ORDER' AND status = 'READY'`, [caseFileId]);
  return caseFileId;
}
/** An expertise whose order failed to reach the plaintiff, its address looked up. */
async function unservedFile(): Promise<string> {
  const caseFileId = await expertFile('APPOINTED');
  await sql(`UPDATE "Envelope" SET status = 'FAILED_MOVED', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'INVESTIGATION_ORDER'`, [caseFileId, opponentOf.get(caseFileId)]);
  await sql(`UPDATE "CaseParty" SET facts = array_append(facts, 'ADDRESS_LOOKED_UP') WHERE id = $1`, [opponentOf.get(caseFileId)]);
  return caseFileId;
}
const officers = new Map<string, Promise<TestUser>>();
/** The cashier and the president of the court. */
const officerOf = (role: 'CLERK_CASHIER' | 'COURT_PRESIDENT'): Promise<TestUser> => {
  const known = officers.get(role) ?? (async () => createUser({ roles: [{ role, courtId: (await theCourt()).id }], label: 'fees-officer' }))();
  officers.set(role, known);
  return known;
};
const officerSecret = async (role: 'CLERK_CASHIER' | 'COURT_PRESIDENT') => giveSigningSecret((await officerOf(role)).id, secret);
let otherEntry: Promise<string> | undefined;
const otherExpertEntry = () =>
  (otherEntry ??= (async () => {
    const user = await createUser({ roles: ['EXPERT'], label: 'expert-replacing' });
    const id = randomUUID();
    await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبيرة باء', 'ACCOUNTING', $2, now())`, [id, user.id]);
    return id;
  })());

let namedExpert: Promise<TestUser> | undefined;
/** The expert of the roll the expertises of lot 4هـ name. */
const expertNamed = () =>
  (namedExpert ??= (async () => {
    const user = await createUser({ roles: ['EXPERT'], label: 'expert-named' });
    await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES (gen_random_uuid(), 'الخبير ألف', 'ACCOUNTING', $1, now())`, [user.id]);
    return user;
  })());
let expertSession: Promise<Client> | undefined;
const expertClient = () => (expertSession ??= (async () => login(await expertNamed()))());
const expertSecret = async () => giveSigningSecret((await expertNamed()).id, 'Expert-secret-2026');
/** An expertise at the state asked for: ordered, accepted with its sum deposited, its mission served, a meeting held yesterday. */
async function expertFile(state: 'APPOINTED' | 'ACCEPTED' | 'OPEN' | 'MET'): Promise<string> {
  const caseFileId = await exchangeFile({ brief: false });
  const litigant = await createUser({ roles: ['LITIGANT'], label: 'charged-party' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [litigant.id, partyOf.get(caseFileId)]);
  const entry = await one<{ id: string }>(`SELECT id FROM "ExpertRollEntry" WHERE "userId" = $1`, [(await expertNamed()).id]);
  const done = async (step: Promise<{ status: number }>) => {
    const res = await step;
    if (res.status !== 200) throw new Error(describeResponse(res as Parameters<typeof describeResponse>[0]));
  };
  await done(json('case.investigation.order', { ...measure(caseFileId), kind: 'EXPERTISE', expertEntryId: entry.id, secret: await judgeSecret() })(await judgeClient(), caseFileId));
  if (state === 'APPOINTED') return caseFileId;
  await done(json('case.investigation.deposit', { outcome: 'SUCCEEDED' })(await lawyerClient(), caseFileId));
  await done(json('case.expert.accept', { noGround: true, secret: await expertSecret() })(await expertClient(), caseFileId));
  if (state === 'ACCEPTED') return caseFileId;
  await done(json('case.expert.transmit-mission', { documentIds: [], briefIds: [], reportDays: 30, secret: await judgeSecret() })(await judgeClient(), caseFileId));
  if (state === 'OPEN') return caseFileId;
  // A meeting held yesterday, its summons served ten days before it.
  const measureId = (await one<{ id: string }>(`SELECT id FROM "Investigation" WHERE "caseFileId" = $1 AND latest`, [caseFileId])).id;
  const summons = randomUUID();
  await sql(
    `INSERT INTO "Document" (id, "caseFileId", "docType", "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt")
     VALUES ($1, $2, 'EXPERT_RECORD', 'application/json', 2, repeat('a', 64), $3, 'CASE', 'ELECTRONIC', true, now() - interval '11 days')`,
    [summons, caseFileId, `test/${summons}`],
  );
  await sql(`INSERT INTO "ExpertSession" (id, "investigationId", "caseFileId", "meetingAt", place, "summonsDocumentId", "createdAt") VALUES (gen_random_uuid(), $1, $2, now() - interval '1 day', 'مكتب الخبير', $3, now() - interval '11 days')`, [measureId, caseFileId, summons]);
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "servedAt", "documentId", personal, "createdAt")
     SELECT gen_random_uuid(), $1, p.id, 'EXPERT_SUMMONS', 'ELECTRONIC', 'SERVED', now() - interval '11 days', now() - interval '11 days', $2, true, now() - interval '11 days' FROM "CaseParty" p WHERE p."caseFileId" = $1`,
    [caseFileId, summons],
  );
  // Its counsel too, who already stood for the parties then (art. 127; review of lot 4هـ, R4E-1).
  await sql(`UPDATE "Representation" SET "startedAt" = now() - interval '30 days' WHERE "partyId" IN (SELECT id FROM "CaseParty" WHERE "caseFileId" = $1)`, [caseFileId]);
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "servedAt", "documentId", "createdAt")
     SELECT DISTINCT ON (r."partyId") gen_random_uuid(), $1::uuid, r."partyId", 'EXPERT_SUMMONS_COUNSEL', 'ELECTRONIC'::"EnvelopeChannel", 'SERVED'::"EnvelopeStatus", now() - interval '11 days', now() - interval '11 days', $2::uuid, now() - interval '11 days'
       FROM "Representation" r JOIN "CaseParty" p ON p.id = r."partyId" WHERE p."caseFileId" = $1 AND r."endedAt" IS NULL`,
    [caseFileId, summons],
  );
  await sql(`UPDATE "Investigation" SET "partiesSummonedAt" = now() - interval '11 days' WHERE id = $1`, [measureId]);
  return caseFileId;
}
const fileExpertMinutes = async (client: Client, caseFileId: string) =>
  client.post(`/api/v1/cases/${caseFileId}/uploads/case.expert.attendance-minutes`, undefined, {
    query: { name: 'minutes.pdf' },
    rawBody: Buffer.from(pdfBytes('minutes')),
    headers: {
      'content-type': 'application/octet-stream',
      'x-certificate': Buffer.from(JSON.stringify({ secret: await expertSecret(), conciliation: 'NOT_RECONCILED', attended: '', attendedCounsel: '' }), 'utf8').toString('base64url'),
    },
  });
const rapporteurSecret = async () => giveSigningSecret((await assigners()).judges[1].id, 'Summons-secret-2026');
/** A file of the rapporteur in the given status, a hearing of its panel set, and one defendant (lot 4و). */
async function summonedFile(status: string): Promise<string> {
  const caseFileId = await waitingFile((await assigners()).judges[1]);
  const court = await theCourt();
  const panelId = await createPanel(court.id);
  const hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 1', now() + interval '40 days')`, [hearingId, court.id, panelId]);
  await sql(`UPDATE "CaseFile" SET "panelId" = $2, "nextHearingId" = $3, status = $4::"CaseStatus" WHERE id = $1`, [caseFileId, panelId, hearingId, status]);
  const partyId = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة للاختبار', 1)`, [partyId, caseFileId]);
  partyOf.set(caseFileId, partyId);
  return caseFileId;
}

describe('every act that has an executor does what its declaration says (independent review IR-10)', () => {
  it('has a run for every executable act, and every executable act is a procedural act of the core', () => {
    expect([...executableActs()].sort()).toEqual(Object.keys(RUNS).sort());
    for (const code of executableActs()) expect(ACTIONS[code]?.procedure, code).toBeDefined();
  });

  for (const code of Object.keys(RUNS)) {
    it(`${code}: each declared fact is true and the status is the declared one after execution`, async () => {
      const spec = RUNS[code]!;
      const caseFileId = await spec.file();
      const client = await spec.as();
      const before = await snapshotOf(caseFileId);
      const res = await spec.run(client, caseFileId);
      expect(res.status, describeResponse(res)).toBe(200);
      const after = await snapshotOf(caseFileId);
      const declared = declaration(code);
      expect(after.status).toBe(declared.nextStatus ?? before.status);
      for (const fact of declared.sets) expect(after.facts, fact).toContain(fact);
      for (const limit of declared.opens) expect(after.deadlines.map((d) => d.code), limit).toContain(limit);
    }, 60_000);
  }

  it('records the stamp’s fact through the applier: the moment of the stamp is the act’s, and the effect is in the log', async () => {
    const caseFileId = await registeredCase();
    const row = await one<{ registrationStampedAt: Date | null }>('SELECT "registrationStampedAt" FROM "CaseFile" WHERE id = $1', [caseFileId]);
    expect(row.registrationStampedAt).not.toBeNull();
    const set = await sql<{ details: Record<string, unknown>; legalBasis: unknown }>(
      `SELECT details, "legalBasis" FROM "Event" WHERE action = 'case.facts.set' AND "caseFileId" = $1`,
      [caseFileId],
    );
    expect(set).toEqual([{ details: { caseFileId, action: 'case.registration.stamp', facts: 'REGISTRATION_STAMPED' }, legalBasis: basisOf('case.registration.stamp') }]);
  });
});

// ---------------------------------------------------------------------------
// (b) The applier, called directly, on acts of the next phase.

/** The order granting time to reply as a sample of an act that opens a limit itself (its own is left to its service, F4-09). */
const REPLY_BY_ACT = (): ProcedureAction => ({ ...declaration('case.order.reply-deadline'), opens: ['REPLY'], opensOnService: [] });

describe('the applier of what an act declares (independent review IR-10, decision 73)', () => {
  let scenario: CaseScenario;

  it('changes the status to the declared next one, and records it in the log with the act’s basis', async () => {
    scenario = await caseScenario({ status: 'REGISTERED' });
    const president = await createUser({ roles: ['COURT_PRESIDENT'], label: 'president-b' });
    const { events } = await capturingEvents(() => apply(scenario.caseFileId, declaration('case.rapporteur.confirm'), actorOf(president, 'COURT_PRESIDENT')));
    expect(await fileStatus(scenario.caseFileId)).toBe('RAPPORTEUR_ASSIGNED');
    const transition = events.filter((e) => e.action === 'case.transition.recorded');
    expect(transition).toHaveLength(1);
    expect(transition[0]).toMatchObject({
      caseFileId: scenario.caseFileId,
      actorUserId: president.id,
      details: { action: 'case.rapporteur.confirm', fromStatus: 'REGISTERED', toStatus: 'RAPPORTEUR_ASSIGNED' },
      legalBasis: basisOf('case.rapporteur.confirm'),
    });
    expect((await snapshotOf(scenario.caseFileId)).status).toBe('RAPPORTEUR_ASSIGNED');
  });

  it('opens a declared limit with its start, its end and the rule version, computed with the time-limit table of its trigger’s day and the calendar known on the day of the computation', async () => {
    scenario = await caseScenario({ status: 'IN_PREPARATION' });
    // A file registered before the trigger: a trigger is bounded by the file's registration.
    await sql(`UPDATE "CaseFile" SET "registeredAt" = $2 WHERE id = $1`, [scenario.caseFileId, moroccoInstant('2026-08-25 09:00')]);
    const trigger = moroccoInstant('2026-09-01 10:00');
    const statement = { partyId: scenario.defendantPartyId, trigger, electronic: true, fixedDate: '2026-09-21' };
    const { events } = await capturingEvents(() =>
      apply(scenario.caseFileId, REPLY_BY_ACT(), actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR'), { REPLY: [statement] }),
    );

    // What the engine computes with the time-limit table in force on 1 September 2026 and the
    // calendar of holidays in force when the limit is computed (art. 603: the days the texts in
    // force declare holidays; the latest calendar corrects an estimated date of the earlier one).
    const rules = await timeLimitRules(trigger);
    const calendar = await holidayCalendar(clock.now());
    expect(calendar.version, 'the calendar of the day of the computation, not the trigger’s').not.toBe((await holidayCalendar(trigger)).version);
    const rule = rules.rules.find((r) => r.code === 'REPLY')!;
    const expected = computeTimeLimit({ rule, settings: rules.settings, trigger, electronic: true, calendar, fixedDate: '2026-09-21' });

    const rows = await sql<{ id: string; ruleCode: string; partyId: string | null; startsAt: Date; endsAt: Date; lastDay: string; electronic: boolean; status: string; computation: Record<string, unknown>; version: string }>(
      `SELECT t.id, t."ruleCode", t."partyId", t."startsAt", t."endsAt", t."lastDay", t.electronic, t.status::text, t.computation, s.version
         FROM "TimeLimit" t JOIN "RuleSet" s ON s.id = t."ruleSetId" AND s.kind = 'TIME_LIMITS' WHERE t."caseFileId" = $1`,
      [scenario.caseFileId],
    );
    expect(rows).toHaveLength(1);
    const limit = rows[0]!;
    expect(limit).toMatchObject({
      ruleCode: 'REPLY',
      partyId: scenario.defendantPartyId,
      startsAt: trigger,
      endsAt: expected.endsAt,
      lastDay: expected.lastDay,
      electronic: true,
      version: rules.version,
      status: expected.endsAt.getTime() > clock.now().getTime() ? 'RUNNING' : 'ELAPSED',
    });
    // What the computation relied on is kept with it, as for the seeded limits (review P1-A-09).
    expect(limit.computation).toMatchObject({
      action: 'case.order.reply-deadline',
      ruleVersion: rules.version,
      calendarVersion: calendar.version,
      coversUntil: calendar.coversUntil,
      articles: expected.articles,
      uncertainties: expected.uncertainties,
      trigger: trigger.toISOString(),
      fixedDate: '2026-09-21',
    });
    expect(limit.computation.steps).toEqual(JSON.parse(JSON.stringify(expected.steps)));

    const opened = events.filter((e) => e.action === 'case.time-limit.opened');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      caseFileId: scenario.caseFileId,
      legalBasis: basisOf('case.order.reply-deadline'),
      details: {
        caseFileId: scenario.caseFileId,
        timeLimitId: limit.id,
        action: 'case.order.reply-deadline',
        ruleCode: 'REPLY',
        ruleVersion: rules.version,
        calendarVersion: calendar.version,
        partyId: scenario.defendantPartyId,
        lastDay: expected.lastDay,
        uncertain: expected.uncertainties.length > 0,
      },
    });
    const after = await snapshotOf(scenario.caseFileId);
    expect(after.deadlines).toContainEqual(expect.objectContaining({ code: 'REPLY', partyId: scenario.defendantPartyId, endsAt: expected.endsAt }));
    // An order opens no limit by itself: the status stays.
    expect(after.status).toBe('IN_PREPARATION');
  });

  it('counts from the act itself, with today’s tables, when no trigger is given', async () => {
    scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const now = clock.now();
    const fixedDate = addDays(moroccoDay(now), 15);
    await apply(scenario.caseFileId, REPLY_BY_ACT(), actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR'), {
      REPLY: [{ partyId: scenario.defendantPartyId, electronic: false, fixedDate }],
    });
    const limit = await one<{ startsAt: Date; status: string; computation: { calendarVersion: string; fixedDate: string } }>(
      `SELECT "startsAt", status::text, computation FROM "TimeLimit" WHERE "caseFileId" = $1`,
      [scenario.caseFileId],
    );
    const calendar = await holidayCalendar(now);
    expect(limit.computation.calendarVersion).toBe(calendar.version);
    expect(limit.computation.fixedDate).toBe(fixedDate);
    expect(Math.abs(limit.startsAt.getTime() - now.getTime())).toBeLessThan(60_000);
    expect(limit.status).toBe('RUNNING');
  });

  it('refuses a declared limit the executor did not state, and a limit the act does not declare: nothing is written', async () => {
    scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const rapporteur = actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR');
    const before = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId]);
    await expect(apply(scenario.caseFileId, REPLY_BY_ACT(), rapporteur)).rejects.toBeInstanceOf(DeclaredEffectError);
    await expect(
      apply(scenario.caseFileId, REPLY_BY_ACT(), rapporteur, {
        REPLY: [{ partyId: scenario.defendantPartyId, electronic: true, fixedDate: '2026-12-30' }],
        APPEAL: [{ partyId: scenario.defendantPartyId, electronic: true }],
      }),
    ).rejects.toBeInstanceOf(DeclaredEffectError);
    // A limit against someone who is not a party of the file.
    await expect(
      apply(scenario.caseFileId, REPLY_BY_ACT(), rapporteur, {
        REPLY: [{ partyId: scenario.users.rapporteur.id, electronic: true, fixedDate: '2026-12-30' }],
      }),
    ).rejects.toBeInstanceOf(DeclaredEffectError);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(before);
  });

  it('refuses a trigger later than the act or earlier than the file’s registration, and a judge’s day before the trigger’s: nothing is written', async () => {
    scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const rapporteur = actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR');
    const reply = REPLY_BY_ACT();
    const now = clock.now();
    const before = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId]);
    const refused = async (statement: readonly LimitStatement[], reason: RegExp) => {
      const error = await apply(scenario.caseFileId, reply, rapporteur, { REPLY: statement }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(DeclaredEffectError);
      expect((error as DeclaredEffectError).reason).toMatch(reason);
    };
    const party = scenario.defendantPartyId;
    // An event that has not happened yet.
    await refused([{ partyId: party, trigger: new Date(now.getTime() + 86_400_000), electronic: true, fixedDate: addDays(moroccoDay(now), 20) }], /^TRIGGER_AFTER_ACT:REPLY$/);
    // An event before the file existed in the register (the file was registered at the scenario's creation).
    await refused([{ partyId: party, trigger: new Date(now.getTime() - 30 * 86_400_000), electronic: true, fixedDate: addDays(moroccoDay(now), 20) }], /^TRIGGER_BEFORE_FILE:REPLY$/);
    // A day fixed by the judge before the day the limit runs from.
    await refused([{ partyId: party, electronic: true, fixedDate: addDays(moroccoDay(now), -1) }], /^FIXED_DATE_BEFORE_TRIGGER:REPLY$/);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(before);
  });

  it('stores a declared fact the snapshot derives from nothing, and the snapshot rebuilt after the act reads it', async () => {
    // The table declares few facts yet: the next phases do. The authorization of the other party to
    // deposit (art. 119) is given here its fact, which no column records.
    scenario = await caseScenario({ status: 'IN_EXPERTISE' });
    const other: ProcedureAction = { ...declaration('case.investigation.authorize-other-party'), sets: ['DEPOSIT_OTHER_AUTHORIZED'] };
    const { events } = await capturingEvents(() => apply(scenario.caseFileId, other, actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR')));
    expect(await storedFacts(scenario.caseFileId)).toEqual(['DEPOSIT_OTHER_AUTHORIZED']);
    const after = await snapshotOf(scenario.caseFileId);
    expect(after.facts).toContain('DEPOSIT_OTHER_AUTHORIZED');
    expect(after.status).toBe('IN_EXPERTISE');
    const set = events.find((e) => e.action === 'case.facts.set');
    expect(set).toMatchObject({
      details: { caseFileId: scenario.caseFileId, action: 'case.investigation.authorize-other-party', facts: 'DEPOSIT_OTHER_AUTHORIZED' },
      legalBasis: basisOf('case.investigation.authorize-other-party'),
    });
    // Set once: an act applied again adds nothing twice.
    await apply(scenario.caseFileId, other, actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR'));
    expect(await storedFacts(scenario.caseFileId)).toEqual(['DEPOSIT_OTHER_AUTHORIZED']);
  });

  it('retracts a stored fact the act declares it clears, and the snapshot rebuilt after the act no longer reads it', async () => {
    // A stored fact stops being true only by a declared retraction: the investigation ongoing
    // ends with the expert's report (the next phase declares it), and the file may be declared ready.
    scenario = await caseScenario({ status: 'IN_EXPERTISE' });
    await sql(`UPDATE "CaseFile" SET facts = ARRAY['INVESTIGATION_ONGOING', 'DEPOSIT_OTHER_AUTHORIZED'] WHERE id = $1`, [scenario.caseFileId]);
    const report: ProcedureAction = { ...declaration('case.expert.deposit-report'), sets: [], clears: ['INVESTIGATION_ONGOING' satisfies CaseFact] };
    const { events } = await capturingEvents(() => apply(scenario.caseFileId, report, actorOf(scenario.users.expert, 'EXPERT')));
    expect(await storedFacts(scenario.caseFileId)).toEqual(['DEPOSIT_OTHER_AUTHORIZED']);
    const after = await snapshotOf(scenario.caseFileId);
    expect(after.facts).not.toContain('INVESTIGATION_ONGOING');
    expect(after.status).toBe('IN_PREPARATION');
    expect(events.find((e) => e.action === 'case.facts.cleared')).toMatchObject({
      details: { caseFileId: scenario.caseFileId, action: 'case.expert.deposit-report', facts: 'INVESTIGATION_ONGOING' },
      legalBasis: basisOf('case.expert.deposit-report'),
    });
  });

  it('fails the act when a derived fact it declares it clears still holds after it, and passes once the executor changed its data', async () => {
    scenario = await caseScenario({ status: 'IN_NOTIFICATION' });
    const envelope = randomUUID();
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now())`,
      [envelope, scenario.caseFileId, scenario.defendantPartyId],
    );
    const dispatch: ProcedureAction = { ...declaration('case.envelopes.dispatch'), clears: ['ENVELOPES_READY'] };
    const clerk = actorOf(scenario.users.registrationClerk, 'CLERK_REGISTRATION');
    await expect(apply(scenario.caseFileId, dispatch, clerk)).rejects.toBeInstanceOf(DeclaredEffectError);
    // The envelope dispatched (what the executor of the next phase writes): nothing to retract by hand.
    await sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = now() WHERE id = $1`, [envelope]);
    await apply(scenario.caseFileId, dispatch, clerk);
    expect((await snapshotOf(scenario.caseFileId)).facts).not.toContain('ENVELOPES_READY');
    expect(await storedFacts(scenario.caseFileId)).toEqual([]);
  });

  it('reads the facts of the investigation from its latest row and «ENVELOPES_READY» from an envelope ready, never from a stored code', async () => {
    scenario = await caseScenario({ status: 'IN_EXPERTISE' });
    const investigationFacts: readonly CaseFact[] = [
      'DEPOSIT_MADE',
      'MISSION_ACCEPTED',
      'MISSION_DECLINED',
      'EXPERT_PARTIES_SUMMONED',
      'REPORT_DEPOSITED',
      'EXPERT_RECUSED',
      'CHALLENGE_UPHELD',
      'EXTENSION_ASKED',
    ];
    await sql(`UPDATE "CaseFile" SET facts = $2::text[] WHERE id = $1`, [scenario.caseFileId, [...investigationFacts, 'ENVELOPES_READY']]);
    const facts = async () => (await snapshotOf(scenario.caseFileId)).facts;
    expect((await facts()).filter((f) => investigationFacts.includes(f) || f === 'ENVELOPES_READY'), 'a stored code of a derived fact is ignored').toEqual([]);

    // An earlier investigation with every column written, and the latest with none: the latest counts.
    const insert = (createdAt: string) =>
      sql<{ id: string }>(
        `INSERT INTO "Investigation" (id, "caseFileId", kind, "expertUserId", "createdAt") VALUES (gen_random_uuid(), $1, 'EXPERTISE', $2, $3::timestamptz) RETURNING id`,
        [scenario.caseFileId, scenario.users.expert.id, createdAt],
      ).then((r) => r[0]!.id);
    const older = await insert('2026-10-01T08:00:00Z');
    await sql(
      `UPDATE "Investigation" SET "depositedAt" = now(), "declinedAt" = now(), "partiesSummonedAt" = now(), "reportDepositedAt" = now(),
         "challengeUpheldAt" = now() WHERE id = $1`,
      [older],
    );
    const latest = await insert('2026-10-15T08:00:00Z');
    expect((await facts()).filter((f) => investigationFacts.includes(f))).toEqual([]);

    const columns: readonly [string, CaseFact][] = [
      ['"depositedAt" = now()', 'DEPOSIT_MADE'],
      ['"acceptedAt" = now()', 'MISSION_ACCEPTED'],
      ['"partiesSummonedAt" = now()', 'EXPERT_PARTIES_SUMMONED'],
      ['"reportDepositedAt" = now()', 'REPORT_DEPOSITED'],
      // Lot 4و: a removed expert's report stands no more, so his removal comes last (REPORT_DEPOSITED, MEASURE_FACTS).
      ['"challengeUpheldAt" = now()', 'CHALLENGE_UPHELD'],
    ];
    for (const [set, fact] of columns) {
      await sql(`UPDATE "Investigation" SET ${set} WHERE id = $1`, [latest]);
      expect(await facts(), fact).toContain(fact);
    }

    // A mission is accepted or declined, never both (Investigation_mission_answer_once, lot 4هـ): the refusal on a later one.
    const declined = await insert('2026-10-16T08:00:00Z');
    expect(await facts()).not.toContain('MISSION_ACCEPTED');
    await sql(`UPDATE "Investigation" SET "declinedAt" = now() WHERE id = $1`, [declined]);
    expect(await facts()).toContain('MISSION_DECLINED');

    // «ENVELOPES_READY»: an envelope of the file still ready to be sent, and no longer once sent.
    expect(await facts()).not.toContain('ENVELOPES_READY');
    const envelope = randomUUID();
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now())`,
      [envelope, scenario.caseFileId, scenario.defendantPartyId],
    );
    expect(await facts()).toContain('ENVELOPES_READY');
    await sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = now() WHERE id = $1`, [envelope]);
    expect(await facts()).not.toContain('ENVELOPES_READY');
  });

  it('holds a declared fact of the investigation only when the executor wrote its column, and stores nothing', async () => {
    scenario = await caseScenario({ status: 'IN_EXPERTISE' });
    const [investigation] = await sql<{ id: string }>(
      `INSERT INTO "Investigation" (id, "caseFileId", kind, "expertUserId", "depositedAt", "createdAt") VALUES (gen_random_uuid(), $1, 'EXPERTISE', $2, now(), now()) RETURNING id`,
      [scenario.caseFileId, scenario.users.expert.id],
    );
    const accept: ProcedureAction = { ...declaration('case.expert.accept'), sets: ['MISSION_ACCEPTED'] };
    const expertActor = actorOf(scenario.users.expert, 'EXPERT');
    await expect(apply(scenario.caseFileId, accept, expertActor)).rejects.toBeInstanceOf(DeclaredEffectError);
    await sql(`UPDATE "Investigation" SET "acceptedAt" = now() WHERE id = $1`, [investigation!.id]);
    await apply(scenario.caseFileId, accept, expertActor);
    expect((await snapshotOf(scenario.caseFileId)).facts).toContain('MISSION_ACCEPTED');
    expect(await storedFacts(scenario.caseFileId)).toEqual([]);
  });

  it('fails the act when a declared fact derived from the file’s data does not hold after it, and stores nothing', async () => {
    scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
    // «تعيين الجلسة» with no hearing written: HEARING_SET is read from the hearing, never stored.
    const hearing: ProcedureAction = { ...declaration('case.hearing.set'), sets: ['HEARING_SET' satisfies CaseFact] };
    await expect(apply(scenario.caseFileId, hearing, actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR'))).rejects.toBeInstanceOf(DeclaredEffectError);
    expect(await storedFacts(scenario.caseFileId)).toEqual([]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action LIKE 'case.%'`, [scenario.caseFileId])).toBe(0);
  });

  it('reads a derived fact from the file’s data only, never from a stored code', async () => {
    scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
    await sql(`UPDATE "CaseFile" SET facts = ARRAY['HEARING_SET', 'REGISTRATION_STAMPED', 'ENVELOPES_READY', 'DEPOSIT_MADE', 'DEPOSIT_OTHER_AUTHORIZED'] WHERE id = $1`, [
      scenario.caseFileId,
    ]);
    const facts = (await snapshotOf(scenario.caseFileId)).facts;
    expect(facts).toContain('DEPOSIT_OTHER_AUTHORIZED');
    expect(facts).not.toContain('HEARING_SET');
    expect(facts).not.toContain('REGISTRATION_STAMPED');
    expect(facts).not.toContain('ENVELOPES_READY');
    expect(facts).not.toContain('DEPOSIT_MADE');
  });

  it('meets the declared limits still running, apart from those it closes, and leaves an elapsed limit elapsed', async () => {
    scenario = await caseScenario({ status: 'IN_EXPERTISE' });
    const [ruleSet] = await sql<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' LIMIT 1`);
    const insert = (code: string, endsIn: string) =>
      sql<{ id: string }>(
        `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", electronic, status, computation)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, now() - interval '20 days', now() + $5::interval, '2099-01-01', true, 'RUNNING', '{}'::jsonb) RETURNING id`,
        [scenario.caseFileId, code, ruleSet?.id, scenario.plaintiffPartyId, endsIn],
      ).then((r) => r[0]!.id);
    const running = await insert('INVESTIGATION_DEPOSIT', '5 days');
    const elapsed = await insert('INVESTIGATION_DEPOSIT', '-2 days');
    const other = await insert('EXPERT_CHALLENGE', '5 days');
    // No act of the table meets or closes a limit yet; the deposit is given here the limit it meets
    // (the act the limit awaited, done within it: «تم الإجراء داخله»).
    const deposit: ProcedureAction = { ...declaration('case.investigation.deposit'), meets: ['INVESTIGATION_DEPOSIT'] };
    const { events } = await capturingEvents(() => apply(scenario.caseFileId, deposit, actorOf(scenario.users.plaintiffLawyer, 'LAWYER')));
    const status = async (id: string) => one<{ status: string; closedAt: Date | null }>(`SELECT status::text, "closedAt" FROM "TimeLimit" WHERE id = $1`, [id]);
    expect(await status(running)).toMatchObject({ status: 'MET' });
    expect((await status(running)).closedAt).not.toBeNull();
    expect(await status(elapsed)).toEqual({ status: 'RUNNING', closedAt: null });
    expect(await status(other)).toEqual({ status: 'RUNNING', closedAt: null });
    const met = events.filter((e) => e.action === 'case.time-limit.met');
    expect(met.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, timeLimitId: running, action: 'case.investigation.deposit', ruleCode: 'INVESTIGATION_DEPOSIT' }]);
    expect(met[0]?.legalBasis).toEqual(basisOf('case.investigation.deposit'));
    expect(events.filter((e) => e.action === 'case.time-limit.closed')).toEqual([]);

    // A limit an act ends without meeting it is closed: the investigation abandoned ends the challenge.
    const abandon: ProcedureAction = { ...declaration('case.investigation.abandon'), closes: ['EXPERT_CHALLENGE'] };
    const ended = await capturingEvents(() => apply(scenario.caseFileId, abandon, actorOf(scenario.users.rapporteur, 'JUDGE_RAPPORTEUR')));
    expect(await status(other)).toMatchObject({ status: 'CLOSED' });
    expect(await status(running)).toMatchObject({ status: 'MET' });
    const closed = ended.events.filter((e) => e.action === 'case.time-limit.closed');
    expect(closed.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, timeLimitId: other, action: 'case.investigation.abandon', ruleCode: 'EXPERT_CHALLENGE' }]);
    expect(closed[0]?.legalBasis).toEqual(basisOf('case.investigation.abandon'));
  });
});
