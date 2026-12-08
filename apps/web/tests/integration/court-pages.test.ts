// Phase 3, lot 3d (decision 113; memo row 36; the conception, president's
// interface, lines 199 and 201; study, «شاشة قواعد التوزيع»), written before
// the code. The pages are rendered as the server renders them for one browser
// (tests/helpers/page-request.ts):
//   «قواعد التوزيع» (/court/distribution):
//     - opens to the court's president and to the judge he delegated, while the
//       delegation is in force; to anyone else it does not exist (logged);
//     - states the rule in force of the court: its version and dates, the roles
//       it makes candidates, its weights and the gap allowed, the panels it
//       specializes, and its provisional mark;
//     - lists the departures from the proposal and the changes of the court
//       («تغيير» and «تغيير القاضي المقرر») with their reason, newest first; no
//       «تعيين» of the proposal, and nothing of another court;
//     - shows the president the delegations of his court and how to grant or end
//       one; the deputy reads the log, not the delegations;
//   «الملفات الرائجة بالمحكمة» (/court/files):
//     - opens to the court's president alone;
//     - lists the court's running files by panel and rapporteur, those waiting
//       for their rapporteur apart; no file of another court, none judged.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { forgetRuleCache } from '@/server/rules/store';
import { login } from '../helpers/auth';
import { capturingEvents, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { propsNamed, renderPage, type PageOutcome } from '../helpers/page-request';
import type { Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

const DISTRIBUTION_PAGE = () => import('@/app/(app)/court/distribution/page');
const FILES_PAGE = () => import('@/app/(app)/court/files/page');

useFreshDatabase();

/** One session per user for the whole file: logging in at every render would lock the account. */
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}

const HOUR = 3_600_000;
const REASON_OTHER = 'تخصص القاضي في منازعات الأداء';
const REASON_CHANGE = 'مانع طارئ للقاضي المعين';
let court: CourtFixture;
let other: CourtFixture;
let panelA: string;
let panelB: string;
let president: TestUser;
let otherPresident: TestUser;
let judgeA: TestUser;
let judgeB: TestUser;
let deputy: TestUser;
let clerk: TestUser;
let delegationId: string;
const files: Record<string, string> = {};

interface Departure {
  readonly caseFileId: string;
  readonly kind: string;
  readonly reason: string;
  readonly assignedUserId: string;
  readonly proposedUserId: string | null;
  readonly previousUserId: string | null;
}
interface Group {
  readonly panelId: string | null;
  readonly rapporteurs: readonly { readonly userId: string | null; readonly files: readonly { readonly caseFileId: string }[] }[];
}

const rendered = (outcome: PageOutcome) => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

async function file(courtId: string, status: string, rapporteur: TestUser | null, panelId: string | null): Promise<string> {
  const f = await createCaseFile({ courtId, status });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', "registeredAt" = now(), "rapporteurUserId" = $2, "panelId" = $3 WHERE id = $1`, [f.id, rapporteur?.id ?? null, panelId]);
  return f.id;
}

async function log(caseFileId: string, courtId: string, kind: string, values: { proposed: TestUser | null; assigned: TestUser; previous?: TestUser; reason: string | null; at: Date; actor?: TestUser }): Promise<void> {
  const actor = values.actor ?? president;
  await sql(
    `INSERT INTO "RapporteurAssignment" (id, "caseFileId", "courtId", kind, "proposedUserId", "proposalReason", "assignedUserId", "previousUserId", reason, "actorUserId", "actorRoleAssignmentId", "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [randomUUID(), caseFileId, courtId, kind, values.proposed?.id ?? null, kind === 'CHANGE' ? null : 'NEXT_IN_ROTATION', values.assigned.id, values.previous?.id ?? null, values.reason, actor.id, actor.roleAssignmentId, values.at],
  );
}

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  court = await createCourt();
  await makeModelCourt(court.id);
  other = await createCourt();
  panelA = await createPanel(court.id);
  panelB = await createPanel(court.id);
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president' });
  otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: other.id }], label: 'president-other' });
  judgeA = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelA }], label: 'judge-a' });
  judgeB = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panelB }], label: 'judge-b' });
  deputy = await createUser({ roles: [{ role: 'PANEL_MEMBER', courtId: court.id, panelId: panelA }], label: 'deputy' });
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'registry' });
  delegationId = randomUUID();
  await sql(
    `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $6)`,
    [delegationId, court.id, president.id, president.roleAssignmentId, deputy.id, new Date(Date.now() - HOUR), new Date(Date.now() + 48 * HOUR)],
  );

  // The court's files: two running files of panel A and B, one waiting, one judged; one of another court.
  files.runningA = await file(court.id, 'IN_PREPARATION', judgeA, panelA);
  files.runningB = await file(court.id, 'IN_NOTIFICATION', judgeB, panelB);
  files.waiting = await file(court.id, 'REGISTERED', null, null);
  files.judged = await file(court.id, 'JUDGMENT_ISSUED', judgeA, panelA);
  files.elsewhere = await file(other.id, 'IN_PREPARATION', null, null);

  // The log: a «تعيين», a «تغيير», a later «تغيير القاضي المقرر»; and a departure in another court.
  await log(files.runningA, court.id, 'CONFIRM', { proposed: judgeA, assigned: judgeA, reason: null, at: new Date(Date.now() - 3 * HOUR) });
  await log(files.runningB, court.id, 'OTHER', { proposed: judgeA, assigned: judgeB, reason: REASON_OTHER, at: new Date(Date.now() - 2 * HOUR) });
  await log(files.runningB, court.id, 'CHANGE', { proposed: null, assigned: judgeA, previous: judgeB, reason: REASON_CHANGE, at: new Date(Date.now() - HOUR), actor: deputy });
  const otherJudge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: other.id }], label: 'judge-other' });
  await log(files.elsewhere, other.id, 'OTHER', { proposed: otherJudge, assigned: otherJudge, reason: 'تعليل محكمة أخرى', at: new Date(), actor: otherPresident });
});

describe('«قواعد التوزيع»', () => {
  it('opens to the president and to his deputy in force; to anyone else it does not exist, and the refusal is logged', async () => {
    for (const user of [president, deputy]) {
      expect((await renderPage(DISTRIBUTION_PAGE, await as(user), '/court/distribution', {})).kind, user.email).toBe('rendered');
    }
    for (const user of [judgeA, clerk]) {
      const { result, events } = await capturingEvents(async () => renderPage(DISTRIBUTION_PAGE, await as(user), '/court/distribution', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(events.some((e) => e.action === 'access.denied' && e.details.target === 'distribution'), user.email).toBe(true);
    }
  });

  it('states the rule in force of the court, provisional', async () => {
    const tree = rendered(await renderPage(DISTRIBUTION_PAGE, await as(president), '/court/distribution', {}));
    const [rule] = propsNamed(tree, 'rule') as { version: string; validFrom: string; uncertain: boolean; maxGap: number; weights: { pending: number; previous: number }; candidateRoles: readonly string[]; panels: readonly { panelName: string; caseTypes: readonly string[] }[] }[];
    expect(rule).toMatchObject({ version: '2026-08-23.1', validFrom: '2026-08-23', uncertain: true, maxGap: 3, weights: { pending: 1, previous: 1 } });
    expect(rule?.candidateRoles).toContain('JUDGE_RAPPORTEUR');
    // The model court's specialized panel (rules/distribution.json).
    expect(rule?.panels).toEqual([{ panelName: 'الهيئة التجارية الثانية', caseTypes: ['8205'] }]);
  });

  it('lists the departures and the changes of the court with their reason, newest first, nothing else', async () => {
    for (const user of [president, deputy]) {
      const tree = rendered(await renderPage(DISTRIBUTION_PAGE, await as(user), '/court/distribution', {}));
      const [departures] = propsNamed(tree, 'departures') as Departure[][];
      expect(departures?.map((d) => ({ kind: d.kind, reason: d.reason, caseFileId: d.caseFileId })), user.email).toEqual([
        { kind: 'CHANGE', reason: REASON_CHANGE, caseFileId: files.runningB },
        { kind: 'OTHER', reason: REASON_OTHER, caseFileId: files.runningB },
      ]);
      expect(departures?.[0]).toMatchObject({ assignedUserId: judgeA.id, previousUserId: judgeB.id, proposedUserId: null });
      expect(departures?.[1]).toMatchObject({ assignedUserId: judgeB.id, proposedUserId: judgeA.id, previousUserId: null });
    }
  });

  it('shows the president the delegations of his court, and the deputy none', async () => {
    const forPresident = rendered(await renderPage(DISTRIBUTION_PAGE, await as(president), '/court/distribution', {}));
    const [delegations] = propsNamed(forPresident, 'delegations') as { id: string; deputyUserId: string; inForce: boolean }[][];
    expect(delegations).toEqual([expect.objectContaining({ id: delegationId, deputyUserId: deputy.id, inForce: true })]);
    // The judges he may delegate: of his court, not himself.
    const [deputies] = propsNamed(forPresident, 'deputies') as { id: string }[][];
    expect(deputies?.map((d) => d.id).sort()).toEqual([judgeA.id, judgeB.id, deputy.id].sort());
    const forDeputy = rendered(await renderPage(DISTRIBUTION_PAGE, await as(deputy), '/court/distribution', {}));
    expect(propsNamed(forDeputy, 'delegations')).toEqual([]);
  });
});

describe('«الملفات الرائجة بالمحكمة»', () => {
  it('opens to the court\'s president alone; to anyone else it does not exist, and the refusal is logged', async () => {
    expect((await renderPage(FILES_PAGE, await as(president), '/court/files', {})).kind).toBe('rendered');
    for (const user of [deputy, judgeA, clerk]) {
      const { result, events } = await capturingEvents(async () => renderPage(FILES_PAGE, await as(user), '/court/files', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(events.some((e) => e.action === 'access.denied' && e.details.target === 'court.files'), user.email).toBe(true);
    }
  });

  it('lists the court\'s running files by panel and rapporteur, the waiting files apart, nothing judged or of another court', async () => {
    const tree = rendered(await renderPage(FILES_PAGE, await as(president), '/court/files', {}));
    const [groups] = propsNamed(tree, 'groups') as Group[][];
    const where = (caseFileId: string) => {
      for (const g of groups ?? []) for (const r of g.rapporteurs) if (r.files.some((f) => f.caseFileId === caseFileId)) return { panelId: g.panelId, userId: r.userId };
      return null;
    };
    expect(where(files.runningA ?? '')).toEqual({ panelId: panelA, userId: judgeA.id });
    expect(where(files.runningB ?? '')).toEqual({ panelId: panelB, userId: judgeB.id });
    expect(where(files.waiting ?? '')).toEqual({ panelId: null, userId: null });
    expect(where(files.judged ?? ''), 'a judged file').toBeNull();
    expect(where(files.elsewhere ?? ''), 'a file of another court').toBeNull();
    // The other court's president sees his file, not ours.
    const theirs = rendered(await renderPage(FILES_PAGE, await as(otherPresident), '/court/files', {}));
    const ids = (propsNamed(theirs, 'groups') as Group[][]).flat().flatMap((g) => g.rapporteurs.flatMap((r) => r.files.map((f) => f.caseFileId)));
    expect(ids).toContain(files.elsewhere);
    expect(ids).not.toContain(files.runningA);
  });
});
