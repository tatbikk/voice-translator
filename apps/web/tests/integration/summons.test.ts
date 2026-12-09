// Phase 3, lot 4و, written before the code: «استدعاء الأطراف وتبليغ المقال الافتتاحي» (case.summons.order,
// arts. 81, 101 and 629), «إعادة الاستدعاء» (case.summons.reissue) and «الأمر بالتبليغ بطريقة أخرى»
// (case.service.order-channel, art. 83) (plan of lot 4, decisions 1, 5, 6, 7 and 13; memo rows 11, 18,
// 20, 23, 26, 28, 44, 45 and 46; decisions 85, 86, 100, 101, 104 and 106).
//   - the rapporteur of the file alone summons, once the hearing is set, in first instance, signed with
//     his signing secret checked before anything is written; a hearing held or past is refused;
//   - every party is summoned by the same order, the plaintiff in his lawyer's account (decision 85);
//     each by the channel of the law (originalServiceChannel, lot 4d) or the one the rapporteur ordered;
//   - for each party a summons document from the file's data, with the five particulars of art. 81;
//     for the other side the copy of the application and the notice to file its briefs (art. 101);
//   - one envelope «جاهز» per party, linked to its summons and to the hearing, dispatched to nobody;
//   - the summons code: random, long, in the summons document, kept in the database as its keyed hash
//     alone, never in the event log, a job, a response or the envelope (memo row 18);
//   - the file goes to «في التبليغ»; envelopes, summons and the act are the court's until «تنفيذ»;
//   - «إعادة الاستدعاء» summons again the parties chosen, each a party of this very file on a summoned
//     side, checked under the file's lock (memo row 44), to the hearing set; their earlier envelopes
//     still «جاهز» are superseded, never dispatched;
//   - «الأمر بالتبليغ بطريقة أخرى»: signed and reasoned; the clerk, the administrative way or registered
//     mail (art. 83); the electronic account only for a party who has one (plan decision 5); kept per
//     party, used by the next summons; its reason in the order alone, never in the event log;
//   - the summons' template escapes every value (memo row 46);
//   - the case page: the summons on the action bar, the two buttons beside each party, and the party
//     served electronically marked.
// A refusal writes nothing.
import { randomUUID } from 'node:crypto';
import { isValidElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { caseSnapshot } from '@/server/cases/snapshot';
import { summonsCodeHash, summonsPrintInput, type SummonsRecord } from '@/server/cases/summons';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { documentHtml } from '@/server/documents/generate';
import { documentStore } from '@/server/documents/store';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, events, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const CASE_PAGE = () => import('@/app/(app)/cases/[caseId]/page');

useFreshDatabase();

const t = translator('ar');
const SUMMONS = 'case.summons.order';
const REISSUE = 'case.summons.reissue';
const CHANNEL = 'case.service.order-channel';
const HOSTILE = '<script>alert(1)</script>{{code}}';
const REASON = 'تعذر على المفوض القضائي الوصول إلى العنوان مرتين متتاليتين';
const CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;
const ADDRESS = 'زنقة الاختبار رقم 7 الدار البيضاء';

let scenario: CaseScenario;
let secret: string;
let notificationClerk: TestUser;
let litigant: TestUser;
let hearingId: string;
/** A defendant with neither counsel nor account: summoned by a bailiff. */
let unrepresented: string;
/** A defendant whose litigant accepted electronic service. */
let electronic: string;

/** One session per user for the whole file: logging in at every request would lock the account. */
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
const path = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;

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

async function viewFor(user: TestUser, fileId = scenario.caseFileId) {
  const snapshot = await caseSnapshot(fileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(fileId, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}

/** A hearing of the scenario's panel, `days` from now (negative: past). */
async function hearing(days: number): Promise<string> {
  const id = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 4', now() + make_interval(days => $4))`, [
    id,
    scenario.courtId,
    scenario.panelId,
    days,
  ]);
  return id;
}

/** A file of the rapporteur with a plaintiff and a defendant, neither represented; its hearing set when given. */
async function freshFile(options: { status?: string; hearing?: string | null; kind?: string } = {}): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: options.status ?? 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = $4::"CaseKind", "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now(), "nextHearingId" = $5 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, options.kind ?? 'FIRST_INSTANCE', options.hearing === undefined ? hearingId : options.hearing],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  const [claimant, other] = options.kind === 'APPEAL' ? ['APPELLANT', 'RESPONDENT'] : ['PLAINTIFF', 'DEFENDANT'];
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, $4, 'LEGAL', 'شركة سين', 1), ($2, $3, $5, 'LEGAL', 'شركة عين', 2)`,
    [plaintiff, defendant, f.id, claimant, other],
  );
  return { id: f.id, plaintiff, defendant };
}

/** Everything the three acts write on a file, to check that a refusal wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    status: (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId])).status,
    documents: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" IN ('ORDER', 'SUMMONS')`, [fileId]),
    envelopes: await sql(`SELECT id, status::text AS status FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    orders: await count(`SELECT count(*) FROM "ServiceChannelOrder" WHERE "caseFileId" = $1`, [fileId]),
    circles: await count(`SELECT count(*) FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE d."caseFileId" = $1`, [fileId]),
    acts: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action IN ('case.summons.ordered', 'case.summons.reissued', 'case.service.channel-ordered', 'case.envelope.prepared', 'case.envelope.superseded')`, [fileId]),
    jobs: await count(`SELECT count(*) FROM "Job" WHERE type = 'case.order.print' AND payload->>'documentId' IN (SELECT id::text FROM "Document" WHERE "caseFileId" = $1)`, [fileId]),
  };
}

