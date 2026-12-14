// Phase 3, lot 8, written with the acceptance specification tests/acceptance/model-case-service.md: the model case from
// the assignment to the proven service of its three parties, each act through its own route as the actor presses it
// (no state written in SQL, except the moving back of the envelopes' timestamps, as bailiff-certificate.test.ts does).
//   - condition 5: no judge is set before «تعيين» of the president, and the judge's «فتح» is refused;
//   - condition 1 and 3: the plaintiff's lawyer is served in her account with the receipt notice, and her time to
//     appear runs from the receipt; the time to appear of each defendant runs from its delivery;
//   - condition 2: شركة باء is served at its registered office by the bailiff designated at filing; السيد جيم, after a
//     failed service, by a new envelope to the address of the national card, marked as simulated;
//   - condition 4: the service board (the services of the case view) shows each party's channel, state and date, and
//     the file leaves notification once every defendant is served.
// Conditions 6 and 7 are proved by outages.test.ts, outage-pages.test.ts, act-effects.test.ts, account-lifecycle.test.ts
// and account-lifecycle-review.test.ts (see the specification).
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, type UserSubject } from '@mahkama/core';
import { proposalFor } from '@/server/assignment/proposal';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { hearingChoicesOf } from '@/server/cases/hearing';
import { reviewOf } from '@/server/cases/review';
import { clock } from '@/server/clock';
import { forgetRuleCache } from '@/server/rules/store';
import { MODEL_CASE_GUARANTOR_CARD } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { count, one, owner, sql } from '../helpers/db';
import { createPanel, createUser, theCourt, type CourtFixture, type TestUser } from '../helpers/factories';
import { fileCase, giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { jpegBytes } from '../helpers/samples';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

const JIM_NEW_ADDRESS = 'الدار البيضاء، زنقة العنوان الاحتياطي، رقم 23';
const NOTE = 'سلمت الطي إلى من وجدته بالعنوان';

let court: CourtFixture;
let panelId: string;
let lawyer: TestUser;
let registry: TestUser;
let president: TestUser;
let judge: TestUser;
let clerk: TestUser;
let bailiff: TestUser;
const secrets = new Map<string, string>();
const sessions = new Map<string, Client>();

async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
const secretOf = (user: TestUser) => secrets.get(user.id) ?? '';
const actionPath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const envelopePath = (envelopeId: string, code: string) => `/api/v1/envelopes/${envelopeId}/actions/${code}`;
const ok = (res: ApiResponse, what: string): void => {
  expect(res.status, `${what}: ${describeResponse(res)}`).toBe(200);
};
const refused = (res: ApiResponse, what: string) => {
  expect(res.status, `${what}: ${describeResponse(res)}`).toBeGreaterThanOrEqual(400);
  expect(res.status, `${what}: ${describeResponse(res)}`).toBeLessThan(500);
};
const hoursAgo = (hours: number) => new Date(clock.now().getTime() - hours * 3_600_000);

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

async function viewFor(user: TestUser) {
  const snapshot = await caseSnapshot(state.fileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(state.fileId, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}

async function actionsFor(user: TestUser): Promise<string[]> {
  const res = await (await as(user)).get(`/api/v1/cases/${state.fileId}/available-actions`);
  expect(res.status, describeResponse(res)).toBe(200);
  return (res.data as { actions: { code: string }[] }).actions.map((a) => a.code).sort();
}

const fileRow = () => one<{ status: string; rapporteurUserId: string | null; panelId: string | null }>(`SELECT status::text AS status, "rapporteurUserId", "panelId" FROM "CaseFile" WHERE id = $1`, [state.fileId]);
const factsOf = async (partyId: string) => (await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [partyId])).facts;
const appearanceOf = (partyId: string) =>
  sql<{ ruleCode: string; startsAt: Date; status: string }>(`SELECT "ruleCode", "startsAt", status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' ORDER BY "startsAt"`, [state.fileId, partyId]);

interface EnvelopeRow {
  id: string;
  partyId: string;
  channel: string;
  status: string;
  agentUserId: string | null;
}
const envelopes = () =>
  sql<EnvelopeRow>(`SELECT id, "partyId", channel::text AS channel, status::text AS status, "agentUserId" FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'SUMMONS' ORDER BY "createdAt", id`, [state.fileId]);

/** What the steps share: the test file runs its steps in order. */
const state = {
  fileId: '',
  plaintiff: '',
  baa: '',
  jim: '',
  hearingId: '',
  envelopeBaa: '',
  envelopeJim: '',
  envelopeJimAgain: '',
};

/** The bailiff accepts and starts an envelope; its timestamps are moved back as the field work happens after them. */
async function acceptAndStart(envelopeId: string): Promise<void> {
  ok(await (await as(bailiff)).post(envelopePath(envelopeId, 'envelope.accept'), {}), 'accept');
  ok(await (await as(bailiff)).post(envelopePath(envelopeId, 'envelope.start'), {}), 'start');
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_agent_guard"`);
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`UPDATE "Envelope" SET "dispatchedAt" = "dispatchedAt" - interval '2 days', "acceptedAt" = "acceptedAt" - interval '1 day', "startedAt" = "startedAt" - interval '1 day' WHERE id = $1`, [envelopeId]);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
}

async function fileCertificate(envelopeId: string, actAt: Date): Promise<void> {
  const header = Buffer.from(JSON.stringify({ actAt: actAt.toISOString(), note: NOTE, secret: secretOf(bailiff) }), 'utf8').toString('base64url');
  const res = await (await as(bailiff)).post(`/api/v1/envelopes/${envelopeId}/uploads/envelope.certificate.file`, undefined, {
    query: { name: 'certificate.jpg' },
    rawBody: Buffer.from(jpegBytes()),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
  });
  ok(res, 'file the certificate');
  expect((await one<{ status: string }>(`SELECT status::text FROM "Envelope" WHERE id = $1`, [envelopeId])).status).toBe('CERTIFICATE_FILED');
}

const assess = async (envelopeId: string, outcome: 'served' | 'failed', occurredAt: Date) =>
  (await as(judge)).post(actionPath(state.fileId, `case.certificate.assess.${outcome}`), {
    envelopeId,
    occurredAt: occurredAt.toISOString(),
    ...(outcome === 'failed' ? { ground: 'MOVED' } : {}),
    secret: secretOf(judge),
  });

async function dispatchReady(): Promise<string[]> {
  const ready = await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' AND purpose = 'SUMMONS' ORDER BY id`, [state.fileId]);
  ok(await (await as(clerk)).post(actionPath(state.fileId, 'case.envelopes.dispatch'), { envelopeIds: ready.map((e) => e.id), secret: secretOf(clerk) }), '«تنفيذ»');
  return ready.map((e) => e.id);
}

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  trackSensitive('reference', MODEL_CASE_GUARANTOR_CARD);
  trackSensitive('name', JIM_NEW_ADDRESS);
  trackSensitive('name', NOTE);
  court = await theCourt();
  await makeModelCourt(court.id);
  panelId = await createPanel(court.id);
  lawyer = await createUser({ roles: ['LAWYER'], label: 'model-lawyer' });
  registry = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'model-registry' });
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'model-president' });
  judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId }], label: 'model-judge' });
  clerk = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: court.id }], label: 'model-clerk' });
  bailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: court.id }], label: 'model-bailiff' });
  for (const user of [lawyer, president, judge, clerk, bailiff]) secrets.set(user.id, await giveSigningSecret(user.id, `Secret-${user.id.slice(0, 8)}-2026`));
  // The simulated database of the national card: the guarantor's card, an address other than the application's.
  await owner().query(`INSERT INTO "SimulatedRegistryEntry" (id, registry, key, data) VALUES (gen_random_uuid(), 'NATIONAL_ID', $1, $2::jsonb) ON CONFLICT DO NOTHING`, [
    MODEL_CASE_GUARANTOR_CARD,
    JSON.stringify({ address: JIM_NEW_ADDRESS, locality: 'casablanca' }),
  ]);
  // The hearings of the panel's schedule («جدول جلسات الهيئة»).
  state.hearingId = (await one<{ id: string }>(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES (gen_random_uuid(), $1, $2, 'القاعة 3', now() + interval '60 days') RETURNING id`, [court.id, panelId])).id;
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES (gen_random_uuid(), $1, $2, 'القاعة 3', now() + interval '120 days')`, [court.id, panelId]);
}, 180_000);

