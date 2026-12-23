// Phase 4, lot 4هـ, written before the code: «فضاء الخبير» (docs/phases/phase-4.md, «الشطر 4هـ»; arts. 83, 106, 119, 120,
// 123 to 127, 602, 625, 628 and 631; س47, س65, س66, س75).
//   - The appointment: told to the expert named; accepted, signed, with the declaration of art. 126, or declined with a
//     reason the court's side alone reads. He reads nothing of the file from it.
//   - «تبليغ المأمورية»: the rapporteur's, signed, once the sum is deposited (or, under legal aid, once the challenge
//     limits ran out), with documents open to the file alone, and the days of the report.
//   - The mission: its documents and no other, once served and accepted; 404 for anything else, and for the case page.
//   - The summons: five whole days before the meeting (art. 127), or a shorter notice the rapporteur authorized; to each
//     party itself and to its counsel. The minutes: after the meeting, every party attending or served in time.
//   - The report: from a draft its author's alone, once, after the minutes; served to the parties, the file back in
//     preparation, «تم تحقيق الدعوى». No act of the expert records a payment (art. 120).
import { randomUUID } from 'node:crypto';
import { addDays, moroccoDay, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { missionChoice } from '@/server/investigations/view';
import { expertMission, expertMissions } from '@/server/expert/missions';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { docxBytes, pdfBytes, pngBytes } from '../helpers/samples';

useFreshDatabase();

const SECRET = 'Signing-secret-2026';
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

let expert: TestUser;
let otherExpert: TestUser;
let rollEntryId: string;

interface Setup {
  readonly scenario: CaseScenario;
  readonly plaintiff: TestUser;
  readonly defendant: TestUser;
}

async function setup(options: { defendantAccount?: boolean } = {}): Promise<Setup> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const plaintiff = await createUser({ roles: ['LITIGANT'], label: 'plaintiff' });
  const defendant = await createUser({ roles: ['LITIGANT'], label: 'defendant' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [plaintiff.id, scenario.plaintiffPartyId]);
  if (options.defendantAccount !== false) await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1, "eServiceAcceptedAt" = now() WHERE id = $2`, [defendant.id, scenario.defendantPartyId]);
  for (const user of [scenario.users.rapporteur, scenario.users.otherRapporteur, scenario.users.plaintiffLawyer, scenario.users.defenseLawyer]) await giveSigningSecret(user.id, SECRET);
  return { scenario, plaintiff, defendant };
}

/** The user as the core decides on him, from his role as the database keeps it. */
async function subjectOf(user: TestUser): Promise<UserSubject> {
  const r = await one<{ id: string; role: string; courtId: string | null; panelId: string | null }>(`SELECT id, role::text AS role, "courtId", "panelId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return {
    kind: 'user',
    userId: user.id,
    role: r.role as RoleCode,
    roleAssignmentId: r.id,
    courtId: r.courtId,
    panelId: r.panelId,
    organizationId: null,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

const act = (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) =>
  as(user).then((c) => c.post<Record<string, unknown>>(`/api/v1/cases/${fileId}/actions/${code}`, body));
const must = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) => {
  const res = await act(user, fileId, code, body);
  expect(res.status, `${code}: ${describeResponse(res)}`).toBe(200);
  return res.data ?? {};
};

const order = (s: Setup, extra: Record<string, unknown> = {}) =>
  must(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.investigation.order', {
    kind: 'EXPERTISE',
    source: 'ORDER',
    requestedByPartyId: s.scenario.plaintiffPartyId,
    points: ['ما هو مبلغ الرصيد المدين في الحساب الجاري؟'],
    expertEntryId: rollEntryId,
    amountCents: 800_000,
    depositPartyId: s.scenario.plaintiffPartyId,
    secret: SECRET,
    ...extra,
  });
