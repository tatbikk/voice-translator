// Phase 3, lot «سجل الأعطال والشهادة الورقية», step 2: «مكتب التبليغ» renders «شهادات ورقية منتظرة» and «طيات
// مرجوعة بتعذر» for the notification clerk of the court, as the server renders them for one browser
// (tests/helpers/page-request.ts). The clerk sees the envelope awaiting its certificate with «تسجيل شهادة تسليم
// ورقية» (its form needs the act's three windows); once a certificate of failure is recorded the envelope moves to
// the failed list with its day of attempt; a clerk of another court sees none of these rows, and the other roles
// are told the page does not exist.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, moroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { storeDocument } from '@/server/documents/service';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { sql } from '../helpers/db';
import { createCourt, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret } from '../helpers/filings';
import type { Client } from '../helpers/http';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

const PAGE = () => import('@/app/(app)/service-office/page');

useFreshDatabase();

let scenario!: CaseScenario;
let clerk!: TestUser;
let otherCourtClerk!: TestUser;
let awaitingId!: string;
let failedId!: string;

const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

const rendered = (outcome: PageOutcome) => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

/** The ids of the envelopes in the rows of every list of the page. */
const rowIds = (tree: ReturnType<typeof rendered>): string[] =>
  propsNamed(tree, 'rows')
    .flatMap((rows): unknown[] => (Array.isArray(rows) ? (rows as unknown[]) : []))
    .map((row) => (row as { id?: unknown }).id)
    .filter((id): id is string => typeof id === 'string');

async function envelope(partyId: string, channel: string): Promise<string> {
  const doc = await storeDocument({
    caseFileId: scenario.caseFileId,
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
  await sql(
    `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "dispatchedAt", "documentId", "createdAt")
     VALUES ($1, $2, $3, 'SUMMONS', $4::"EnvelopeChannel", 'DISPATCHED', $5, $6, now() - interval '3 days')`,
    [id, scenario.caseFileId, partyId, channel, new Date(clock.now().getTime() - 2 * 86_400_000), doc.id],
  );
  return id;
}

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'IN_NOTIFICATION' });
  await sql(`UPDATE "CaseFile" SET "registeredAt" = now() - interval '10 days', "createdAt" = now() - interval '10 days' WHERE id = $1`, [scenario.caseFileId]);
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'pages-clerk' });
  const other = await createCourt();
  otherCourtClerk = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: other.id }], label: 'pages-other-clerk' });
  awaitingId = await envelope(scenario.defendantPartyId, 'REGISTERED_MAIL');
  failedId = await envelope(scenario.plaintiffPartyId, 'CLERK');
  // The certificate filed through the route as the form sends it (its scan alone), then its effect drawn by the
  // rapporteur: impossible service (decision 142).
  const header = Buffer.from(JSON.stringify({ envelopeId: failedId, secret: await giveSigningSecret(clerk.id, 'Pages-secret-2026') }), 'utf8').toString('base64url');
  const res = await (await as(clerk)).post(`/api/v1/cases/${scenario.caseFileId}/uploads/case.certificate.record-paper`, undefined, {
    query: { name: 'certificate.pdf' },
    rawBody: Buffer.from(pdfBytes('paper certificate')),
    headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
  });
  expect(res.status).toBe(200);
  const yesterday = new Date(`${addDays(moroccoDay(clock.now()), -1)}T10:00:00+01:00`).toISOString();
  const assessed = await (await as(scenario.users.rapporteur)).post(`/api/v1/cases/${scenario.caseFileId}/actions/case.certificate.assess.failed`, {
    envelopeId: failedId,
    occurredAt: yesterday,
    ground: 'MOVED',
    secret: await giveSigningSecret(scenario.users.rapporteur.id, 'Pages-rapporteur-2026'),
  });
  expect(assessed.status).toBe(200);
}, 120_000);

describe('«مكتب التبليغ»: the paper certificates', () => {
  it('shows the clerk of the court the envelope awaiting its certificate, with the form of its three outcomes, and the failed return after it', async () => {
    const tree = rendered(await renderPage(PAGE, await as(clerk), '/service-office', {}));
    expect(rowIds(tree).sort()).toEqual([awaitingId, failedId].sort());
    // The page hands the form the window of each act; which row offers it is the row's `recordable`.
    const all = (propsNamed(tree, 'rows') as { id: string; status: string; recordable: boolean; occurredAt: Date | null }[][]).flat();
    expect(all.find((r) => r.id === awaitingId)?.recordable).toBe(true);
    expect(all.find((r) => r.id === failedId)?.recordable).toBe(false);
    const paper = propsNamed(tree, 'paper')[0] as { lines: Record<string, { title: string; effect: string }> };
    expect(Object.keys(paper.lines).sort()).toEqual(['failed', 'refused', 'served']);
    for (const outcome of Object.values(paper.lines)) expect(outcome.effect).not.toBe('');
    const failed = all.find((r) => r.id === failedId);
    expect(failed?.status).toBe('FAILED_MOVED');
    expect(failed?.occurredAt).toBeInstanceOf(Date);
  });

  it('shows a clerk of another court none of these rows', async () => {
    const outcome = await renderPage(PAGE, await as(otherCourtClerk), '/service-office', {});
    if (outcome.kind === 'rendered') expect(rowIds(outcome.tree)).toEqual([]);
    else expect(outcome.kind).toBe('not-found');
  });

  it('does not exist for the other roles', async () => {
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.defenseLawyer, scenario.users.bailiff]) {
      expect((await renderPage(PAGE, await as(user), '/service-office', {})).kind, user.id).toBe('not-found');
    }
  });
});
