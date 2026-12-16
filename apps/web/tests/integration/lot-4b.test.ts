// Phase 4, lot 4ب, written before the code: the appearance of counsel and the filing of briefs
// (docs/phases/phase-4.md, «الشطر 4ب»; decision 100; questions س74 and س63; arts. 102, 103, 628 and 631).
//   - «الإدلاء بالنيابة»: a lawyer who does not know the file names it by its court and number, its party by the
//     summons code or by the identity number of the case card, and files the text of his power signed. One answer for
//     a file that does not exist, a party that does not match or a status that does not admit it; the secret and the
//     limit of attempts are checked before the file is looked up. Then the file opens to him, and the rapporteur, the
//     registry, the other counsel and the party are told.
//   - «إنهاء النيابة»: the rapporteur's, signed, with a reason.
//   - «إيداع مذكرة»: a draft of counsel for his party, its text pasted, in Word or PDF, its exhibits each with its type
//     and nature (art. 631), filed signed. Until served (lot 4ج) the brief and its exhibits are read by the court and by
//     whoever stands for the party that filed them, never by the opponent (س74): not on the page, not by a direct
//     request, not in the timeline, not by a notification.
//   - «إيداع ورقي»: the registration clerk files the scan of a paper brief, its original's place stated (س63).
import { randomBytes, randomUUID } from 'node:crypto';
import { formatSummonsCode, SUMMONS_CODE_BYTES, type RoleCode, type UserSubject } from '@mahkama/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { summonsCodeHash } from '@/server/cases/summons';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const APPEAR = '/api/v1/appearances';
const casePath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const BRIEF_TEXT = ['أولا: في الشكل، إن الدعوى قدمت خارج الأجل.', 'ثانيا: في الموضوع، إن الدين المطالب به انقضى بالوفاء.'];
const SECRET = 'Signing-secret-2026';

let scenario: CaseScenario;
let file: { number: number; code: number; year: number };
let litigant: TestUser;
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

async function lawyer(label: string): Promise<TestUser> {
  const user = await createUser({ roles: ['LAWYER'], label });
  secrets.set(user.id, await giveSigningSecret(user.id, SECRET));
  return user;
}

