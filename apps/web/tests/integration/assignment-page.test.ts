// «تعيين القاضي المقرر» (the conception, president's interface; study, «شاشة
// التعيين»; decision 113), and «تغيير القاضي المقرر» on the case page, written
// before the code. The page is rendered as the server renders it for one
// browser (tests/helpers/page-request.ts):
//   - it opens to the court's president and to the judge he delegated, while
//     the delegation is in force; to anyone else it does not exist (404,
//     logged under the page's id);
//   - it lists the court's new files waiting for their rapporteur, and no file
//     of another court nor one already assigned; for each, the judge the rule
//     proposes and the load of each judge, with the two buttons: «تعيين» of the
//     proposal, «تغيير» to another judge of the court with a reason; with no
//     proposal, «تغيير» alone;
//   - «تغيير» never offers the proposal, nor the deputy himself;
//   - on the case page, «تغيير القاضي المقرر» offers the court's rapporteurs
//     but the one assigned, and not the deputy himself.
import { isValidElement, type ReactNode } from 'react';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { proposalFor } from '@/server/assignment/proposal';
import { forgetRuleCache } from '@/server/rules/store';
import { login } from '../helpers/auth';
import { capturingEvents, sql } from '../helpers/db';
import { createCaseFile, createCourt, createPanel, createUser, type CourtFixture, type TestUser } from '../helpers/factories';
import { renderPage, type PageOutcome } from '../helpers/page-request';
import type { Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);

const ASSIGNMENT_PAGE = () => import('@/app/(app)/court/assignment/page');
const CASE_PAGE = () => import('@/app/(app)/cases/[caseId]/page');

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
let court: CourtFixture;
let other: CourtFixture;
let president: TestUser;
let otherPresident: TestUser;
const judges: TestUser[] = [];
let deputy: TestUser;
let undelegated: TestUser;
let clerk: TestUser;
let waiting: string;
let waitingElsewhere: string;
let assigned: string;

/** The props of every act button of the tree: the elements that carry a file and an act's code. */
interface ActButton {
  readonly caseFileId: string;
  readonly code: string;
  readonly proposedUserId?: string;
  /** the judge «تعيين» assigns, named in its window (review L1) */
  readonly proposedName?: string;
  readonly judges?: readonly { readonly id: string; readonly name: string; readonly load?: number }[];
}
function actButtons(tree: ReactNode): ActButton[] {
  const found: ActButton[] = [];
  const seen = new Set<unknown>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (isValidElement(node)) {
      const props = node.props as Record<string, unknown>;
      if (typeof props.caseFileId === 'string' && typeof props.code === 'string') found.push(props as unknown as ActButton);
      for (const value of Object.values(props)) visit(value);
      return;
    }
    for (const value of Object.values(node as Record<string, unknown>)) if (typeof value === 'object') visit(value);
  };
  visit(tree);
  return found;
}

const rendered = (outcome: PageOutcome): ReactNode => {
  if (outcome.kind !== 'rendered') throw new Error(`the page did not render: ${outcome.kind}`);
  return outcome.tree;
};

