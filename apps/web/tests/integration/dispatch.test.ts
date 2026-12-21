// Phase 3, شطر 5أ, written before the code: «تنفيذ» at the notification office (case.envelopes.dispatch,
// arts. 83, 84 and 629; decisions 86, 104 and 126 to 128; findings IR-49 and IR-50) and the office's board.
//   - the notification clerk of the file's court alone executes, signed with his secret checked before
//     anything is written; a clerk of another court meets a file that does not exist;
//   - one act per file: every envelope «جاهز» of the file is dispatched on the channel it was prepared
//     for, each summons signed by the clerk on its hash (art. 84: «مذيلا بتوقيع كاتب الضبط»), the warning's
//     envelopes with them (their file may still be «معين مقرره»);
//   - a summons whose hearing was held, passed or is no longer the file's next one is refused, and so is
//     a summons envelope without its summons: nothing is written;
//   - the worker prints each summons signed, once, with the clerk's signature, for the court alone;
//   - the events carry identifiers and codes only: never the summons code, a name or an address;
//   - two executions at once sign once;
//   - an envelope dispatched never comes back to «جاهز», nor changes the moment of its dispatch;
//   - the board «مكتب التبليغ»: «طيات جاهزة» of the clerk's court alone, and «لوحة التتبع»; nobody else
//     has it, and the refusal is logged.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { translator } from '@/i18n/translate';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { documentStore } from '@/server/documents/store';
import type { UserSubject } from '@mahkama/core';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, events, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import { containsRightToLeft, pdfPages } from '../helpers/pdf-text';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const OFFICE_PAGE = () => import('@/app/(app)/service-office/page');

useFreshDatabase();

const t = translator('ar');
const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const CURE = 'case.order.cure-defects';
// Never part of a longer run: a UUID whose groups hold digits alone looked like one, once in a while (as deposit.test.ts).
const CODE = /(?<![0-9A-Za-z-])[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}(?![0-9A-Za-z-])/;

let scenario: CaseScenario;
let rapporteurSecret: string;
let clerkSecret: string;
let clerk: TestUser;
let otherClerk: TestUser;
let otherCourtFile: string;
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
const path = (fileId: string, code: string) => `/api/v1/cases/${fileId}/actions/${code}`;
const rendered = (outcome: PageOutcome) => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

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

async function viewFor(user: TestUser, fileId: string) {
  const snapshot = await caseSnapshot(fileId, clock.now());
  if (!snapshot) throw new Error('no snapshot');
  const view = await caseView(fileId, await subjectOf(user), snapshot);
  if (!view) throw new Error('no view');
  return view;
}

async function hearing(days: number, courtId = scenario.courtId, panelId = scenario.panelId): Promise<string> {
  const id = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + make_interval(days => $4))`, [id, courtId, panelId, days]);
  return id;
}

/** A file of the rapporteur, its hearing set, a plaintiff and an unrepresented defendant with an address. */
async function freshFile(options: { courtId?: string; hearing?: string } = {}): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const own = options.courtId === undefined;
  const f = await createCaseFile({ courtId: options.courtId ?? scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now(), "nextHearingId" = $4 WHERE id = $1`,
    [f.id, own ? scenario.panelId : null, own ? scenario.users.rapporteur.id : null, options.hearing ?? hearingId],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1), ($2, $3, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2)`,
    [plaintiff, defendant, f.id],
  );
  await sql(`INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', now())`, [randomUUID(), defendant]);
  return { id: f.id, plaintiff, defendant };
}

/** A file summoned by its rapporteur: its envelopes «جاهز», one per party. */
async function summoned(options: { cure?: boolean } = {}): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await freshFile();
  if (options.cure) {
    const res = await (await as(scenario.users.rapporteur)).post(path(f.id, CURE), { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [f.plaintiff], secret: rapporteurSecret });
    expect(res.status, describeResponse(res)).toBe(200);
  }
  const res = await (await as(scenario.users.rapporteur)).post(path(f.id, SUMMONS), { secret: rapporteurSecret });
  expect(res.status, describeResponse(res)).toBe(200);
  return f;
}