const deposit = (s: Setup) => must(s.scenario.users.plaintiffLawyer, s.scenario.caseFileId, 'case.investigation.deposit', { outcome: 'SUCCEEDED' });
const accept = (s: Setup) => must(expert, s.scenario.caseFileId, 'case.expert.accept', { noGround: true, secret: SECRET });
const mission = (s: Setup, extra: Record<string, unknown> = {}) => ({ documentIds: [s.scenario.applicationDocumentId], briefIds: [], reportDays: 60, secret: SECRET, ...extra });
const transmit = (s: Setup, extra: Record<string, unknown> = {}) => must(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.expert.transmit-mission', mission(s, extra));
async function openMission(options: { defendantAccount?: boolean } = {}): Promise<Setup> {
  const s = await setup(options);
  await order(s);
  await deposit(s);
  await accept(s);
  await transmit(s);
  return s;
}

/** Conclusions of the prosecution declared to mention a brief of the defendant not served. */
async function declaredConclusions(s: Setup): Promise<string> {
  const client = await as(s.scenario.users.defenseLawyer);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${s.scenario.caseFileId}/brief-drafts`, { partyId: s.scenario.defendantPartyId, kind: 'REPLY' });
  const draftId = draft.data?.draftId ?? '';
  await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: نؤكد ما سبق.' });
  const { briefId } = await must(s.scenario.users.defenseLawyer, s.scenario.caseFileId, 'case.brief.file', { draftId, secret: SECRET });
  const documentId = randomUUID();
  await sql(
    `INSERT INTO "Document" (id, "caseFileId", "docType", "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt", "depositedByUserId") VALUES ($1::uuid, $2, 'PROSECUTION_CONCLUSIONS', 'application/pdf', 2, repeat('b', 64), ($1::uuid)::text, 'CASE', 'ELECTRONIC', false, now(), $3)`,
    [documentId, s.scenario.caseFileId, s.scenario.users.prosecutor.id],
  );
  await sql(`INSERT INTO "ConclusionsMention" ("documentId", "briefId") VALUES ($1, $2)`, [documentId, briefId]);
  return documentId;
}

const read = async (user: TestUser, s: Setup, documentId: string) => (await as(user)).get(`/api/v1/expert/missions/${s.scenario.caseFileId}/documents/${documentId}`);
const missionOf = async (user: TestUser, s: Setup) => expertMission(await subjectOf(user), s.scenario.caseFileId, clock.now());
const inDays = (days: number) => addDays(moroccoDay(clock.now()), days);
const summons = (days: number, extra: Record<string, unknown> = {}) => ({ date: inDays(days), time: '10:00', place: 'مكتب الخبير، الدار البيضاء', secret: SECRET, ...extra });
const told = (user: TestUser, s: Setup, templateKey: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [user.id, s.scenario.caseFileId, templateKey]);

async function minutes(user: TestUser, s: Setup, fields: Record<string, string>, bytes: Uint8Array = pdfBytes('minutes'), name = 'minutes.pdf') {
  const header = Buffer.from(JSON.stringify({ secret: SECRET, conciliation: 'NOT_RECONCILED', attended: '', attendedCounsel: '', ...fields })).toString('base64url');
  return (await as(user)).post<Record<string, unknown>>(`/api/v1/cases/${s.scenario.caseFileId}/uploads/case.expert.attendance-minutes`, undefined, {
    query: { name },
    rawBody: Buffer.from(bytes),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
  });
}

async function daysPass(days: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [days * 86_400]);
  await forgetAppClockCache();
  await clock.refresh();
}

beforeAll(async () => {
  loadRuleTables();
  expert = await createUser({ roles: ['EXPERT'], label: 'expert-roll' });
  otherExpert = await createUser({ roles: ['EXPERT'], label: 'expert-other' });
  await giveSigningSecret(expert.id, SECRET);
  await giveSigningSecret(otherExpert.id, SECRET);
  rollEntryId = randomUUID();
  await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبير ألف', 'ACCOUNTING', $2, now())`, [rollEntryId, expert.id]);
});

// ---------------------------------------------------------------------------

