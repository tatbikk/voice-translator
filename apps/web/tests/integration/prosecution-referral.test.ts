// Phase 3, lot 4ز, written before the code: «إحالة على النيابة العامة» for the rapporteur (case.prosecution.refer;
// IR-13; art. 19, item 4, and arts. 18 and 20; plan of lot 4, decision 12; decision 61).
//   - the rapporteur of the file alone refers it, in station 4, signed with his signing secret checked
//     before anything is written, and reasoned;
//   - its ground is one of the grounds the referral table in force knows for the prosecution: a ground
//     or an item it does not know is refused, and so is a ground already recorded for the file, at
//     registration or by an earlier referral;
//   - it records the referral as registration records it (CaseReferral, with the table in force), its
//     own reason code, and the file becomes a file referred to the prosecution, the first moment kept;
//   - it files a fixed order for the court alone, signed by the rapporteur alone, which holds the reason;
//     the event holds identifiers and codes, never the reason; the order's copy is printed by the worker;
//   - it informs the prosecution of the file's court (information, decision 61), never another court's,
//     which then finds the file referred to it;
//   - the case page offers the grounds of the table, those already recorded marked.
// A refusal writes nothing.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { referralChoicesOf } from '@/server/cases/referral';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { documentStore } from '@/server/documents/store';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, events, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

const CODE = 'case.prosecution.refer';
const REASON = 'يتبين من وثائق الملف أن المدعى عليه قاصر لم يبلغ سن الرشد';
const HOSTILE = '<script>alert(1)</script>{{reason}}';

let scenario: CaseScenario;
let secret: string;
let otherProsecutor: TestUser;

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
const rapporteur = () => as(scenario.users.rapporteur);
const path = (fileId: string) => `/api/v1/cases/${fileId}/actions/${CODE}`;
const body = (overrides: Record<string, unknown> = {}) => ({ ground: 'PRINCIPAL_PARTY', item: 4, reason: REASON, secret, ...overrides });

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: row.panelId,
    organizationId: row.organizationId,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

/** A file of the rapporteur with a plaintiff and a defendant. */
async function freshFile(options: { status?: string; kind?: string } = {}): Promise<string> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: options.status ?? 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = $4::"CaseKind", "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, options.kind ?? 'FIRST_INSTANCE'],
  );
  const [claimant, other] = options.kind === 'APPEAL' ? ['APPELLANT', 'RESPONDENT'] : ['PLAINTIFF', 'DEFENDANT'];
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, $4, 'LEGAL', 'شركة سين', 1), ($2, $3, $5, 'NATURAL', 'السيد عين', 2)`,
    [randomUUID(), randomUUID(), f.id, claimant, other],
  );
  return f.id;
}

/** A referral recorded at registration, as registration records it. */
async function registeredReferral(fileId: string, ground: 'PRINCIPAL_PARTY' | 'COMMUNICATION'): Promise<void> {
  const table = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'REFERRALS' AND "validTo" IS NULL`);
  await sql(
    `INSERT INTO "CaseReferral" (id, "caseFileId", target, ground, article, item, "reasonCode", "ruleSetId", "createdAt")
     VALUES ($1, $2, 'PROSECUTION', $3::"ReferralGround", $4, $5, $6, $7, now())`,
    [randomUUID(), fileId, ground, ground === 'PRINCIPAL_PARTY' ? 18 : 20, ground === 'PRINCIPAL_PARTY' ? 4 : 1, ground === 'PRINCIPAL_PARTY' ? 'PARTY_CAPACITY' : 'PUBLIC_PARTY', table.id],
  );
  await sql(`UPDATE "CaseFile" SET "referredToProsecutionAt" = now() - interval '3 days' WHERE id = $1`, [fileId]);
}