interface EnvelopeRow {
  id: string;
  partyId: string;
  purpose: string;
  channel: string;
  status: string;
  documentId: string | null;
  dispatchedAt: Date | null;
}
const envelopesOf = (fileId: string) =>
  sql<EnvelopeRow>(
    `SELECT e.id, e."partyId", e.purpose, e.channel::text AS channel, e.status::text AS status, e."documentId", e."dispatchedAt"
       FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId" WHERE e."caseFileId" = $1 ORDER BY e."createdAt", p.position`,
    [fileId],
  );

/** What the window of «تنفيذ» sends: the envelopes it listed, ready now, and the secret (review of شطر 5أ, F3-R-02). */
async function body(fileId: string, secret = clerkSecret): Promise<{ envelopeIds: string[]; secret: string }> {
  const ready = await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId]);
  return { envelopeIds: ready.map((e) => e.id), secret };
}

/** Everything «تنفيذ» writes on a file, to check that a refusal wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    envelopes: await sql(`SELECT id, status::text AS status, "dispatchedAt" FROM "Envelope" WHERE "caseFileId" = $1 ORDER BY id`, [fileId]),
    circles: await count(`SELECT count(*) FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE d."caseFileId" = $1 AND c.purpose = 'CLERK_SUMMONS'`, [fileId]),
    acts: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action IN ('case.envelope.dispatched', 'case.envelopes.dispatched')`, [fileId]),
    jobs: await count(`SELECT count(*) FROM "Job" WHERE type = 'case.summons.print' AND payload->>'documentId' IN (SELECT id::text FROM "Document" WHERE "caseFileId" = $1)`, [fileId]),
  };
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  const otherCourt = await createCourt();
  otherClerk = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: otherCourt.id }], label: 'other-notification-clerk' });
  await giveSigningSecret(otherClerk.id, 'Other-clerk-secret-2026');
  hearingId = await hearing(30);
  otherCourtFile = (await freshFile({ courtId: otherCourt.id, hearing: await hearing(30, otherCourt.id, await createPanel(otherCourt.id)) })).id;
}, 120_000);

describe('who executes, and how (memo of شطر 5أ)', () => {
  it('the notification clerk of the court executes with his secret: every ready envelope dispatched on its channel, each summons signed by him', async () => {
    const f = await summoned({ cure: true });
    const ready = await envelopesOf(f.id);
    expect(ready.map((e) => [e.purpose, e.status])).toEqual([
      ['CURE_DEFECTS', 'READY'],
      ['SUMMONS', 'READY'],
      ['SUMMONS', 'READY'],
    ]);
    const before = clock.now();
    const { result: res, events: written } = await capturingEvents(async () => (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id)));
    expect(res.status, describeResponse(res)).toBe(200);
    const after = await envelopesOf(f.id);
    for (const e of after) {
      expect(e.status, e.purpose).toBe('DISPATCHED');
      expect(e.dispatchedAt?.getTime() ?? 0, e.purpose).toBeGreaterThanOrEqual(before.getTime() - 1000);
    }
    // The channel the envelope was prepared for: no choice at the office (decision 104).
    expect(after.map((e) => e.channel)).toEqual(ready.map((e) => e.channel));
    // Each summons signed by the clerk alone, on its hash, in the act's transaction (art. 84).
    for (const e of after.filter((x) => x.purpose === 'SUMMONS')) {
      const circles = await sql<{ status: string; documentSha256: string; signer: string; role: string; sha256: string }>(
        `SELECT c.status::text AS status, c."documentSha256", s."signerUserId" AS signer, s."signerRole"::text AS role, d.sha256
           FROM "SignatureCircle" c JOIN "Signature" s ON s."circleId" = c.id JOIN "Document" d ON d.id = c."documentId"
          WHERE c."documentId" = $1 AND c.purpose = 'CLERK_SUMMONS'`,
        [e.documentId],
      );
      expect(circles).toHaveLength(1);
      expect(circles[0]).toMatchObject({ status: 'COMPLETED', signer: clerk.id, role: 'CLERK_NOTIFICATION' });
      expect(circles[0]?.documentSha256).toBe(circles[0]?.sha256);
    }
    // The warning's order is not signed again: the clerk signs the summons (art. 84; س89).
    const cure = after.find((e) => e.purpose === 'CURE_DEFECTS');
    expect(await count(`SELECT count(*) FROM "SignatureCircle" WHERE "documentId" = $1 AND purpose = 'CLERK_SUMMONS'`, [cure?.documentId])).toBe(0);

    // The events: one per envelope and one for the act, identifiers and codes only.
    const dispatched = written.filter((e) => e.action === 'case.envelope.dispatched');
    expect(dispatched.map((e) => e.details.envelopeId).sort()).toEqual(after.map((e) => e.id).sort());
    for (const e of dispatched) expect(Object.keys(e.details).sort()).toEqual(['caseFileId', 'channel', 'documentId', 'envelopeId', 'partyId', 'purpose']);
    const act = written.filter((e) => e.action === 'case.envelopes.dispatched');
    expect(act.map((e) => e.details)).toEqual([{ caseFileId: f.id, envelopes: 3, summonses: 2 }]);
    const text = JSON.stringify(written);
    expect(text).not.toMatch(CODE);
    expect(text).not.toContain('شركة سين');
    expect(text).not.toContain('زنقة الاختبار');
    expect(text).not.toContain(clerkSecret);
    // Nothing is said in the response of the summons code.
    expect(JSON.stringify(res.data)).not.toMatch(CODE);
  });

  it('the worker prints each summons once, signed by the clerk, with its code, for the court alone', async () => {
    const f = await summoned();
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    const summonses = (await envelopesOf(f.id)).map((e) => e.documentId);
    const jobs = await sql<{ payload: Record<string, unknown> }>(`SELECT payload FROM "Job" WHERE type = 'case.summons.print' AND payload->>'documentId' = ANY($1::text[])`, [summonses]);
    expect(jobs.map((j) => j.payload.documentId).sort()).toEqual([...summonses].sort());
    expect(JSON.stringify(jobs)).not.toMatch(CODE);
    await runJobs();
    for (const documentId of summonses) {
      const copies = await sql<{ id: string; storageKey: string; visibility: string; generated: boolean; mediaType: string; depositedByUserId: string | null }>(
        `SELECT id, "storageKey", visibility::text AS visibility, generated, "mediaType", "depositedByUserId" FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'SUMMONS_COPY'`,
        [documentId],
      );
      expect(copies).toHaveLength(1);
      expect(copies[0]).toMatchObject({ visibility: 'DEPOSITOR_AND_COURT', generated: true, mediaType: 'application/pdf', depositedByUserId: null });
      const pages = pdfPages((await documentStore().get(copies[0]!.storageKey)) ?? new Uint8Array()).flat();
      expect(containsRightToLeft(pages, clerk.fullName)).toBe(true);
      expect(containsRightToLeft(pages, t('documents.summons.clerkPending'))).toBe(false);
      expect(pages.join(' ')).toMatch(CODE);
      const printed = (await events('case.summons.printed')).filter((e) => e.details.attestsDocumentId === documentId);
      expect(printed.map((e) => e.details)).toEqual([{ caseFileId: f.id, documentId: copies[0]!.id, attestsDocumentId: documentId }]);
    }
    // A second run prints nothing more.
    const first = summonses[0];
    await sql(`INSERT INTO "Job" (id, type, payload, "runAt", "createdAt", "updatedAt") VALUES ($1, 'case.summons.print', $2, now(), now(), now())`, [randomUUID(), JSON.stringify({ documentId: first })]);
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'SUMMONS_COPY'`, [first])).toBe(1);
  });

  it('prints no summons the clerk did not sign', async () => {
    const f = await summoned();
    const [envelope] = await envelopesOf(f.id);
    await sql(`INSERT INTO "Job" (id, type, payload, "runAt", "createdAt", "updatedAt") VALUES ($1, 'case.summons.print', $2, now(), now(), now())`, [randomUUID(), JSON.stringify({ documentId: envelope?.documentId })]);
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'SUMMONS_COPY'`, [envelope?.documentId])).toBe(0);
  });

  it('dispatches the warning of a file still «معين مقرره»: its envelopes leave the court, and the file stays where it is', async () => {
    const f = await freshFile();
    const res = await (await as(scenario.users.rapporteur)).post(path(f.id, CURE), { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل', days: 10, partyIds: [f.plaintiff], secret: rapporteurSecret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    expect((await envelopesOf(f.id)).map((e) => e.status)).toEqual(['DISPATCHED']);
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('RAPPORTEUR_ASSIGNED');
    // No limit opens at «تنفيذ»: the warning's opens on its service (شطر 5د).
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [f.id])).toBe(0);
  });

  it('skips nothing it should not: a superseded envelope stays superseded', async () => {
    const f = await summoned();
    const reissue = await (await as(scenario.users.rapporteur)).post(path(f.id, 'case.summons.reissue'), { partyIds: [f.defendant], secret: rapporteurSecret });
    expect(reissue.status, describeResponse(reissue)).toBe(200);
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    expect((await envelopesOf(f.id)).map((e) => e.status).sort()).toEqual(['DISPATCHED', 'DISPATCHED', 'SUPERSEDED']);
  });
});

describe('refusals, each writing nothing (memo of شطر 5أ)', () => {
  it('without the secret, or with a wrong one', async () => {
    const f = await summoned();
    const before = await trace(f.id);
    const missing = await (await as(clerk)).post(path(f.id, DISPATCH), { envelopeIds: (await body(f.id)).envelopeIds });
    expect(missing.status).toBe(422);
    expect(missing.code).toBe('SIGNING_SECRET_INVALID');
    const wrong = await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id, 'Wrong-secret-2026'));
    expect(wrong.status).toBe(422);
    expect(await trace(f.id)).toEqual(before);
  });

  it('by a clerk of another court or a lawyer of no party: the file does not exist for them; by the rapporteur or another clerk of the court: refused', async () => {
    const f = await summoned();
    const before = await trace(f.id);
    const other = await (await as(otherClerk)).post(path(f.id, DISPATCH), await body(f.id, 'Other-clerk-secret-2026'));
    expect(other.status).toBe(404);
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.hearingClerk]) {
      const res = await (await as(user)).post(path(f.id, DISPATCH), await body(f.id, rapporteurSecret));
      expect(res.status, user.email).toBe(403);
    }
    // A lawyer who represents nobody in the file does not know it.
    expect((await (await as(scenario.users.plaintiffLawyer)).post(path(f.id, DISPATCH), await body(f.id, rapporteurSecret))).status).toBe(404);
    expect(await trace(f.id)).toEqual(before);
  });

  it('on a file with no envelope ready: refused', async () => {
    const f = await freshFile();
    const res = await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id));
    expect(res.status).toBe(403);
  });

  it('a summons whose hearing passed, or is no longer the file’s next hearing: refused 409, nothing written', async () => {
    const f = await summoned();
    // The hearing set again without summoning again (IR-46): the ready summons call to the old one.
    const later = await hearing(40);
    await sql(`UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $1`, [f.id, later]);
    const before = await trace(f.id);
    const changed = await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id));
    expect(changed.status, describeResponse(changed)).toBe(409);
    expect(changed.code).toBe('SUMMONS_STALE');
    expect(await trace(f.id)).toEqual(before);

    const g = await summoned();
    await sql(`UPDATE "Hearing" SET "startsAt" = now() - interval '1 day' WHERE id = (SELECT "nextHearingId" FROM "CaseFile" WHERE id = $1)`, [g.id]);
    const passed = await (await as(clerk)).post(path(g.id, DISPATCH), await body(g.id));
    await sql(`UPDATE "Hearing" SET "startsAt" = now() + interval '30 days' WHERE id = (SELECT "nextHearingId" FROM "CaseFile" WHERE id = $1)`, [g.id]);
    expect(passed.status, describeResponse(passed)).toBe(409);
    expect(passed.code).toBe('SUMMONS_STALE');
    expect((await envelopesOf(g.id)).every((e) => e.status === 'READY')).toBe(true);
    // The refusal is recorded, with its reason.
    expect((await events('case.action.refused')).some((e) => e.caseFileId === g.id && e.details.action === DISPATCH && e.details.reason === 'SUMMONS_STALE')).toBe(true);
  });

  it('a summons envelope without its summons: refused 409, nothing written', async () => {
    const f = await freshFile();
    await sql(`UPDATE "CaseFile" SET status = 'IN_NOTIFICATION' WHERE id = $1`, [f.id]);
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now())`, [randomUUID(), f.id, f.defendant]);
    const before = await trace(f.id);
    const res = await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id));
    expect(res.status, describeResponse(res)).toBe(409);
    expect(res.code).toBe('SUMMONS_UNSIGNABLE');
    expect(await trace(f.id)).toEqual(before);
  });

  it('two executions at once: one succeeds, the other is refused; each summons signed once', async () => {
    const f = await summoned();
    const client = await as(clerk);
    const [a, b] = await Promise.all([client.post(path(f.id, DISPATCH), await body(f.id)), client.post(path(f.id, DISPATCH), await body(f.id))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await count(`SELECT count(*) FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE d."caseFileId" = $1 AND c.purpose = 'CLERK_SUMMONS'`, [f.id])).toBe(2);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.envelopes.dispatched'`, [f.id])).toBe(1);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.envelope.dispatched'`, [f.id])).toBe(2);
  });
});

describe('the database keeps a dispatched envelope dispatched (memo of شطر 5أ)', () => {
  it('never brings it back to «جاهز», nor changes the moment of its dispatch, nor dispatches without that moment', async () => {
    const f = await summoned();
    const [ready] = await envelopesOf(f.id);
    await expect(sql(`UPDATE "Envelope" SET status = 'DISPATCHED' WHERE id = $1`, [ready?.id])).rejects.toThrow(/Envelope_dispatch_guard/);
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    const [envelope] = await envelopesOf(f.id);
    await expect(sql(`UPDATE "Envelope" SET status = 'READY' WHERE id = $1`, [envelope?.id])).rejects.toThrow(/Envelope_dispatch_guard/);
    await expect(sql(`UPDATE "Envelope" SET "dispatchedAt" = now() + interval '1 day' WHERE id = $1`, [envelope?.id])).rejects.toThrow(/Envelope_dispatch_guard/);
  });
});

describe('who sees what (memo row 40)', () => {
  it('before «تنفيذ» counsel sees no envelope; after, the envelopes and their channel, never the summons nor its printed copy', async () => {
    const f = await summoned();
    await sql(
      `INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`,
      [randomUUID(), f.plaintiff, scenario.users.plaintiffLawyer.id],
    );
    expect((await viewFor(scenario.users.plaintiffLawyer, f.id)).services).toEqual([]);
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    await runJobs();
    const view = await viewFor(scenario.users.plaintiffLawyer, f.id);
    expect(view.services.map((s) => s.status)).toEqual(['DISPATCHED', 'DISPATCHED']);
    const docTypes = JSON.stringify(view);
    expect(docTypes).not.toContain('SUMMONS_COPY');
    expect(docTypes).not.toMatch(CODE);
  });
});

interface ReadyFileView {
  readonly caseFileId: string;
  readonly envelopes: readonly { readonly id: string; readonly party: string; readonly purpose: string; readonly channel: string }[];
}
interface TrackedView {
  readonly id: string;
  readonly caseFileId: string;
  readonly channel: string;
  readonly status: string;
  readonly days: number;
}

describe('«مكتب التبليغ»: «طيات جاهزة» and «لوحة التتبع» (study, «واجهة كتابة الضبط»)', () => {
  it('shows the clerk the ready envelopes of his court, never another court’s; after «تنفيذ» they are on the tracking board', async () => {
    const f = await summoned();
    // A file of another court with an envelope ready.
    await sql(`UPDATE "CaseFile" SET status = 'IN_NOTIFICATION' WHERE id = $1`, [otherCourtFile]);
    const otherParty = (await one<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 AND side = 'DEFENDANT'`, [otherCourtFile])).id;
    await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', 'READY', now())`, [randomUUID(), otherCourtFile, otherParty]);

    const tree = rendered(await renderPage(OFFICE_PAGE, await as(clerk), '/service-office', {}));
    const [ready] = propsNamed(tree, 'readyFiles') as ReadyFileView[][];
    const row = ready?.find((r) => r.caseFileId === f.id);
    expect(row?.envelopes.map((e) => e.purpose)).toEqual(['SUMMONS', 'SUMMONS']);
    expect(row?.envelopes.map((e) => e.party)).toEqual(['شركة سين للتوزيع', 'السيد عين المفترض']);
    expect(ready?.some((r) => r.caseFileId === otherCourtFile)).toBe(false);

    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    const after = rendered(await renderPage(OFFICE_PAGE, await as(clerk), '/service-office', {}));
    const [readyAfter] = propsNamed(after, 'readyFiles') as ReadyFileView[][];
    expect(readyAfter?.some((r) => r.caseFileId === f.id)).toBe(false);
    const [tracked] = propsNamed(after, 'trackedEnvelopes') as TrackedView[][];
    const mine = tracked?.filter((e) => e.caseFileId === f.id) ?? [];
    expect(mine.map((e) => e.status)).toEqual(['DISPATCHED', 'DISPATCHED']);
    expect(mine.every((e) => e.days === 0)).toBe(true);
    // The other court's clerk sees neither.
    const theirs = rendered(await renderPage(OFFICE_PAGE, await as(otherClerk), '/service-office', {}));
    expect(JSON.stringify(propsNamed(theirs, 'trackedEnvelopes'))).not.toContain(f.id);
    expect(JSON.stringify(propsNamed(theirs, 'readyFiles'))).not.toContain(f.id);
  });

  it('does not exist for anyone else, and the refusal is logged', async () => {
    for (const user of [scenario.users.rapporteur, scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.hearingClerk, scenario.users.bailiff]) {
      const { result, events: written } = await capturingEvents(async () => renderPage(OFFICE_PAGE, await as(user), '/service-office', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(written.some((e) => e.action === 'access.denied' && e.details.target === 'service-office'), user.email).toBe(true);
    }
  });
});

// Review of شطر 5أ, written before the fixes.
describe('what the clerk signs is what he was shown (review of شطر 5أ, F3-R-02)', () => {
  it('refuses 409, writing nothing, when the envelopes ready are no longer those the window listed', async () => {
    const f = await summoned();
    const listed = await body(f.id);
    // The rapporteur summons a party again after the clerk opened the list.
    const reissue = await (await as(scenario.users.rapporteur)).post(path(f.id, 'case.summons.reissue'), { partyIds: [f.defendant], secret: rapporteurSecret });
    expect(reissue.status, describeResponse(reissue)).toBe(200);
    const before = await trace(f.id);
    const res = await (await as(clerk)).post(path(f.id, DISPATCH), listed);
    expect(res.status, describeResponse(res)).toBe(409);
    expect(res.code).toBe('ENVELOPES_CHANGED');
    expect(await trace(f.id)).toEqual(before);
    expect((await events('case.action.refused')).some((e) => e.caseFileId === f.id && e.details.reason === 'ENVELOPES_CHANGED')).toBe(true);
  });

  it('refuses a request that names no envelope, or the same one twice', async () => {
    const f = await summoned();
    const listed = await body(f.id);
    const before = await trace(f.id);
    for (const envelopeIds of [[], [listed.envelopeIds[0], listed.envelopeIds[0]]]) {
      const res = await (await as(clerk)).post(path(f.id, DISPATCH), { envelopeIds, secret: clerkSecret });
      expect(res.status).toBe(422);
    }
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), { secret: clerkSecret })).status).toBe(422);
    expect(await trace(f.id)).toEqual(before);
  });
});

describe('the database keeps a dispatched envelope as it was dispatched (review of شطر 5أ, F3-R-03)', () => {
  it('refuses, for the running role, to supersede a dispatched envelope or to change its document', async () => {
    const f = await summoned();
    expect((await (await as(clerk)).post(path(f.id, DISPATCH), await body(f.id))).status).toBe(200);
    const [envelope] = await envelopesOf(f.id);
    const other = (await one<{ id: string }>(`SELECT id FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER' LIMIT 1`, [f.id])).id;
    await expect(runtime().query(`UPDATE "Envelope" SET status = 'SUPERSEDED' WHERE id = $1`, [envelope?.id])).rejects.toThrow(/Envelope_dispatch_guard/);
    await expect(runtime().query(`UPDATE "Envelope" SET "documentId" = $2 WHERE id = $1`, [envelope?.id, other])).rejects.toThrow(/Envelope_dispatch_guard/);
    expect((await envelopesOf(f.id)).map((e) => e.status)).toEqual(['DISPATCHED', 'DISPATCHED']);
  });
});
