// Phase 4, lot 4أ, written before the code: what Phase 3 left (docs/phases/phase-4.md, «الشطر 4أ»).
//   - F3-47: the service of a summons is tied to the hearing it calls to. «إعادة الاستدعاء» marks superseded the
//     summonses of the party that left and whose effect is not drawn (their status unchanged: the bailiff may be on his
//     way), and ends the party's running time to appear; a superseded summons, or one whose hearing is no longer the
//     file's, has no effect: its certificate's effect is refused, the worker never deems its party served on its tenth
//     day, and it is pending for nobody;
//   - F3-02: «طيات جاهزة» marks a file whose «تنفيذ» is barred by a summons to another hearing, and the refused «تنفيذ»
//     tells the rapporteur, once per hearing;
//   - F3-46: the earliest date of the act a certificate records is compared to the minute the form sends;
//   - F3-48: the two routes of the acts are limited per session, replays included;
//   - F3-49: the two routes that file a document answer a retry of the same request with its first result.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { runDeemedServices } from '@/server/cases/deemed';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createCaseFile, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const REISSUE = 'case.summons.reissue';
const CERTIFICATE = 'envelope.certificate.file';
vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const OFFICE_PAGE = () => import('@/app/(app)/service-office/page');

let scenario: CaseScenario;
let rapporteurSecret: string;
let clerkSecret: string;
let bailiffSecret: string;
let clerk: TestUser;
let bailiff: TestUser;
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
const casePath = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const envelopePath = (envelopeId: string, code: string) => `/api/v1/envelopes/${envelopeId}/actions/${code}`;
const hourAgo = (hours: number) => new Date(clock.now().getTime() - hours * 3_600_000);
const rendered = (outcome: PageOutcome) => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

async function newHearing(daysAhead: number): Promise<string> {
  const id = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 7', now() + ($4 || ' days')::interval)`, [id, scenario.courtId, scenario.panelId, String(daysAhead)]);
  return id;
}

/** A file of the rapporteur, its hearing set, the bailiff designated at filing; the defendant served by the bailiff. */
async function fileOf(designated: TestUser = bailiff): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() - interval '10 days', "nextHearingId" = $4, "designatedBailiffUserId" = $5, "filedByUserId" = $6 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, hearingId, designated.id, scenario.users.plaintiffLawyer.id],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1)`, [plaintiff, f.id]);
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`, [defendant, f.id]);
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', 'casablanca', true, now())`,
    [randomUUID(), defendant],
  );
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, scenario.users.plaintiffLawyer.id]);
  return { id: f.id, plaintiff, defendant };
}

async function summon(fileId: string): Promise<string[]> {
  const ordered = await (await as(scenario.users.rapporteur)).post(casePath(fileId, SUMMONS), { secret: rapporteurSecret });
  expect(ordered.status, describeResponse(ordered)).toBe(200);
  return (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId])).map((e) => e.id);
}

async function dispatch(fileId: string, ready: string[]): Promise<void> {
  const res = await (await as(clerk)).post(casePath(fileId, DISPATCH), { envelopeIds: ready, secret: clerkSecret });
  expect(res.status, describeResponse(res)).toBe(200);
}

const bailiffEnvelopeOf = (fileId: string) =>
  one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'BAILIFF' AND "dispatchedAt" IS NOT NULL ORDER BY "createdAt" ASC, id LIMIT 1`, [fileId]);

/** A file whose defendant's summons the bailiff accepted and started, a day ago. */
async function inProgress(): Promise<{ id: string; plaintiff: string; defendant: string; envelopeId: string }> {
  const f = await fileOf();
  await dispatch(f.id, await summon(f.id));
  const { id: envelopeId } = await bailiffEnvelopeOf(f.id);
  expect((await (await as(bailiff)).post(envelopePath(envelopeId, 'envelope.accept'), {})).status).toBe(200);
  expect((await (await as(bailiff)).post(envelopePath(envelopeId, 'envelope.start'), {})).status).toBe(200);
  await backdate(envelopeId);
  return { ...f, envelopeId };
}

async function backdate(envelopeId: string): Promise<void> {
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_agent_guard"`);
  await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`UPDATE "Envelope" SET "dispatchedAt" = "dispatchedAt" - interval '2 days', "acceptedAt" = "acceptedAt" - interval '1 day', "startedAt" = "startedAt" - interval '1 day' WHERE id = $1`, [envelopeId]);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_dispatch_guard"`);
  await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
}

