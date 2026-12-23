// Phase 4, lot 4ج, written before the code: «تبليغ المذكرة», «منح أجل للتعقيب», the month counter and «اعتبار القضية
// جاهزة» (docs/phases/phase-4.md, «الشطر 4ج»; decision 103; questions س74 and س105; arts. 6, 103, 104, 106 and 630).
//   - «تبليغ المذكرة»: the rapporteur's alone, signed, on a brief not served, to the parties he ticks other than the one
//     that filed it. The brief and its exhibits open to the whole file; a party served in an account is served at once
//     (a legal notification and a receipt notice), any other gets an envelope «جاهز» that «تنفيذ» dispatches. Once.
//   - «منح أجل للتعقيب»: the rapporteur's, signed, to parties of the file, by days he fixes (art. 6); a brief of that
//     party meets it.
//   - The month counter (art. 104, para. 3; س105): opened by the first brief of the defendant's side, once; told to the
//     rapporteur and the president once at its lapse; it never closes the file.
//   - «اعتبار القضية جاهزة» (art. 106): only once the replies' limits have run out (or the case was investigated),
//     with a hearing of the panel, and a reason when a brief was not served; then a brief filed is marked filed after
//     the case was declared ready, and never served.
//   - F4-07: the hash of the text of a power and of a pasted brief, in their events, checked by events:verify.
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { lapsedMonthCounters, runMonthCounterLapses } from '@/server/briefs/month-counter';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import type { RoleCode, UserSubject } from '@mahkama/core';
import { verifyRecordedTexts } from '@/server/briefs/text-hash';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import type { TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const casePath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const SECRET = 'Signing-secret-2026';
const DAY = 86_400_000;

let scenario: CaseScenario;
/** a guarantor without counsel nor account: served by an envelope «تنفيذ» dispatches */
let guarantorPartyId: string;
let hearingId: string;

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

async function fileBrief(user: TestUser, partyId: string, paragraphs: readonly string[], withExhibit = true): Promise<ApiResponse<{ briefId: string }>> {
  const client = await as(user);
  const draft = await client.post<{ draftId: string }>(`/api/v1/cases/${scenario.caseFileId}/brief-drafts`, { partyId, kind: 'REPLY' });
  if (!draft.data) throw new Error(describeResponse(draft));
  const { draftId } = draft.data;
  await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: paragraphs.join('\n') });
  if (withExhibit) {
    await client.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, {
      query: { name: 'receipt.pdf', title: 'وصل', nature: 'PHOTOCOPY' },
      rawBody: Buffer.from(pdfBytes()),
      headers: { 'content-type': 'application/octet-stream' },
    });
  }
  return client.post(casePath(scenario.caseFileId, 'case.brief.file'), { draftId, secret: SECRET });
}

async function briefOf(user: TestUser, partyId: string, paragraphs: readonly string[]): Promise<string> {
  const res = await fileBrief(user, partyId, paragraphs);
  if (!res.data) throw new Error(describeResponse(res));
  return res.data.briefId;
}

function serve(user: TestUser, body: Record<string, unknown>) {
  return as(user).then((c) => c.post<{ documentId: string; envelopes: { partyId: string; channel: string; served: boolean }[] }>(casePath(scenario.caseFileId, 'case.brief.serve'), { secret: SECRET, ...body }));
}

const exhibitOf = (briefId: string) => one<{ id: string; visibility: string }>(`SELECT id, visibility::text AS visibility FROM "Document" WHERE "briefId" = $1`, [briefId]);
const servedAt = (briefId: string) => one<{ servedAt: Date | null }>(`SELECT "servedAt" FROM "Brief" WHERE id = $1`, [briefId]);
const events = (action: string) => count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = $2`, [scenario.caseFileId, action]);
const notifications = (userId: string, templateKey: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [userId, scenario.caseFileId, templateKey]);
const statusOf = async () => (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [scenario.caseFileId])).status;

async function viewOf(user: TestUser) {
  const row = await one<{ role: RoleCode; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  const subject: UserSubject = { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
  const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(scenario.caseFileId, subject, snapshot);
  if (!view) throw new Error('no view');
  return view;
}

beforeAll(async () => {
  // The month counter and the reply limits are computed with the time-limit table in force.
  loadRuleTables();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  guarantorPartyId = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'السيد جيم المفترض', 3)`,
    [guarantorPartyId, scenario.caseFileId],
  );
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", "isDemo") VALUES ($1, $2, $3, 'القاعة 2', $4, true)`, [
    hearingId,
    scenario.courtId,
    scenario.panelId,
    new Date(clock.now().getTime() + 20 * DAY),
  ]);
  for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, scenario.users.rapporteur, scenario.users.otherRapporteur, scenario.users.registrationClerk]) {
    await giveSigningSecret(user.id, SECRET);
  }
});