function appear(client: Client, body: Record<string, unknown>): Promise<ApiResponse<{ caseFileId: string; representationId: string; filedAt: string }>> {
  return client.post(APPEAR, { courtId: scenario.courtId, ...file, powerText: 'ينوب الأستاذ عن الطرف بمقتضى نيابة مكتوبة مؤرخة في 10 دجنبر 2026.', secret: SECRET, ...body });
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: RoleCode; courtId: string | null; panelId: string | null; organizationId: string | null }>(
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

async function viewOf(user: TestUser) {
  const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(scenario.caseFileId, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}

const representations = (lawyerId: string) => count(`SELECT count(*) FROM "Representation" WHERE "lawyerUserId" = $1 AND "endedAt" IS NULL`, [lawyerId]);
const notifications = (userId: string, templateKey: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [userId, scenario.caseFileId, templateKey]);

beforeAll(async () => {
  // The defendant's first brief opens the month counter (lot 4ج), computed with the time-limit table in force.
  loadRuleTables();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const row = await one<{ number: number; code: number; year: number }>(`SELECT number, code, year FROM "CaseFile" WHERE id = $1`, [scenario.caseFileId]);
  file = { number: row.number, code: row.code, year: row.year };
  await sql(`UPDATE "CaseParty" SET "idNumber" = 'RC778899' WHERE id = $1`, [scenario.defendantPartyId]);
  litigant = await createUser({ roles: ['LITIGANT'], label: 'defendant-litigant' });
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $1 WHERE id = $2`, [litigant.id, scenario.defendantPartyId]);
  for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.otherCourtClerk]) {
    secrets.set(user.id, await giveSigningSecret(user.id, SECRET));
  }
});

// ---------------------------------------------------------------------------
// «الإدلاء بالنيابة»

describe('lot 4ب: «الإدلاء بالنيابة» answers the same for whatever does not match', () => {
  it('refuses a wrong secret before looking the file up, the same for a file that exists and one that does not', async () => {
    const newcomer = await lawyer('newcomer-secret');
    const client = await as(newcomer);
    const real = await appear(client, { party: { idNumber: 'RC778899' }, secret: 'not-the-secret' });
    const none = await appear(client, { number: 999_999, party: { idNumber: 'RC778899' }, secret: 'not-the-secret' });
    expect(real.status, describeResponse(real)).toBe(422);
    expect(none.status, describeResponse(none)).toBe(422);
    expect(real.json).toEqual(none.json);
    expect(await representations(newcomer.id)).toBe(0);
  });

  it('gives one answer for a file that does not exist, a party that does not match, a code of another file and another court', async () => {
    const newcomer = await lawyer('newcomer-nomatch');
    const client = await as(newcomer);
    const other = await createCaseFile({ courtId: scenario.courtId, status: 'IN_PREPARATION' });
    const otherParty = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد ميم المفترض', 1)`, [otherParty, other.id]);
    const code = formatSummonsCode(randomBytes(SUMMONS_CODE_BYTES));
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "summonsCodeHash", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'DISPATCHED', $4, now())`,
      [randomUUID(), other.id, otherParty, summonsCodeHash(code)],
    );
    const otherCourt = await createCourt();
    const answers = [
      await appear(client, { number: 999_998, party: { idNumber: 'RC778899' } }),
      await appear(client, { party: { idNumber: 'RC000000' } }),
      await appear(client, { party: { summonsCode: code } }),
      await appear(client, { courtId: otherCourt.id, party: { idNumber: 'RC778899' } }),
    ];
    for (const res of answers) {
      expect(res.status, describeResponse(res)).toBe(404);
      expect(res.json).toEqual(answers[0]?.json);
    }
    expect(answers[0]?.json).toMatchObject({ ok: false, error: { code: 'APPEARANCE_NO_MATCH' } });
    expect(await representations(newcomer.id)).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'case.counsel.appeared' AND "actorUserId" = $1`, [newcomer.id])).toBe(0);
  });

  it('answers a closed file as one that does not exist', async () => {
    const newcomer = await lawyer('newcomer-closed');
    const closed = await createCaseFile({ courtId: scenario.courtId, status: 'CLOSED' });
    const party = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد نون', 'BK112233', 1)`, [party, closed.id]);
    const res = await (await as(newcomer)).post(APPEAR, {
      courtId: scenario.courtId,
      number: closed.number,
      code: closed.code,
      year: closed.year,
      party: { idNumber: 'BK112233' },
      powerText: 'نيابة',
      secret: SECRET,
    });
    expect(res.status, describeResponse(res)).toBe(404);
    expect(res.json).toMatchObject({ ok: false, error: { code: 'APPEARANCE_NO_MATCH' } });
  });

  it('is refused to whoever is not a lawyer', async () => {
    const res = await appear(await as(scenario.users.registrationClerk), { party: { idNumber: 'RC778899' } });
    expect(res.status, describeResponse(res)).toBe(403);
  });

  it('stops after the limit of attempts, a right attempt included', async () => {
    const guesser = await lawyer('guesser');
    const client = await as(guesser);
    let limited: ApiResponse | null = null;
    for (let i = 0; i < 40 && !limited; i += 1) {
      const res = await appear(client, { number: 900_000 + i, party: { idNumber: 'RC778899' } });
      if (res.status === 429) limited = res;
      else expect(res.status, describeResponse(res)).toBe(404);
    }
    expect(limited, 'the attempts were never limited').not.toBeNull();
    const right = await appear(client, { party: { idNumber: 'RC778899' } });
    expect(right.status, describeResponse(right)).toBe(429);
    expect(await representations(guesser.id)).toBe(0);
  });
});

