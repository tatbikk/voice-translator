// Phase 3, lot «سجل الأعطال والشهادة الورقية», step 2, written before the code: the paper certificate the
// notification office records when it comes back (art. 85; arts. 83, 84 and 86; decisions 105 and 137; RV-01;
// open question 96), and «طيات مرجوعة بتعذر».
//   - «شهادة ورقية منتظرة» is derived from the envelopes dispatched by the clerk, the administrative way or
//     registered mail, without a certificate;
//   - the notification clerk of the file's court alone records it, for an envelope of this file dispatched by a
//     paper channel and not yet certified; never twice, not even two at once;
//   - the certificate carries what art. 85 requires for its outcome, the date and hour of the delivery or of the
//     refusal (not in the future, not before the dispatch), the agent's signature, and its scan (PDF or image);
//     otherwise nothing is written;
//   - «سلم» establishes the party's service of a summons and opens what the service of the envelope opens (the
//     warning's limit from the day of delivery); «رفض التسلم» opens the tenth day (art. 85); «تعذر التبليغ», on
//     one of its two grounds, establishes the party's failed service (art. 86) and the envelope appears in
//     «طيات مرجوعة بتعذر», which no one outside the court sees;
//   - the scan joins the file; the events carry no name nor identity number.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { storeDocument } from '@/server/documents/service';
import { failedReturns, awaitingCertificates } from '@/server/offices/service';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createCourt, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { jpegBytes, pdfBytes, zipBytes } from '../helpers/samples';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

let scenario!: CaseScenario;
let clerk!: TestUser;
let otherCourtClerk!: TestUser;
let clerkSecret!: string;

const PAPER = 'case.certificate.record-paper';
type Outcome = 'served' | 'refused' | 'failed';

const RECIPIENT = 'سعيد المتسلم';
const ID_NUMBER = 'BK123456';

function expectStatusCode(res: ApiResponse, status: number, code: string): void {
  expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code });
}

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

/** A fresh file of the scenario's court, in notification, with one defendant. */
async function freshFile(status = 'IN_NOTIFICATION'): Promise<{ id: string; defendant: string; plaintiff: string }> {
  const s = await caseScenario({ status });
  // Registered before its envelopes were dispatched (two days ago), as a real file is.
  await sql(`UPDATE "CaseFile" SET "registeredAt" = now() - interval '10 days', "createdAt" = now() - interval '10 days' WHERE id = $1`, [s.caseFileId]);
  return { id: s.caseFileId, defendant: s.defendantPartyId, plaintiff: s.plaintiffPartyId };
}

/** An envelope of the file, dispatched two days ago by the given channel, with its document. */
async function envelope(
  fileId: string,
  partyId: string,
  options: { channel?: string; status?: string; purpose?: string; fixedDays?: number | null } = {},
): Promise<string> {
  const doc = await storeDocument({
    caseFileId: fileId,
    bytes: pdfBytes(`summons ${randomUUID()}`),
    mediaType: 'application/pdf',
    docType: 'SUMMONS',
    // As a summons is filed: the court's alone (a summons is never open to the whole file: Document_addressee_guard).
    visibility: 'DEPOSITOR_AND_COURT',
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    depositedByUserId: null,
    depositedByPartyId: null,
  });
  const id = randomUUID();
  const status = options.status ?? 'DISPATCHED';
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "fixedDays", "createdAt")
     VALUES ($1, $2, $3, $4, $5::"EnvelopeChannel", $6::"EnvelopeStatus", $7, $8, $9, now() - interval '3 days')`,
    [id, fileId, partyId, options.purpose ?? 'SUMMONS', options.channel ?? 'CLERK', status, status === 'READY' ? null : new Date(clock.now().getTime() - 2 * 86_400_000), doc.id, options.fixedDays ?? null],
  );
  return id;
}

const yesterdayAt = (hour: number) => new Date(new Date(`${addDays(moroccoDay(clock.now()), -1)}T00:00:00+01:00`).getTime() + hour * 3_600_000);

function fields(outcome: Outcome, envelopeId: string, overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const base: Record<string, string> =
    outcome === 'served'
      ? { recipientName: RECIPIENT, recipientIdNumber: ID_NUMBER, recipientCapacity: 'SELF', recipientSignature: 'SIGNED' }
      : outcome === 'refused'
        ? { recipientName: RECIPIENT, recipientIdNumber: ID_NUMBER }
        : { ground: 'MOVED' };
  const all: Record<string, string | undefined> = { name: 'certificate.pdf', envelopeId, occurredAt: yesterdayAt(10).toISOString(), agentSigned: 'true', ...base, secret: clerkSecret, ...overrides };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined));
}

/** The certificate's fields travel in one header, never in the URL (review M-3); the file's name stays in the query. */
const certificateHeader = (fields: Record<string, string>) => Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
const record = (client: Client, fileId: string, outcome: Outcome, query: Record<string, string>, bytes: Uint8Array = pdfBytes('paper certificate')) => {
  const { name, ...fields } = query;
  return client.post(`/api/v1/cases/${fileId}/uploads/${PAPER}.${outcome}`, undefined, {
    query: name === undefined ? {} : { name },
    rawBody: Buffer.from(bytes),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': certificateHeader(fields) },
  });
};

/** What a certificate writes, to check that a refusal wrote none of it. */
async function trace(fileId: string, envelopeId: string): Promise<unknown> {
  return {
    envelope: await one(`SELECT status::text, "servedAt" FROM "Envelope" WHERE id = $1`, [envelopeId]),
    certificates: await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [envelopeId]),
    documents: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'DELIVERY_CERTIFICATE'`, [fileId]),
    limits: await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [fileId]),
    parties: await sql(`SELECT id, facts FROM "CaseParty" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    status: (await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [fileId])).status,
  };
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null }>(`SELECT role, "courtId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

beforeAll(async () => {
  loadRuleTables();
  trackSensitive('name', RECIPIENT);
  trackSensitive('reference', ID_NUMBER);
  scenario = await caseScenario({ status: 'IN_NOTIFICATION' });
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'paper-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  const other = await createCourt();
  otherCourtClerk = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: other.id }], label: 'paper-other-clerk' });
}, 120_000);