// ---------------------------------------------------------------------------
// «تبليغ المذكرة»

describe('lot 4ج: «تبليغ المذكرة» is the rapporteur’s alone, on a brief not served', () => {
  let briefId: string;

  beforeAll(async () => {
    briefId = await briefOf(scenario.users.defenseLawyer, scenario.defendantPartyId, ['أولا: في الشكل.', 'ثانيا: في الموضوع.']);
  });

  it('leaves no trace of the brief not served with the opponent: not the month counter it opened, nor its events (review R4C-1)', async () => {
    const opponent = await viewOf(scenario.users.plaintiffLawyer);
    expect(opponent.deadlines.map((d) => d.ruleCode)).not.toContain('RETURN_TO_HEARING');
    const text = JSON.stringify(opponent.timeline);
    expect(text).not.toContain('auto.preparation.month');
    expect(text).not.toContain('RETURN_TO_HEARING');
    // The court follows it.
    expect((await viewOf(scenario.users.rapporteur)).deadlines.map((d) => d.ruleCode)).toContain('RETURN_TO_HEARING');
  });

  it('is refused to counsel, the registry and another judge, without effect', async () => {
    for (const user of [scenario.users.defenseLawyer, scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.otherRapporteur]) {
      const res = await serve(user, { briefId, partyIds: [scenario.plaintiffPartyId] });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect((await servedAt(briefId)).servedAt).toBeNull();
    expect(await events('case.brief.served')).toBe(0);
  });

  it('refuses a wrong secret, no party, the party that filed it, a party or a brief of another file', async () => {
    const wrong = await serve(scenario.users.rapporteur, { briefId, partyIds: [scenario.plaintiffPartyId], secret: 'not-the-secret' });
    expect(wrong.status, describeResponse(wrong)).toBe(422);
    const none = await serve(scenario.users.rapporteur, { briefId, partyIds: [] });
    expect(none.status, describeResponse(none)).toBe(422);
    const own = await serve(scenario.users.rapporteur, { briefId, partyIds: [scenario.defendantPartyId] });
    expect(own.status, describeResponse(own)).toBe(422);
    const stranger = await serve(scenario.users.rapporteur, { briefId, partyIds: [randomUUID()] });
    expect(stranger.status, describeResponse(stranger)).toBe(422);
    const unknown = await serve(scenario.users.rapporteur, { briefId: randomUUID(), partyIds: [scenario.plaintiffPartyId] });
    expect(unknown.status, describeResponse(unknown)).toBe(404);
    expect((await servedAt(briefId)).servedAt).toBeNull();
    expect((await exhibitOf(briefId)).visibility).toBe('PARTY_AND_COURT');
  });

  it('serves the parties ticked: the brief opens to the file, an account is served at once, another gets an envelope', async () => {
    const res = await serve(scenario.users.rapporteur, { briefId, partyIds: [scenario.plaintiffPartyId, guarantorPartyId] });
    expect(res.status, describeResponse(res)).toBe(200);
    if (!res.data) throw new Error('refused');
    expect((await servedAt(briefId)).servedAt).not.toBeNull();
    // The brief and its exhibits open to the whole file (art. 102).
    expect((await exhibitOf(briefId)).visibility).toBe('CASE');
    const opponent = await as(scenario.users.plaintiffLawyer);
    expect((await opponent.get(`/api/v1/cases/${scenario.caseFileId}/briefs/${briefId}`)).status).toBe(200);
    expect((await opponent.get(`/api/v1/cases/${scenario.caseFileId}/documents/${(await exhibitOf(briefId)).id}/file`)).status).toBe(200);
    // Counsel of the plaintiff: deposited in his account at once, a legal notification and a receipt notice (art. 629).
    const plaintiff = await one<{ status: string; channel: string; purpose: string }>(
      `SELECT status::text AS status, channel::text AS channel, purpose FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'BRIEF'`,
      [scenario.caseFileId, scenario.plaintiffPartyId],
    );
    expect(plaintiff).toEqual({ status: 'SERVED', channel: 'ELECTRONIC', purpose: 'BRIEF' });
    expect(await notifications(scenario.users.plaintiffLawyer.id, 'notifications.case.deposited.brief')).toBe(1);
    expect(await count(`SELECT count(*) FROM "ReceiptNotice" r JOIN "Envelope" e ON e.id = r."envelopeId" WHERE e."partyId" = $1 AND e.purpose = 'BRIEF'`, [scenario.plaintiffPartyId])).toBe(1);
    // The guarantor without an account: an envelope «جاهز» for «تنفيذ», never served by the act.
    const guarantor = await one<{ status: string; channel: string }>(
      `SELECT status::text AS status, channel::text AS channel FROM "Envelope" WHERE "caseFileId" = $1 AND "partyId" = $2 AND purpose = 'BRIEF'`,
      [scenario.caseFileId, guarantorPartyId],
    );
    expect(guarantor.status).toBe('READY');
    expect(guarantor.channel).not.toBe('ELECTRONIC');
    // A served brief never marks its party served with the summons.
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'SUMMONS'`, [scenario.caseFileId])).toBe(0);
    // Its order is signed by the rapporteur and carries the brief's hashes.
    expect(await count(`SELECT count(*) FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1 AND s."signerUserId" = $2`, [res.data.documentId, scenario.users.rapporteur.id])).toBe(1);
    expect(await events('case.brief.served')).toBe(1);
  });

  it('is refused a second time, without a second envelope', async () => {
    // No brief waits any more: the core refuses the act itself (403); with another waiting, the brief served is 409.
    const again = await serve(scenario.users.rapporteur, { briefId, partyIds: [scenario.plaintiffPartyId] });
    expect([403, 409], describeResponse(again)).toContain(again.status);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'BRIEF'`, [scenario.caseFileId])).toBe(2);
    expect(await events('case.brief.served')).toBe(1);
  });

  it('keeps the service once in the database (trigger Brief_guard)', async () => {
    await expect(sql(`UPDATE "Brief" SET "servedAt" = now() + interval '1 day' WHERE id = $1`, [briefId])).rejects.toThrow(/Brief_guard/);
  });
});