describe('lot 4هـ: the appointment (arts. 119 and 126)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
    await order(s);
  });

  it('is told to the expert named, who sees his notice and nothing of the mission', async () => {
    expect(await told(expert, s, 'notifications.expert.appointed')).toBe(1);
    const view = await missionOf(expert, s);
    expect(view).toMatchObject({ caseFileId: s.scenario.caseFileId, open: false, depositedAt: null, points: [], documents: [], briefs: [] });
    expect(view?.parties.map((p) => p.name)).toEqual(['شركة ألف للتوريدات', 'شركة باء للصناعة']);
    expect((await expertMissions(await subjectOf(expert), clock.now())).map((m) => m.caseFileId)).toContain(s.scenario.caseFileId);
    expect(await missionOf(otherExpert, s)).toBeNull();
    expect(await missionOf(s.scenario.users.plaintiffLawyer, s)).toBeNull();
    expect(await expertMissions(await subjectOf(otherExpert), clock.now())).toEqual([]);
  });

  it('opens neither the case page, nor a document, nor a brief of the file (404)', async () => {
    const client = await as(expert);
    const file = s.scenario.caseFileId;
    const doc = s.scenario.applicationDocumentId;
    for (const path of [`/api/v1/cases/${file}/documents/${doc}/file`, `/api/v1/cases/${file}/briefs/${randomUUID()}`, `/api/v1/expert/missions/${file}/documents/${doc}`]) {
      expect((await client.get(path)).status, path).toBe(404);
    }
  });

  it('refuses an acceptance without the declaration of art. 126, with a wrong secret, or by anyone else', async () => {
    const file = s.scenario.caseFileId;
    for (const body of [{ secret: SECRET }, { noGround: false, secret: SECRET }, { noGround: true, secret: 'not-the-secret' }, { noGround: true }, { noGround: true, secret: SECRET, feesPaidCents: 100 }]) {
      const res = await act(expert, file, 'case.expert.accept', body);
      expect(res.status, `${JSON.stringify(body)}: ${describeResponse(res)}`).toBe(422);
    }
    for (const user of [otherExpert, s.scenario.users.plaintiffLawyer, s.scenario.users.rapporteur]) {
      const res = await act(user, file, 'case.expert.accept', { noGround: true, secret: SECRET });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect((await one<{ acceptedAt: Date | null }>(`SELECT "acceptedAt" FROM "Investigation" WHERE "caseFileId" = $1`, [file])).acceptedAt).toBeNull();
  });

  it('serves no mission before the sum is deposited', async () => {
    const res = await act(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.expert.transmit-mission', mission(s));
    expect(res.status, describeResponse(res)).toBe(403);
  });

  it('is accepted once, signed, the rapporteur and counsel told; the expert still reads nothing', async () => {
    await accept(s);
    const again = await act(expert, s.scenario.caseFileId, 'case.expert.accept', { noGround: true, secret: SECRET });
    expect(again.status, describeResponse(again)).toBe(403);
    const decline = await act(expert, s.scenario.caseFileId, 'case.expert.decline', { reason: 'سبب', secret: SECRET });
    expect(decline.status, describeResponse(decline)).toBe(403);
    expect(await told(s.scenario.users.rapporteur, s, 'notifications.case.expert-accepted')).toBe(1);
    const signed = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM "Investigation" i JOIN "SignatureCircle" c ON c."documentId" = i."acceptanceDocumentId" JOIN "Signature" g ON g."circleId" = c.id WHERE i."caseFileId" = $1 AND g."signerUserId" = $2`,
      [s.scenario.caseFileId, expert.id],
    );
    expect(signed.n).toBe(1);
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(404);
    // No act of the work before the mission is served.
    for (const [code, body] of [['case.expert.summon-parties', summons(20)], ['case.expert.request-fee-raise', { amountCents: 900_000, reason: 'سبب', secret: SECRET }], ['case.expert.deposit-report', { draftId: randomUUID(), secret: SECRET }]] as const) {
      const res = await act(expert, s.scenario.caseFileId, code, body);
      expect([403, 404], `${code}: ${describeResponse(res)}`).toContain(res.status);
    }
    expect((await (await as(expert)).post(`/api/v1/expert/missions/${s.scenario.caseFileId}/report-drafts`, {})).status).toBe(404);
  });
});

describe('lot 4هـ: «الاعتذار عن المهمة» (س65)', () => {
  it('needs a reason, closes the mission, and tells its reason to the court’s side alone', async () => {
    const s = await setup();
    await order(s);
    const file = s.scenario.caseFileId;
    expect((await act(expert, file, 'case.expert.decline', { reason: '  ', secret: SECRET })).status).toBe(422);
    expect([403, 404]).toContain((await act(otherExpert, file, 'case.expert.decline', { reason: 'سبب', secret: SECRET })).status);
    await must(expert, file, 'case.expert.decline', { reason: 'علاقة عمل سابقة بأحد الأطراف', secret: SECRET });
    expect(await told(s.scenario.users.rapporteur, s, 'notifications.case.expert-declined')).toBe(1);
    // The matter is back with the rapporteur: the expert no longer knows the file.
    expect((await act(expert, file, 'case.expert.accept', { noGround: true, secret: SECRET })).status).toBe(404);
    const register = async (user: TestUser) => {
      const { investigationRegister } = await import('@/server/investigations/view');
      const snapshot = await caseSnapshot(file, clock.now());
      if (!snapshot) throw new Error('no snapshot');
      return investigationRegister(file, await subjectOf(user), snapshot, { mode: 'demo', demoToolsEnabled: true, now: clock.now() });
    };
    expect((await register(s.scenario.users.rapporteur))?.[0]?.declineReason).toBe('علاقة عمل سابقة بأحد الأطراف');
    const counsel = (await register(s.scenario.users.plaintiffLawyer))?.[0];
    expect(counsel?.declinedAt).not.toBeNull();
    expect(counsel?.declineReason).toBeNull();
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND details::text LIKE '%علاقة عمل%'`, [file])).toBe(0);
    await deposit(s);
    expect((await act(s.scenario.users.rapporteur, file, 'case.expert.transmit-mission', mission(s))).status).toBe(403);
  });
});

