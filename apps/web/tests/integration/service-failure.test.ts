// Phase 3, lot 6ج, written before the code: the tenth day after a refusal (art. 85), the address looked up in the national
// identity card's database (arts. 86 and 610; decision 105), the minutes of impossible service (art. 86, third
// paragraph) and its exhaustion (art. 86, fourth paragraph).
//   - the worker deems served, on the tenth day after a refusal the rapporteur drew, the party of the summons, once, and
//     opens its time to appear from that day; never before it, never for a refusal not drawn;
//   - only the file's rapporteur looks the address up, for a party whose service failed, once; the source answers a full
//     card number only; the address found is added to the party, marked as from that database; the events carry
//     neither the address nor the number;
//   - only the notification clerk of the file's court writes the minutes, signed, after the look-up, once per party;
//     the worker prints them from the procedures recorded and joins them to the file;
//   - only the rapporteur establishes exhaustion, signed, for a party not served; the file leaves notification once
//     every defendant is served, deemed served or exhausted;
//   - the source of addresses passes its contract.
// Review of the lot (R6C-1 to R6C-3), written before their fixes:
//   - a party without a full card number to look up (none, malformed, a legal person) is not looked up: the database is
//     not asked and the look-up is recorded as impossible, never as «no address found»;
//   - the tenth day runs from the date of each refusal, never from another refusal of the party nor from a limit
//     extended by an outage (decision 78);
//   - no minutes and no exhaustion while a summons of the party is pending (dispatched, or a refusal awaiting its tenth
//     day); the worker deems served no party whose service was exhausted.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay } from '@mahkama/core';
import { runDeemedServices } from '@/server/cases/deemed';
import { clock } from '@/server/clock';
import { storeDocument } from '@/server/documents/service';
import { ADDRESS_SOURCE_CONTRACT } from '@/server/registers/national-id-contract';
import { nationalIdDatabase, setNationalIdDatabaseForTests } from '@/server/registers/national-id';
import { lookupResultKey } from '@/server/cases/service-failure';
import { login } from '../helpers/auth';
import { caseScenario } from '../helpers/cases';
import { capturingEvents, count, one, owner, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

const CARD = 'BJ998877';
const ADDRESS = 'زنقة العنوان الاحتياطي رقم 4 الدار البيضاء';

let clerk!: TestUser;
let clerkSecret!: string;

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

function expectRefused(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(400);
  expect(res.status, describeResponse(res)).toBeLessThan(500);
}

const daysAgo = (days: number) => new Date(clock.now().getTime() - days * 86_400_000);

interface File {
  id: string;
  defendant: string;
  plaintiff: string;
  rapporteur: TestUser;
  otherRapporteur: TestUser;
  secret: string;
}

/** A file of the scenario's court in notification; its only defendant's summons dispatched on paper `dispatchedDaysAgo` days ago. */
async function freshFile(dispatchedDaysAgo = 20): Promise<File & { envelopeId: string }> {
  const s = await caseScenario({ status: 'IN_NOTIFICATION' });
  const secret = await giveSigningSecret(s.users.rapporteur.id, 'Rapporteur-secret-2026');
  await sql(`UPDATE "CaseFile" SET "registeredAt" = now() - interval '40 days', "createdAt" = now() - interval '40 days' WHERE id = $1`, [s.caseFileId]);
  const doc = await storeDocument({
    caseFileId: s.caseFileId,
    bytes: pdfBytes(`summons ${randomUUID()}`),
    mediaType: 'application/pdf',
    docType: 'SUMMONS',
    visibility: 'DEPOSITOR_AND_COURT',
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    depositedByUserId: null,
    depositedByPartyId: null,
  });
  const envelopeId = randomUUID();
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "createdAt")
     VALUES ($1, $2, $3, 'SUMMONS', 'CLERK', 'DISPATCHED', $4, $5, $4)`,
    [envelopeId, s.caseFileId, s.defendantPartyId, daysAgo(dispatchedDaysAgo), doc.id],
  );
  return { id: s.caseFileId, defendant: s.defendantPartyId, plaintiff: s.plaintiffPartyId, rapporteur: s.users.rapporteur, otherRapporteur: s.users.otherRapporteur, secret, envelopeId };
}

/** Another summons of the file's defendant, on paper, in the given status. */
async function anotherSummons(f: File, status: string, dispatchedDaysAgo: number): Promise<string> {
  const doc = await storeDocument({
    caseFileId: f.id,
    bytes: pdfBytes(`summons ${randomUUID()}`),
    mediaType: 'application/pdf',
    docType: 'SUMMONS',
    visibility: 'DEPOSITOR_AND_COURT',
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    depositedByUserId: null,
    depositedByPartyId: null,
  });
  const envelopeId = randomUUID();
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "createdAt")
     VALUES ($1, $2, $3, 'SUMMONS', 'CLERK', $6::"EnvelopeStatus", $4, $5, $4)`,
    [envelopeId, f.id, f.defendant, daysAgo(dispatchedDaysAgo), doc.id, status],
  );
  return envelopeId;
}