// ---------------------------------------------------------------------------
// «منح أجل للتعقيب»

function grantReply(user: TestUser, body: Record<string, unknown>) {
  return as(user).then((c) => c.post(casePath(scenario.caseFileId, 'case.order.reply-deadline'), { secret: SECRET, ...body }));
}

describe('lot 4ج: «منح أجل للتعقيب» (art. 6)', () => {
  it('is the rapporteur’s alone', async () => {
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.otherRapporteur]) {
      const res = await grantReply(user, { partyIds: [scenario.plaintiffPartyId], days: 10 });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY'`, [scenario.caseFileId])).toBe(0);
  });

  it('refuses days out of 1 to 90 and a party of another file', async () => {
    for (const days of [0, 91, 2.5]) {
      const res = await grantReply(scenario.users.rapporteur, { partyIds: [scenario.plaintiffPartyId], days });
      expect(res.status, describeResponse(res)).toBe(422);
    }
    const stranger = await grantReply(scenario.users.rapporteur, { partyIds: [randomUUID()], days: 10 });
    expect(stranger.status, describeResponse(stranger)).toBe(422);
  });

  it('opens the limit of each party named, by the days fixed, and a brief of that party meets it', async () => {
    const res = await grantReply(scenario.users.rapporteur, { partyIds: [scenario.plaintiffPartyId], days: 10 });
    expect(res.status, describeResponse(res)).toBe(200);
    const limit = await one<{ status: string; partyId: string }>(`SELECT status::text AS status, "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY'`, [scenario.caseFileId]);
    expect(limit).toEqual({ status: 'RUNNING', partyId: scenario.plaintiffPartyId });
    await briefOf(scenario.users.plaintiffLawyer, scenario.plaintiffPartyId, ['تعقيب على المذكرة الجوابية.']);
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY'`, [scenario.caseFileId])).status).toBe('MET');
    // The other side never reads that limit, whose state «استوفي» tells of a brief (review R4C-1); its own side does.
    expect((await viewOf(scenario.users.defenseLawyer)).deadlines.map((d) => d.ruleCode)).not.toContain('REPLY');
    expect((await viewOf(scenario.users.plaintiffLawyer)).deadlines.map((d) => d.ruleCode)).toContain('REPLY');
  });
});