async function waitingFile(courtId: string): Promise<string> {
  const f = await createCaseFile({ courtId, status: 'REGISTERED' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`, [f.id]);
  return f.id;
}

beforeAll(async () => {
  loadRuleTables();
  forgetRuleCache();
  court = await createCourt();
  await makeModelCourt(court.id);
  other = await createCourt();
  const panel = await createPanel(court.id);
  president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'president' });
  otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: other.id }], label: 'president-other' });
  for (const i of [0, 1, 2]) judges.push(await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id, panelId: panel }], label: `judge-${String(i)}` }));
  deputy = judges[2] as TestUser;
  undelegated = judges[1] as TestUser;
  await sql(
    `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $6)`,
    [randomUUID(), court.id, president.id, president.roleAssignmentId, deputy.id, new Date(Date.now() - HOUR), new Date(Date.now() + 48 * HOUR)],
  );
  clerk = await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: court.id }], label: 'registry' });
  waiting = await waitingFile(court.id);
  waitingElsewhere = await waitingFile(other.id);
  assigned = await waitingFile(court.id);
  // Of another panel than the deputy's, so that only his delegation could relate him to it (decision 114).
  const otherPanel = await createPanel(court.id);
  await sql(`UPDATE "CaseFile" SET status = 'RAPPORTEUR_ASSIGNED', "rapporteurUserId" = $2, "panelId" = $3 WHERE id = $1`, [assigned, judges[0]?.id, otherPanel]);
});

describe('who opens the assignment screen', () => {
  it('the president and the judge he delegated; to anyone else it does not exist, and the refusal is logged', async () => {
    for (const user of [president, deputy]) {
      expect((await renderPage(ASSIGNMENT_PAGE, await as(user), '/court/assignment', {})).kind, user.email).toBe('rendered');
    }
    for (const user of [undelegated, clerk]) {
      const { result, events } = await capturingEvents(async () => renderPage(ASSIGNMENT_PAGE, await as(user), '/court/assignment', {}));
      expect(result.kind, user.email).toBe('not-found');
      expect(events.some((e) => e.action === 'access.denied' && e.details.target === 'assignment'), user.email).toBe(true);
    }
  });
});

describe('what the assignment screen lists', () => {
  it('the court\'s files waiting for their rapporteur, with «تعيين» of the proposal and «تغيير» to another judge', async () => {
    const buttons = actButtons(rendered(await renderPage(ASSIGNMENT_PAGE, await as(president), '/court/assignment', {})));
    const files = new Set(buttons.map((b) => b.caseFileId));
    expect(files.has(waiting)).toBe(true);
    expect(files.has(waitingElsewhere), 'a file of another court').toBe(false);
    expect(files.has(assigned), 'a file already assigned').toBe(false);
    const proposal = (await proposalFor(waiting, new Date()))?.proposal;
    const confirm = buttons.find((b) => b.caseFileId === waiting && b.code === 'case.rapporteur.confirm');
    expect(confirm?.proposedUserId).toBe(proposal?.userId);
    expect(confirm?.proposedName).toBe(judges.find((j) => j.id === proposal?.userId)?.fullName);
    const other = buttons.find((b) => b.caseFileId === waiting && b.code === 'case.rapporteur.assign-other');
    const offered = (other?.judges ?? []).map((j) => j.id);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered).not.toContain(proposal?.userId);
    for (const id of offered) expect(judges.map((j) => j.id)).toContain(id);
    // The load of each judge, as the rule counted it.
    for (const j of other?.judges ?? []) expect(j.load).toBe(proposal?.considered.find((c) => c.userId === j.id)?.load);
  });

  it('never offers the deputy himself in «تغيير»', async () => {
    const buttons = actButtons(rendered(await renderPage(ASSIGNMENT_PAGE, await as(deputy), '/court/assignment', {})));
    const other = buttons.find((b) => b.caseFileId === waiting && b.code === 'case.rapporteur.assign-other');
    expect(other).toBeDefined();
    expect((other?.judges ?? []).map((j) => j.id)).not.toContain(deputy.id);
  });

  it('shows the president of another court none of these files', async () => {
    const buttons = actButtons(rendered(await renderPage(ASSIGNMENT_PAGE, await as(otherPresident), '/court/assignment', {})));
    expect(buttons.map((b) => b.caseFileId)).not.toContain(waiting);
    expect(buttons.map((b) => b.caseFileId)).toContain(waitingElsewhere);
    // No rapporteur in that court: no proposal, so «تغيير» alone.
    expect(buttons.filter((b) => b.caseFileId === waitingElsewhere).map((b) => b.code)).toEqual(['case.rapporteur.assign-other']);
  });
});

describe('«تعيين» on the case page', () => {
  it('names the judge the rule proposes (review L1)', async () => {
    const buttons = actButtons(rendered(await renderPage(CASE_PAGE, await as(president), `/cases/${waiting}`, { caseId: waiting })));
    const confirm = buttons.find((b) => b.code === 'case.rapporteur.confirm');
    const proposal = (await proposalFor(waiting, new Date()))?.proposal;
    expect(confirm?.proposedUserId).toBe(proposal?.userId);
    expect(confirm?.proposedName).toBe(judges.find((j) => j.id === proposal?.userId)?.fullName);
  });
});

describe('«تغيير القاضي المقرر» on the case page', () => {
  it('offers the court\'s rapporteurs but the one assigned, and is not the deputy\'s', async () => {
    const forPresident = actButtons(rendered(await renderPage(CASE_PAGE, await as(president), `/cases/${assigned}`, { caseId: assigned })));
    const change = forPresident.find((b) => b.code === 'case.rapporteur.change');
    expect(change?.caseFileId).toBe(assigned);
    expect((change?.judges ?? []).map((j) => j.id).sort()).toEqual([judges[1]?.id, judges[2]?.id].sort());
    // An assigned file is no longer the deputy's: its page does not exist for him (decision 114).
    expect((await renderPage(CASE_PAGE, await as(deputy), `/cases/${assigned}`, { caseId: assigned })).kind).toBe('not-found');
  });
});