const header = (fields: Record<string, unknown>) => Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
const fileCertificate = async (envelopeId: string, options: { key?: string; bytes?: Uint8Array; user?: TestUser; actAt?: Date } = {}) =>
  (await as(options.user ?? bailiff)).post(`/api/v1/envelopes/${envelopeId}/uploads/${CERTIFICATE}`, undefined, {
    query: { name: 'certificate.pdf' },
    rawBody: Buffer.from(options.bytes ?? pdfBytes('bailiff certificate')),
    headers: {
      'content-type': 'application/octet-stream',
      'x-certificate': header({ actAt: (options.actAt ?? hourAgo(2)).toISOString(), note: 'سلمت الاستدعاء للمعني بالأمر', secret: bailiffSecret }),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
    },
  });

const assess = async (fileId: string, envelopeId: string, outcome: 'served' | 'refused' | 'failed', occurredAt: Date = hourAgo(2)) =>
  (await as(scenario.users.rapporteur)).post(casePath(fileId, `case.certificate.assess.${outcome}`), {
    envelopeId,
    occurredAt: occurredAt.toISOString(),
    ...(outcome === 'failed' ? { ground: 'MOVED' } : {}),
    secret: rapporteurSecret,
  });

const reissue = async (fileId: string, partyIds: string[]) => (await as(scenario.users.rapporteur)).post(casePath(fileId, REISSUE), { partyIds, secret: rapporteurSecret });

const runningAppearances = (fileId: string, partyId: string) =>
  count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' AND status = 'RUNNING' AND "endsAt" > now()`, [fileId, partyId]);

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'lot4a-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  bailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'lot4a-bailiff' });
  bailiffSecret = await giveSigningSecret(bailiff.id, 'Bailiff-secret-2026');
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 6', now() + interval '120 days')`, [hearingId, scenario.courtId, scenario.panelId]);
}, 120_000);