describe('«شهادة ورقية منتظرة» (RV-01)', () => {
  it('is derived from an envelope dispatched by a paper channel without a certificate, and from no other', async () => {
    const f = await freshFile();
    await envelope(f.id, f.defendant, { channel: 'ELECTRONIC' });
    await envelope(f.id, f.defendant, { channel: 'BAILIFF' });
    await envelope(f.id, f.defendant, { channel: 'CLERK', status: 'READY' });
    expect((await caseSnapshot(f.id, clock.now()))?.facts).not.toContain('PAPER_CERTIFICATE_PENDING');
    for (const channel of ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL']) {
      const g = await freshFile();
      await envelope(g.id, g.defendant, { channel });
      expect((await caseSnapshot(g.id, clock.now()))?.facts, channel).toContain('PAPER_CERTIFICATE_PENDING');
    }
  });
});

describe('who records a paper certificate, and for which envelope', () => {
  it('nobody but the notification clerk of the file\'s court, and a refusal writes nothing', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.defenseLawyer, otherCourtClerk, scenario.users.bailiff]) {
      const res = await record(await as(user), f.id, 'served', fields('served', e));
      expect([403, 404], `${user.id}: ${describeResponse(res)}`).toContain(res.status);
    }
    expect(await trace(f.id, e)).toEqual(before);
  });

  it('refuses an envelope not dispatched by a paper channel, not dispatched, of another file, or unknown', async () => {
    const f = await freshFile();
    const g = await freshFile();
    await envelope(f.id, f.defendant); // the file awaits a paper certificate
    const electronic = await envelope(f.id, f.defendant, { channel: 'ELECTRONIC' });
    const bailiff = await envelope(f.id, f.defendant, { channel: 'BAILIFF' });
    const ready = await envelope(f.id, f.defendant, { status: 'READY' });
    const foreign = await envelope(g.id, g.defendant);
    const client = await as(clerk);
    for (const [label, e] of Object.entries({ electronic, bailiff, ready, foreign, unknown: randomUUID() })) {
      const res = await record(client, f.id, 'served', fields('served', e));
      expect({ label, status: res.status, code: res.code }, describeResponse(res)).toEqual({ label, status: 409, code: 'ENVELOPE_NOT_AWAITING_CERTIFICATE' });
    }
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = ANY($1::uuid[])`, [[electronic, bailiff, ready, foreign]])).toBe(0);
  });

  it('refuses a certificate missing what art. 85 requires for its outcome, and writes nothing', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    const client = await as(clerk);
    const cases: [Outcome, Record<string, string | undefined>][] = [
      ['served', { recipientName: undefined }],
      ['served', { recipientCapacity: undefined }],
      ['served', { recipientCapacity: 'NEIGHBOUR' }],
      ['served', { recipientSignature: undefined }],
      ['served', { agentSigned: undefined }],
      ['served', { agentSigned: 'false' }],
      ['served', { occurredAt: undefined }],
      ['served', { occurredAt: 'yesterday' }],
      ['refused', { recipientName: undefined }],
      ['refused', { recipientIdNumber: undefined }],
      ['failed', { ground: undefined }],
      ['failed', { ground: 'ABSENT' }],
      ['failed', { agentSigned: undefined }],
      ['served', { envelopeId: undefined }],
    ];
    for (const [outcome, overrides] of cases) {
      const res = await record(client, f.id, outcome, fields(outcome, e, overrides));
      expect({ outcome, overrides, status: res.status, code: res.code }, describeResponse(res)).toMatchObject({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(f.id, e)).toEqual(before);
  });

  it('takes no personal data from the URL: a name or an identity number in the query is refused, and nothing is written (review M-3)', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    const res = await (await as(clerk)).post(`/api/v1/cases/${f.id}/uploads/${PAPER}.served`, undefined, {
      query: fields('served', e),
      rawBody: Buffer.from(pdfBytes('paper certificate')),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(res.status, describeResponse(res)).not.toBe(200);
    expect(await trace(f.id, e)).toEqual(before);
  });

  it('refuses a date in the future or before the dispatch', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    const client = await as(clerk);
    const future = new Date(clock.now().getTime() + 3_600_000).toISOString();
    const beforeDispatch = new Date(clock.now().getTime() - 5 * 86_400_000).toISOString();
    for (const occurredAt of [future, beforeDispatch]) {
      expectStatusCode(await record(client, f.id, 'served', fields('served', e, { occurredAt })), 422, 'INVALID_INPUT');
    }
    expect(await trace(f.id, e)).toEqual(before);
  });

  it('accepts a PDF or an image of the certificate, nothing else', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    const client = await as(clerk);
    const zip = await record(client, f.id, 'served', fields('served', e, { name: 'certificate.pdf' }), zipBytes([{ name: 'a.txt', data: new TextEncoder().encode('x') }]));
    expect([415, 422], describeResponse(zip)).toContain(zip.status);
    const empty = await record(client, f.id, 'served', fields('served', e), new Uint8Array());
    expect([415, 422], describeResponse(empty)).toContain(empty.status);
    expect(await trace(f.id, e)).toEqual(before);
    const image = await record(client, f.id, 'served', fields('served', e, { name: 'certificate.jpg' }), jpegBytes());
    expect(image.status, describeResponse(image)).toBe(200);
  });
});

describe('the three outcomes (art. 85 and 86; decision 105)', () => {
  it('«سلم»: the summons served, the scan joins the file, the events name no one; the only defendant served moves the file to preparation', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const occurredAt = yesterdayAt(10);
    const { result, events } = await capturingEvents(async () => record(await as(clerk), f.id, 'served', fields('served', e, { occurredAt: occurredAt.toISOString() })));
    expect(result.status, describeResponse(result)).toBe(200);
    const row = await one<{ status: string; servedAt: Date }>(`SELECT status::text, "servedAt" FROM "Envelope" WHERE id = $1`, [e]);
    expect(row.status).toBe('SERVED');
    expect(row.servedAt.getTime()).toBe(occurredAt.getTime());
    const certificate = await one<{ source: string; outcome: string; documentId: string | null; recordedByUserId: string }>(
      `SELECT source, outcome, "documentId", "recordedByUserId" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`,
      [e],
    );
    expect(certificate).toMatchObject({ source: 'PAPER', outcome: 'SERVED', recordedByUserId: clerk.id });
    expect(certificate.documentId).not.toBeNull();
    expect((await one<{ docType: string; visibility: string }>(`SELECT "docType", visibility::text FROM "Document" WHERE id = $1`, [certificate.documentId])).docType).toBe('DELIVERY_CERTIFICATE');
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVED');
    expect((await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('IN_PREPARATION');
    expect(JSON.stringify(events)).not.toContain(RECIPIENT);
    expect(JSON.stringify(events)).not.toContain(ID_NUMBER);
  });

  it('a second certificate of the same envelope, even two at once, is refused', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.plaintiff);
    const client = await as(clerk);
    const results = await Promise.all([record(client, f.id, 'served', fields('served', e)), record(client, f.id, 'failed', fields('failed', e))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [e])).toBe(1);
    // The file awaits no paper certificate any more: the act itself is no longer granted.
    expectStatusCode(await record(client, f.id, 'served', fields('served', e)), 403, 'FORBIDDEN');
  });

  it('«رفض التسلم»: opens the tenth day after the refusal (art. 85), the party not yet served', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const refusedAt = yesterdayAt(11);
    const res = await record(await as(clerk), f.id, 'refused', fields('refused', e, { occurredAt: refusedAt.toISOString() }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await one<{ status: string }>(`SELECT status::text FROM "Envelope" WHERE id = $1`, [e])).status).toBe('REFUSED');
    const limit = await one<{ lastDay: string; partyId: string }>(`SELECT "lastDay", "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'DEEMED_SERVICE_AFTER_REFUSAL'`, [f.id]);
    expect(limit).toEqual({ lastDay: addDays(moroccoDay(refusedAt), 10), partyId: f.defendant });
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).not.toContain('SERVED');
  });

  it('«تعذر التبليغ»: the party\'s service failed, on its ground; the envelope is in «طيات مرجوعة بتعذر» of its court alone', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const res = await record(await as(clerk), f.id, 'failed', fields('failed', e, { ground: 'UNKNOWN_AT_ADDRESS' }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await one<{ status: string }>(`SELECT status::text FROM "Envelope" WHERE id = $1`, [e])).status).toBe('FAILED_UNKNOWN');
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).toContain('SERVICE_FAILED');
    const court = (await one<{ courtId: string }>(`SELECT "courtId" FROM "CaseFile" WHERE id = $1`, [f.id])).courtId;
    const context = { mode: 'demo' as const, demoToolsEnabled: true, now: clock.now() };
    const mine = await failedReturns(await subjectOf(clerk), court, context);
    expect(mine.rows.find((r) => r.id === e)).toMatchObject({ caseFileId: f.id, status: 'FAILED_UNKNOWN' });
    const theirs = await failedReturns(await subjectOf(otherCourtClerk), court, context);
    expect(theirs.rows).toEqual([]);
  });

  it('a warning served on paper opens its limit from the day of delivery, the days the judge fixed; the party is not marked served', async () => {
    const f = await freshFile('RAPPORTEUR_ASSIGNED');
    const e = await envelope(f.id, f.plaintiff, { purpose: 'CURE_DEFECTS', fixedDays: 10 });
    const deliveredAt = yesterdayAt(9);
    const res = await record(await as(clerk), f.id, 'served', fields('served', e, { occurredAt: deliveredAt.toISOString() }));
    expect(res.status, describeResponse(res)).toBe(200);
    const limit = await one<{ lastDay: string; partyId: string }>(`SELECT "lastDay", "partyId" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "ruleCode" = 'CURE_DEFECTS'`, [f.id]);
    expect(limit.partyId).toBe(f.plaintiff);
    expect(limit.lastDay >= addDays(moroccoDay(deliveredAt), 10)).toBe(true);
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.plaintiff])).facts).not.toContain('SERVED');
  });
});

