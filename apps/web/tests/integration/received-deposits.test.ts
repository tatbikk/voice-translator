// «الإيداعات الواردة» of the registry office (the conception, line 275; project
// plan, «مطابقة ما بني»), written before the code:
//   - every file registered at the clerk's court, in the serial order of its
//     receipt in the electronic register (arts 76 and 628), a page at a time,
//     with the total;
//   - each with its state: «مقيد» before the office's stamp, «في انتظار تعيين
//     المقرر» after it, «معين» once the president assigned a rapporteur;
//   - no file of another court, nor a file that was never registered;
//   - nothing for a user without the office's list (a lawyer, the president);
//   - what the query selects is what the core grants (case.view), row for row.
import { beforeAll, describe, expect, it } from 'vitest';
import { authorize, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { cutOf, PAGE_SIZE, type Page } from '@/server/lists/paging';
import { receivedDeposits, type ReceivedDeposit } from '@/server/offices/registry';
import { one, sql } from '../helpers/db';
import { createCaseFile, createCourt, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const NOW = new Date();
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const context = () => ({ mode: 'demo' as const, demoToolsEnabled: false, now: NOW });

let courtA: CourtFixture;
let courtB: CourtFixture;
let clerkA: TestUser;
let clerkB: TestUser;
let presidentA: TestUser;
let lawyer: TestUser;
let judgeA: TestUser;

/** What the seed made in court A, in the order of receipt, with the state each must show. */
const seededA: { id: string; state: ReceivedDeposit['state'] }[] = [];
let seededB = '';
let neverRegisteredA = '';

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

/** A file registered at the given moment, stamped or assigned as asked. */
async function registeredFile(
  court: CourtFixture,
  options: { at: Date; status?: string; stamped?: boolean; rapporteur?: TestUser },
): Promise<string> {
  const file = await createCaseFile({ courtId: court.id, status: options.status ?? 'REGISTERED' });
  await sql(
    `UPDATE "CaseFile" SET "registeredAt" = $2, "createdAt" = $2, "registrationStampedAt" = $3, "rapporteurUserId" = $4 WHERE id = $1`,
    [file.id, options.at, options.stamped ? new Date(options.at.getTime() + 60_000) : null, options.rapporteur?.id ?? null],
  );
  return file.id;
}

async function allPages(read: (page: number) => Promise<Page<ReceivedDeposit>>): Promise<ReceivedDeposit[]> {
  const rows: ReceivedDeposit[] = [];
  for (let page = 1; page < 100; page += 1) {
    const result = await read(page);
    rows.push(...result.rows);
    if (result.to >= result.total) return rows;
  }
  throw new Error('more than 100 pages');
}

beforeAll(async () => {
  courtA = await createCourt();
  courtB = await createCourt();
  clerkA = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: courtA.id }], label: 'clerk-a' });
  clerkB = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: courtB.id }], label: 'clerk-b' });
  presidentA = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: courtA.id }], label: 'president-a' });
  lawyer = await createUser({ roles: ['LAWYER'], label: 'lawyer' });
  judgeA = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: courtA.id }], label: 'judge-a' });

  // Court A, seeded newest first so that the order of insertion is never the order shown: two more than a page,
  // the oldest assigned and in notification, then assigned, then stamped, then the rest only registered.
  const count = PAGE_SIZE.received + 2;
  const states: ReceivedDeposit['state'][] = [];
  for (let i = 0; i < count; i += 1) states.push(i < 2 ? 'ASSIGNED' : i < 4 ? 'AWAITING_RAPPORTEUR' : 'REGISTERED');
  for (let i = count - 1; i >= 0; i -= 1) {
    const state = states[i] ?? 'REGISTERED';
    const id = await registeredFile(courtA, {
      at: daysAgo(30 - i),
      status: state === 'ASSIGNED' ? (i === 0 ? 'IN_NOTIFICATION' : 'RAPPORTEUR_ASSIGNED') : 'REGISTERED',
      stamped: state !== 'REGISTERED',
      ...(state === 'ASSIGNED' ? { rapporteur: judgeA } : {}),
    });
    seededA[i] = { id, state };
  }
  // A file of court A never registered (a draft's file awaiting its serial number), and one file of court B.
  neverRegisteredA = (await createCaseFile({ courtId: courtA.id, status: 'FILED' })).id;
  seededB = await registeredFile(courtB, { at: daysAgo(3) });
});

describe('«الإيداعات الواردة» of the registry office', () => {
  it('shows every file registered at the court in the order of its receipt, a page at a time, with the total', async () => {
    const subject = await subjectOf(clerkA);
    const first = await receivedDeposits(subject, context(), 1);
    expect(first.total).toBe(PAGE_SIZE.received + 2);
    expect(first.rows.map((r) => r.caseFileId)).toEqual(seededA.slice(0, PAGE_SIZE.received).map((s) => s.id));
    expect(cutOf(first)).toEqual({ from: 1, to: PAGE_SIZE.received, total: PAGE_SIZE.received + 2, previous: null, next: 2 });
    const times = first.rows.map((r) => r.registeredAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));

    const second = await receivedDeposits(subject, context(), 2);
    expect(second.rows.map((r) => r.caseFileId)).toEqual(seededA.slice(PAGE_SIZE.received).map((s) => s.id));
  });

  it('gives each file its state: registered, awaiting the rapporteur after the stamp, assigned', async () => {
    const rows = await allPages(async (page) => receivedDeposits(await subjectOf(clerkA), context(), page));
    expect(rows.map((r) => [r.caseFileId, r.state])).toEqual(seededA.map((s) => [s.id, s.state]));
    expect(new Set(rows.map((r) => r.state))).toEqual(new Set(['ASSIGNED', 'AWAITING_RAPPORTEUR', 'REGISTERED']));
  });

  it('never shows a file of another court, nor one never registered', async () => {
    const all = (await allPages(async (page) => receivedDeposits(await subjectOf(clerkA), context(), page))).map((r) => r.caseFileId);
    expect(all).not.toContain(seededB);
    expect(all).not.toContain(neverRegisteredA);
    const other = await receivedDeposits(await subjectOf(clerkB), context(), 1);
    expect(other.rows.map((r) => r.caseFileId)).toEqual([seededB]);
    expect(other.rows[0]?.state).toBe('REGISTERED');
  });

  it('shows nothing to a user without the office list', async () => {
    for (const user of [presidentA, lawyer, judgeA]) {
      const page = await receivedDeposits(await subjectOf(user), context(), 1);
      expect(page.total).toBe(0);
      expect(page.rows).toEqual([]);
    }
  });

  it('selects only files the core lets the clerk open (case.view), row for row', async () => {
    const subject = await subjectOf(clerkA);
    for (const row of await allPages((page) => receivedDeposits(subject, context(), page))) {
      const snapshot = await caseSnapshot(row.caseFileId, NOW);
      expect(snapshot).not.toBeNull();
      if (!snapshot) continue;
      expect(authorize(subject, 'case.view', { kind: 'case', snapshot }, context()).allowed).toBe(true);
    }
  });
});