describe('lot 4ب: «الإدلاء بالنيابة» opens the file and tells who must know', () => {
  let newcomer: TestUser;

  it('records the representation by the identity number of the case card, signed, with its receipt', async () => {
    newcomer = await lawyer('newcomer-ok');
    const client = await as(newcomer);
    expect((await client.get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(404);
    const res = await appear(client, { party: { idNumber: ' rc778899 ' } });
    expect(res.status, describeResponse(res)).toBe(200);
    if (!res.data) throw new Error('refused');
    expect(res.data.caseFileId).toBe(scenario.caseFileId);
    expect(res.data.filedAt).toBeTruthy();
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    expect(snapshot?.parties.find((p) => p.partyId === scenario.defendantPartyId)?.counselUserIds).toContain(newcomer.id);
    expect((await client.get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(200);
    // The event records the appearance, never the text of the power.
    const event = await one<{ details: string }>(`SELECT details::text AS details FROM "Event" WHERE action = 'case.counsel.appeared' AND "actorUserId" = $1`, [newcomer.id]);
    expect(event.details).not.toContain('نيابة مكتوبة');
  });

  it('tells the rapporteur, the registry, the other counsel and the party, and nobody else', async () => {
    const key = 'notifications.case.counsel-appeared';
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, litigant]) {
      expect(await notifications(user.id, key), user.id).toBe(1);
    }
    for (const user of [newcomer, scenario.users.otherLawyer, scenario.users.otherCourtClerk, scenario.users.prosecutor]) {
      expect(await notifications(user.id, key), user.id).toBe(0);
    }
  });

  it('refuses a second appearance for the same party', async () => {
    const res = await appear(await as(newcomer), { party: { idNumber: 'RC778899' } });
    expect(res.status, describeResponse(res)).toBe(409);
    expect(await representations(newcomer.id)).toBe(1);
  });

  it('records the representation by the summons code of the party', async () => {
    const holder = await lawyer('code-holder');
    const code = formatSummonsCode(randomBytes(SUMMONS_CODE_BYTES));
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "summonsCodeHash", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'DISPATCHED', $4, now())`,
      [randomUUID(), scenario.caseFileId, scenario.defendantPartyId, summonsCodeHash(code)],
    );
    const res = await appear(await as(holder), { party: { summonsCode: code } });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await representations(holder.id)).toBe(1);
  });

  it('«إنهاء النيابة» is the rapporteur’s alone, and closes the file to the lawyer', async () => {
    const representationId = (await one<{ id: string }>(`SELECT id FROM "Representation" WHERE "lawyerUserId" = $1 AND "endedAt" IS NULL`, [newcomer.id])).id;
    const body = { representationId, reason: 'نيابة لم يثبت صدورها عن الطرف', secret: SECRET };
    const byCounsel = await (await as(scenario.users.defenseLawyer)).post(casePath(scenario.caseFileId, 'case.counsel.end'), body);
    expect([403, 404]).toContain(byCounsel.status);
    expect(await representations(newcomer.id)).toBe(1);
    const ended = await (await as(scenario.users.rapporteur)).post(casePath(scenario.caseFileId, 'case.counsel.end'), body);
    expect(ended.status, describeResponse(ended)).toBe(200);
    expect(await representations(newcomer.id)).toBe(0);
    expect((await (await as(newcomer)).get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// «إيداع مذكرة»

interface DraftCreated {
  readonly draftId: string;
}

function newDraft(client: Client, body: Record<string, unknown>): Promise<ApiResponse<DraftCreated>> {
  return client.post(`/api/v1/cases/${scenario.caseFileId}/brief-drafts`, body);
}

function addExhibit(client: Client, draftId: string, query: Record<string, string | undefined>, bytes: Uint8Array = pdfBytes()): Promise<ApiResponse<{ exhibitId: string; documentId?: string }>> {
  return client.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, {
    query,
    rawBody: Buffer.from(bytes),
    headers: { 'content-type': 'application/octet-stream' },
  });
}

async function draftOf(user: TestUser, partyId: string): Promise<string> {
  const res = await newDraft(await as(user), { partyId, kind: 'REPLY' });
  if (!res.data) throw new Error(describeResponse(res));
  return res.data.draftId;
}

describe('lot 4ب: a brief is drafted by counsel for his own party', () => {
  it('refuses a draft for the other party, to a lawyer without the file, and an unknown kind', async () => {
    const forOther = await newDraft(await as(scenario.users.defenseLawyer), { partyId: scenario.plaintiffPartyId, kind: 'REPLY' });
    expect(forOther.status, describeResponse(forOther)).toBe(403);
    const stranger = await newDraft(await as(scenario.users.otherLawyer), { partyId: scenario.defendantPartyId, kind: 'REPLY' });
    expect(stranger.status, describeResponse(stranger)).toBe(404);
    const kind = await newDraft(await as(scenario.users.defenseLawyer), { partyId: scenario.defendantPartyId, kind: 'INCIDENTAL' });
    expect(kind.status, describeResponse(kind)).toBe(422);
  });

  it('keeps a draft its author’s alone', async () => {
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    expect((await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/brief-drafts/${draftId}`)).status).toBe(404);
    // The rapporteur holds no draft at all: refused by his role before the draft is looked up, the same for any draft.
    expect([403, 404]).toContain((await (await as(scenario.users.rapporteur)).get(`/api/v1/brief-drafts/${draftId}`)).status);
    const text = await (await as(scenario.users.plaintiffLawyer)).post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'نص' });
    expect(text.status, describeResponse(text)).toBe(404);
  });

  it('refuses an exhibit without its nature, of an unknown nature, or whose content belies its name', async () => {
    const client = await as(scenario.users.defenseLawyer);
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    expect((await addExhibit(client, draftId, { name: 'invoice.pdf', title: 'فاتورة' })).status).toBe(422);
    expect((await addExhibit(client, draftId, { name: 'invoice.pdf', title: 'فاتورة', nature: 'DRAFT' })).status).toBe(422);
    const forged = await addExhibit(client, draftId, { name: 'invoice.pdf', title: 'فاتورة', nature: 'PHOTOCOPY' }, new TextEncoder().encode('<html><script>alert(1)</script></html>'));
    expect([415, 422]).toContain(forged.status);
  });

  it('refuses to file an empty draft, or with a wrong secret', async () => {
    const client = await as(scenario.users.defenseLawyer);
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    const empty = await client.post(casePath(scenario.caseFileId, 'case.brief.file'), { draftId, secret: SECRET });
    expect(empty.status, describeResponse(empty)).toBe(422);
    await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: BRIEF_TEXT.join('\n') });
    const wrong = await client.post(casePath(scenario.caseFileId, 'case.brief.file'), { draftId, secret: 'not-the-secret' });
    expect(wrong.status, describeResponse(wrong)).toBe(422);
    expect(await count(`SELECT count(*) FROM "Brief" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
  });

  it('does not let counsel file a draft of another lawyer, even of his own party', async () => {
    const coCounsel = await lawyer('co-counsel');
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), scenario.defendantPartyId, coCounsel.id]);
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    await (await as(scenario.users.defenseLawyer)).post(`/api/v1/brief-drafts/${draftId}/text`, { text: BRIEF_TEXT.join('\n') });
    const res = await (await as(coCounsel)).post(casePath(scenario.caseFileId, 'case.brief.file'), { draftId, secret: SECRET });
    expect(res.status, describeResponse(res)).toBe(404);
  });
});

describe('lot 4ب: a brief filed and not yet served is the court’s and its filer’s (س74)', () => {
  let briefId: string;
  let exhibitDocumentId: string;

  beforeAll(async () => {
    const client = await as(scenario.users.defenseLawyer);
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    const pasted = await client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: BRIEF_TEXT.join('\n') });
    expect(pasted.status, describeResponse(pasted)).toBe(200);
    const exhibit = await addExhibit(client, draftId, { name: 'receipt.pdf', title: 'وصل الوفاء', nature: 'PHOTOCOPY' });
    expect(exhibit.status, describeResponse(exhibit)).toBe(200);
    const filed = await client.post<{ briefId: string; filedAt: string; documents: { id: string; sha256: string }[] }>(casePath(scenario.caseFileId, 'case.brief.file'), { draftId, secret: SECRET });
    expect(filed.status, describeResponse(filed)).toBe(200);
    if (!filed.data) throw new Error('refused');
    briefId = filed.data.briefId;
    expect(filed.data.filedAt).toBeTruthy();
    exhibitDocumentId = (await one<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" = $1`, [briefId])).id;
  });

  it('is read by the rapporteur, the registry and its filer, with its numbered paragraphs, marked not served', async () => {
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.defenseLawyer]) {
      const res = await (await as(user)).get<{ paragraphs: string[]; served: boolean; channel: string; exhibits: { documentId: string; declaredNature: string }[] }>(
        `/api/v1/cases/${scenario.caseFileId}/briefs/${briefId}`,
      );
      expect(res.status, describeResponse(res)).toBe(200);
      if (!res.data) throw new Error('refused');
      expect(res.data.paragraphs).toEqual(BRIEF_TEXT);
      expect(res.data.served).toBe(false);
      expect(res.data.exhibits.map((e) => e.declaredNature)).toEqual(['PHOTOCOPY']);
      const doc = await (await as(user)).get(`/api/v1/cases/${scenario.caseFileId}/documents/${exhibitDocumentId}/file`);
      expect(doc.status).toBe(200);
    }
  });

  it('is never read by the opponent: not by request, not on the page, not in the timeline', async () => {
    const opponent = await as(scenario.users.plaintiffLawyer);
    expect((await opponent.get(`/api/v1/cases/${scenario.caseFileId}/briefs/${briefId}`)).status).toBe(404);
    expect((await opponent.get(`/api/v1/cases/${scenario.caseFileId}/documents/${exhibitDocumentId}/file`)).status).toBe(404);
    const view = await viewOf(scenario.users.plaintiffLawyer);
    const text = JSON.stringify(view, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    expect(text).not.toContain(exhibitDocumentId);
    expect(text).not.toContain(briefId);
    expect(view.timeline.some((e) => e.action === 'case.brief.filed' || e.detailAction === 'case.brief.file')).toBe(false);
    // The prosecution does not read it either: it is not the court's side.
    expect((await (await as(scenario.users.prosecutor)).get(`/api/v1/cases/${scenario.caseFileId}/briefs/${briefId}`)).status).toBe(404);
  });

  it('tells the rapporteur, never the opponent, and records no text in its event', async () => {
    expect(await notifications(scenario.users.rapporteur.id, 'notifications.case.brief-filed')).toBe(1);
    expect(await notifications(scenario.users.plaintiffLawyer.id, 'notifications.case.brief-filed')).toBe(0);
    const events = await sql<{ details: string }>(`SELECT details::text AS details FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId]);
    for (const e of events) expect(e.details).not.toContain('انقضى بالوفاء');
  });

  it('is marked «لم تبلغ بعد» on the rapporteur’s page', async () => {
    const view = await viewOf(scenario.users.rapporteur);
    const brief = (view as unknown as { briefs?: { id: string; served: boolean }[] }).briefs?.find((b) => b.id === briefId);
    expect(brief?.served).toBe(false);
  });
});

describe('lot 4ب: «إيداع ورقي» by the registry (س63)', () => {
  async function paperDraft(user: TestUser): Promise<ApiResponse<DraftCreated>> {
    return newDraft(await as(user), { partyId: scenario.plaintiffPartyId, kind: 'REJOINDER' });
  }

  it('is the registration clerk’s of the file’s court alone', async () => {
    expect((await paperDraft(scenario.users.otherCourtClerk)).status).toBe(404);
    const res = await (await as(scenario.users.plaintiffLawyer)).post(casePath(scenario.caseFileId, 'case.brief.file-paper'), { draftId: randomUUID(), originalLocation: 'خزانة 3', secret: SECRET });
    expect([403, 404]).toContain(res.status);
  });

  it('needs the place of the original, and is marked «وردت ورقيا»', async () => {
    const clerk = await as(scenario.users.registrationClerk);
    const created = await paperDraft(scenario.users.registrationClerk);
    expect(created.status, describeResponse(created)).toBe(200);
    if (!created.data) throw new Error('refused');
    const draftId = created.data.draftId;
    const main = await clerk.post(`/api/v1/brief-drafts/${draftId}/main`, undefined, {
      query: { name: 'brief-scan.pdf' },
      rawBody: Buffer.from(pdfBytes()),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(main.status, describeResponse(main)).toBe(200);
    const without = await clerk.post(casePath(scenario.caseFileId, 'case.brief.file-paper'), { draftId, secret: SECRET });
    expect(without.status, describeResponse(without)).toBe(422);
    const filed = await clerk.post<{ briefId: string }>(casePath(scenario.caseFileId, 'case.brief.file-paper'), { draftId, originalLocation: 'خزانة الملفات، الرف 3', secret: SECRET });
    expect(filed.status, describeResponse(filed)).toBe(200);
    if (!filed.data) throw new Error('refused');
    const row = await one<{ channel: string; paperOriginalLocation: string | null }>(`SELECT channel, "paperOriginalLocation" FROM "Brief" WHERE id = $1`, [filed.data.briefId]);
    expect(row).toEqual({ channel: 'PAPER', paperOriginalLocation: 'خزانة الملفات، الرف 3' });
    // The filing party's counsel reads it; the opponent does not.
    expect((await (await as(scenario.users.plaintiffLawyer)).get(`/api/v1/cases/${scenario.caseFileId}/briefs/${filed.data.briefId}`)).status).toBe(200);
    expect((await (await as(scenario.users.defenseLawyer)).get(`/api/v1/cases/${scenario.caseFileId}/briefs/${filed.data.briefId}`)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Review of lot 4ب (docs/security/phase-4-review.md), written before the fixes.

describe('review of lot 4ب: R4B-1, counsel of a party never appears for a party of the other side', () => {
  it('refuses the plaintiff’s counsel appearing for the defendant, by its identity number or its summons code', async () => {
    const opponent = scenario.users.plaintiffLawyer;
    const client = await as(opponent);
    const byNumber = await appear(client, { party: { idNumber: 'RC778899' } });
    expect(byNumber.status, describeResponse(byNumber)).toBe(409);
    expect(byNumber.code).toBe('OPPOSING_COUNSEL');
    const code = formatSummonsCode(randomBytes(SUMMONS_CODE_BYTES));
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "summonsCodeHash", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'DISPATCHED', $4, now())`,
      [randomUUID(), scenario.caseFileId, scenario.defendantPartyId, summonsCodeHash(code)],
    );
    const byCode = await appear(client, { party: { summonsCode: code } });
    expect(byCode.status, describeResponse(byCode)).toBe(409);
    expect(await count(`SELECT count(*) FROM "Representation" r WHERE r."lawyerUserId" = $1 AND r."partyId" = $2`, [opponent.id, scenario.defendantPartyId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'case.counsel.appeared' AND "actorUserId" = $1`, [opponent.id])).toBe(0);
  });

  it('lets counsel of a party appear for another party of the same side', async () => {
    const second = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد جيم المفترض', 'BJ445566', 3)`, [second, scenario.caseFileId]);
    const res = await appear(await as(scenario.users.defenseLawyer), { party: { idNumber: 'BJ445566' } });
    expect(res.status, describeResponse(res)).toBe(200);
  });
});

describe('review of lot 4ب: R4B-2, a representation the rapporteur ended is not taken up again by appearing', () => {
  it('refuses the lawyer whose representation of the party the rapporteur ended', async () => {
    const lawyerEnded = await lawyer('ended-by-rapporteur');
    const client = await as(lawyerEnded);
    expect((await appear(client, { party: { idNumber: 'RC778899' } })).status).toBe(200);
    const representationId = (await one<{ id: string }>(`SELECT id FROM "Representation" WHERE "lawyerUserId" = $1 AND "endedAt" IS NULL`, [lawyerEnded.id])).id;
    const ended = await (await as(scenario.users.rapporteur)).post(casePath(scenario.caseFileId, 'case.counsel.end'), { representationId, reason: 'نيابة لم تثبت', secret: SECRET });
    expect(ended.status, describeResponse(ended)).toBe(200);
    const again = await appear(client, { party: { idNumber: 'RC778899' } });
    expect(again.status, describeResponse(again)).toBe(409);
    expect(again.code).toBe('REPRESENTATION_ENDED');
    expect(await representations(lawyerEnded.id)).toBe(0);
  });
});

describe('review of lot 4ب: R4B-3, the text of a power is read by the court and the party’s side', () => {
  it('shows it to the rapporteur and the registry, not to the opponent nor the prosecution', async () => {
    const text = 'نيابة خاصة مؤرخة في 12 دجنبر 2026 للمراجعة.';
    const appearing = await lawyer('power-reader');
    const second = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد دال', 'BD998877', 4)`, [second, scenario.caseFileId]);
    expect((await appear(await as(appearing), { party: { idNumber: 'BD998877' }, powerText: text })).status).toBe(200);
    const powers = async (user: TestUser) => JSON.stringify((await viewOf(user) as unknown as { appearances?: unknown }).appearances ?? []);
    expect(await powers(scenario.users.rapporteur)).toContain(text);
    expect(await powers(scenario.users.registrationClerk)).toContain(text);
    expect(await powers(appearing)).toContain(text);
    expect(await powers(scenario.users.plaintiffLawyer)).not.toContain(text);
    expect(await powers(scenario.users.prosecutor)).not.toContain(text);
  });
});

describe('review of lot 4ب: R4B-4, what a draft stores is bounded', () => {
  it('counts the exhibits removed, so that adding and removing never stores more than the limit', async () => {
    const client = await as(scenario.users.defenseLawyer);
    const draftId = await draftOf(scenario.users.defenseLawyer, scenario.defendantPartyId);
    let refused: ApiResponse | null = null;
    for (let i = 0; i < 60; i += 1) {
      const added = await addExhibit(client, draftId, { name: `p${String(i)}.pdf`, title: 'مستند', nature: 'PHOTOCOPY' });
      if (added.status !== 200) {
        refused = added;
        break;
      }
      await client.post(`/api/v1/brief-drafts/${draftId}/exhibits/${added.data?.exhibitId ?? ''}/remove`, {});
    }
    expect(refused?.status, refused ? describeResponse(refused) : 'never refused').toBe(409);
    expect(await count(`SELECT count(*) FROM "BriefDraftExhibit" WHERE "draftId" = $1`, [draftId])).toBeLessThanOrEqual(50);
  });
});

describe('review of lot 4ب: R4B-6, the guards of the database', () => {
  it('never changes the party that filed a document not yet served, nor sets the brief of a document after it', async () => {
    const doc = await one<{ id: string }>(`SELECT id FROM "Document" WHERE visibility::text = 'PARTY_AND_COURT' LIMIT 1`);
    await expect(sql(`UPDATE "Document" SET "depositedByPartyId" = $2 WHERE id = $1`, [doc.id, scenario.plaintiffPartyId])).rejects.toThrow(/Document_brief_guard/);
    const plain = await one<{ id: string }>(`SELECT id FROM "Document" WHERE "briefId" IS NULL AND visibility::text = 'CASE' LIMIT 1`);
    const brief = await one<{ id: string }>(`SELECT id FROM "Brief" LIMIT 1`);
    await expect(sql(`UPDATE "Document" SET "briefId" = $2 WHERE id = $1`, [plain.id, brief.id])).rejects.toThrow(/Document_brief_guard/);
  });

  it('writes the reason of an end only with the end', async () => {
    const r = await one<{ id: string }>(`SELECT id FROM "Representation" WHERE "endedAt" IS NULL LIMIT 1`);
    await expect(sql(`UPDATE "Representation" SET "endReason" = 'سبب' WHERE id = $1`, [r.id])).rejects.toThrow(/Representation_end_guard/);
  });
});