interface EnvelopeRow {
  id: string;
  partyId: string;
  purpose: string;
  channel: string;
  status: string;
  agentUserId: string | null;
  documentId: string | null;
  hearingId: string | null;
  summonsCodeHash: string | null;
  dispatchedAt: Date | null;
}
const envelopesOf = (fileId: string, status?: string) =>
  sql<EnvelopeRow>(
    `SELECT e.id, e."partyId", e.purpose, e.channel::text AS channel, e.status::text AS status, e."agentUserId", e."documentId", e."hearingId", e."summonsCodeHash", e."dispatchedAt"
       FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId"
      WHERE e."caseFileId" = $1 AND ($2::text IS NULL OR e.status::text = $2) ORDER BY e."createdAt", p.position`,
    [fileId, status ?? null],
  );

async function stored<T>(documentId: string): Promise<T> {
  const row = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [documentId]);
  return JSON.parse(new TextDecoder().decode((await documentStore().get(row.storageKey)) ?? new Uint8Array())) as T;
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  secret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  notificationClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  hearingId = await hearing(30);
  unrepresented = randomUUID();
  electronic = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'مدعى عليه بلا محام', 3)`, [
    unrepresented,
    scenario.caseFileId,
  ]);
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId", "eServiceAcceptedAt") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'متقاض قبل التبليغ الإلكتروني', 4, $3, now())`,
    [electronic, scenario.caseFileId, litigant.id],
  );
  await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES ($1, $2, 'DOMICILE', $3, 'DECLARED', now())`, [randomUUID(), unrepresented, ADDRESS]);
});

describe('who summons, and when (memo row 11; plan, tests of 4و)', () => {
  it('is refused before the hearing is set, and nothing is written', async () => {
    const f = await freshFile({ hearing: null });
    const before = await trace(f.id);
    const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused to another rapporteur, the panel, the registry, the notification office, counsel, the bailiff and the prosecution, and the refusal is logged', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    const { users } = scenario;
    for (const user of [users.otherRapporteur, users.panelPresident, users.registrationClerk, notificationClerk, users.plaintiffLawyer, users.bailiff, users.prosecutor]) {
      const userSecret = await giveSigningSecret(user.id, `Other-secret-${user.id.slice(0, 8)}`);
      const { result: res, events: written } = await capturingEvents(async () => (await as(user)).post(path(f.id, SUMMONS), { secret: userSecret }));
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused in appeal, and once the file left «معين له قاض مقرر»', async () => {
    for (const options of [{ kind: 'APPEAL' }, { status: 'IN_NOTIFICATION' }, { status: 'IN_PREPARATION' }]) {
      const f = await freshFile(options);
      const before = await trace(f.id);
      const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret });
      expect([403, 404, 409], `${JSON.stringify(options)}: ${describeResponse(res)}`).toContain(res.status);
      expect(await trace(f.id), JSON.stringify(options)).toEqual(before);
    }
  });

  it('is refused without the secret or with a wrong one, and nothing is written', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    for (const s of [undefined, 'Wrong-secret-2026']) {
      const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret: s });
      expect({ status: res.status, code: res.code }, `${String(s)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    }
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused to a hearing already past (memo row 20), and nothing is written', async () => {
    const f = await freshFile({ hearing: await hearing(-2) });
    const before = await trace(f.id);
    const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'HEARING_PASSED' });
    expect(await trace(f.id)).toEqual(before);
  });

  it('refuses an unknown field', async () => {
    const f = await freshFile();
    const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret, partyIds: [f.defendant] });
    expect(res.status, describeResponse(res)).toBe(422);
  });
});