// ---------------------------------------------------------------------------
// The month counter (art. 104, para. 3; س105)

describe('lot 4ج: the month counter', () => {
  it('opened once, by the first brief of the defendant’s side, never by the plaintiff’s', async () => {
    // The defendant filed first above; the plaintiff after: one counter, for the file.
    const rows = await sql<{ partyId: string | null; status: string }>(`SELECT "partyId", status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'RETURN_TO_HEARING'`, [scenario.caseFileId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.partyId).toBeNull();
    await briefOf(scenario.users.defenseLawyer, scenario.defendantPartyId, ['مذكرة ثانية للمدعى عليها.']);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'RETURN_TO_HEARING'`, [scenario.caseFileId])).toBe(1);
  });

  it('tells the rapporteur and the president once at its lapse, and never closes the file', async () => {
    const before = await statusOf();
    const later = new Date(clock.now().getTime() + 40 * DAY);
    await runMonthCounterLapses(later);
    await runMonthCounterLapses(later);
    expect(await notifications(scenario.users.rapporteur.id, 'notifications.case.month-lapsed')).toBe(1);
    const president = await one<{ userId: string }>(`SELECT "userId" FROM "RoleAssignment" WHERE role = 'COURT_PRESIDENT' AND "courtId" = $1 AND "revokedAt" IS NULL LIMIT 1`, [scenario.courtId]).catch(() => null);
    if (president) expect(await notifications(president.userId, 'notifications.case.month-lapsed')).toBe(1);
    expect(await statusOf()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// «اعتبار القضية جاهزة» (art. 106)

function declareReady(user: TestUser, body: Record<string, unknown>) {
  return as(user).then(async (c) => c.post<{ documentId: string }>(casePath(scenario.caseFileId, 'case.declare-ready'), { secret: SECRET, hearingId, ...(body.unservedReason === undefined ? {} : { unservedBriefIds: await unservedIds() }), ...body }));
}
/** The briefs not served, as the window shows them to the rapporteur. */
const unservedIds = async () => (await sql<{ id: string }>(`SELECT id FROM "Brief" WHERE "caseFileId" = $1 AND "servedAt" IS NULL AND NOT "filedAfterReady"`, [scenario.caseFileId])).map((b) => b.id);

describe('lot 4ج: «اعتبار القضية جاهزة» only under art. 106', () => {
  let unserved: string;

  it('is refused while a reply limit runs', async () => {
    await grantReply(scenario.users.rapporteur, { partyIds: [scenario.defendantPartyId], days: 15 });
    const res = await declareReady(scenario.users.rapporteur, { unservedReason: 'سبب' });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect(await statusOf()).toBe('IN_PREPARATION');
  });

  it('is refused with a brief not served and no reason, a hearing of another panel or past, and to anyone but the rapporteur', async () => {
    // Every reply limit run out.
    await sql(`UPDATE "TimeLimit" SET "endsAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "ruleCode" = 'REPLY' AND status = 'RUNNING'`, [scenario.caseFileId]);
    unserved = (await one<{ id: string }>(`SELECT id FROM "Brief" WHERE "caseFileId" = $1 AND "servedAt" IS NULL ORDER BY "filedAt" ASC LIMIT 1`, [scenario.caseFileId])).id;
    const noReason = await declareReady(scenario.users.rapporteur, {});
    expect(noReason.status, describeResponse(noReason)).toBe(422);
    // PH4-R-4: the reason is given for the briefs the rapporteur was shown, and for no other.
    for (const unservedBriefIds of [[], [unserved].slice(0, 0), [randomUUID()], [...(await unservedIds()), randomUUID()]]) {
      const changed = await declareReady(scenario.users.rapporteur, { unservedReason: 'مذكرة مكررة', unservedBriefIds });
      expect([changed.status, changed.error?.code], describeResponse(changed)).toEqual([409, 'BRIEFS_CHANGED']);
    }
    const wrongHearing = await declareReady(scenario.users.rapporteur, { hearingId: randomUUID(), unservedReason: 'مذكرة مكررة' });
    expect(wrongHearing.status, describeResponse(wrongHearing)).toBe(422);
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.otherRapporteur]) {
      const res = await declareReady(user, { unservedReason: 'مذكرة مكررة' });
      expect([403, 404], describeResponse(res)).toContain(res.status);
    }
    expect(await statusOf()).toBe('IN_PREPARATION');
  });

  it('makes the file ready, with the reason kept, meets the month counter and serves its notice to the parties', async () => {
    const res = await declareReady(scenario.users.rapporteur, { unservedReason: 'مذكرة مكررة لا جديد فيها' });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await statusOf()).toBe('READY');
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'RETURN_TO_HEARING'`, [scenario.caseFileId])).status).toBe('MET');
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND purpose = 'READY_NOTICE'`, [scenario.caseFileId])).toBe(3);
    expect((await servedAt(unserved)).servedAt).toBeNull();
    const reason = await one<{ details: string }>(`SELECT details::text AS details FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.declared-ready'`, [scenario.caseFileId]);
    // Every brief not served stays so, counted in the event; the reason is in the order, never in the event.
    const unservedNow = await count(`SELECT count(*) FROM "Brief" WHERE "caseFileId" = $1 AND "servedAt" IS NULL AND NOT "filedAfterReady"`, [scenario.caseFileId]);
    expect(unservedNow).toBeGreaterThan(0);
    expect((JSON.parse(reason.details) as { unservedBriefs: number }).unservedBriefs).toBe(unservedNow);
    expect(reason.details).not.toContain('مذكرة مكررة');
  });

  it('drops a ready file from the president’s lapsed counters, a counter lapsed before staying elapsed (review R4C-4)', async () => {
    await sql(`UPDATE "TimeLimit" SET status = 'RUNNING', "endsAt" = now() - interval '2 days' WHERE "caseFileId" = $1 AND "ruleCode" = 'RETURN_TO_HEARING'`, [scenario.caseFileId]);
    expect((await lapsedMonthCounters(scenario.courtId, clock.now())).map((l) => l.caseFileId)).not.toContain(scenario.caseFileId);
    expect(await runMonthCounterLapses(clock.now())).toBe(0);
  });

  it('marks a brief filed after it, never serves it, and keeps it from the opponent', async () => {
    const late = await briefOf(scenario.users.defenseLawyer, scenario.defendantPartyId, ['مذكرة بعد الجاهزية.']);
    expect((await one<{ filedAfterReady: boolean }>(`SELECT "filedAfterReady" FROM "Brief" WHERE id = $1`, [late])).filedAfterReady).toBe(true);
    const res = await serve(scenario.users.rapporteur, { briefId: late, partyIds: [scenario.plaintiffPartyId] });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect((await exhibitOf(late)).visibility).toBe('PARTY_AND_COURT');
    expect((await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/cases/${scenario.caseFileId}/briefs/${late}`)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// F4-07: the hash of the text in its event

describe('lot 4ج: the text of a brief and of a power is bound to its event (F4-07)', () => {
  it('writes the hash of the numbered paragraphs in the event of the brief', async () => {
    const paragraphs = ['فقرة أولى للبصمة.', 'فقرة ثانية للبصمة.'];
    const briefId = await briefOf(scenario.users.defenseLawyer, scenario.defendantPartyId, paragraphs);
    const event = await one<{ details: { textSha256?: string } }>(`SELECT details FROM "Event" WHERE action = 'case.brief.filed' AND details->>'briefId' = $1`, [briefId]);
    expect(event.details.textSha256).toBe(createHash('sha256').update(canonicalJson(paragraphs)).digest('hex'));
  });

  it('finds a text changed in the database', async () => {
    expect((await verifyRecordedTexts()).mismatches).toEqual([]);
    const briefId = (await one<{ id: string }>(`SELECT id FROM "Brief" WHERE paragraphs IS NOT NULL ORDER BY "filedAt" DESC LIMIT 1`)).id;
    await sql(`ALTER TABLE "Brief" DISABLE TRIGGER "Brief_guard"`);
    try {
      await sql(`UPDATE "Brief" SET paragraphs = '["نص معدل"]'::jsonb WHERE id = $1`, [briefId]);
    } finally {
      await sql(`ALTER TABLE "Brief" ENABLE TRIGGER "Brief_guard"`);
    }
    expect((await verifyRecordedTexts()).mismatches).toContain(briefId);
  });
});