describe('the path from filing to the proven service of the three parties (Phase 3, lot 8)', () => {
  it('1. the plaintiff’s lawyer files the model case, designating a bailiff of the court and entering the guarantor’s card; the registry stamps', async () => {
    const filed = await fileCase(await as(lawyer), secretOf(lawyer), { exhibits: 1, bailiffUserId: bailiff.id });
    state.fileId = filed.caseFileId;
    const parties = await sql<{ id: string; side: string; displayName: string; idNumber: string | null }>(`SELECT id, side::text AS side, "displayName", "idNumber" FROM "CaseParty" WHERE "caseFileId" = $1`, [state.fileId]);
    expect(parties).toHaveLength(3);
    state.plaintiff = parties.find((p) => p.side === 'PLAINTIFF')!.id;
    state.baa = parties.find((p) => p.idNumber === 'RC-DEMO-2002')!.id;
    state.jim = parties.find((p) => p.idNumber === MODEL_CASE_GUARANTOR_CARD)!.id;
    expect(await one(`SELECT "designatedBailiffUserId" FROM "CaseFile" WHERE id = $1`, [state.fileId])).toEqual({ designatedBailiffUserId: bailiff.id });
    expect(await fileRow()).toEqual({ status: 'REGISTERED', rapporteurUserId: null, panelId: null });
    // S01: the registry stamps, the president and his deputy assign, the lawyer only gives notice of a change of address.
    expect(await actionsFor(registry)).toContain('case.registration.stamp');
    expect(await actionsFor(president)).toEqual(expect.arrayContaining(['case.rapporteur.confirm', 'case.rapporteur.assign-other']));
    ok(await (await as(registry)).post(actionPath(state.fileId, 'case.registration.stamp'), {}), 'تأشير');
    expect(await actionsFor(registry)).not.toContain('case.registration.stamp');
  });

  it('2. condition 5: no judge is set before «تعيين», and the judge’s «فتح» is refused', async () => {
    expect(await fileRow()).toEqual({ status: 'REGISTERED', rapporteurUserId: null, panelId: null });
    refused(await (await as(judge)).post(`/api/v1/cases/${state.fileId}/open`, {}), 'the judge opens a file not assigned to him');
    expect(await actionsFor(judge).catch(() => 'unknown')).not.toEqual(expect.arrayContaining(['case.hearing.set']));
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.file.opened'`, [state.fileId])).toBe(0);
    // Not even the rapporteur-to-be sets the hearing or summons.
    refused(await (await as(judge)).post(actionPath(state.fileId, 'case.hearing.set'), { hearingId: state.hearingId }), 'hearing before assignment');
    expect((await fileRow()).rapporteurUserId).toBeNull();
  });

  it('3. the president clicks «تعيين»: the proposed judge and his panel are set, the file is «معين»', async () => {
    const proposed = (await proposalFor(state.fileId, clock.now()))?.proposal.userId;
    expect(proposed).toBe(judge.id);
    ok(await (await as(president)).post(actionPath(state.fileId, 'case.rapporteur.confirm'), { proposedUserId: judge.id, secret: secretOf(president) }), '«تعيين»');
    expect(await fileRow()).toEqual({ status: 'RAPPORTEUR_ASSIGNED', rapporteurUserId: judge.id, panelId });
    // S03: the rapporteur holds the preliminary acts; the president only «تغيير القاضي المقرر».
    expect(await actionsFor(judge)).toEqual(expect.arrayContaining(['case.hearing.set']));
    expect(await actionsFor(president)).toContain('case.rapporteur.change');
    expect(await actionsFor(president)).not.toContain('case.rapporteur.confirm');
  });

  it('4. the rapporteur opens the file, reads the preliminary review (hers alone), sets the hearing proposed, orders the summons', async () => {
    const opened = await (await as(judge)).post(`/api/v1/cases/${state.fileId}/open`, {});
    ok(opened, '«فتح»');
    const snapshot = (await caseSnapshot(state.fileId, clock.now()))!;
    const review = await reviewOf(state.fileId, await subjectOf(judge), snapshot, clock.now());
    expect(review.checks).not.toBeNull();
    expect((await reviewOf(state.fileId, await subjectOf(registry), snapshot, clock.now())).checks).toBeNull();

    const choices = await hearingChoicesOf(state.fileId, await subjectOf(judge), snapshot, clock.now());
    expect(choices?.hearings.length).toBeGreaterThanOrEqual(1);
    const proposedHearing = choices!.hearings.find((h) => h.proposed) ?? choices!.hearings[0]!;
    state.hearingId = proposedHearing.id;
    ok(await (await as(judge)).post(actionPath(state.fileId, 'case.hearing.set'), { hearingId: state.hearingId }), '«تعيين الجلسة»');
    expect((await one<{ nextHearingId: string }>(`SELECT "nextHearingId" FROM "CaseFile" WHERE id = $1`, [state.fileId])).nextHearingId).toBe(state.hearingId);
    // S04: the summons is now offered, to the rapporteur alone.
    expect(await actionsFor(judge)).toContain('case.summons.order');

    ok(await (await as(judge)).post(actionPath(state.fileId, 'case.summons.order'), { secret: secretOf(judge) }), '«استدعاء الأطراف وتبليغ المقال الافتتاحي»');
    expect((await fileRow()).status).toBe('IN_NOTIFICATION');
    const ready = await envelopes();
    expect(ready.map((e) => e.status)).toEqual(['READY', 'READY', 'READY']);
    expect(ready.find((e) => e.partyId === state.plaintiff)?.channel).toBe('ELECTRONIC');
    expect(ready.find((e) => e.partyId === state.baa)?.channel).toBe('BAILIFF');
    expect(ready.find((e) => e.partyId === state.jim)?.channel).toBe('BAILIFF');
    // S05: ready envelopes are the court’s: counsel sees none, the notification office has «تنفيذ».
    expect((await viewFor(lawyer)).services).toEqual([]);
    expect(await actionsFor(clerk)).toContain('case.envelopes.dispatch');
    expect(await actionsFor(lawyer)).not.toContain('case.summons.order');
  });

  it('5. «تنفيذ»: the plaintiff’s lawyer is served in her account with the receipt notice; her time to appear runs from the receipt (conditions 1 and 3)', async () => {
    expect(await appearanceOf(state.plaintiff)).toEqual([]);
    await dispatchReady();
    await runJobs();
    const rows = await envelopes();
    const mine = rows.find((e) => e.partyId === state.plaintiff)!;
    expect(mine.channel).toBe('ELECTRONIC');
    expect(['DISPATCHED', 'SERVED']).toContain(mine.status);
    const receipt = await one<{ issuedAt: Date }>(`SELECT "issuedAt" FROM "ReceiptNotice" WHERE "envelopeId" = $1`, [mine.id]);
    const limits = await appearanceOf(state.plaintiff);
    expect(limits).toHaveLength(1);
    expect(moroccoDay(limits[0]!.startsAt)).toBe(moroccoDay(receipt.issuedAt));
    // The bailiff's envelopes went to the bailiff designated at filing; nobody else sees them.
    for (const e of rows.filter((r) => r.channel === 'BAILIFF')) {
      expect(e.status).toBe('DISPATCHED');
      expect(e.agentUserId).toBe(bailiff.id);
      state[e.partyId === state.baa ? 'envelopeBaa' : 'envelopeJim'] = e.id;
    }
    // No time to appear for the defendants before their delivery (condition 3).
    expect(await appearanceOf(state.baa)).toEqual([]);
    expect(await appearanceOf(state.jim)).toEqual([]);
    // The board of the lawyer: her own row is in her account with the receipt notice as proof.
    const board = (await viewFor(lawyer)).services;
    expect(board.find((s) => s.proof === 'RECEIPT_NOTICE')).toBeTruthy();
    // The file stays in notification.
    expect((await fileRow()).status).toBe('IN_NOTIFICATION');
  });

  it('6. the bailiff accepts and starts both envelopes, files «سلم» for شركة باء and «تعذر التبليغ» for السيد جيم; the rapporteur draws each effect', async () => {
    // The field work happens days after the filing: the file's own dates are moved back, as the other certificate tests do.
    await sql(`UPDATE "CaseFile" SET "registeredAt" = now() - interval '10 days', "createdAt" = now() - interval '10 days' WHERE id = $1`, [state.fileId]);
    await acceptAndStart(state.envelopeBaa);
    await acceptAndStart(state.envelopeJim);
    const baaAt = hoursAgo(3);
    const jimAt = hoursAgo(2);
    await fileCertificate(state.envelopeBaa, baaAt);
    await fileCertificate(state.envelopeJim, jimAt);
    // Nothing has an effect before the rapporteur draws it.
    expect(await appearanceOf(state.baa)).toEqual([]);
    expect(await actionsFor(judge)).toEqual(expect.arrayContaining(['case.certificate.assess.served', 'case.certificate.assess.failed']));

    ok(await assess(state.envelopeBaa, 'served', baaAt), '«سلم» of شركة باء');
    const baaLimits = await appearanceOf(state.baa);
    expect(baaLimits).toHaveLength(1);
    expect(moroccoDay(baaLimits[0]!.startsAt)).toBe(moroccoDay(baaAt));
    expect((await one<{ status: string }>(`SELECT status::text FROM "Envelope" WHERE id = $1`, [state.envelopeBaa])).status).toBe('SERVED');

    ok(await assess(state.envelopeJim, 'failed', jimAt), '«تعذر التبليغ» of السيد جيم');
    expect((await one<{ status: string }>(`SELECT status::text FROM "Envelope" WHERE id = $1`, [state.envelopeJim])).status).toBe('FAILED_MOVED');
    expect(await appearanceOf(state.jim)).toEqual([]);
    expect((await fileRow()).status).toBe('IN_NOTIFICATION');

    // S06: «الاستعلام عن العنوان» is offered to the rapporteur, for the party whose service failed.
    expect(await actionsFor(judge)).toContain('case.address.lookup');
    const board = (await viewFor(judge)).services;
    expect(board.map((s) => s.status).sort()).toEqual(['FAILED_MOVED', 'SERVED', 'SERVED']);
  });

  it('7. «الاستعلام عن العنوان»: the national card’s address, marked simulated; «إعادة الاستدعاء»; «تنفيذ»; the bailiff delivers; «ثبوت التسليم»', async () => {
    const before = await count(`SELECT count(*) FROM "PartyAddress" WHERE "partyId" = $1 AND source = 'NATIONAL_ID_DATABASE'`, [state.jim]);
    expect(before).toBe(0);
    const lookup = await (await as(judge)).post(actionPath(state.fileId, 'case.address.lookup'), { partyId: state.jim });
    ok(lookup, 'look-up');
    expect(lookup.data).toMatchObject({ found: true, result: 'FOUND' });
    expect(await one(`SELECT value, source::text AS source FROM "PartyAddress" WHERE "partyId" = $1 AND source = 'NATIONAL_ID_DATABASE'`, [state.jim])).toEqual({ value: JIM_NEW_ADDRESS, source: 'NATIONAL_ID_DATABASE' });
    expect(await factsOf(state.jim)).toContain('ADDRESS_LOOKED_UP');
    // The guarantor is the party of the failed service only: the others are not looked up.
    refused(await (await as(judge)).post(actionPath(state.fileId, 'case.address.lookup'), { partyId: state.baa }), 'look-up of a party served');

    ok(await (await as(judge)).post(actionPath(state.fileId, 'case.summons.reissue'), { partyIds: [state.jim], secret: secretOf(judge) }), '«إعادة الاستدعاء»');
    const ready = (await envelopes()).filter((e) => e.status === 'READY');
    expect(ready).toHaveLength(1);
    expect(ready[0]!.partyId).toBe(state.jim);
    expect(ready[0]!.channel).toBe('BAILIFF');
    state.envelopeJimAgain = ready[0]!.id;
    expect(await actionsFor(clerk)).toContain('case.envelopes.dispatch');

    await dispatchReady();
    expect((await envelopes()).find((e) => e.id === state.envelopeJimAgain)).toMatchObject({ status: 'DISPATCHED', agentUserId: bailiff.id });
    await acceptAndStart(state.envelopeJimAgain);
    const deliveredAt = hoursAgo(1);
    await fileCertificate(state.envelopeJimAgain, deliveredAt);
    ok(await assess(state.envelopeJimAgain, 'served', deliveredAt), '«ثبوت التسليم»');

    const jimLimits = await appearanceOf(state.jim);
    expect(jimLimits).toHaveLength(1);
    expect(moroccoDay(jimLimits[0]!.startsAt)).toBe(moroccoDay(deliveredAt));
    expect(moroccoDay(jimLimits[0]!.startsAt)).not.toBe(addDays(moroccoDay(deliveredAt), 1));
  });

  it('8. the service board shows each party’s channel, state and date (condition 4) and the file leaves notification', async () => {
    expect((await fileRow()).status).toBe('IN_PREPARATION');
    for (const user of [judge, lawyer]) {
      const board = (await viewFor(user)).services.filter((s) => s.purpose === 'SUMMONS');
      const view = (await viewFor(user)).parties;
      const rowOf = (partyId: string, status: string) => board.find((s) => s.party === view.find((p) => p.id === partyId)?.displayName && s.status === status);
      expect(rowOf(state.plaintiff, 'DISPATCHED') ?? rowOf(state.plaintiff, 'SERVED'), 'plaintiff').toMatchObject({ channel: 'ELECTRONIC', proof: 'RECEIPT_NOTICE' });
      expect(rowOf(state.baa, 'SERVED'), 'شركة باء').toMatchObject({ channel: 'BAILIFF', proof: 'CERTIFICATE' });
      expect(rowOf(state.baa, 'SERVED')?.servedAt).not.toBeNull();
      expect(rowOf(state.jim, 'FAILED_MOVED'), 'السيد جيم, first envelope').toMatchObject({ channel: 'BAILIFF', proof: 'CERTIFICATE' });
      expect(rowOf(state.jim, 'SERVED'), 'السيد جيم, second envelope').toMatchObject({ channel: 'BAILIFF', proof: 'CERTIFICATE' });
      expect(rowOf(state.jim, 'SERVED')?.servedAt).not.toBeNull();
    }
    // A time to appear for each party, and the guarantor's address from the card is marked as from that database.
    for (const partyId of [state.plaintiff, state.baa, state.jim]) expect((await appearanceOf(partyId)).length, partyId).toBe(1);
    const jim = (await viewFor(judge)).parties.find((p) => p.id === state.jim)!;
    expect(jim.addresses.some((a) => a.source === 'NATIONAL_ID_DATABASE' && a.value === JIM_NEW_ADDRESS)).toBe(true);
    // S07: the file is in preparation; nothing of «تنفيذ» or of the look-up is left to anyone.
    const judgeActions = await actionsFor(judge);
    expect(judgeActions).not.toContain('case.address.lookup');
    expect(await actionsFor(clerk)).not.toContain('case.envelopes.dispatch');
    // The events carry neither the card number nor the address.
    const log = JSON.stringify(await sql(`SELECT details FROM "Event" WHERE "caseFileId" = $1`, [state.fileId]));
    expect(log).not.toContain(MODEL_CASE_GUARANTOR_CARD);
    expect(log).not.toContain(JIM_NEW_ADDRESS);
  });
});
