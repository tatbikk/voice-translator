// Phase 3, lot «سجل الأعطال والشهادة الورقية», step 1: the screens of the outage register, rendered as the server
// renders them for one browser (tests/helpers/page-request.ts).
//   «سجل الأعطال» (/admin/outages): opens to the system administrator alone (the others are told it does not
//     exist, and the refusal is logged); lists the outages with a count of limits, never a file; «إنهاء العطب» on
//     an ongoing outage, «تسجيل مرجع البلاغ» on an ended one without a bulletin, none on a settled one;
//   «ملفات صادف يومها الأخير عطبا» (/outage-files): opens to the judges; the rapporteur sees his own file with its
//     limit and «تأكيد التمديد» while it is provisional; another judge sees none; nobody else sees the page;
//   the notice of the start page: an ongoing outage, or one ended in the last seven days, and no other.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, moroccoDay, startOfMoroccoDay } from '@mahkama/core';
import { clock } from '@/server/clock';
import { recentOutages } from '@/server/outages/notice';
import { adminSession, type AdminSession } from '../helpers/admin';
import { login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, one, sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import type { Client } from '../helpers/http';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

const REGISTER_PAGE = () => import('@/app/(app)/admin/outages/page');
const FILES_PAGE = () => import('@/app/(app)/outage-files/page');

useFreshDatabase();

const today = () => moroccoDay(clock.now());
const at = (day: string, hour: number) => new Date(startOfMoroccoDay(day).getTime() + hour * 3_600_000);

let primary!: AdminSession;
let scenario!: CaseScenario;
let otherJudge!: TestUser;
let limitId!: string;
let endedId!: string;
let settledId!: string;
let ongoingId!: string;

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

const record = async (body: Record<string, unknown>): Promise<string> => {
  const res = await primary.client.post('/api/v1/admin/outages', body);
  expect(res.status).toBe(200);
  return (res.data as { outageId: string }).outageId;
};

beforeAll(async () => {
  loadRuleTables();
  primary = await adminSession();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  otherJudge = await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'judge-other' });
  expect((await reauthenticate(primary.client, primary.admin.password ?? '')).status).toBe(200);
  // A running limit whose last day falls in the first outage, as the applier writes it.
  const day = addDays(today(), -60);
  const ruleSet = await one<{ id: string }>(`SELECT id FROM "RuleSet" WHERE kind = 'TIME_LIMITS' ORDER BY id LIMIT 1`);
  const endsAt = startOfMoroccoDay(addDays(day, 1));
  const rows = await sql<{ id: string }>(
    `INSERT INTO "TimeLimit" (id, "caseFileId", "ruleCode", "ruleSetId", "partyId", "startsAt", "endsAt", "lastDay", "baseEndsAt", "baseLastDay", electronic, status, computation)
     VALUES (gen_random_uuid(), $1, 'REPLY', $2, $3, $4, $5, $6, $5, $6, false, 'RUNNING', '{"uncertainties":[]}'::jsonb) RETURNING id`,
    [scenario.caseFileId, ruleSet.id, scenario.defendantPartyId, new Date(endsAt.getTime() - 20 * 86_400_000), endsAt, day],
  );
  limitId = rows[0]!.id;
  endedId = await record({ startedAt: at(day, 9).toISOString(), endedAt: at(day, 12).toISOString() });
  settledId = await record({ startedAt: at(addDays(today(), -30), 9).toISOString(), endedAt: at(addDays(today(), -30), 10).toISOString() });
  expect((await primary.client.post(`/api/v1/admin/outages/${settledId}/bulletin`, { reference: 'BLG-2026-1' })).status).toBe(200);
  ongoingId = await record({ startedAt: new Date(clock.now().getTime() - 3_600_000).toISOString() });
}, 120_000);

describe('«سجل الأعطال»', () => {
  it('opens to the system administrator; to anyone else it does not exist, and the refusal is logged', async () => {
    expect((await renderPage(REGISTER_PAGE, primary.client, '/admin/outages', {})).kind).toBe('rendered');
    for (const user of [scenario.users.rapporteur, scenario.users.registrationClerk, scenario.users.plaintiffLawyer]) {
      const { result, events } = await capturingEvents(async () => renderPage(REGISTER_PAGE, await as(user), '/admin/outages', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(events.some((e) => e.action === 'access.denied' && e.details.target === 'admin.outages'), user.email).toBe(true);
    }
  });

  it('offers «إنهاء العطب» to the ongoing outage and «تسجيل مرجع البلاغ» to the ended one without a bulletin, and nothing to the settled one', async () => {
    const tree = rendered(await renderPage(REGISTER_PAGE, primary.client, '/admin/outages', {}));
    const paths = propsNamed(tree, 'path').filter((p): p is string => typeof p === 'string');
    expect(paths).toContain('/api/v1/admin/outages');
    expect(paths).toContain(`/api/v1/admin/outages/${ongoingId}/end`);
    expect(paths).toContain(`/api/v1/admin/outages/${endedId}/bulletin`);
    expect(paths.filter((p) => p.includes(settledId))).toEqual([]);
    expect(paths.filter((p) => p.includes(endedId) && p.endsWith('/end'))).toEqual([]);
  });
});

describe('«ملفات صادف يومها الأخير عطبا»', () => {
  it('shows the rapporteur his file and its provisional limit with «تأكيد التمديد»', async () => {
    const tree = rendered(await renderPage(FILES_PAGE, await as(scenario.users.rapporteur), '/outage-files', {}));
    expect(propsNamed(tree, 'timeLimitId')).toEqual([limitId]);
    expect(propsNamed(tree, 'caseFileId')).toContain(scenario.caseFileId);
  });

  it('shows another judge none of it', async () => {
    const tree = rendered(await renderPage(FILES_PAGE, await as(otherJudge), '/outage-files', {}));
    expect(propsNamed(tree, 'timeLimitId')).toEqual([]);
    expect(propsNamed(tree, 'caseFileId')).toEqual([]);
  });

  it('does not exist for the administrator, the clerk and the lawyer', async () => {
    for (const client of [primary.client, await as(scenario.users.registrationClerk), await as(scenario.users.plaintiffLawyer)]) {
      expect((await renderPage(FILES_PAGE, client, '/outage-files', {})).kind).toBe('not-found');
    }
  });

  it('shows the limit as confirmed, without the button, once the bulletin of its outage is recorded', async () => {
    expect((await primary.client.post(`/api/v1/admin/outages/${endedId}/bulletin`, { reference: 'BLG-2026-2' })).status).toBe(200);
    const tree = rendered(await renderPage(FILES_PAGE, await as(scenario.users.rapporteur), '/outage-files', {}));
    expect(propsNamed(tree, 'timeLimitId')).toEqual([]);
    expect(propsNamed(tree, 'href')).toContain(`/cases/${scenario.caseFileId}`);
  });
});

describe('the notice of an outage', () => {
  it('names an ongoing outage and one ended in the last seven days, and no older one', async () => {
    const recent = await recentOutages(clock.now());
    expect(recent.map((o) => o.id)).toEqual([ongoingId]);
    expect(recent[0]?.endedAt).toBeNull();
    const fresh = await record({ startedAt: at(addDays(today(), -5), 9).toISOString(), endedAt: at(addDays(today(), -5), 11).toISOString() });
    expect((await recentOutages(clock.now())).map((o) => o.id).sort()).toEqual([fresh, ongoingId].sort());
  });
});