describe('«شهادات ورقية منتظرة» at the notification office', () => {
  it('lists the paper envelopes of its court awaiting their certificate, and none of another court', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant, { channel: 'REGISTERED_MAIL' });
    const court = (await one<{ courtId: string }>(`SELECT "courtId" FROM "CaseFile" WHERE id = $1`, [f.id])).courtId;
    const context = { mode: 'demo' as const, demoToolsEnabled: true, now: clock.now() };
    const page = await awaitingCertificates(await subjectOf(clerk), court, context);
    expect(page.rows.some((r) => r.id === e)).toBe(true);
    expect((await awaitingCertificates(await subjectOf(otherCourtClerk), court, context)).rows).toEqual([]);
  });
});

describe('lot 6ب: the clerk signs the paper certificate (F3-20), and the visa of a territorial collectivity (art. 84)', () => {
  it('without the clerk’s secret, or with a wrong one, nothing is written', async () => {
    const f = await freshFile();
    const e = await envelope(f.id, f.defendant);
    const before = await trace(f.id, e);
    const client = await as(clerk);
    for (const secret of [undefined, 'Wrong-secret-2026']) {
      expectStatusCode(await record(client, f.id, 'served', fields('served', e, { secret })), 422, 'SIGNING_SECRET_INVALID');
    }
    expect(await trace(f.id, e)).toEqual(before);
  });

  it('«سلم» to a territorial collectivity needs the visa; a visa for another party is refused', async () => {
    const f = await freshFile();
    await sql(`UPDATE "CaseParty" SET "personKind" = 'PUBLIC', "publicEntityKind" = 'LOCAL_AUTHORITY' WHERE id = $1`, [f.defendant]);
    const e = await envelope(f.id, f.defendant);
    const other = await envelope(f.id, f.plaintiff);
    const before = await trace(f.id, e);
    const client = await as(clerk);
    expectStatusCode(await record(client, f.id, 'served', fields('served', e, { recipientCapacity: 'LEGAL_REPRESENTATIVE' })), 422, 'INVALID_INPUT');
    expect(await trace(f.id, e)).toEqual(before);
    expectStatusCode(await record(client, f.id, 'served', fields('served', other, { localAuthorityVisa: 'COUNCIL_PRESIDENT' })), 422, 'INVALID_INPUT');
    const res = await record(client, f.id, 'served', fields('served', e, { recipientCapacity: 'LEGAL_REPRESENTATIVE', localAuthorityVisa: 'DIRECTOR_GENERAL' }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await one<{ localAuthorityVisa: string }>(`SELECT "localAuthorityVisa" FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [e])).localAuthorityVisa).toBe('DIRECTOR_GENERAL');
  });
});