describe('lot 4هـ: «تبليغ المأمورية إلى الخبير» (arts. 124 and 625)', () => {
  let s: Setup;
  let hidden: string;
  beforeAll(async () => {
    s = await setup();
    await order(s);
    await deposit(s);
    hidden = (await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER' LIMIT 1`, [s.scenario.caseFileId])).id;
  });

  it('is the rapporteur’s, of documents open to the file alone', async () => {
    const file = s.scenario.caseFileId;
    const foreign = await caseScenario({ status: 'IN_PREPARATION' });
    for (const user of [s.scenario.users.plaintiffLawyer, s.scenario.users.otherRapporteur, expert]) {
      expect([403, 404]).toContain((await act(user, file, 'case.expert.transmit-mission', mission(s))).status);
    }
    const declared = await declaredConclusions(s);
    for (const extra of [
      { documentIds: [foreign.applicationDocumentId] },
      { documentIds: [s.scenario.draftDocumentId] },
      { documentIds: [randomUUID()] },
      // conclusions declared to mention a brief not served (lot 5أ, F4-22; review R5A-8)
      { documentIds: [declared] },
      { documentIds: [s.scenario.applicationDocumentId, s.scenario.applicationDocumentId] },
      { briefIds: [randomUUID()] },
      { reportDays: 0 },
      { reportDays: 1000 },
      { secret: 'not-the-secret' },
      { everything: true },
    ]) {
      const res = await act(s.scenario.users.rapporteur, file, 'case.expert.transmit-mission', mission(s, extra));
      expect(res.status, `${JSON.stringify(extra)}: ${describeResponse(res)}`).toBe(422);
    }
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_REPORT'`, [file])).toBe(0);
  });

  it('opens the documents chosen and no other, once accepted, and the limit of the report', async () => {
    const file = s.scenario.caseFileId;
    await transmit(s);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_REPORT' AND status = 'RUNNING'`, [file])).toBe(1);
    expect(await told(expert, s, 'notifications.expert.mission')).toBe(1);
    // Served and not accepted yet: nothing is read (art. 126 first).
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(404);
    await accept(s);
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(200);
    for (const documentId of [s.scenario.draftDocumentId, hidden, randomUUID()]) expect((await read(expert, s, documentId)).status).toBe(404);
    for (const user of [otherExpert, s.scenario.users.plaintiffLawyer, s.scenario.users.rapporteur]) expect((await read(user, s, s.scenario.applicationDocumentId)).status).toBe(404);
    const view = await missionOf(expert, s);
    expect(view?.open).toBe(true);
    expect(view?.points).toHaveLength(1);
    expect(view?.documents.map((d) => d.id)).toContain(s.scenario.applicationDocumentId);
    // The case page and its documents stay closed.
    expect((await (await as(expert)).get(`/api/v1/cases/${file}/documents/${s.scenario.applicationDocumentId}/file`)).status).toBe(404);
    const again = await act(s.scenario.users.rapporteur, file, 'case.expert.transmit-mission', mission(s));
    expect(again.status, describeResponse(again)).toBe(403);
  });

  it('closes the documents once the measure is withdrawn (art. 118)', async () => {
    await must(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.investigation.withdraw', { reason: 'لم يعد للإجراء موجب', secret: SECRET });
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(404);
    expect(await told(expert, s, 'notifications.expert.ended')).toBe(1);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_REPORT' AND status = 'RUNNING'`, [s.scenario.caseFileId])).toBe(0);
  });

  it('never serves a mission on an expert whose account no longer stands', async () => {
    const t = await setup();
    const gone = await createUser({ roles: ['EXPERT'], label: 'expert-gone' });
    const entry = randomUUID();
    await sql(`INSERT INTO "ExpertRollEntry" (id, "fullName", specialty, "userId", "createdAt") VALUES ($1, 'الخبير جيم', 'ACCOUNTING', $2, now())`, [entry, gone.id]);
    await order(t, { expertEntryId: entry });
    await deposit(t);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now() WHERE "userId" = $1`, [gone.id]);
    const res = await act(t.scenario.users.rapporteur, t.scenario.caseFileId, 'case.expert.transmit-mission', mission(t));
    expect(res.status, describeResponse(res)).toBe(409);
  });
});

describe('lot 4هـ: legal aid (س47)', () => {
  it('opens the mission by its service once the challenge limits ran out, with no sum', async () => {
    const s = await setup();
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-9/2026', '2026-10-01', now())`, [randomUUID(), s.scenario.caseFileId, s.scenario.plaintiffPartyId]);
    await order(s, { amountCents: undefined, legalAidReference: 'MA-9/2026' });
    await accept(s);
    const early = await act(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.expert.transmit-mission', mission(s));
    expect(early.status, describeResponse(early)).toBe(403);
    await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_CHALLENGE'`, [s.scenario.caseFileId]);
    await transmit(s);
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(200);
  });

  it('waits for the party whose order is still on its way', async () => {
    const s = await setup({ defendantAccount: false });
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [s.scenario.defendantPartyId]);
    await sql(`INSERT INTO "LegalAidGrant" (id, "caseFileId", "partyId", reference, "grantedOn", "createdAt") VALUES ($1, $2, $3, 'MA-10/2026', '2026-10-01', now())`, [randomUUID(), s.scenario.caseFileId, s.scenario.plaintiffPartyId]);
    await order(s, { amountCents: undefined, legalAidReference: 'MA-10/2026' });
    await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_CHALLENGE'`, [s.scenario.caseFileId]);
    const res = await act(s.scenario.users.rapporteur, s.scenario.caseFileId, 'case.expert.transmit-mission', mission(s));
    expect(res.status, describeResponse(res)).toBe(403);
  });
});

describe('lot 4هـ: «طلب رفع الأتعاب» (art. 119)', () => {
  it('is asked once, above the sum fixed, with reasons, and changes no sum', async () => {
    const s = await openMission();
    const file = s.scenario.caseFileId;
    for (const body of [{ amountCents: 800_000, reason: 'سبب', secret: SECRET }, { amountCents: 900_000, reason: ' ', secret: SECRET }, { amountCents: -1, reason: 'سبب', secret: SECRET }, { amountCents: 900_000, reason: 'سبب' }, { amountCents: 900_000, reason: 'سبب', secret: SECRET, paidByPartyId: s.scenario.plaintiffPartyId }]) {
      const res = await act(expert, file, 'case.expert.request-fee-raise', body);
      expect(res.status, `${JSON.stringify(body)}: ${describeResponse(res)}`).toBe(422);
    }
    await must(expert, file, 'case.expert.request-fee-raise', { amountCents: 1_200_000, reason: 'تعدد الحسابات موضوع الخبرة', secret: SECRET });
    expect((await act(expert, file, 'case.expert.request-fee-raise', { amountCents: 1_300_000, reason: 'سبب', secret: SECRET })).status).toBe(403);
    expect(Number((await one<{ sum: bigint }>(`SELECT "depositAmountCents" AS sum FROM "Investigation" WHERE "caseFileId" = $1`, [file])).sum)).toBe(800_000);
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "caseFileId" = $1`, [file])).toBe(1);
    expect(await told(s.scenario.users.rapporteur, s, 'notifications.case.expert-fee-raise')).toBe(1);
  });
});

describe('lot 4هـ: a party without an account (arts. 83 and 127)', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await openMission({ defendantAccount: false });
  });

  it('refuses a date that leaves no five whole days, a bad form, and anyone but the expert', async () => {
    const file = s.scenario.caseFileId;
    for (const days of [0, 3, 5]) {
      const res = await act(expert, file, 'case.expert.summon-parties', summons(days));
      expect(res.status, `${String(days)}: ${describeResponse(res)}`).toBe(409);
    }
    for (const extra of [{ place: ' ' }, { time: '25:00' }, { date: 'غدا' }, { feesOnSite: true }]) {
      const res = await act(expert, file, 'case.expert.summon-parties', summons(20, extra));
      expect(res.status, `${JSON.stringify(extra)}: ${describeResponse(res)}`).toBe(422);
    }
    for (const user of [otherExpert, s.scenario.users.plaintiffLawyer, s.scenario.users.rapporteur]) {
      expect([403, 404]).toContain((await act(user, file, 'case.expert.summon-parties', summons(20))).status);
    }
    expect(await count(`SELECT count(*) FROM "ExpertSession" WHERE "caseFileId" = $1`, [file])).toBe(0);
  });

  it('summons each party itself and its counsel: the accounts at once, the other by an envelope for «تنفيذ»', async () => {
    const file = s.scenario.caseFileId;
    await must(expert, file, 'case.expert.summon-parties', summons(20));
    const envelopes = await sql<{ partyId: string; purpose: string; status: string; personal: boolean }>(
      `SELECT "partyId", purpose, status::text AS status, personal FROM "Envelope" WHERE "caseFileId" = $1 AND purpose LIKE 'EXPERT_SUMMONS%' ORDER BY purpose, status`,
      [file],
    );
    expect(envelopes).toHaveLength(4);
    expect(envelopes).toEqual(
      expect.arrayContaining([
        { partyId: s.scenario.plaintiffPartyId, purpose: 'EXPERT_SUMMONS', status: 'SERVED', personal: true },
        { partyId: s.scenario.plaintiffPartyId, purpose: 'EXPERT_SUMMONS_COUNSEL', status: 'SERVED', personal: false },
        { partyId: s.scenario.defendantPartyId, purpose: 'EXPERT_SUMMONS', status: 'READY', personal: true },
        { partyId: s.scenario.defendantPartyId, purpose: 'EXPERT_SUMMONS_COUNSEL', status: 'SERVED', personal: false },
      ]),
    );
    expect((await minutes(expert, s, {})).status).toBe(409);
  });

  it('summons again by a new date: the first meeting superseded, its envelope still at the office with it', async () => {
    const file = s.scenario.caseFileId;
    await must(expert, file, 'case.expert.summon-parties', summons(25));
    expect(await count(`SELECT count(*) FROM "ExpertSession" WHERE "caseFileId" = $1 AND "supersededAt" IS NOT NULL`, [file])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND status = 'SUPERSEDED'`, [file])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND status = 'READY'`, [file])).toBe(1);
  });

  it('takes a shorter notice only once the rapporteur authorized it for urgency, and never drops the service', async () => {
    const file = s.scenario.caseFileId;
    expect([403, 404]).toContain((await act(expert, file, 'case.expert.authorize-short-notice', { reason: 'استعجال', secret: SECRET })).status);
    expect((await act(s.scenario.users.rapporteur, file, 'case.expert.authorize-short-notice', { reason: '', secret: SECRET })).status).toBe(422);
    await must(s.scenario.users.rapporteur, file, 'case.expert.authorize-short-notice', { reason: 'خطر تلف الدفاتر', secret: SECRET });
    await must(expert, file, 'case.expert.summon-parties', summons(2));
    await daysPass(3);
    // The defendant was never served and did not attend: no minutes, and so no report.
    const refused = await minutes(expert, s, { attended: s.scenario.plaintiffPartyId });
    expect(refused.status, describeResponse(refused)).toBe(409);
    expect((await act(expert, file, 'case.expert.deposit-report', { draftId: randomUUID(), secret: SECRET })).status).toBe(403);
    // It attended: the law asks for no more (art. 127: «إلا بحضور أطراف النزاع ومحاميهم أو بعد التأكد من توصلهم»).
    const ok = await minutes(expert, s, { attended: s.scenario.defendantPartyId });
    expect(ok.status, describeResponse(ok)).toBe(200);
  });
});

describe('lot 4هـ: the minutes and the report (arts. 106, 124, 127 and 631)', () => {
  let s: Setup;
  let draftId: string;
  const draftPath = (part = '') => `/api/v1/report-drafts/${draftId}${part}`;
  const raw = (bytes: Uint8Array) => ({ rawBody: Buffer.from(bytes), headers: { 'content-type': 'application/octet-stream' } });

  beforeAll(async () => {
    s = await openMission();
    await must(expert, s.scenario.caseFileId, 'case.expert.summon-parties', summons(10));
    const created = await (await as(expert)).post<{ draftId: string }>(`/api/v1/expert/missions/${s.scenario.caseFileId}/report-drafts`, {});
    if (!created.data) throw new Error(describeResponse(created));
    draftId = created.data.draftId;
  });

  it('files no minutes before the meeting, nor a report before the minutes', async () => {
    expect((await minutes(expert, s, {})).status).toBe(409);
    expect((await act(expert, s.scenario.caseFileId, 'case.expert.deposit-report', { draftId, secret: SECRET })).status).toBe(403);
  });

  it('files the minutes after it, in PDF, by the expert alone; the report limit still runs', async () => {
    await daysPass(11);
    for (const user of [otherExpert, s.scenario.users.plaintiffLawyer]) expect([403, 404]).toContain((await minutes(user, s, {})).status);
    expect((await minutes(expert, s, {}, pngBytes(), 'minutes.png')).status).toBe(422);
    expect((await minutes(expert, s, { conciliation: 'MAYBE' })).status).toBe(422);
    expect((await minutes(expert, s, { attended: randomUUID() })).status).toBe(422);
    const res = await minutes(expert, s, { attended: s.scenario.plaintiffPartyId, attendedCounsel: s.scenario.plaintiffPartyId });
    expect(res.status, describeResponse(res)).toBe(200);
    expect([403, 409]).toContain((await minutes(expert, s, {})).status);
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'EXPERT_MINUTES'`, [s.scenario.caseFileId])).toBe(1);
  });

  it('keeps the draft its author’s alone, and deposits none that is empty', async () => {
    for (const user of [otherExpert, s.scenario.users.plaintiffLawyer, s.scenario.users.rapporteur]) {
      const client = await as(user);
      expect((await client.post(draftPath('/text'), { text: 'نص' })).status).toBe(404);
      expect((await client.post(`/api/v1/expert/missions/${s.scenario.caseFileId}/report-drafts`, {})).status).toBe(404);
    }
    const empty = await act(expert, s.scenario.caseFileId, 'case.expert.deposit-report', { draftId, secret: SECRET });
    expect(empty.status, describeResponse(empty)).toBe(422);
    expect((await act(expert, s.scenario.caseFileId, 'case.expert.deposit-report', { draftId: randomUUID(), secret: SECRET })).status).toBe(404);
  });

  it('deposits it once, signed, its receipt with date, hour and hashes; the parties served, the case investigated', async () => {
    const file = s.scenario.caseFileId;
    const client = await as(expert);
    const word = await client.post(draftPath('/main'), undefined, { query: { name: 'report.docx' }, ...raw(docxBytes(['أولا: المأمورية.', 'ثانيا: الرصيد 431.500 درهم.'])) });
    expect(word.status, describeResponse(word)).toBe(200);
    const annex = await client.post(draftPath('/annexes'), undefined, { query: { name: 'ledger.pdf', title: 'كشف الحساب' }, ...raw(pdfBytes('ledger')) });
    expect(annex.status, describeResponse(annex)).toBe(200);
    expect((await act(expert, file, 'case.expert.deposit-report', { draftId })).status).toBe(422);
    expect((await act(expert, file, 'case.expert.deposit-report', { draftId, secret: SECRET, copies: 3 })).status).toBe(422);
    const receipt = await must(expert, file, 'case.expert.deposit-report', { draftId, secret: SECRET });
    expect(receipt).toMatchObject({ late: false });
    expect(typeof receipt.filedAt).toBe('string');
    expect(receipt.textSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(receipt.documents).toHaveLength(1);
    const state = await one<{ status: string; facts: string[] }>(`SELECT status::text AS status, facts FROM "CaseFile" WHERE id = $1`, [file]);
    expect(state.status).toBe('IN_PREPARATION');
    // «تم تحقيق الدعوى» is read from the report itself, never stored (lot 4و: a report returned or of an expert removed does not count).
    expect((await caseSnapshot(file, clock.now()))?.facts).toContain('INVESTIGATION_HELD');
    expect(state.facts).not.toContain('INVESTIGATION_ONGOING');
    expect((await sql<{ status: string }>(`SELECT status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'EXPERT_REPORT'`, [file])).map((l) => l.status)).toEqual(['MET']);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'EXPERT_REPORT' AND status = 'SERVED'`, [file])).toBe(2);
    expect(await told(s.scenario.users.rapporteur, s, 'notifications.case.expert-report')).toBe(1);
    const twice = await act(expert, file, 'case.expert.deposit-report', { draftId, secret: SECRET });
    expect(twice.status, describeResponse(twice)).toBe(403);
    expect(await count(`SELECT count(*) FROM "ExpertReport" WHERE "caseFileId" = $1`, [file])).toBe(1);
    expect((await client.post(draftPath('/text'), { text: 'نص آخر' })).status).toBe(404);
  });

  it('closes the file’s documents to the expert, leaves him his own, and opens the report to the parties', async () => {
    const file = s.scenario.caseFileId;
    expect((await read(expert, s, s.scenario.applicationDocumentId)).status).toBe(404);
    const annex = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'EXPERT_ANNEX'`, [file]);
    expect((await read(expert, s, annex.id)).status).toBe(200);
    expect((await (await as(s.scenario.users.defenseLawyer)).get(`/api/v1/cases/${file}/documents/${annex.id}/file`)).status).toBe(200);
    const { investigationRegister } = await import('@/server/investigations/view');
    const snapshot = await caseSnapshot(file, clock.now());
    if (!snapshot) throw new Error('no snapshot');
    const [row] = (await investigationRegister(file, await subjectOf(s.scenario.users.defenseLawyer), snapshot, { mode: 'demo', demoToolsEnabled: true, now: clock.now() })) ?? [];
    expect(row?.state).toBe('REPORTED');
    expect(row?.reports[0]?.paragraphs).toHaveLength(2);
    expect(row?.reports[0]?.minutesDocumentIds).toHaveLength(1);
  });

  it('never changes a report nor a meeting once written (the database refuses)', async () => {
    const file = s.scenario.caseFileId;
    await expect(sql(`UPDATE "ExpertReport" SET late = true WHERE "caseFileId" = $1`, [file])).rejects.toThrow();
    await expect(sql(`DELETE FROM "ExpertReport" WHERE "caseFileId" = $1`, [file])).rejects.toThrow();
    await expect(sql(`UPDATE "ExpertSession" SET place = 'مكان آخر' WHERE "caseFileId" = $1`, [file])).rejects.toThrow();
    await expect(sql(`UPDATE "Investigation" SET "missionDocumentIds" = '{}' WHERE "caseFileId" = $1`, [file])).rejects.toThrow();
    await expect(sql(`UPDATE "Investigation" SET "acceptedAt" = now() WHERE "caseFileId" = $1`, [file])).rejects.toThrow();
  });
});