/** Everything the act writes on a file, to check that a refusal wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    referrals: await sql(`SELECT ground::text AS ground, item, "reasonCode" FROM "CaseReferral" WHERE "caseFileId" = $1 ORDER BY "createdAt", ground`, [fileId]),
    referredAt: (await one<{ at: Date | null }>(`SELECT "referredToProsecutionAt" AS at FROM "CaseFile" WHERE id = $1`, [fileId])).at,
    orders: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [fileId]),
    acts: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action IN ('case.prosecution.referred', 'case.facts.set')`, [fileId]),
    notices: await count(`SELECT count(*) FROM "Notification" WHERE "caseFileId" = $1`, [fileId]),
    jobs: await count(`SELECT count(*) FROM "Job" WHERE type = 'case.order.print' AND payload->>'documentId' IN (SELECT id::text FROM "Document" WHERE "caseFileId" = $1)`, [fileId]),
  };
}

async function stored<T>(documentId: string): Promise<T> {
  const row = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [documentId]);
  return JSON.parse(new TextDecoder().decode((await documentStore().get(row.storageKey)) ?? new Uint8Array())) as T;
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  secret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  const elsewhere = await createCourt();
  otherProsecutor = await createUser({ roles: [{ role: 'PUBLIC_PROSECUTOR', courtId: elsewhere.id }], label: 'other-prosecutor' });
});

describe('who refers, and when (IR-13; tests of 4ز)', () => {
  it('is refused to another rapporteur, the panel, the registry, counsel, the bailiff and the prosecution, and the refusal is logged', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const { users } = scenario;
    for (const user of [users.otherRapporteur, users.panelPresident, users.registrationClerk, users.plaintiffLawyer, users.bailiff, users.prosecutor]) {
      const userSecret = await giveSigningSecret(user.id, `Other-secret-${user.id.slice(0, 8)}`);
      const { result: res, events: written } = await capturingEvents(async () => (await as(user)).post(path(fileId), body({ secret: userSecret })));
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused before the rapporteur is assigned and once the file left station 4', async () => {
    for (const status of ['REGISTERED', 'IN_DELIBERATION', 'JUDGMENT_ISSUED']) {
      const fileId = await freshFile({ status });
      const before = await trace(fileId);
      const res = await (await rapporteur()).post(path(fileId), body());
      expect([403, 404, 409], `${status}: ${describeResponse(res)}`).toContain(res.status);
      expect(await trace(fileId), status).toEqual(before);
    }
  });

  it('is refused without the secret or with a wrong one, and nothing is written', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    for (const s of [undefined, 'Wrong-secret-2026']) {
      const res = await (await rapporteur()).post(path(fileId), body({ secret: s }));
      expect({ status: res.status, code: res.code }, `${String(s)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused without a reason, with a blank one, and with an unknown field', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    for (const overrides of [{ reason: undefined }, { reason: '   ' }, { reason: '\u200f\u200b' }, { partyIds: [randomUUID()] }, { reason: 'ت'.repeat(2001) }]) {
      const res = await (await rapporteur()).post(path(fileId), body(overrides));
      expect({ status: res.status, code: res.code }, `${JSON.stringify(overrides).slice(0, 80)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });
});

describe('the ground: one the referral table in force knows, not recorded yet', () => {
  it('refuses a ground or an item the table does not know (public order, art. 18, item 1; the royal commissioner; an invented ground), and logs it', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    for (const overrides of [{ ground: 'PRINCIPAL_PARTY', item: 1 }, { ground: 'COMMUNICATION', item: 2 }, { ground: 'ADMINISTRATIVE_COURT', item: 1 }, { ground: 'PUBLIC_ORDER', item: 1 }]) {
      const { result: res, events: written } = await capturingEvents(async () => (await rapporteur()).post(path(fileId), body(overrides)));
      expect({ status: res.status, code: res.code }, `${JSON.stringify(overrides)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'UNKNOWN_REFERRAL_GROUND' });
      expect(written.some((e) => e.action === 'case.action.refused'), JSON.stringify(overrides)).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('refuses a ground already recorded at registration, and writes nothing', async () => {
    const fileId = await freshFile();
    await registeredReferral(fileId, 'COMMUNICATION');
    const before = await trace(fileId);
    const res = await (await rapporteur()).post(path(fileId), body({ ground: 'COMMUNICATION', item: 1 }));
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'REFERRAL_ALREADY_RECORDED' });
    expect(await trace(fileId)).toEqual(before);
  });
});

describe('the referral made', () => {
  let fileId: string;
  let referralId: string;
  let documentId: string;
  let responseText: string;

  beforeAll(async () => {
    fileId = await freshFile();
    const res = await (await rapporteur()).post<{ referralId: string; documentId: string }>(path(fileId), body({ reason: `${REASON} ${HOSTILE}` }));
    expect(res.status, describeResponse(res)).toBe(200);
    responseText = JSON.stringify(res.data);
    referralId = res.data!.referralId;
    documentId = res.data!.documentId;
  });

  it('records the referral as registration records it, with the table in force and its own reason code', async () => {
    const table = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'REFERRALS' AND "validTo" IS NULL`);
    expect(await one(`SELECT target::text AS target, ground::text AS ground, article, item, "reasonCode", "ruleSetId" FROM "CaseReferral" WHERE id = $1`, [referralId])).toEqual({
      target: 'PROSECUTION',
      ground: 'PRINCIPAL_PARTY',
      article: 18,
      item: 4,
      reasonCode: 'COURT_REFERRAL',
      ruleSetId: table.id,
    });
  });

  it('makes the file a file referred to the prosecution, neither moving it nor opening a limit', async () => {
    const snapshot = await caseSnapshot(fileId, clock.now());
    expect(snapshot?.status).toBe('RAPPORTEUR_ASSIGNED');
    expect(snapshot?.facts).toContain('REFERRED_TO_PROSECUTION');
    expect((await one<{ at: Date | null }>(`SELECT "referredToProsecutionAt" AS at FROM "CaseFile" WHERE id = $1`, [fileId])).at).not.toBeNull();
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [fileId])).toBe(0);
  });

  it('files a fixed order for the court alone, signed by the rapporteur alone, holding the ground and the reason; its copy goes to the worker', async () => {
    expect(await one(`SELECT "docType", visibility::text AS visibility, "depositedByUserId", generated FROM "Document" WHERE id = $1`, [documentId])).toEqual({
      docType: 'ORDER',
      visibility: 'DEPOSITOR_AND_COURT',
      depositedByUserId: scenario.users.rapporteur.id,
      generated: true,
    });
    const signers = await sql<{ signerUserId: string; purpose: string }>(
      `SELECT s."signerUserId", c.purpose::text AS purpose FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1`,
      [documentId],
    );
    expect(signers).toEqual([{ signerUserId: scenario.users.rapporteur.id, purpose: 'RAPPORTEUR_ORDER' }]);
    const record = await stored<Record<string, unknown>>(documentId);
    expect(record).toMatchObject({ act: 'PROSECUTION_REFERRAL', caseFileId: fileId, ground: 'PRINCIPAL_PARTY', article: 18, item: 4, reason: `${REASON} ${HOSTILE}` });
    expect(await count(`SELECT count(*) FROM "Job" WHERE type = 'case.order.print' AND payload->>'documentId' = $1`, [documentId])).toBe(1);
  });

  it('is printed once by the worker, for the court alone', async () => {
    await runJobs();
    const copies = await sql<{ visibility: string; mediaType: string }>(
      `SELECT visibility::text AS visibility, "mediaType" FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`,
      [documentId],
    );
    expect(copies).toEqual([{ visibility: 'DEPOSITOR_AND_COURT', mediaType: 'application/pdf' }]);
  });

  it('writes one event of identifiers and codes resting on arts. 18 and 19, and never the reason, in the log or the response', async () => {
    const written = (await events('case.prosecution.referred')).filter((e) => e.caseFileId === fileId);
    expect(written).toHaveLength(1);
    const table = await one<{ version: string }>(`SELECT version FROM "RuleSet" WHERE kind = 'REFERRALS' AND "validTo" IS NULL`);
    expect(written[0]?.details).toEqual({ caseFileId: fileId, referralId, documentId, ruleVersion: table.version, ground: 'PRINCIPAL_PARTY', article: 18, item: 4 });
    expect(written[0]?.legalBasis).toMatchObject({ kind: 'LAW', articles: [18, 19] });
    const all = await sql<{ details: unknown }>(`SELECT details FROM "Event" WHERE "caseFileId" = $1`, [fileId]);
    expect(JSON.stringify(all)).not.toContain(REASON);
    expect(JSON.stringify(all)).not.toContain('<script>');
    expect(responseText).not.toContain(REASON);
  });

  it('informs the prosecution of the file’s court, as information, and never another court’s', async () => {
    const told = await sql<{ userId: string; kind: string; templateKey: string }>(`SELECT "userId", kind::text AS kind, "templateKey" FROM "Notification" WHERE "caseFileId" = $1`, [fileId]);
    expect(told).toEqual([{ userId: scenario.users.prosecutor.id, kind: 'INFORMATION', templateKey: 'notifications.case.prosecution-referred' }]);
    expect(told.map((n) => n.userId)).not.toContain(otherProsecutor.id);
  });

  it('lets the prosecution of the court find the file referred to it, and no other', async () => {
    const own = await (await as(scenario.users.prosecutor)).get(`/api/v1/cases/${fileId}/available-actions`);
    expect(own.status, describeResponse(own)).toBe(200);
    const other = await (await as(otherProsecutor)).get(`/api/v1/cases/${fileId}/available-actions`);
    expect(other.status, describeResponse(other)).toBe(404);
  });

  it('refuses the same ground a second time, and accepts another, keeping the first moment of the referral', async () => {
    const first = (await one<{ at: Date }>(`SELECT "referredToProsecutionAt" AS at FROM "CaseFile" WHERE id = $1`, [fileId])).at;
    const before = await trace(fileId);
    const again = await (await rapporteur()).post(path(fileId), body());
    expect({ status: again.status, code: again.code }, describeResponse(again)).toEqual({ status: 409, code: 'REFERRAL_ALREADY_RECORDED' });
    expect(await trace(fileId)).toEqual(before);

    const other = await (await rapporteur()).post(path(fileId), body({ ground: 'COMMUNICATION', item: 1 }));
    expect(other.status, describeResponse(other)).toBe(200);
    expect(await sql(`SELECT ground::text AS ground, "reasonCode" FROM "CaseReferral" WHERE "caseFileId" = $1 ORDER BY "createdAt"`, [fileId])).toEqual([
      { ground: 'PRINCIPAL_PARTY', reasonCode: 'COURT_REFERRAL' },
      { ground: 'COMMUNICATION', reasonCode: 'COURT_REFERRAL' },
    ]);
    expect((await one<{ at: Date }>(`SELECT "referredToProsecutionAt" AS at FROM "CaseFile" WHERE id = $1`, [fileId])).at).toEqual(first);
  });

  it('is offered in appeal too, by the counsellor rapporteur', async () => {
    const counsellor = await createUser({ roles: [{ role: 'COUNSELLOR_RAPPORTEUR', courtId: scenario.courtId, panelId: scenario.panelId }], label: 'counsellor' });
    const counsellorSecret = await giveSigningSecret(counsellor.id, 'Counsellor-secret-2026');
    const appeal = await freshFile({ kind: 'APPEAL' });
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [appeal, counsellor.id]);
    const res = await (await as(counsellor)).post(path(appeal), body({ secret: counsellorSecret }));
    expect(res.status, describeResponse(res)).toBe(200);
  });
});

describe('the window of the case page', () => {
  it('offers the rapporteur the grounds of the table in force with their article and item, those recorded marked', async () => {
    const fileId = await freshFile();
    await registeredReferral(fileId, 'COMMUNICATION');
    const snapshot = await caseSnapshot(fileId, clock.now());
    const choices = await referralChoicesOf(fileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    expect(choices?.map((c) => ({ ground: c.ground, article: c.article, item: c.item, recorded: c.recorded }))).toEqual([
      { ground: 'PRINCIPAL_PARTY', article: 18, item: 4, recorded: false },
      { ground: 'COMMUNICATION', article: 20, item: 1, recorded: true },
    ]);
  });

  it('offers nothing to whoever may not refer', async () => {
    const fileId = await freshFile();
    const snapshot = await caseSnapshot(fileId, clock.now());
    for (const user of [scenario.users.otherRapporteur, scenario.users.registrationClerk, scenario.users.plaintiffLawyer]) {
      expect(await referralChoicesOf(fileId, await subjectOf(user), snapshot!, clock.now()), user.email).toBeNull();
    }
  });
});