describe('the summons ordered', () => {
  let documentId: string;
  let envelopes: EnvelopeRow[];
  let responseText: string;
  const records = new Map<string, SummonsRecord>();

  beforeAll(async () => {
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [scenario.caseFileId, hearingId]);
    const res = await (await rapporteur()).post<{ documentId: string }>(path(scenario.caseFileId, SUMMONS), { secret });
    expect(res.status, describeResponse(res)).toBe(200);
    responseText = JSON.stringify(res.data);
    documentId = (res.data as { documentId: string }).documentId;
    envelopes = await envelopesOf(scenario.caseFileId);
    for (const e of envelopes) records.set(e.partyId, await stored<SummonsRecord>(e.documentId ?? ''));
  });

  it('moves the file to «في التبليغ», with envelopes ready (ENVELOPES_READY)', async () => {
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    expect(snapshot?.status).toBe('IN_NOTIFICATION');
    expect(snapshot?.facts).toContain('ENVELOPES_READY');
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
  });

  it('summons every party by the same order: one envelope «جاهز» each, linked to its summons and to the hearing, dispatched to nobody', () => {
    expect(envelopes.map((e) => e.partyId)).toEqual([scenario.plaintiffPartyId, scenario.defendantPartyId, unrepresented, electronic]);
    for (const e of envelopes) {
      expect(e).toMatchObject({ purpose: 'SUMMONS', status: 'READY', hearingId, agentUserId: null, dispatchedAt: null });
      expect(e.documentId).not.toBeNull();
    }
    expect(new Set(envelopes.map((e) => e.documentId)).size).toBe(envelopes.length);
  });

  it('by the channel of the law: the plaintiff in his lawyer’s account (decision 85), counsel’s and the accepting litigant’s accounts, the bailiff otherwise', () => {
    expect(envelopes.map((e) => e.channel)).toEqual(['ELECTRONIC', 'ELECTRONIC', 'BAILIFF', 'ELECTRONIC']);
  });

  it('files a fixed order of the file for the court alone, signed by the rapporteur alone', async () => {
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
    const order = await stored<{ act: string; hearingId: string; partyIds: string[]; channels: string[] }>(documentId);
    expect(order).toMatchObject({ act: 'SUMMONS', hearingId, partyIds: envelopes.map((e) => e.partyId), channels: envelopes.map((e) => e.channel) });
  });

  it('a summons for each party, for the court until «تنفيذ», with the five particulars of art. 81', async () => {
    for (const e of envelopes) {
      expect(await one(`SELECT "docType", visibility::text AS visibility, generated FROM "Document" WHERE id = $1`, [e.documentId]), e.partyId).toEqual({
        docType: 'SUMMONS',
        visibility: 'DEPOSITOR_AND_COURT',
        generated: true,
      });
      const r = records.get(e.partyId)!;
      expect(r).toMatchObject({ act: 'SUMMONS', caseFileId: scenario.caseFileId, orderDocumentId: documentId, channel: e.channel });
      expect(r.addressee.partyId).toBe(e.partyId);
      // 1. the names of the plaintiff and the defendants, and their domicile or residence;
      expect(r.plaintiffs.map((p) => p.name)).toEqual(['شركة ألف للتوريدات']);
      expect(r.defendants.map((p) => p.name)).toEqual(['شركة باء للصناعة', 'مدعى عليه بلا محام', 'متقاض قبل التبليغ الإلكتروني']);
      expect(r.defendants.find((p) => p.name === 'مدعى عليه بلا محام')?.addresses).toEqual([{ kind: 'DOMICILE', value: ADDRESS }]);
      // 2. the number of the case and the subject of the claim; 3. the court and its seat;
      expect(r.caseNumber).toMatch(/^\d+\/8201\/2026$/);
      expect(r.subject).toBe('دعوى أداء');
      expect(r.court).not.toBe('');
      expect(r.seat).not.toBe('');
      // 4. the date and hour of appearance and the room (5., the notice to elect a domicile, is the template's).
      expect(r.hearing).toMatchObject({ id: hearingId, room: 'القاعة 4' });
      expect(Number.isNaN(Date.parse(r.hearing.startsAt))).toBe(false);
    }
  });

  it('files each summons deposited by nobody: a rapporteur replaced never reads its code (review of lot 4و, finding 4)', async () => {
    for (const e of envelopes) {
      expect(await one(`SELECT "depositedByUserId" FROM "Document" WHERE id = $1`, [e.documentId]), e.partyId).toEqual({ depositedByUserId: null });
    }
    // The order itself, which holds no code, stays the rapporteur's.
    expect(await one(`SELECT "depositedByUserId" FROM "Document" WHERE id = $1`, [documentId])).toEqual({ depositedByUserId: scenario.users.rapporteur.id });
  });

  it('for the other side, the copy of the application and the notice to file its briefs (art. 101); not for the plaintiff', async () => {
    const application = await one<{ sha256: string }>(`SELECT sha256 FROM "Document" WHERE id = $1`, [scenario.applicationDocumentId]);
    expect(records.get(scenario.plaintiffPartyId)).toMatchObject({ answering: false, application: null });
    for (const party of [scenario.defendantPartyId, unrepresented, electronic]) {
      expect(records.get(party), party).toMatchObject({ answering: true, application: { documentId: scenario.applicationDocumentId, sha256: application.sha256 } });
    }
  });

  it('a summons code for each, random and long, printed in the summons, kept as its keyed hash alone (memo row 18)', async () => {
    const codes = envelopes.map((e) => records.get(e.partyId)!.code);
    for (const code of codes) expect(code).toMatch(CODE);
    expect(new Set(codes).size).toBe(codes.length);
    for (const e of envelopes) {
      const code = records.get(e.partyId)!.code;
      expect(e.summonsCodeHash).toBe(summonsCodeHash(code));
      expect(e.summonsCodeHash).toMatch(/^[0-9a-f]{64}$/);
      for (const form of [code, code.replaceAll('-', '')]) {
        expect(await count(`SELECT count(*) FROM "Envelope" e WHERE row_to_json(e)::text LIKE $1`, [`%${form}%`]), form).toBe(0);
        expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${form}%`]), form).toBe(0);
        expect(await count(`SELECT count(*) FROM "Job" WHERE payload::text LIKE $1`, [`%${form}%`]), form).toBe(0);
        expect(await count(`SELECT count(*) FROM "Document" d WHERE row_to_json(d)::text LIKE $1`, [`%${form}%`]), form).toBe(0);
        expect(responseText).not.toContain(form);
      }
    }
  });

  it('records the act and each envelope with identifiers and counts: no name, address nor code (memo rows 26 and 46)', async () => {
    const ordered = (await events('case.summons.ordered')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(ordered.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, documentId, hearingId, envelopes: 4 }]);
    expect(ordered.map((e) => e.legalBasis)).toEqual([{ kind: 'LAW', law: '58.25', articles: [81, 101, 629] }]);
    const prepared = (await events('case.envelope.prepared')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(prepared.map((e) => e.details)).toEqual(envelopes.map((e) => ({ caseFileId: scenario.caseFileId, envelopeId: e.id, partyId: e.partyId, purpose: 'SUMMONS', channel: e.channel })));
    for (const text of ['شركة ألف', 'مدعى عليه بلا محام', ADDRESS.slice(0, 12), 'دعوى أداء']) {
      expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND details::text LIKE $2`, [scenario.caseFileId, `%${text}%`]), text).toBe(0);
    }
  });

  it('shows the order, the summons and the ready envelopes to the court’s side: the rapporteur and the notification office', async () => {
    for (const user of [scenario.users.rapporteur, notificationClerk]) {
      const view = await viewFor(user);
      expect(view.documents.some((d) => d.id === documentId), user.email).toBe(true);
      expect(view.documents.filter((d) => d.docType === 'SUMMONS'), user.email).toHaveLength(4);
      expect(view.services.filter((s) => s.purpose === 'SUMMONS' && s.status === 'READY'), user.email).toHaveLength(4);
    }
  });

  it('shows neither the order, nor a summons, nor an envelope, nor the act on the timeline to counsel or a litigant before «تنفيذ» (memo row 40)', async () => {
    const summonses = envelopes.map((e) => e.documentId ?? '');
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, litigant]) {
      const view = await viewFor(user);
      expect(view.documents.some((d) => d.id === documentId || summonses.includes(d.id)), user.email).toBe(false);
      expect(view.services.some((s) => s.purpose === 'SUMMONS'), user.email).toBe(false);
      expect(
        view.timeline.some((e) => [SUMMONS, REISSUE, CHANNEL].includes(e.detailAction ?? '') || ['case.summons.ordered', 'case.envelope.prepared'].includes(e.action)),
        user.email,
      ).toBe(false);
      for (const id of [documentId, summonses[0]]) {
        expect((await (await as(user)).get(`/api/v1/cases/${scenario.caseFileId}/documents/${id}/file`)).status, user.email).toBe(404);
      }
    }
  });

  it('gives the bailiff nothing: no file, no envelope assigned to him (memo row 11)', async () => {
    expect(envelopes.every((e) => e.agentUserId === null)).toBe(true);
    const bailiff = await as(scenario.users.bailiff);
    expect((await bailiff.get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(404);
    expect((await bailiff.get(`/api/v1/cases/${scenario.caseFileId}/documents/${envelopes[2]?.documentId}/file`)).status).toBe(404);
  });

  it('queues the print of the order, which the worker prints once, for the court alone', async () => {
    const jobs = await sql<{ payload: { documentId: string } }>(`SELECT payload FROM "Job" WHERE type = 'case.order.print'`);
    expect(jobs.map((j) => j.payload.documentId)).toContain(documentId);
    await runJobs();
    const copies = await sql<{ visibility: string; mediaType: string }>(
      `SELECT visibility::text AS visibility, "mediaType" FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`,
      [documentId],
    );
    expect(copies).toEqual([{ visibility: 'DEPOSITOR_AND_COURT', mediaType: 'application/pdf' }]);
  });

  it('is not given twice: the file is no longer «معين له قاض مقرر»', async () => {
    const before = await trace(scenario.caseFileId);
    const res = await (await rapporteur()).post(path(scenario.caseFileId, SUMMONS), { secret });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect(await trace(scenario.caseFileId)).toEqual(before);
  });
});