describe('lot 4هـ: a report after its limit', () => {
  it('is accepted and marked late (art. 125 allows a replacement, not a forfeiture)', async () => {
    const s = await openMission();
    await must(expert, s.scenario.caseFileId, 'case.expert.summon-parties', summons(10));
    const created = await (await as(expert)).post<{ draftId: string }>(`/api/v1/expert/missions/${s.scenario.caseFileId}/report-drafts`, {});
    const draftId = created.data?.draftId ?? '';
    expect((await (await as(expert)).post(`/api/v1/report-drafts/${draftId}/text`, { text: 'نص التقرير.' })).status).toBe(200);
    await daysPass(70);
    const filed = await minutes(expert, s, {});
    expect(filed.status, describeResponse(filed)).toBe(200);
    const receipt = await must(expert, s.scenario.caseFileId, 'case.expert.deposit-report', { draftId, secret: SECRET });
    expect(receipt.late).toBe(true);
  });
});

// Independent review of the lot, written before the repairs (docs/security/phase-4-review.md, «الشطر 4هـ»).
describe('lot 4هـ, review: whoever the minutes must find present or served (art. 127; R4E-1)', () => {
  /** The counsel of the defendant's side from now on: beside the one it had, or in his place. */
  async function appoint(s: Setup, how: 'BESIDE' | 'INSTEAD'): Promise<TestUser> {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'late-counsel' });
    const at = clock.now();
    if (how === 'INSTEAD') await sql(`UPDATE "Representation" SET "endedAt" = $2 WHERE "partyId" = $1 AND "endedAt" IS NULL`, [s.scenario.defendantPartyId, at]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, $4)`, [randomUUID(), s.scenario.defendantPartyId, lawyer.id, at]);
    return lawyer;
  }

  it('refuses the minutes when a party called alone took a counsel since, who was neither summoned nor present', async () => {
    const s = await openMission();
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [s.scenario.defendantPartyId]);
    await must(expert, s.scenario.caseFileId, 'case.expert.summon-parties', summons(10));
    await appoint(s, 'BESIDE');
    await daysPass(11);
    const refused = await minutes(expert, s, {});
    expect(refused.status, describeResponse(refused)).toBe(409);
    const ok = await minutes(expert, s, { attendedCounsel: s.scenario.defendantPartyId });
    expect(ok.status, describeResponse(ok)).toBe(200);
  });

  it('refuses them when the counsel summoned was replaced, until the parties are summoned again', async () => {
    const s = await openMission();
    await must(expert, s.scenario.caseFileId, 'case.expert.summon-parties', summons(10));
    await appoint(s, 'INSTEAD');
    await daysPass(11);
    const refused = await minutes(expert, s, {});
    expect(refused.status, describeResponse(refused)).toBe(409);
    await must(expert, s.scenario.caseFileId, 'case.expert.summon-parties', summons(10));
    await daysPass(11);
    const ok = await minutes(expert, s, {});
    expect(ok.status, describeResponse(ok)).toBe(200);
  });
});

describe('lot 4هـ, review: a shorter notice repairs no summons given before it (art. 127; R4E-3)', () => {
  it('refuses the minutes of a meeting summoned under the five days, authorized after it was held', async () => {
    const s = await openMission({ defendantAccount: false });
    const file = s.scenario.caseFileId;
    await must(expert, file, 'case.expert.summon-parties', summons(10));
    await daysPass(11);
    // The defendant was served the day before the meeting.
    await sql(
      `UPDATE "Envelope" SET status = 'SERVED', "dispatchedAt" = m."meetingAt" - interval '2 days', "servedAt" = m."meetingAt" - interval '1 day'
         FROM (SELECT "meetingAt" FROM "ExpertSession" WHERE "caseFileId" = $1) m WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND "partyId" = $2`,
      [file, s.scenario.defendantPartyId],
    );
    expect((await minutes(expert, s, {})).status).toBe(409);
    await must(s.scenario.users.rapporteur, file, 'case.expert.authorize-short-notice', { reason: 'خطر تلف الدفاتر', secret: SECRET });
    const res = await minutes(expert, s, {});
    expect(res.status, describeResponse(res)).toBe(409);
    const view = await missionOf(expert, s);
    expect(view?.sessions[0]?.service.filter((e) => !e.inTime).map((e) => e.partyId)).toEqual([s.scenario.defendantPartyId]);
  });
});

describe('lot 4هـ, review: a summons on its way whose meeting is no longer the one (R4E-4)', () => {
  const onItsWay = (s: Setup) =>
    sql<{ status: string; superseded: boolean }>(
      `SELECT status::text AS status, "supersededAt" IS NOT NULL AS superseded FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND "partyId" = $2 ORDER BY "createdAt"`,
      [s.scenario.caseFileId, s.scenario.defendantPartyId],
    );
  const leave = (s: Setup) =>
    sql(`UPDATE "Envelope" SET status = 'DISPATCHED', "dispatchedAt" = now() WHERE "caseFileId" = $1 AND purpose = 'EXPERT_SUMMONS' AND "partyId" = $2 AND status = 'READY'`, [
      s.scenario.caseFileId,
      s.scenario.defendantPartyId,
    ]);

  it('is marked superseded by a later summons, and by the end of the measure', async () => {
    const s = await openMission({ defendantAccount: false });
    const file = s.scenario.caseFileId;
    await must(expert, file, 'case.expert.summon-parties', summons(20));
    await leave(s);
    await must(expert, file, 'case.expert.summon-parties', summons(25));
    expect(await onItsWay(s)).toEqual([{ status: 'DISPATCHED', superseded: true }, { status: 'READY', superseded: false }]);
    await leave(s);
    await must(s.scenario.users.rapporteur, file, 'case.investigation.withdraw', { reason: 'لم يعد للإجراء موجب', secret: SECRET });
    expect(await onItsWay(s)).toEqual([{ status: 'DISPATCHED', superseded: true }, { status: 'DISPATCHED', superseded: true }]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.envelope.superseded-on-its-way'`, [file])).toBe(2);
  });

  it('is the only other envelope the database lets mark', async () => {
    const s = await openMission({ defendantAccount: false });
    await expect(
      sql(`UPDATE "Envelope" SET "supersededAt" = now(), "dispatchedAt" = now(), status = 'DISPATCHED' WHERE "caseFileId" = $1 AND purpose = 'INVESTIGATION_ORDER'`, [s.scenario.caseFileId]),
    ).rejects.toThrow();
  });
});