describe('F3-47: the service of a summons is tied to its hearing (PH3-R-1)', () => {
  it('in the order of the report: refusal drawn, then «إعادة الاستدعاء»: the worker never deems the party served by the old summons', async () => {
    const f = await inProgress();
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    const refused = await assess(f.id, f.envelopeId, 'refused');
    expect(refused.status, describeResponse(refused)).toBe(200);
    const again = await reissue(f.id, [f.defendant]);
    expect(again.status, describeResponse(again)).toBe(200);
    expect((await one<{ superseded: boolean; status: string }>(`SELECT "supersededAt" IS NOT NULL AS superseded, status::text FROM "Envelope" WHERE id = $1`, [f.envelopeId]))).toEqual({ superseded: true, status: 'REFUSED' });

    await runDeemedServices(new Date(clock.now().getTime() + 12 * 86_400_000));
    expect(await one(`SELECT "deemedServedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).toEqual({ deemedServedAt: null });
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.service.deemed'`, [f.id])).toBe(0);
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).not.toContain('DEEMED_SERVED');
    expect(await runningAppearances(f.id, f.defendant)).toBe(0);
  });

  it('served, then summoned again: the old time to appear is closed, one runs at most', async () => {
    const f = await inProgress();
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    expect((await assess(f.id, f.envelopeId, 'served')).status).toBe(200);
    expect(await runningAppearances(f.id, f.defendant)).toBe(1);
    const again = await reissue(f.id, [f.defendant]);
    expect(again.status, describeResponse(again)).toBe(200);
    expect(await runningAppearances(f.id, f.defendant)).toBe(0);
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2 AND "ruleCode" LIKE 'APPEARANCE_%' AND status = 'CLOSED'`, [f.id, f.defendant])).toBe(1);
  });

  it('on its way when summoned again: its certificate is filed but its effect refused 409, not awaited, nothing opened', async () => {
    const f = await inProgress();
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    expect((await caseSnapshot(f.id, clock.now()))?.facts).not.toContain('CERTIFICATE_TO_ASSESS');
    for (const outcome of ['served', 'refused', 'failed'] as const) {
      const res = await assess(f.id, f.envelopeId, outcome);
      expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(400);
      expect(res.status, describeResponse(res)).toBeLessThan(500);
    }
    expect(await one(`SELECT status::text, "servedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).toEqual({ status: 'CERTIFICATE_FILED', servedAt: null });
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2`, [f.id, f.defendant])).toBe(0);
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.defendant])).facts).not.toContain('SERVED');
  });

  it('its hearing no longer the file’s (moved without a new summons): its effect refused, nothing opened', async () => {
    const f = await inProgress();
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [f.id, await newHearing(90)]);
    // It awaits no effect any more (F4-02; lot 5أ): the act is not there for it.
    const res = await assess(f.id, f.envelopeId, 'served');
    expect(res.status, describeResponse(res)).toBe(403);
    // Nor by way of another certificate of the file that does await its effect: the act is there, this summons refused.
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "hearingId", "createdAt", "dispatchedAt")
       SELECT $2, "caseFileId", (SELECT id FROM "CaseParty" p WHERE p."caseFileId" = $1 AND p.id <> $3 LIMIT 1), 'SUMMONS', 'BAILIFF', 'CERTIFICATE_FILED', (SELECT "nextHearingId" FROM "CaseFile" WHERE id = $1), now(), now()
         FROM "Envelope" WHERE id = $4`,
      [f.id, randomUUID(), f.defendant, f.envelopeId],
    );
    expect((await caseSnapshot(f.id, clock.now()))?.facts).toContain('CERTIFICATE_TO_ASSESS');
    const again = await assess(f.id, f.envelopeId, 'served');
    expect(again.status, describeResponse(again)).toBe(409);
    expect(await one(`SELECT status::text, "servedAt" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).toEqual({ status: 'CERTIFICATE_FILED', servedAt: null });
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1 AND "partyId" = $2`, [f.id, f.defendant])).toBe(0);
  });

  it('a summons superseded on its way is pending for nobody: only the new one holds the party pending', async () => {
    const f = await inProgress();
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    // The new summons, still ready, set aside here so that the old one alone could hold the party pending.
    const ready = (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY'`, [f.id])).map((e) => e.id);
    await sql(`UPDATE "Envelope" SET status = 'SUPERSEDED' WHERE id = ANY($1::uuid[])`, [ready]);
    const party = (await caseSnapshot(f.id, clock.now()))?.parties.find((p) => p.partyId === f.defendant);
    expect(party?.facts).not.toContain('SERVICE_PENDING');
  });

  it('the database writes the mark once, on a summons dispatched, and never clears it', async () => {
    const f = await inProgress();
    const ready = randomUUID();
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now())`, [ready, f.id, f.defendant]);
    await expect(sql(`UPDATE "Envelope" SET "supersededAt" = now() WHERE id = $1`, [ready])).rejects.toThrow(/Envelope_superseded_guard/);
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    await expect(sql(`UPDATE "Envelope" SET "supersededAt" = NULL WHERE id = $1`, [f.envelopeId])).rejects.toThrow(/Envelope_superseded_guard/);
    await expect(sql(`UPDATE "Envelope" SET "supersededAt" = now() + interval '1 day' WHERE id = $1`, [f.envelopeId])).rejects.toThrow(/Envelope_superseded_guard/);
  });

  it('«مكتب التبليغ» shows the hearing of each envelope on its way, and marks the one superseded', async () => {
    const f = await inProgress();
    const tree = rendered(await renderPage(OFFICE_PAGE, await as(clerk), '/service-office', {}));
    const [tracked] = propsNamed(tree, 'trackedEnvelopes') as { id: string; hearingAt: string | null; superseded: boolean }[][];
    const row = tracked?.find((e) => e.id === f.envelopeId);
    expect(row?.hearingAt).toBeTruthy();
    expect(row?.superseded).toBe(false);
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    const after = rendered(await renderPage(OFFICE_PAGE, await as(clerk), '/service-office', {}));
    const [trackedAfter] = propsNamed(after, 'trackedEnvelopes') as { id: string; superseded: boolean }[][];
    expect(trackedAfter?.find((e) => e.id === f.envelopeId)?.superseded).toBe(true);
  });
});

describe('F3-02: a «تنفيذ» barred by a summons to another hearing', () => {
  it('«طيات جاهزة» marks the file; the refused «تنفيذ» tells the rapporteur once', async () => {
    const f = await fileOf();
    const ready = await summon(f.id);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [f.id, await newHearing(100)]);
    const tree = rendered(await renderPage(OFFICE_PAGE, await as(clerk), '/service-office', {}));
    const [files] = propsNamed(tree, 'readyFiles') as { caseFileId: string; barred: string | null }[][];
    expect(files?.find((r) => r.caseFileId === f.id)?.barred).toBe('SUMMONS_STALE');
    for (let i = 0; i < 2; i += 1) {
      const res = await (await as(clerk)).post(casePath(f.id, DISPATCH), { envelopeIds: ready, secret: clerkSecret });
      expect(res.status, describeResponse(res)).toBe(409);
    }
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = 'notifications.summonsStale'`, [scenario.users.rapporteur.id, f.id])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1 AND "dispatchedAt" IS NOT NULL`, [f.id])).toBe(0);
  });
});

describe('F3-46: the earliest date of the act is compared to the minute', () => {
  it('a bailiff who accepted and filed within the same minute: the date read at that minute is accepted', async () => {
    const f = await inProgress();
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    const minute = new Date(Math.floor(hourAgo(3).getTime() / 60_000) * 60_000);
    await sql(`ALTER TABLE "Envelope" DISABLE TRIGGER "Envelope_agent_guard"`);
    await sql(`UPDATE "Envelope" SET "acceptedAt" = $2 WHERE id = $1`, [f.envelopeId, new Date(minute.getTime() + 30_000)]);
    await sql(`ALTER TABLE "Envelope" ENABLE TRIGGER "Envelope_agent_guard"`);
    await sql(`ALTER TABLE "DeliveryCertificate" DISABLE TRIGGER "DeliveryCertificate_guard"`);
    await sql(`UPDATE "DeliveryCertificate" SET "recordedAt" = $2 WHERE "envelopeId" = $1`, [f.envelopeId, new Date(minute.getTime() + 50_000)]);
    await sql(`ALTER TABLE "DeliveryCertificate" ENABLE TRIGGER "DeliveryCertificate_guard"`);
    const res = await assess(f.id, f.envelopeId, 'served', minute);
    expect(res.status, describeResponse(res)).toBe(200);
  });
});

describe('F3-48: the routes of the acts are limited per session (PH3-R-2)', () => {
  it('two hundred replays of one key from one session: 429 after the limit, and no record of a replay past it', async () => {
    const replayClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'lot4a-replay-clerk' });
    const secret = await giveSigningSecret(replayClerk.id, 'Clerk-secret-2026');
    const f = await fileOf();
    const ready = await summon(f.id);
    const key = randomUUID();
    const client = await login(replayClerk);
    const post = () => client.post(casePath(f.id, DISPATCH), { envelopeIds: ready, secret }, { headers: { 'Idempotency-Key': key } });
    expect((await post()).status).toBe(200);
    const statuses: number[] = [];
    for (let i = 0; i < 200; i += 1) statuses.push((await post()).status);
    expect(statuses).toContain(429);
    expect(statuses.at(-1)).toBe(429);
    const replayed = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.action.replayed'`, [f.id]);
    expect(replayed).toBe(statuses.filter((s) => s === 200).length);
    expect(replayed).toBeLessThan(200);
  });

  it('the envelope’s route too', async () => {
    // A bailiff of its own, so that the sessions of the other tests keep their budget.
    const replayBailiff = await createUser({ roles: [{ role: 'BAILIFF', courtId: scenario.courtId }], label: 'lot4a-replay-bailiff' });
    const f = await fileOf(replayBailiff);
    await dispatch(f.id, await summon(f.id));
    const { id: envelopeId } = await bailiffEnvelopeOf(f.id);
    const key = randomUUID();
    const client = await login(replayBailiff);
    const post = () => client.post(envelopePath(envelopeId, 'envelope.accept'), {}, { headers: { 'Idempotency-Key': key } });
    expect((await post()).status).toBe(200);
    const statuses: number[] = [];
    for (let i = 0; i < 200; i += 1) statuses.push((await post()).status);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('F3-49: a retry of a filing is answered with its first result (PH3-R-3)', () => {
  it('«إيداع شهادة التسليم» sent again with its key: the first result, one certificate; another scan with the key: refused', async () => {
    const f = await inProgress();
    const key = randomUUID();
    const actAt = hourAgo(2);
    const first = await fileCertificate(f.envelopeId, { key, actAt });
    expect(first.status, describeResponse(first)).toBe(200);
    const again = await fileCertificate(f.envelopeId, { key, actAt });
    expect(again.status, describeResponse(again)).toBe(200);
    expect(again.data).toEqual(first.data);
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [f.envelopeId])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.action.replayed'`, [f.id])).toBe(1);
    // The same key with another scan is another request: refused, as any filing of a certificate already filed.
    const other = await fileCertificate(f.envelopeId, { key, actAt, bytes: pdfBytes('another scan') });
    expect(other.status, describeResponse(other)).toBeGreaterThanOrEqual(400);
    expect(other.status, describeResponse(other)).toBeLessThan(500);
    expect(other.data).toBeUndefined();
  });

  it('«تسجيل شهادة تسليم ورقية» sent again with its key: the first result, one certificate', async () => {
    const f = await fileOf();
    const ordered = await (await as(scenario.users.rapporteur)).post(casePath(f.id, 'case.service.order-channel'), {
      partyIds: [f.defendant],
      channel: 'CLERK',
      reason: 'تعذر على المفوض القضائي الوصول إلى العنوان',
      secret: rapporteurSecret,
    });
    expect(ordered.status, describeResponse(ordered)).toBe(200);
    await dispatch(f.id, await summon(f.id));
    const { id: envelopeId } = await one<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND channel = 'CLERK'`, [f.id]);
    const key = randomUUID();
    const record = async () =>
      (await as(clerk)).post(`/api/v1/cases/${f.id}/uploads/case.certificate.record-paper`, undefined, {
        query: { name: 'certificate.pdf' },
        rawBody: Buffer.from(pdfBytes('paper certificate')),
        headers: { 'content-type': 'application/octet-stream', 'x-certificate': header({ envelopeId, secret: clerkSecret }), 'Idempotency-Key': key },
      });
    const first = await record();
    expect(first.status, describeResponse(first)).toBe(200);
    const again = await record();
    expect(again.status, describeResponse(again)).toBe(200);
    expect(again.data).toEqual(first.data);
    expect(await count(`SELECT count(*) FROM "DeliveryCertificate" WHERE "envelopeId" = $1`, [envelopeId])).toBe(1);
  });
});

// Review of lot 4أ (docs/security/phase-4-review.md), written before the fixes:
//   - R4A-1: «إعادة الاستدعاء» releases the superseded envelope no bailiff accepted (an event, its bailiff told), so that
//     his decline is never a fault; one he accepted stays his, his box marks it superseded, and he is told;
//   - R4A-5: a refused upload whose key is not a key, or one this user never used, is refused, nothing replayed (its
//     bytes are not read: the route asks whether the key is known first);
//   - R4A-6: the notice to the rapporteur of a refused «تنفيذ» is recorded in the event log, once.
describe('review of lot 4أ: the bailiff of a superseded summons (R4A-1)', () => {
  const boxOf = async (user: TestUser) => {
    const { bailiffBox } = await import('@/server/envelopes/box');
    const row = await one<{ role: string; courtId: string }>(`SELECT role, "courtId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
    return bailiffBox({ kind: 'user', userId: user.id, role: row.role as 'BAILIFF', roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: null, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' }, clock.now());
  };

  it('not accepted: released at «إعادة الاستدعاء», recorded, its bailiff told; his decline is then 404, never a fault', async () => {
    const f = await fileOf();
    await dispatch(f.id, await summon(f.id));
    const { id: envelopeId } = await bailiffEnvelopeOf(f.id);
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    expect(await one(`SELECT "agentUserId", "designationId" FROM "Envelope" WHERE id = $1`, [envelopeId])).toEqual({ agentUserId: null, designationId: null });
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'envelope.released' AND details->>'envelopeId' = $1 AND details->>'reason' = 'SUPERSEDED'`, [envelopeId])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.bailiff.superseded'`, [bailiff.id])).toBeGreaterThanOrEqual(1);
    const declined = await (await as(bailiff)).post(envelopePath(envelopeId, 'envelope.decline'), { reason: 'UNAVAILABLE' });
    expect(declined.status, describeResponse(declined)).toBe(404);
    expect((await boxOf(bailiff)).some((e) => e.id === envelopeId)).toBe(false);
  });

  it('accepted: it stays his, his box marks it superseded, and he is told', async () => {
    const f = await inProgress();
    expect((await reissue(f.id, [f.defendant])).status).toBe(200);
    expect((await one<{ agentUserId: string | null }>(`SELECT "agentUserId" FROM "Envelope" WHERE id = $1`, [f.envelopeId])).agentUserId).toBe(bailiff.id);
    expect((await boxOf(bailiff)).find((e) => e.id === f.envelopeId)?.superseded).toBe(true);
  });
});

describe('review of lot 4أ: what a refusal reads and records (R4A-5, R4A-6)', () => {
  it('a refused upload with a key that is not one, or unknown to its user: refused, nothing replayed', async () => {
    const f = await inProgress();
    expect((await fileCertificate(f.envelopeId)).status).toBe(200);
    for (const key of ['not-a-key', randomUUID()]) {
      const res = await (await as(bailiff)).post(`/api/v1/envelopes/${f.envelopeId}/uploads/${CERTIFICATE}`, undefined, {
        query: { name: 'certificate.pdf' },
        rawBody: Buffer.from(pdfBytes('another scan')),
        headers: { 'content-type': 'application/octet-stream', 'x-certificate': header({ actAt: hourAgo(2).toISOString(), note: 'ملاحظة', secret: bailiffSecret }), 'Idempotency-Key': key },
      });
      expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(400);
      expect(res.status, describeResponse(res)).toBeLessThan(500);
    }
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.action.replayed'`, [f.id])).toBe(0);
  });

  it('the notice of a refused «تنفيذ» is recorded once in the event log, by identifiers', async () => {
    const f = await fileOf();
    const ready = await summon(f.id);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [f.id, await newHearing(110)]);
    for (let i = 0; i < 2; i += 1) expect((await (await as(clerk)).post(casePath(f.id, DISPATCH), { envelopeIds: ready, secret: clerkSecret })).status).toBe(409);
    const recorded = await sql<{ details: Record<string, unknown> }>(`SELECT details FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.summons.stale-told'`, [f.id]);
    expect(recorded).toHaveLength(1);
    expect(Object.keys(recorded[0]!.details).sort()).toEqual(['caseFileId', 'hearingId', 'rapporteurUserId']);
  });
});