/** The clerk files the paper certificate's scan; the rapporteur draws the given effect at the given date. */
async function certified(f: File & { envelopeId: string }, outcome: 'refused' | 'failed', occurredAt: Date): Promise<void> {
  const header = Buffer.from(JSON.stringify({ envelopeId: f.envelopeId, secret: clerkSecret }), 'utf8').toString('base64url');
  const filed = await (await as(clerk)).post(`/api/v1/cases/${f.id}/uploads/case.certificate.record-paper`, undefined, {
    query: { name: 'certificate.pdf' },
    rawBody: Buffer.from(pdfBytes('paper certificate')),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
  });
  expect(filed.status, describeResponse(filed)).toBe(200);
  // The certificate came back after the act it records.
  await sql(`ALTER TABLE "DeliveryCertificate" DISABLE TRIGGER "DeliveryCertificate_guard"`);
  await sql(`UPDATE "DeliveryCertificate" SET "recordedAt" = $2 WHERE "envelopeId" = $1`, [f.envelopeId, new Date(occurredAt.getTime() + 3_600_000)]);
  await sql(`ALTER TABLE "DeliveryCertificate" ENABLE TRIGGER "DeliveryCertificate_guard"`);
  const assessed = await (await as(f.rapporteur)).post(`/api/v1/cases/${f.id}/actions/case.certificate.assess.${outcome}`, {
    envelopeId: f.envelopeId,
    occurredAt: occurredAt.toISOString(),
    ...(outcome === 'failed' ? { ground: 'MOVED' } : {}),
    secret: f.secret,
  });
  expect(assessed.status, describeResponse(assessed)).toBe(200);
}

const factsOf = async (partyId: string) => (await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [partyId])).facts;
const statusOf = async (fileId: string) => (await one<{ status: string }>(`SELECT status::text FROM "CaseFile" WHERE id = $1`, [fileId])).status;
const act = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>) => (await as(user)).post(`/api/v1/cases/${fileId}/actions/${code}`, body);

beforeAll(async () => {
  loadRuleTables();
  trackSensitive('reference', CARD);
  trackSensitive('name', ADDRESS);
  await caseScenario({ status: 'IN_NOTIFICATION' });
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'failure-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  // The simulated database of the national identity card is written by the owner only (db-roles).
  await owner().query(`INSERT INTO "SimulatedRegistryEntry" (id, registry, key, data) VALUES (gen_random_uuid(), 'NATIONAL_ID', $1, $2::jsonb) ON CONFLICT DO NOTHING`, [
    CARD,
    JSON.stringify({ address: ADDRESS, locality: 'casablanca' }),
  ]);
}, 120_000);