describe('lot 4ل: the consolidated review of the phase', () => {
  it('PH4-R-5: conclusions of the prosecution kept from the opponent are not shown to the expert either, until they open', async () => {
    const s = await setup();
    const { users, defendantPartyId, plaintiffPartyId, caseFileId } = s.scenario;
    await order(s);
    await deposit(s);
    await accept(s);
    const counsel = await as(users.defenseLawyer);
    const draftId = (await counsel.post<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId: defendantPartyId, kind: 'REPLY' })).data?.draftId ?? '';
    await counsel.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: ندفع بعدم الاختصاص النوعي للمحكمة.' });
    const { briefId } = await must(users.defenseLawyer, caseFileId, 'case.brief.file', { draftId, secret: SECRET });
    await must(users.rapporteur, caseFileId, 'case.incompetence.confirm', { briefId, secret: SECRET });
    const filed = await (await as(users.prosecutor)).post<{ documentId: string }>(`/api/v1/cases/${caseFileId}/uploads/case.prosecution.conclusions`, undefined, {
      query: { name: 'conclusions.pdf' },
      rawBody: Buffer.from(pdfBytes('conclusions')),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(filed.status, describeResponse(filed)).toBe(200);
    const documentId = filed.data?.documentId ?? '';
    const offered = async () => {
      const snapshot = await caseSnapshot(caseFileId, clock.now());
      const choice = snapshot && (await missionChoice(await subjectOf(users.rapporteur), snapshot, { mode: 'demo', demoToolsEnabled: false, now: clock.now() }));
      return (choice?.documents ?? []).map((d) => d.id);
    };
    expect(await offered()).not.toContain(documentId);
    const body = mission(s, { documentIds: [s.scenario.applicationDocumentId, documentId] });
    expect((await act(users.rapporteur, caseFileId, 'case.expert.transmit-mission', body)).status).toBe(422);
    await must(users.rapporteur, caseFileId, 'case.brief.serve', { briefId, partyIds: [plaintiffPartyId], secret: SECRET });
    expect(await offered()).toContain(documentId);
    await must(users.rapporteur, caseFileId, 'case.expert.transmit-mission', body);
  });
});