describe('«إعادة الاستدعاء» (memo rows 20 and 44)', () => {
  it('is refused before the first summons, while the file is «معين له قاض مقرر»', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    const res = await (await rapporteur()).post(path(f.id, REISSUE), { partyIds: [f.defendant], secret });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused to anyone but the rapporteur', async () => {
    const before = await trace(scenario.caseFileId);
    for (const user of [scenario.users.otherRapporteur, notificationClerk, scenario.users.defenseLawyer]) {
      const userSecret = await giveSigningSecret(user.id, `Reissue-secret-${user.id.slice(0, 8)}`);
      const res = await (await as(user)).post(path(scenario.caseFileId, REISSUE), { partyIds: [unrepresented], secret: userSecret });
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
    }
    expect(await trace(scenario.caseFileId)).toEqual(before);
  });

  it('is refused without the secret, or for no party, a party twice, a party of another file or an unknown one, and nothing is written', async () => {
    const before = await trace(scenario.caseFileId);
    const other = await freshFile({ status: 'IN_NOTIFICATION' });
    const res = await (await rapporteur()).post(path(scenario.caseFileId, REISSUE), { partyIds: [unrepresented] });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    for (const partyIds of [[], [unrepresented, unrepresented], [other.defendant], [unrepresented, other.plaintiff], [randomUUID()], ['not-a-uuid'], undefined]) {
      const r = await (await rapporteur()).post(path(scenario.caseFileId, REISSUE), { partyIds, secret });
      expect({ status: r.status, code: r.code }, `${JSON.stringify(partyIds)}: ${describeResponse(r)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(scenario.caseFileId)).toEqual(before);
  });

  it('is refused for a party of this file on a side that is not summoned', async () => {
    const garnishee = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GARNISHEE', 'LEGAL', 'بنك للاختبار', 9)`, [garnishee, scenario.caseFileId]);
    const before = await trace(scenario.caseFileId);
    const res = await (await rapporteur()).post(path(scenario.caseFileId, REISSUE), { partyIds: [garnishee], secret });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'INVALID_INPUT' });
    expect(await trace(scenario.caseFileId)).toEqual(before);
    await sql(`DELETE FROM "CaseParty" WHERE id = $1`, [garnishee]);
  });

  it('summons again the party chosen, to the hearing set: a new envelope and code; its earlier ready envelope superseded; the others untouched', async () => {
    const before = await envelopesOf(scenario.caseFileId, 'READY');
    const earlier = before.find((e) => e.partyId === unrepresented)!;
    const res = await (await rapporteur()).post<{ documentId: string }>(path(scenario.caseFileId, REISSUE), { partyIds: [unrepresented], secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const documentId = (res.data as { documentId: string }).documentId;
    const ready = await envelopesOf(scenario.caseFileId, 'READY');
    expect(ready.filter((e) => e.partyId !== unrepresented)).toEqual(before.filter((e) => e.partyId !== unrepresented));
    const fresh = ready.find((e) => e.partyId === unrepresented)!;
    expect(fresh.id).not.toBe(earlier.id);
    expect(fresh).toMatchObject({ purpose: 'SUMMONS', status: 'READY', hearingId, channel: 'BAILIFF' });
    expect(fresh.summonsCodeHash).not.toBe(earlier.summonsCodeHash);
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "Envelope" WHERE id = $1`, [earlier.id])).status).toBe('SUPERSEDED');
    expect((await stored<SummonsRecord>(fresh.documentId ?? '')).orderDocumentId).toBe(documentId);
    expect(await stored<{ act: string }>(documentId)).toMatchObject({ act: 'SUMMONS_REISSUE' });

    const reissued = (await events('case.summons.reissued')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(reissued.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, documentId, hearingId, envelopes: 1, superseded: 1 }]);
    expect(reissued.map((e) => e.legalBasis)).toEqual([{ kind: 'LAW', law: '58.25', articles: [81, 88, 101] }]);
    const superseded = (await events('case.envelope.superseded')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(superseded.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, envelopeId: earlier.id, partyId: unrepresented, byEnvelopeId: fresh.id }]);
    // The file stays in notification, with envelopes ready.
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    expect(snapshot?.status).toBe('IN_NOTIFICATION');
    expect(snapshot?.facts).toContain('ENVELOPES_READY');
  });

  it('a superseded envelope stays the court’s: counsel never read it', async () => {
    const view = await viewFor(scenario.users.defenseLawyer);
    expect(view.services.some((s) => s.status === 'SUPERSEDED' || s.status === 'READY')).toBe(false);
    const court = await viewFor(notificationClerk);
    expect(court.services.filter((s) => s.status === 'SUPERSEDED')).toHaveLength(1);
  });

  it('is refused to a hearing already past (memo row 20)', async () => {
    const f = await freshFile({ status: 'IN_NOTIFICATION', hearing: await hearing(-1) });
    const before = await trace(f.id);
    const res = await (await rapporteur()).post(path(f.id, REISSUE), { partyIds: [f.defendant], secret });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 409, code: 'HEARING_PASSED' });
    expect(await trace(f.id)).toEqual(before);
  });
});

describe('«الأمر بالتبليغ بطريقة أخرى» (art. 83; decision 86; memo rows 44, 45 and 46)', () => {
  it('is refused before the hearing is set, and to anyone but the rapporteur', async () => {
    const f = await freshFile({ hearing: null });
    const before = await trace(f.id);
    const res = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel: 'CLERK', reason: REASON, secret });
    expect([403, 409], describeResponse(res)).toContain(res.status);
    const g = await freshFile();
    const beforeG = await trace(g.id);
    for (const user of [scenario.users.otherRapporteur, notificationClerk, scenario.users.plaintiffLawyer]) {
      const userSecret = await giveSigningSecret(user.id, `Channel-secret-${user.id.slice(0, 8)}`);
      const r = await (await as(user)).post(path(g.id, CHANNEL), { partyIds: [g.defendant], channel: 'CLERK', reason: REASON, secret: userSecret });
      expect([403, 404], `${user.email}: ${describeResponse(r)}`).toContain(r.status);
    }
    expect(await trace(f.id)).toEqual(before);
    expect(await trace(g.id)).toEqual(beforeG);
  });

  it('is refused without a reason, with a reason of blanks or invisible marks or past its bound, and nothing is written', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    for (const reason of [undefined, '', '   ', String.fromCodePoint(0x200f, 0x2066), 'ب'.repeat(2001)]) {
      const res = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel: 'CLERK', reason, secret });
      expect({ status: res.status, code: res.code }, `${String(reason).slice(0, 10)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused for the bailiff, an unknown channel, no channel, or without the secret', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    for (const channel of ['BAILIFF', 'EMAIL', undefined]) {
      const res = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel, reason: REASON, secret });
      expect({ status: res.status, code: res.code }, `${String(channel)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    const res = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel: 'CLERK', reason: REASON });
    expect({ status: res.status, code: res.code }).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    expect(await trace(f.id)).toEqual(before);
  });

  it('is refused for a party of another file (memo row 44), and nothing is written', async () => {
    const f = await freshFile();
    const before = await trace(f.id);
    for (const partyIds of [[scenario.defendantPartyId], [f.defendant, scenario.plaintiffPartyId], [randomUUID()]]) {
      const res = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds, channel: 'CLERK', reason: REASON, secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(partyIds)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(f.id)).toEqual(before);
  });

  it('refuses the electronic account for a party who has none (plan decision 5, memo row 45), and nothing is written', async () => {
    const before = await trace(scenario.caseFileId);
    const res = await (await rapporteur()).post(path(scenario.caseFileId, CHANNEL), { partyIds: [unrepresented], channel: 'ELECTRONIC', reason: REASON, secret });
    expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status: 422, code: 'NO_SERVICE_ACCOUNT' });
    // One party without an account among several refuses the whole order.
    const both = await (await rapporteur()).post(path(scenario.caseFileId, CHANNEL), { partyIds: [electronic, unrepresented], channel: 'ELECTRONIC', reason: REASON, secret });
    expect({ status: both.status, code: both.code }, describeResponse(both)).toEqual({ status: 422, code: 'NO_SERVICE_ACCOUNT' });
    expect(await trace(scenario.caseFileId)).toEqual(before);
  });

  it('orders the clerk for the party chosen: a signed order holding the reason, kept per party, no envelope; the reason never in the log', async () => {
    const res = await (await rapporteur()).post<{ documentId: string }>(path(scenario.caseFileId, CHANNEL), {
      partyIds: [unrepresented],
      channel: 'CLERK',
      reason: `${REASON}\n${HOSTILE}`,
      secret,
    });
    expect(res.status, describeResponse(res)).toBe(200);
    const documentId = (res.data as { documentId: string }).documentId;
    expect(await one(`SELECT "docType", visibility::text AS visibility FROM "Document" WHERE id = $1`, [documentId])).toEqual({ docType: 'ORDER', visibility: 'DEPOSITOR_AND_COURT' });
    expect(await stored<{ act: string; reason: string; channel: string; partyIds: string[] }>(documentId)).toMatchObject({
      act: 'SERVICE_CHANNEL',
      reason: `${REASON}\n${HOSTILE}`,
      channel: 'CLERK',
      partyIds: [unrepresented],
    });
    const signers = await sql<{ signerUserId: string }>(`SELECT s."signerUserId" FROM "Signature" s JOIN "SignatureCircle" c ON c.id = s."circleId" WHERE c."documentId" = $1`, [documentId]);
    expect(signers).toEqual([{ signerUserId: scenario.users.rapporteur.id }]);
    const orders = await sql<{ id: string; partyId: string; channel: string; documentId: string; orderedByUserId: string }>(
      `SELECT id, "partyId", channel::text AS channel, "documentId", "orderedByUserId" FROM "ServiceChannelOrder" WHERE "caseFileId" = $1`,
      [scenario.caseFileId],
    );
    expect(orders.map(({ id: _id, ...rest }) => rest)).toEqual([{ partyId: unrepresented, channel: 'CLERK', documentId, orderedByUserId: scenario.users.rapporteur.id }]);
    const ordered = (await events('case.service.channel-ordered')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(ordered.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, documentId, orderId: orders[0]?.id, partyId: unrepresented, channel: 'CLERK' }]);
    expect(ordered.map((e) => e.legalBasis)).toEqual([{ kind: 'LAW', law: '58.25', articles: [83] }]);
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${REASON.slice(0, 15)}%`])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE '%script%'`)).toBe(0);
    // No envelope of its own: the next summons uses it.
    expect((await envelopesOf(scenario.caseFileId, 'READY')).find((e) => e.partyId === unrepresented)?.channel).toBe('BAILIFF');
  });

  it('the next summons of that party uses the channel ordered', async () => {
    const res = await (await rapporteur()).post(path(scenario.caseFileId, REISSUE), { partyIds: [unrepresented], secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(scenario.caseFileId, 'READY')).find((e) => e.partyId === unrepresented)?.channel).toBe('CLERK');
  });

  it('an order given before the summons governs it: registered mail for the defendant, the plaintiff by the law', async () => {
    const f = await freshFile();
    const order = await (await rapporteur()).post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel: 'REGISTERED_MAIL', reason: REASON, secret });
    expect(order.status, describeResponse(order)).toBe(200);
    const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(f.id)).map((e) => [e.partyId, e.channel])).toEqual([
      [f.plaintiff, 'BAILIFF'],
      [f.defendant, 'REGISTERED_MAIL'],
    ]);
  });

  it('orders the electronic account for a party who has one', async () => {
    const res = await (await rapporteur()).post(path(scenario.caseFileId, CHANNEL), { partyIds: [electronic], channel: 'ELECTRONIC', reason: REASON, secret });
    expect(res.status, describeResponse(res)).toBe(200);
  });
});

describe('the template of the summons (art. 81, memo row 46)', () => {
  const record = (answering: boolean): SummonsRecord => ({
    act: 'SUMMONS',
    caseFileId: randomUUID(),
    orderDocumentId: randomUUID(),
    reissue: false,
    caseNumber: '12/8201/2026',
    nationalRef: 'NR-1',
    subject: HOSTILE,
    court: 'المحكمة الابتدائية التجارية بالدار البيضاء',
    seat: HOSTILE,
    hearing: { id: randomUUID(), startsAt: new Date('2027-01-12T09:30:00.000Z').toISOString(), room: HOSTILE },
    addressee: { partyId: randomUUID(), name: HOSTILE, side: answering ? 'DEFENDANT' : 'PLAINTIFF' },
    plaintiffs: [{ name: HOSTILE, addresses: [{ kind: 'REGISTERED_OFFICE', value: HOSTILE }] }],
    defendants: [{ name: 'شركة باء للصناعة', addresses: [{ kind: 'DOMICILE', value: ADDRESS }] }],
    answering,
    application: answering ? { documentId: randomUUID(), sha256: 'a'.repeat(64) } : null,
    channel: 'BAILIFF',
    code: 'ABCD-EFGH-JKMN-PQRS-TVWX',
    issuedByUserId: randomUUID(),
    at: new Date().toISOString(),
  });

  it('escapes every value of the file, placeholders included', () => {
    const html = documentHtml(summonsPrintInput(record(true)));
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&#123;&#123;code&#125;&#125;');
  });

  it('carries the five particulars of art. 81 and the summons code; the copy and the notice of art. 101 for the other side alone', () => {
    const html = documentHtml(summonsPrintInput(record(true)));
    for (const text of ['شركة باء للصناعة', ADDRESS, '12/8201/2026', 'المحكمة الابتدائية التجارية بالدار البيضاء', 'ABCD-EFGH-JKMN-PQRS-TVWX', t('documents.summons.electDomicile'), t('documents.summons.briefs')]) {
      expect(html, text).toContain(text);
    }
    const plaintiff = documentHtml(summonsPrintInput(record(false)));
    expect(plaintiff).toContain(t('documents.summons.electDomicile'));
    expect(plaintiff).not.toContain(t('documents.summons.briefs'));
  });
});

describe('the case page (plan decision 7; conception rows ت-076, ت-077 and ت-186)', () => {
  /** Every element of the rendered tree whose props carry `code`, and every string it shows. */
  function walk(tree: unknown): { buttons: Record<string, unknown>[]; texts: string[] } {
    const buttons: Record<string, unknown>[] = [];
    const texts: string[] = [];
    const seen = new Set<unknown>();
    const visit = (node: unknown): void => {
      if (typeof node === 'string') {
        texts.push(node);
        return;
      }
      if (node === null || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (isValidElement(node)) {
        const props = node.props as Record<string, unknown>;
        if (typeof props.code === 'string' && typeof props.kind === 'string') buttons.push(props);
        Object.values(props).forEach(visit);
        return;
      }
      for (const v of Object.values(node as Record<string, unknown>)) if (typeof v === 'object' || typeof v === 'string') visit(v);
    };
    visit(tree);
    return { buttons, texts };
  }

  it('puts the summons on the action bar of the rapporteur, with each party and its channel', async () => {
    const f = await freshFile();
    const outcome: PageOutcome = await renderPage(CASE_PAGE, await rapporteur(), `/cases/${f.id}`, { caseId: f.id });
    if (outcome.kind !== 'rendered') throw new Error(outcome.kind);
    const summons = walk(outcome.tree).buttons.filter((b) => b.code === SUMMONS);
    expect(summons).toHaveLength(1);
    expect(summons[0]).toMatchObject({ kind: 'summons', label: t('actions.case.summons.order.label') });
    expect((summons[0]?.summonsParties as { id: string; channel: string }[]).map((p) => [p.id, p.channel])).toEqual([
      [f.plaintiff, 'BAILIFF'],
      [f.defendant, 'BAILIFF'],
    ]);
  });

  it('gives the rapporteur «إعادة الاستدعاء» and «الأمر بالتبليغ بطريقة أخرى» beside each party, and marks the parties served electronically', async () => {
    const outcome: PageOutcome = await renderPage(CASE_PAGE, await rapporteur(), `/cases/${scenario.caseFileId}`, { caseId: scenario.caseFileId });
    if (outcome.kind !== 'rendered') throw new Error(outcome.kind);
    const { buttons, texts } = walk(outcome.tree);
    const parties = [scenario.plaintiffPartyId, scenario.defendantPartyId, unrepresented, electronic];
    for (const [code, kind] of [
      [REISSUE, 'summons-reissue'],
      [CHANNEL, 'order-channel'],
    ] as const) {
      const perParty = buttons.filter((b) => b.code === code && Array.isArray(b.fixedPartyIds));
      expect(perParty.map((b) => (b.fixedPartyIds as string[])[0]).sort(), code).toEqual([...parties].sort());
      for (const b of perParty) expect(b, code).toMatchObject({ kind, label: t(`actions.${code}.label`) });
    }
    // The electronic account is not offered for the party who has none (plan decision 5).
    const forUnrepresented = buttons.find((b) => b.code === CHANNEL && (b.fixedPartyIds as string[] | undefined)?.[0] === unrepresented);
    expect(forUnrepresented?.channels).toEqual(['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']);
    // Counsel's two accounts and the accepting litigant are served electronically; the party now ordered by the clerk is not.
    expect(texts.filter((s) => s === t('case.parties.electronic'))).toHaveLength(3);
  });

  it('gives counsel neither the buttons nor the marks', async () => {
    const outcome: PageOutcome = await renderPage(CASE_PAGE, await as(scenario.users.defenseLawyer), `/cases/${scenario.caseFileId}`, { caseId: scenario.caseFileId });
    if (outcome.kind !== 'rendered') throw new Error(outcome.kind);
    const { buttons, texts } = walk(outcome.tree);
    expect(buttons.filter((b) => [SUMMONS, REISSUE, CHANNEL].includes(b.code as string))).toEqual([]);
    expect(texts.filter((s) => s === t('case.parties.electronic'))).toHaveLength(0);
  });
});

// Review of lot 4و (docs/security/phase-3-lot4و-review.md), written before the fixes.
describe('review of lot 4و', () => {
  it('refuses «إعادة الاستدعاء» and «الأمر بالتبليغ بطريقة أخرى» in an appeal file, and nothing is written (finding 1)', async () => {
    const f = await freshFile({ kind: 'APPEAL', status: 'IN_NOTIFICATION' });
    const before = await trace(f.id);
    const reissue = await (await rapporteur()).post(path(f.id, REISSUE), { partyIds: [f.defendant], secret });
    expect([403, 404, 409], describeResponse(reissue)).toContain(reissue.status);
    for (const status of ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION']) {
      const g = status === 'IN_NOTIFICATION' ? f : await freshFile({ kind: 'APPEAL' });
      const res = await (await rapporteur()).post(path(g.id, CHANNEL), { partyIds: [g.defendant], channel: 'CLERK', reason: REASON, secret });
      expect([403, 404, 409], `${status}: ${describeResponse(res)}`).toContain(res.status);
      expect(await count(`SELECT count(*) FROM "ServiceChannelOrder" WHERE "caseFileId" = $1`, [g.id]), status).toBe(0);
    }
    expect(await trace(f.id)).toEqual(before);
  });

  it('lists the guarantor under a heading of his own, never among the defendants (finding 2)', async () => {
    const f = await freshFile();
    const guarantor = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'GUARANTOR', 'NATURAL', 'كفيل للاختبار', 3)`, [guarantor, f.id]);
    const res = await (await rapporteur()).post(path(f.id, SUMMONS), { secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const envelopes = await envelopesOf(f.id);
    expect(envelopes).toHaveLength(3);
    for (const e of envelopes) {
      const r = await stored<SummonsRecord>(e.documentId ?? '');
      expect(r.plaintiffs.map((p) => p.name), e.partyId).toEqual(['شركة سين']);
      expect(r.defendants.map((p) => p.name), e.partyId).toEqual(['شركة عين']);
      expect(r.guarantors?.map((p) => p.name), e.partyId).toEqual(['كفيل للاختبار']);
      const html = documentHtml(summonsPrintInput(r));
      expect(html).toContain(t('documents.summons.guarantors.one'));
      expect(html).toContain(t('documents.summons.defendants.one'));
    }
  });

  it('names each group of the printed summons by the number of its parties, and prints a summons filed before the guarantors had a group (finding 2)', () => {
    const person = (name: string) => ({ name, addresses: [] });
    const base: SummonsRecord = {
      act: 'SUMMONS',
      caseFileId: randomUUID(),
      orderDocumentId: randomUUID(),
      reissue: false,
      caseNumber: '12/8201/2026',
      nationalRef: 'NR-1',
      subject: null,
      court: 'المحكمة الابتدائية التجارية بالدار البيضاء',
      seat: 'الدار البيضاء',
      hearing: { id: randomUUID(), startsAt: new Date('2027-01-12T09:30:00.000Z').toISOString(), room: 'القاعة 4' },
      addressee: { partyId: randomUUID(), name: 'شركة باء', side: 'DEFENDANT' },
      plaintiffs: [person('أ'), person('ب')],
      defendants: [person('ج'), person('د'), person('هـ')],
      guarantors: [],
      answering: false,
      application: null,
      channel: 'BAILIFF',
      code: 'ABCD-EFGH-JKMN-PQRS-TVWX',
      issuedByUserId: randomUUID(),
      at: new Date().toISOString(),
    };
    const html = documentHtml(summonsPrintInput(base));
    expect(html).toContain(t('documents.summons.claimants.two'));
    expect(html).toContain(t('documents.summons.defendants.many'));
    expect(html).not.toContain(t('documents.summons.guarantors.one'));
    const { guarantors: _g, ...older } = base;
    expect(() => documentHtml(summonsPrintInput(older as SummonsRecord))).not.toThrow();
  });

  it('keeps a superseded envelope superseded, for every role (finding 5)', async () => {
    const superseded = await envelopesOf(scenario.caseFileId, 'SUPERSEDED');
    expect(superseded.length).toBeGreaterThan(0);
    const id = superseded[0]!.id;
    for (const status of ['READY', 'DISPATCHED']) {
      await expect(runtime().query(`UPDATE "Envelope" SET status = $2::"EnvelopeStatus" WHERE id = $1`, [id, status]), status).rejects.toThrow(/Envelope_summons_guard/);
      await expect(sql(`UPDATE "Envelope" SET status = $2::"EnvelopeStatus" WHERE id = $1`, [id, status]), status).rejects.toThrow(/Envelope_summons_guard/);
    }
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "Envelope" WHERE id = $1`, [id])).status).toBe('SUPERSEDED');
  });

  it('never changes nor removes the hash of a summons code once set, for every role (finding 5)', async () => {
    const [envelope] = await envelopesOf(scenario.caseFileId, 'READY');
    const id = envelope!.id;
    const hash = envelope!.summonsCodeHash;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    for (const value of ['b'.repeat(64), null]) {
      await expect(runtime().query(`UPDATE "Envelope" SET "summonsCodeHash" = $2 WHERE id = $1`, [id, value]), String(value)).rejects.toThrow(/Envelope_summons_guard/);
      await expect(sql(`UPDATE "Envelope" SET "summonsCodeHash" = $2 WHERE id = $1`, [id, value]), String(value)).rejects.toThrow(/Envelope_summons_guard/);
    }
    expect((await one<{ h: string }>(`SELECT "summonsCodeHash" AS h FROM "Envelope" WHERE id = $1`, [id])).h).toBe(hash);
  });

  it('ties the party of an order of another channel to the order’s own file (finding 5)', async () => {
    const order = await one<{ documentId: string; orderedByUserId: string }>(`SELECT "documentId", "orderedByUserId" FROM "ServiceChannelOrder" WHERE "caseFileId" = $1 LIMIT 1`, [scenario.caseFileId]);
    const other = await freshFile();
    await expect(
      sql(
        `INSERT INTO "ServiceChannelOrder" (id, "caseFileId", "partyId", channel, "documentId", "orderedByUserId", "orderedAt") VALUES ($1, $2, $3, 'CLERK', $4, $5, now())`,
        [randomUUID(), scenario.caseFileId, other.defendant, order.documentId, order.orderedByUserId],
      ),
    ).rejects.toThrow(/ServiceChannelOrder_partyId_caseFileId_fkey/);
  });

  it('summons once when two summons orders run at once: one succeeds, one envelope per party (finding 6)', async () => {
    const f = await freshFile();
    const client = await rapporteur();
    const results = await Promise.all([client.post(path(f.id, SUMMONS), { secret }), client.post(path(f.id, SUMMONS), { secret })]);
    expect(results.filter((r) => r.status === 200), results.map(describeResponse).join(' | ')).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) expect([403, 409], describeResponse(r)).toContain(r.status);
    expect(await envelopesOf(f.id)).toHaveLength(2);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.summons.ordered'`, [f.id])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'SUMMONS'`, [f.id])).toBe(2);
  });

  it('an order of another channel racing the summons: both succeed, one envelope per party, by the channel of the act that came first (finding 6)', async () => {
    const f = await freshFile();
    const client = await rapporteur();
    const [summons, order] = await Promise.all([
      client.post(path(f.id, SUMMONS), { secret }),
      client.post(path(f.id, CHANNEL), { partyIds: [f.defendant], channel: 'CLERK', reason: REASON, secret }),
    ]);
    expect(summons.status, describeResponse(summons)).toBe(200);
    expect(order.status, describeResponse(order)).toBe(200);
    const envelopes = await envelopesOf(f.id);
    expect(envelopes.map((e) => e.partyId)).toEqual([f.plaintiff, f.defendant]);
    expect(['BAILIFF', 'CLERK']).toContain(envelopes[1]?.channel);
    expect(await count(`SELECT count(*) FROM "ServiceChannelOrder" WHERE "caseFileId" = $1`, [f.id])).toBe(1);
  });
});