describe('the tenth day after a refusal (art. 85)', () => {
  it('the worker deems the party served on the tenth day, once, and its time to appear runs from that day', async () => {
    const f = await freshFile();
    const refusedAt = daysAgo(12);
    await certified(f, 'refused', refusedAt);
    expect(await factsOf(f.defendant)).not.toContain('DEEMED_SERVED');
    await runDeemedServices(clock.now());
    expect(await factsOf(f.defendant)).toContain('DEEMED_SERVED');
    const envelope = await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId]);
    const tenth = addDays(moroccoDay(refusedAt), 10);
    expect(envelope.deemedServedAt && moroccoDay(envelope.deemedServedAt)).toBe(tenth);
    const limit = await one<{ startsAt: Date }>(`SELECT "startsAt" FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' ORDER BY "startsAt" DESC LIMIT 1`, [f.id, f.defendant]);
    expect(moroccoDay(limit.startsAt)).toBe(tenth);
    // The only defendant deemed served, the file leaves notification.
    expect(await statusOf(f.id)).toBe('IN_PREPARATION');
    // Once.
    const before = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [f.id]);
    await runDeemedServices(clock.now());
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [f.id])).toBe(before);
  });

  it('nothing before the tenth day, and nothing for a refusal the rapporteur has not drawn', async () => {
    const f = await freshFile();
    await certified(f, 'refused', daysAgo(3));
    const g = await freshFile();
    const header = Buffer.from(JSON.stringify({ envelopeId: g.envelopeId, secret: clerkSecret }), 'utf8').toString('base64url');
    expect(
      (
        await (await as(clerk)).post(`/api/v1/cases/${g.id}/uploads/case.certificate.record-paper`, undefined, {
          query: { name: 'certificate.pdf' },
          rawBody: Buffer.from(pdfBytes('paper certificate')),
          headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
        })
      ).status,
    ).toBe(200);
    await runDeemedServices(clock.now());
    expect(await factsOf(f.defendant)).not.toContain('DEEMED_SERVED');
    expect(await factsOf(g.defendant)).not.toContain('DEEMED_SERVED');
    expect((await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).deemedServedAt).toBeNull();
  });
});

describe('the tenth day of each refusal (review of the lot, R6C-2 and R6C-6)', () => {
  it('runs from the date of the refusal itself: a later refusal of the same party does not hold back the first', async () => {
    const f = await freshFile();
    const first = daysAgo(14);
    await certified(f, 'refused', first);
    const second = await anotherSummons(f, 'DISPATCHED', 8);
    await certified({ ...f, envelopeId: second }, 'refused', daysAgo(5));
    await runDeemedServices(clock.now());
    const deemed = await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId]);
    expect(deemed.deemedServedAt && moroccoDay(deemed.deemedServedAt)).toBe(addDays(moroccoDay(first), 10));
    expect((await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [second])).deemedServedAt).toBeNull();
    expect(await factsOf(f.defendant)).toContain('DEEMED_SERVED');
  });

  it('is not extended by an outage that extended the limit (decision 78)', async () => {
    const f = await freshFile();
    const refusedAt = daysAgo(12);
    await certified(f, 'refused', refusedAt);
    // The limit's last day pushed past an outage, as the outages' extension writes it.
    await sql(`UPDATE "TimeLimit" SET "lastDay" = $3 WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" = 'DEEMED_SERVICE_AFTER_REFUSAL'`, [f.id, f.defendant, addDays(moroccoDay(clock.now()), 3)]);
    await runDeemedServices(clock.now());
    const envelope = await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId]);
    expect(envelope.deemedServedAt && moroccoDay(envelope.deemedServedAt)).toBe(addDays(moroccoDay(refusedAt), 10));
  });

  it('deems served no party whose service was exhausted (R6C-3)', async () => {
    const f = await freshFile();
    await certified(f, 'refused', daysAgo(12));
    await sql(`UPDATE "CaseParty" SET facts = array_append(facts, 'SERVICE_EXHAUSTED') WHERE id = $1`, [f.defendant]);
    await runDeemedServices(clock.now());
    expect((await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).deemedServedAt).toBeNull();
    expect(await factsOf(f.defendant)).not.toContain('DEEMED_SERVED');
  });
});

describe('the tenth day of one party (lot 7: F3-35 and F3-36)', () => {
  it("meets the tenth day's limit of the party deemed served, never another party's (F3-35)", async () => {
    const f = await freshFile();
    await certified(f, 'refused', daysAgo(12));
    // A second defendant of the same file, whose refusal is three days old.
    const second = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة جيم', 7)`, [second, f.id]);
    const envelope = await anotherSummons({ ...f, defendant: second }, 'DISPATCHED', 6);
    await certified({ ...f, defendant: second, envelopeId: envelope }, 'refused', daysAgo(3));
    await runDeemedServices(clock.now());
    expect(await factsOf(f.defendant)).toContain('DEEMED_SERVED');
    const limit = await one<{ status: string }>(
      `SELECT status::text FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" = 'DEEMED_SERVICE_AFTER_REFUSAL'`,
      [f.id, second],
    );
    expect(limit.status).toBe('RUNNING');
  });

  it('deems not served a party served by a later envelope before its tenth day: no second time to appear (F3-36)', async () => {
    const f = await freshFile();
    await certified(f, 'refused', daysAgo(12));
    const later = await anotherSummons(f, 'SERVED', 8);
    await sql(`UPDATE "Envelope" SET "servedAt" = $2 WHERE id = $1`, [later, daysAgo(5)]);
    const appearances = () => count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%'`, [f.id, f.defendant]);
    const before = await appearances();
    await runDeemedServices(clock.now());
    expect((await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).deemedServedAt).toBeNull();
    expect(await appearances()).toBe(before);
  });
});

describe('a party served before its refusal (review of lot 7, R7-1)', () => {
  it('is deemed served on the tenth day of a later refusal: only a service after the refusal holds it back', async () => {
    const f = await freshFile(30);
    // The first summons served twenty days ago; the summons now refused is a later one.
    await sql(`UPDATE "Envelope" SET status = 'SERVED', "servedAt" = $2 WHERE id = $1`, [f.envelopeId, daysAgo(20)]);
    const later = await anotherSummons(f, 'DISPATCHED', 14);
    await certified({ ...f, envelopeId: later }, 'refused', daysAgo(12));
    await runDeemedServices(clock.now());
    const deemed = await one<{ deemedServedAt: Date | null }>(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [later]);
    expect(deemed.deemedServedAt).not.toBeNull();
    expect(await factsOf(f.defendant)).toContain('DEEMED_SERVED');
  });
});

describe('«الاستعلام عن العنوان» (arts. 86 and 610; decision 105)', () => {
  it('nobody but the file’s rapporteur, and only for a party whose service failed: refused, nothing written', async () => {
    const f = await freshFile();
    expectRefused(await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant }));
    await certified(f, 'failed', daysAgo(5));
    for (const user of [f.otherRapporteur, clerk]) expectRefused(await act(user, f.id, 'case.address.lookup', { partyId: f.defendant }));
    expectRefused(await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.plaintiff }));
    expectRefused(await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant, address: 'x' }));
    expect(await factsOf(f.defendant)).not.toContain('ADDRESS_LOOKED_UP');
  });

  it('found: the address is added to the party, from the identity database, marked simulated; once; the events carry neither it nor the number', async () => {
    const f = await freshFile();
    await sql(`UPDATE "CaseParty" SET "idNumber" = $2, "personKind" = 'NATURAL' WHERE id = $1`, [f.defendant, CARD]);
    await certified(f, 'failed', daysAgo(5));
    const { result, events } = await capturingEvents(() => act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant }));
    expect(result.status, describeResponse(result)).toBe(200);
    expect(result.data).toMatchObject({ found: true, result: 'FOUND' });
    const address = await one<{ value: string; source: string }>(`SELECT value, source::text FROM "PartyAddress" WHERE "partyId" = $1 AND source = 'NATIONAL_ID_DATABASE'`, [f.defendant]);
    expect(address).toEqual({ value: ADDRESS, source: 'NATIONAL_ID_DATABASE' });
    expect(await factsOf(f.defendant)).toContain('ADDRESS_LOOKED_UP');
    expect(JSON.stringify(events)).not.toContain(ADDRESS);
    expect(JSON.stringify(events)).not.toContain(CARD);
    expectRefused(await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant }));
  });

  it('not found: a full card number the database does not hold: nothing added, the look-up recorded as done, «not found»', async () => {
    const f = await freshFile();
    await sql(`UPDATE "CaseParty" SET "idNumber" = 'BK000001', "personKind" = 'NATURAL' WHERE id = $1`, [f.defendant]);
    await certified(f, 'failed', daysAgo(5));
    const { result: res, events } = await capturingEvents(() => act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant }));
    expect(res.status, describeResponse(res)).toBe(200);
    expect(res.data).toMatchObject({ found: false, result: 'NOT_FOUND' });
    expect(events.find((e) => e.action === 'case.address.looked-up')?.details).toMatchObject({ result: 'NOT_FOUND' });
    expect(await count(`SELECT count(*) FROM "PartyAddress" WHERE "partyId" = $1 AND source = 'NATIONAL_ID_DATABASE'`, [f.defendant])).toBe(0);
    expect(await factsOf(f.defendant)).toContain('ADDRESS_LOOKED_UP');
    expect(lookupResultKey('NOT_FOUND')).toBe('documents.serviceMinutes.lookupNone');
  });

  it('no card number to look up (none, malformed, a legal person): the database is not asked; recorded as impossible, never as «not found» (R6C-1)', async () => {
    const real = nationalIdDatabase();
    let asked = 0;
    setNationalIdDatabaseForTests({ component: real.component, lookup: async (n) => ((asked += 1), real.lookup(n)) });
    try {
      for (const party of [{ idNumber: null, personKind: 'NATURAL' }, { idNumber: '12-ab', personKind: 'NATURAL' }, { idNumber: CARD, personKind: 'LEGAL' }]) {
        const f = await freshFile();
        await sql(`UPDATE "CaseParty" SET "idNumber" = $2, "personKind" = $3::"PersonKind" WHERE id = $1`, [f.defendant, party.idNumber, party.personKind]);
        await certified(f, 'failed', daysAgo(5));
        const { result: res, events } = await capturingEvents(() => act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant }));
        expect(res.status, describeResponse(res)).toBe(200);
        expect(res.data, JSON.stringify(party)).toMatchObject({ found: false, result: 'NO_CARD' });
        expect(events.find((e) => e.action === 'case.address.looked-up')?.details).toMatchObject({ result: 'NO_CARD' });
        expect(await count(`SELECT count(*) FROM "PartyAddress" WHERE "partyId" = $1 AND source = 'NATIONAL_ID_DATABASE'`, [f.defendant])).toBe(0);
      }
    } finally {
      setNationalIdDatabaseForTests(null);
    }
    expect(asked).toBe(0);
    expect(lookupResultKey('NO_CARD')).toBe('documents.serviceMinutes.lookupImpossible');
  });
});

describe('«محضر تعذر التبليغ» and «إثبات استنفاد إجراءات التبليغ» (art. 86)', () => {
  async function lookedUp(): Promise<File & { envelopeId: string }> {
    const f = await freshFile();
    await certified(f, 'failed', daysAgo(5));
    expect((await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant })).status).toBe(200);
    return f;
  }

  it('the minutes: only the clerk of the court, after the look-up, signed, once; printed and joined to the file', async () => {
    const f = await freshFile();
    await certified(f, 'failed', daysAgo(5));
    expectRefused(await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret }));
    expect((await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant })).status).toBe(200);
    expectRefused(await act(f.rapporteur, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: f.secret }));
    for (const secret of [undefined, 'Wrong-secret-2026']) expectRefused(await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret }));
    expect(await factsOf(f.defendant)).not.toContain('SERVICE_MINUTED');
    const res = await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await factsOf(f.defendant)).toContain('SERVICE_MINUTED');
    for (let round = 0; round < 20 && (await runJobs()) > 0; round += 1);
    const doc = await one<{ docType: string; visibility: string; generated: boolean }>(
      `SELECT "docType", visibility::text, generated FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'SERVICE_MINUTES'`,
      [f.id],
    );
    expect(doc).toEqual({ docType: 'SERVICE_MINUTES', visibility: 'CASE', generated: true });
    expectRefused(await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret }));
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'SERVICE_MINUTES'`, [f.id])).toBe(1);
  });

  it('exhaustion: only the rapporteur, signed, for a party not served; the only defendant exhausted, the file leaves notification', async () => {
    const f = await lookedUp();
    expect((await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret })).status).toBe(200);
    for (const user of [clerk, f.otherRapporteur]) expectRefused(await act(user, f.id, 'case.service.exhausted', { partyId: f.defendant, secret: f.secret }));
    expectRefused(await act(f.rapporteur, f.id, 'case.service.exhausted', { partyId: f.defendant }));
    expectRefused(await act(f.rapporteur, f.id, 'case.service.exhausted', { partyId: f.plaintiff, secret: f.secret }));
    expect(await factsOf(f.defendant)).not.toContain('SERVICE_EXHAUSTED');
    const res = await act(f.rapporteur, f.id, 'case.service.exhausted', { partyId: f.defendant, secret: f.secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await factsOf(f.defendant)).toContain('SERVICE_EXHAUSTED');
    expect(await statusOf(f.id)).toBe('IN_PREPARATION');
  });
});

describe('no minutes and no exhaustion while a summons of the party is pending (review of the lot, R6C-3)', () => {
  async function lookedUp(): Promise<File & { envelopeId: string }> {
    const f = await freshFile();
    await certified(f, 'failed', daysAgo(5));
    expect((await act(f.rapporteur, f.id, 'case.address.lookup', { partyId: f.defendant })).status).toBe(200);
    return f;
  }

  it('a summons dispatched and not come back: no minutes', async () => {
    const f = await lookedUp();
    await anotherSummons(f, 'DISPATCHED', 1);
    expectRefused(await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret }));
    expect(await factsOf(f.defendant)).not.toContain('SERVICE_MINUTED');
  });

  it('a refusal awaiting its tenth day: no minutes', async () => {
    const f = await lookedUp();
    await anotherSummons(f, 'REFUSED', 4);
    expectRefused(await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret }));
    expect(await factsOf(f.defendant)).not.toContain('SERVICE_MINUTED');
  });

  it('the minutes written, then a summons dispatched: no exhaustion', async () => {
    const f = await lookedUp();
    expect((await act(clerk, f.id, 'case.service.failure-minutes', { partyId: f.defendant, secret: clerkSecret })).status).toBe(200);
    await anotherSummons(f, 'IN_PROGRESS', 1);
    expectRefused(await act(f.rapporteur, f.id, 'case.service.exhausted', { partyId: f.defendant, secret: f.secret }));
    expect(await factsOf(f.defendant)).not.toContain('SERVICE_EXHAUSTED');
  });
});

describe('the database of the national identity card, a replaceable component (CLAUDE.md: «اختبار عقد»)', () => {
  for (const check of ADDRESS_SOURCE_CONTRACT) {
    it(check.name, async () => {
      await check.run(nationalIdDatabase(), { known: CARD, knownAddress: ADDRESS });
    });
  }

  it('declares itself simulated', () => {
    expect(nationalIdDatabase().component.implementation).toBe('simulated');
  });
});
