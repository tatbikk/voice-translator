// Phase 3, lot 4d, written before the code: «إنذار بتصحيح المسطرة» (case.order.cure-defects, arts. 11
// and 77; plan of lot 4, decisions 1, 2, 5 and 13; memo rows 10, 26, 28, 29, 40, 41, 44, 45 and 46;
// renamed and given its grounds by the owner's decision of 8 December 2026, decision 124).
//   - the rapporteur of the file alone warns, in the statuses of the core's table, signed with his
//     signing secret checked before anything is written;
//   - the warning carries its text (the ready text generated from the checklist, edited or replaced by
//     the judge), the days the judge fixes (a whole number within a bound) and its addressees, each a
//     party of this very file; by default the claimants the checklist names;
//   - it files a fixed order of the file, for the court alone, signed by the rapporteur alone in the
//     same transaction; and one envelope «جاهز» per addressee, by the channel the law gives him,
//     keeping the days for the service that will open the limit (lots 5 and 6): the act itself opens
//     no limit (memo row 41);
//   - the envelope and the order are seen by the court's side alone until «تنفيذ» (memo row 40);
//   - the warning carries one ground at least, from the closed list of the core, each recorded as a
//     code in the order and in the event; the ground the judge writes is in the order alone;
//   - the free text is in the order alone, never in the event log (memo row 46);
//   - the order's copy is printed by the worker, once.
// A refusal writes nothing.
import { randomUUID } from 'node:crypto';
import { isValidElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { composeCureText } from '@/components/case/cure-text';
import { cureDraftOf } from '@/server/cases/cure-defects';
import { cureOrderTerms, printOrderCopy } from '@/server/cases/order-print';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { documentHtml } from '@/server/documents/generate';
import { sha256Hex } from '@/server/documents/service';
import { documentStore } from '@/server/documents/store';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, events, forging, one, sql } from '../helpers/db';
import { createCaseFile, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { renderPage, type PageOutcome } from '../helpers/page-request';
import { containsRightToLeft, pdfPages } from '../helpers/pdf-text';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

vi.mock('next/headers', async () => (await import('../helpers/page-request')).NEXT_HEADERS);
const CASE_PAGE = () => import('@/app/(app)/cases/[caseId]/page');

useFreshDatabase();

const t = translator('ar');
const ACT = 'case.order.cure-defects';
const TEXT = 'بيان الموطن الكامل للمدعى عليه والإدلاء بنسختين من المقال الافتتاحي';
const HOSTILE = '<script>alert(1)</script>{{judgeName}}';
/** The act's name, the law's words (arts. 11 and 77; decision 124). */
const NAME = 'إنذار بتصحيح المسطرة';
/** The ground every request below names, unless it tests the grounds. */
const GROUNDS = { grounds: ['STATEMENTS'] };
const OTHER_TEXT = 'الإدلاء بأصل الوكالة الخاصة المعتمدة في المقال';

let scenario: CaseScenario;
let secret: string;
let asRapporteur: Client;
let notificationClerk: TestUser;
let litigant: TestUser;
/** A party with neither counsel nor account: served by a bailiff. */
let unrepresented: string;
/** A party whose litigant accepted electronic service. */
let electronic: string;

const path = (fileId: string) => `/api/v1/cases/${fileId}/actions/${ACT}`;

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

/** Everything the act writes on a file, to check that a refusal wrote none of it. */
async function trace(fileId: string): Promise<unknown> {
  return {
    status: (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [fileId])).status,
    orders: await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [fileId]),
    envelopes: await count(`SELECT count(*) FROM "Envelope" WHERE "caseFileId" = $1`, [fileId]),
    limits: await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [fileId]),
    circles: await count(`SELECT count(*) FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE d."caseFileId" = $1`, [fileId]),
    ordered: await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.cure-defects.ordered'`, [fileId]),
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
  fixedDays: number | null;
  dispatchedAt: Date | null;
}
const envelopesOf = (fileId: string) =>
  sql<EnvelopeRow>(
    `SELECT e.id, e."partyId", e.purpose, e.channel::text AS channel, e.status::text AS status, e."agentUserId", e."documentId", e."fixedDays", e."dispatchedAt"
       FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId" WHERE e."caseFileId" = $1 ORDER BY e."createdAt", p.position`,
    [fileId],
  );

/** A file of the rapporteur, fresh: the scenario's parties with their counsel, assigned to him. */
async function freshFile(status = 'RAPPORTEUR_ASSIGNED', kind: 'FIRST_INSTANCE' | 'APPEAL' = 'FIRST_INSTANCE'): Promise<string> {
  const f = await createCaseFile({ courtId: scenario.courtId, status });
  await sql(
    `UPDATE "CaseFile" SET kind = $4::"CaseKind", "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, kind],
  );
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, $3, 'LEGAL', 'شركة جيم', 1)`, [
    randomUUID(),
    f.id,
    kind === 'APPEAL' ? 'APPELLANT' : 'PLAINTIFF',
  ]);
  return f.id;
}

const partiesOf = (fileId: string) => sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 ORDER BY position`, [fileId]);

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  secret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  asRapporteur = await login(scenario.users.rapporteur);
  notificationClerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'notification-clerk' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  unrepresented = randomUUID();
  electronic = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'مدعى عليه بلا محام', 3)`,
    [unrepresented, scenario.caseFileId],
  );
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId", "eServiceAcceptedAt") VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'متقاض قبل التبليغ الإلكتروني', 4, $3, now())`,
    [electronic, scenario.caseFileId, litigant.id],
  );
});

describe('who warns (memo row 10)', () => {
  it('is refused to another rapporteur, the panel, the registry, counsel, the bailiff and the prosecution, and the refusal is logged', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    const { users } = scenario;
    for (const user of [users.otherRapporteur, users.panelPresident, users.registrationClerk, users.plaintiffLawyer, users.bailiff, users.prosecutor, notificationClerk]) {
      const userSecret = await giveSigningSecret(user.id, `Other-secret-${user.id.slice(0, 8)}`);
      const { result: res, events: written } = await capturingEvents(async () =>
        (await login(user)).post(path(fileId), { ...GROUNDS, text: TEXT, days: 10, partyIds: [party?.id], secret: userSecret }),
      );
      expect([403, 404], `${user.email}: ${describeResponse(res)}`).toContain(res.status);
      expect(written.some((e) => e.action === 'access.denied' || e.action === 'case.action.refused'), user.email).toBe(true);
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused in a status the table does not list', async () => {
    for (const status of ['REGISTERED', 'IN_DELIBERATION']) {
      const fileId = await freshFile(status);
      const before = await trace(fileId);
      const [party] = await partiesOf(fileId);
      const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days: 10, partyIds: [party?.id], secret });
      expect([403, 404, 409], `${status}: ${describeResponse(res)}`).toContain(res.status);
      expect(await trace(fileId), status).toEqual(before);
    }
  });
});

describe('the input of the warning', () => {
  it('is refused without the secret or with a wrong one, and nothing is written', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    for (const s of [undefined, 'Wrong-secret-2026']) {
      const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days: 10, partyIds: [party?.id], secret: s });
      expect({ status: res.status, code: res.code }, `${String(s)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'SIGNING_SECRET_INVALID' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused without days, or with days that are not a whole number within the bound', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    for (const days of [undefined, null, 0, -3, 1.5, '10', 91, 100000]) {
      const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${String(days)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused with an empty text, a text of blanks or invisible marks, or a text past its bound', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    for (const text of [undefined, '', '   \n  ', String.fromCodePoint(0x200f, 0x200e, 0x2066), 'ب'.repeat(6001)]) {
      const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text, days: 10, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${String(text).slice(0, 20)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('is refused for no addressee, an addressee twice, or a party of another file (memo row 44)', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    for (const partyIds of [[], [party?.id, party?.id], [scenario.plaintiffPartyId], [party?.id, scenario.defendantPartyId], [randomUUID()], ['not-a-uuid']]) {
      const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days: 10, partyIds, secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(partyIds)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('refuses an unknown field', async () => {
    const fileId = await freshFile();
    const [party] = await partiesOf(fileId);
    const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days: 10, partyIds: [party?.id], secret, opensLimit: true });
    expect(res.status, describeResponse(res)).toBe(422);
  });
});

// The owner's decision of 8 December 2026 (decision 124): one ground at least, from the core's list.
describe('the grounds of the warning (decision 124)', () => {
  it('are refused when missing, empty, unknown, repeated, or not a list, and nothing is written', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    for (const grounds of [undefined, null, [], ['DEFECTS'], ['statements'], ['STATEMENTS', 'STATEMENTS'], 'STATEMENTS', ['إثبات الصفة']]) {
      const res = await asRapporteur.post(path(fileId), { grounds, text: TEXT, days: 10, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(grounds)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('refuses the conditions of art. 11 without their ground, their ground without one of them, or an unknown one', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    const bodies = [
      { grounds: ['ACTION_CONDITIONS'] },
      { grounds: ['ACTION_CONDITIONS'], conditions: [] },
      { grounds: ['ACTION_CONDITIONS'], conditions: ['AGE'] },
      { grounds: ['ACTION_CONDITIONS'], conditions: ['CAPACITY', 'CAPACITY'] },
      { grounds: ['STATEMENTS'], conditions: ['CAPACITY'] },
    ];
    for (const body of bodies) {
      const res = await asRapporteur.post(path(fileId), { ...body, text: TEXT, days: 10, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(body)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('refuses a prior procedure without its ground or its ground without one, and the judge’s ground without its text or its text without it', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    const bodies = [
      { grounds: ['PRIOR_PROCEDURE'] },
      { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'MEDIATION' },
      { grounds: ['STATEMENTS'], priorProcedure: 'LABOUR_CONCILIATION' },
      { grounds: ['OTHER'] },
      { grounds: ['OTHER'], otherGround: '   ' },
      { grounds: ['OTHER'], otherGround: 'ب'.repeat(1001) },
      { grounds: ['STATEMENTS'], otherGround: OTHER_TEXT },
    ];
    for (const body of bodies) {
      const res = await asRapporteur.post(path(fileId), { ...body, text: TEXT, days: 10, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(body).slice(0, 80)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('a prior procedure: its code in the order and the event, art. 313 for the labour conciliation; the claimants by default', async () => {
    const fileId = await freshFile();
    const [party] = await partiesOf(fileId);
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة هاء', 2)`, [randomUUID(), fileId]);
    const res = await asRapporteur.post<{ documentId: string }>(path(fileId), { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'LABOUR_CONCILIATION', text: TEXT, days: 9, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(fileId)).map((e) => e.partyId)).toEqual([party?.id]);
    const ordered = (await events('case.cure-defects.ordered')).filter((e) => e.caseFileId === fileId);
    expect(ordered.map((e) => ({ grounds: e.details.grounds, conditions: e.details.conditions, priorProcedure: e.details.priorProcedure }))).toEqual([
      { grounds: 'PRIOR_PROCEDURE', conditions: null, priorProcedure: 'LABOUR_CONCILIATION' },
    ]);
    expect(ordered.map((e) => e.legalBasis)).toEqual([{ kind: 'LAW', law: '58.25', articles: [313] }]);
  });

  it('the conditions of the action address the claimant by default, though the checklist names no defect of his', async () => {
    const fileId = await freshFile();
    const [plaintiff] = await partiesOf(fileId);
    const defendant = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة واو', 2)`, [defendant, fileId]);
    const res = await asRapporteur.post(path(fileId), { grounds: ['ACTION_CONDITIONS'], conditions: ['CAPACITY'], text: TEXT, days: 12, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(fileId)).map((e) => e.partyId)).toEqual([plaintiff?.id]);
    // The judge may address any party.
    const other = await asRapporteur.post(path(fileId), { grounds: ['ACTION_CONDITIONS'], conditions: ['AUTHORIZATION'], text: TEXT, days: 12, partyIds: [defendant], secret });
    expect(other.status, describeResponse(other)).toBe(200);
    expect((await envelopesOf(fileId)).map((e) => e.partyId)).toEqual([plaintiff?.id, defendant]);
  });
});

describe('the ready text (decision 13, conception rows ت-045 and ت-254)', () => {
  it('is generated for the rapporteur from the checklist: one line per defect of art. 77, by party; not the court fee', async () => {
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    const draft = await cureDraftOf(scenario.caseFileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    expect(draft).not.toBeNull();
    expect(draft?.text).toContain(t('case.cure.ready.line.PARTY_QUALITY_MISSING', { party: 'شركة ألف للتوريدات' }));
    expect(draft?.text).toContain(t('case.cure.ready.line.APPLICATION_NOT_SIGNED'));
    expect(draft?.text).not.toContain(t('filing.check.COURT_FEE_NOT_PAID'));
    // The claimant is chosen by default; every party of the file may be chosen.
    expect(draft?.addressees.filter((a) => a.chosen).map((a) => a.id)).toEqual([scenario.plaintiffPartyId]);
    expect(draft?.addressees.map((a) => a.id)).toEqual(expect.arrayContaining([scenario.plaintiffPartyId, scenario.defendantPartyId, unrepresented, electronic]));
  });

  it('ticks the grounds the checklist shows, each with its article, never the conditions of the action (decision 124)', async () => {
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    const draft = await cureDraftOf(scenario.caseFileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    expect(draft?.defaultGrounds).toEqual(['STATEMENTS', 'UNSIGNED']);
    expect(draft?.groundArticles).toEqual({ STATEMENTS: [77], UNSIGNED: [77], ACTION_CONDITIONS: [11], PRIOR_PROCEDURE: [], OTHER: [] });
    expect(draft?.priorArticles).toEqual({ LABOUR_CONCILIATION: [313], ADMINISTRATIVE_GRIEVANCE: [45], OTHER_LAW: [] });
    // The defaults of the conditions of the action are the claimants, the judge's to raise.
    expect(draft?.addressees.filter((a) => a.grounds.includes('ACTION_CONDITIONS')).map((a) => a.id)).toEqual([scenario.plaintiffPartyId]);
  });

  it('never ticks the conditions of the action, even on a file whose checklist names every defect', async () => {
    const fileId = await freshFile();
    const snapshot = await caseSnapshot(fileId, clock.now());
    const draft = await cureDraftOf(fileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    expect(draft?.defaultGrounds).toContain('STATEMENTS');
    expect(draft?.defaultGrounds).not.toContain('ACTION_CONDITIONS');
    expect(draft?.defaultGrounds).not.toContain('PRIOR_PROCEDURE');
    expect(draft?.defaultGrounds).not.toContain('OTHER');
  });

  it('is given to nobody else', async () => {
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.registrationClerk, scenario.users.panelMember, notificationClerk]) {
      expect(await cureDraftOf(scenario.caseFileId, await subjectOf(user), snapshot!, clock.now()), user.email).toBeNull();
    }
  });

  it('prefills the warning button of the rapporteur on the case page, with its addressees', async () => {
    const outcome: PageOutcome = await renderPage(CASE_PAGE, asRapporteur, `/cases/${scenario.caseFileId}`, { caseId: scenario.caseFileId });
    if (outcome.kind !== 'rendered') throw new Error(outcome.kind);
    const found: Record<string, unknown>[] = [];
    const seen = new Set<unknown>();
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (isValidElement(node)) {
        const props = node.props as Record<string, unknown>;
        if (props.code === ACT) found.push(props);
        Object.values(props).forEach(visit);
        return;
      }
      for (const v of Object.values(node as Record<string, unknown>)) if (typeof v === 'object') visit(v);
    };
    visit(outcome.tree);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'cure-defects', label: NAME, defaultGrounds: ['STATEMENTS', 'UNSIGNED'] });
    // The window bears the act's name in the law's words, with the articles of the grounds (decision 124).
    expect((found[0]?.lines as { basis: string }).basis).toContain('11');
    expect(String(found[0]?.readyText)).toContain(t('case.cure.ready.line.APPLICATION_NOT_SIGNED'));
    expect((found[0]?.addressees as { id: string; chosen: boolean }[]).filter((a) => a.chosen).map((a) => a.id)).toEqual([scenario.plaintiffPartyId]);
  });
});

describe('the warning given', () => {
  let documentId: string;
  let envelopes: EnvelopeRow[];
  let before: { limits: number; status: string };

  beforeAll(async () => {
    before = {
      limits: await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId]),
      status: (await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [scenario.caseFileId])).status,
    };
    const res = await asRapporteur.post<{ documentId: string; envelopeIds: string[] }>(path(scenario.caseFileId), {
      grounds: ['STATEMENTS', 'ACTION_CONDITIONS', 'OTHER'],
      conditions: ['STANDING', 'INTEREST'],
      otherGround: OTHER_TEXT,
      text: `${TEXT}\n${HOSTILE}`,
      days: 15,
      partyIds: [scenario.plaintiffPartyId, unrepresented, electronic],
      secret,
    });
    expect(res.status, describeResponse(res)).toBe(200);
    documentId = (res.data as { documentId: string }).documentId;
    envelopes = await envelopesOf(scenario.caseFileId);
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
    // The order holds the text the judge gave, as he gave it, and the days.
    const row = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [documentId]);
    const bytes = new TextDecoder().decode((await documentStore().get(row.storageKey)) ?? new Uint8Array());
    const content = JSON.parse(bytes) as { act: string; text: string; days: number; partyIds: string[] };
    expect(content).toMatchObject({ act: 'CURE_DEFECTS', text: `${TEXT}\n${HOSTILE}`, days: 15 });
    // Its grounds as codes of the core's list, the conditions of art. 11 named, the judge's own ground as he wrote it (decision 124).
    expect(content).toMatchObject({ grounds: ['STATEMENTS', 'ACTION_CONDITIONS', 'OTHER'], conditions: ['STANDING', 'INTEREST'], priorProcedure: null, otherGround: OTHER_TEXT });
    expect(content.partyIds).toEqual([scenario.plaintiffPartyId, unrepresented, electronic]);
  });

  it('leaves one envelope «جاهز» per addressee, by the channel of the law, with the days for its service, dispatched to nobody', () => {
    expect(envelopes.map((e) => e.partyId)).toEqual([scenario.plaintiffPartyId, unrepresented, electronic]);
    for (const e of envelopes) {
      expect(e).toMatchObject({ purpose: 'CURE_DEFECTS', status: 'READY', documentId, fixedDays: 15, agentUserId: null, dispatchedAt: null });
    }
    expect(envelopes.map((e) => e.channel)).toEqual(['ELECTRONIC', 'BAILIFF', 'ELECTRONIC']);
  });

  it('opens no limit and leaves the status as it was; the file now has envelopes ready (memo row 41)', async () => {
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(before.limits);
    expect((await events('case.time-limit.opened')).filter((e) => e.caseFileId === scenario.caseFileId)).toEqual([]);
    const snapshot = await caseSnapshot(scenario.caseFileId, clock.now());
    expect(snapshot?.status).toBe(before.status);
    expect(snapshot?.deadlines.some((d) => d.code === 'CURE_DEFECTS')).toBe(false);
    expect(snapshot?.facts).toContain('ENVELOPES_READY');
  });

  it('records the act and each envelope with identifiers and counts, never the text (memo rows 26 and 46)', async () => {
    const ordered = (await events('case.cure-defects.ordered')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(ordered.map((e) => e.details)).toEqual([
      { caseFileId: scenario.caseFileId, documentId, days: 15, envelopes: 3, readyTextKept: false, grounds: 'STATEMENTS:ACTION_CONDITIONS:OTHER', conditions: 'STANDING:INTEREST', priorProcedure: null },
    ]);
    // Its basis: the articles of the grounds chosen (decision 124).
    expect(ordered.map((e) => e.legalBasis)).toEqual([{ kind: 'LAW', law: '58.25', articles: [11, 77] }]);
    const prepared = (await events('case.envelope.prepared')).filter((e) => e.caseFileId === scenario.caseFileId);
    expect(prepared.map((e) => e.details)).toEqual(
      envelopes.map((e) => ({ caseFileId: scenario.caseFileId, envelopeId: e.id, partyId: e.partyId, purpose: 'CURE_DEFECTS', channel: e.channel })),
    );
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${TEXT.slice(0, 20)}%`])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE '%script%'`)).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${OTHER_TEXT.slice(0, 12)}%`])).toBe(0);
  });

  it('shows the order and the ready envelopes to the court’s side: the rapporteur and the notification office', async () => {
    for (const user of [scenario.users.rapporteur, notificationClerk]) {
      const view = await viewFor(user);
      expect(view.documents.some((d) => d.id === documentId), user.email).toBe(true);
      expect(view.services.filter((s) => s.purpose === 'CURE_DEFECTS'), user.email).toHaveLength(3);
    }
  });

  it('shows neither the order, nor an envelope, nor the act on the timeline to counsel or a litigant before «تنفيذ» (memo row 40)', async () => {
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer, litigant]) {
      const view = await viewFor(user);
      expect(view.documents.some((d) => d.id === documentId), user.email).toBe(false);
      expect(view.services.some((s) => s.status === 'READY'), user.email).toBe(false);
      expect(view.timeline.some((e) => e.detailAction === ACT || e.action === 'case.cure-defects.ordered' || e.action === 'case.envelope.prepared'), user.email).toBe(false);
      const download = await (await login(user)).get(`/api/v1/cases/${scenario.caseFileId}/documents/${documentId}/file`);
      expect(download.status, user.email).toBe(404);
    }
  });

  it('gives the bailiff nothing: no file, no envelope assigned to him (memo row 40)', async () => {
    expect(envelopes.every((e) => e.agentUserId === null)).toBe(true);
    const bailiff = await login(scenario.users.bailiff);
    expect((await bailiff.get(`/api/v1/cases/${scenario.caseFileId}/available-actions`)).status).toBe(404);
    expect((await bailiff.get(`/api/v1/cases/${scenario.caseFileId}/documents/${documentId}/file`)).status).toBe(404);
  });

  it('queues the print of the order, which the worker prints once, attested, for the court alone', async () => {
    const jobs = await sql<{ payload: { documentId: string } }>(`SELECT payload FROM "Job" WHERE type = 'case.order.print'`);
    expect(jobs.map((j) => j.payload.documentId)).toContain(documentId);
    await runJobs();
    const copies = await sql<{ id: string; storageKey: string; visibility: string; generated: boolean; mediaType: string }>(
      `SELECT id, "storageKey", visibility::text AS visibility, generated, "mediaType" FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`,
      [documentId],
    );
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ visibility: 'DEPOSITOR_AND_COURT', generated: true, mediaType: 'application/pdf' });
    const pages = pdfPages((await documentStore().get(copies[0]!.storageKey)) ?? new Uint8Array());
    expect(containsRightToLeft(pages.flat(), 'الإدلاء بنسختين')).toBe(true);
    // The printed order bears the act's name in the law's words (decision 124).
    expect(containsRightToLeft(pages.flat(), NAME)).toBe(true);
    expect(containsRightToLeft(pages.flat(), 'تدارك البيانات')).toBe(false);
    // Its grounds (the statements, art. 11) carry the penalty of the law (review of the grounds, C-1).
    expect(containsRightToLeft(pages.flat(), 'تحت طائلة الحكم بعدم القبول')).toBe(true);
    expect(containsRightToLeft(pages.flat(), t('common.provisionalValue'))).toBe(false);
    const printed = (await events('case.order.printed')).filter((e) => e.details.attestsDocumentId === documentId);
    expect(printed.map((e) => e.details)).toEqual([{ caseFileId: scenario.caseFileId, documentId: copies[0]!.id, attestsDocumentId: documentId }]);
    // A second run prints nothing more.
    await sql(`INSERT INTO "Job" (id, type, payload, "runAt", "createdAt", "updatedAt") VALUES ($1, 'case.order.print', $2, now(), now(), now())`, [randomUUID(), JSON.stringify({ documentId })]);
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`, [documentId])).toBe(1);
  });
});

describe('the default addressees', () => {
  it('are the claimants the checklist names, when the judge names nobody', async () => {
    const fileId = await freshFile();
    const [party] = await partiesOf(fileId);
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة دال', 2)`, [randomUUID(), fileId]);
    const res = await asRapporteur.post(path(fileId), { ...GROUNDS, text: TEXT, days: 8, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(fileId)).map((e) => e.partyId)).toEqual([party?.id]);
  });
});

describe('the template of the printed order (memo row 46)', () => {
  it('escapes the judge’s text and every value, placeholders included', () => {
    const html = documentHtml({
      template: 'order-copy',
      header: { logoSlot: '', headerLines: [], title: HOSTILE, caseNumberLabel: '', caseNumber: '1/8201/2026', nationalRefLabel: '', nationalRef: '', dateLabel: '', date: '' },
      data: { intro: HOSTILE, paragraphs: [{ text: HOSTILE }], rows: [{ label: HOSTILE, value: HOSTILE }], closing: HOSTILE, hashLabel: '', hash: '' },
      signatures: [{ role: HOSTILE, name: HOSTILE, stamp: null, when: null, pendingText: '' }],
      environmentLine: null,
      pageLabel: '{page}/{pages}',
    });
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&#123;&#123;judgeName&#125;&#125;');
  });
});

// Review of lot 4d (C-1, medium): the print's guards of integrity and its once-only path, each proven.
describe('the print prints the signed order alone, and once (review of lot 4d, C-1)', () => {
  const copiesOf = (documentId: string) => count(`SELECT count(*) FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`, [documentId]);
  const printedOf = async (documentId: string) => (await events('case.order.printed')).filter((e) => e.details.attestsDocumentId === documentId).length;

  /** A warning given on a fresh file, its print queued and not yet run. */
  async function warned(): Promise<{ fileId: string; documentId: string; storageKey: string }> {
    const fileId = await freshFile();
    const res = await asRapporteur.post<{ documentId: string }>(path(fileId), { ...GROUNDS, text: TEXT, days: 7, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const documentId = (res.data as { documentId: string }).documentId;
    const { storageKey } = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [documentId]);
    return { fileId, documentId, storageKey };
  }

  /**
   * An order of the file written by hand, its stored bytes matching its hash: with no signing circle,
   * with a completed circle signed over another hash, or with one signed over its own hash.
   */
  async function handWrittenOrder(circle: 'none' | 'other-hash' | 'own-hash'): Promise<string> {
    const fileId = await freshFile();
    const id = randomUUID();
    const key = `cases/${fileId}/${id}`;
    const bytes = new TextEncoder().encode(`${JSON.stringify({ act: 'CURE_DEFECTS', caseFileId: fileId, days: 7, partyIds: [], partyNames: [], text: TEXT })}\n`);
    const digest = sha256Hex(bytes);
    await documentStore().put(key, bytes, 'application/json');
    await sql(
      `INSERT INTO "Document" (id, "caseFileId", "storageKey", sha256, "byteSize", "mediaType", "docType", channel, "depositedAt", visibility, generated)
       VALUES ($1, $2, $3, $4, $5, 'application/json', 'ORDER', 'ELECTRONIC', now(), 'DEPOSITOR_AND_COURT', true)`,
      [id, fileId, key, digest, bytes.byteLength],
    );
    if (circle !== 'none') {
      const signedHash = circle === 'own-hash' ? digest : 'f'.repeat(64);
      const circleId = randomUUID();
      const rapporteur = scenario.users.rapporteur;
      const open = () =>
        sql(
          `INSERT INTO "SignatureCircle" (id, "documentId", purpose, signers, "documentSha256", status, "openedAt") VALUES ($1, $2, 'RAPPORTEUR_ORDER', $3, $4, 'OPEN', now())`,
          [circleId, id, JSON.stringify([{ userId: rapporteur.id, roleAssignmentId: rapporteur.roleAssignmentId, role: 'JUDGE_RAPPORTEUR' }]), signedHash],
        );
      // A circle on another hash is refused by the database since lot 5ج: forged, the print still reads it as no signature.
      await (circle === 'own-hash' ? open() : forging(open));
      await sql(
        `INSERT INTO "Signature" (id, "circleId", position, "signerUserId", "signerRoleAssignmentId", "signerRole", "documentSha256", "signedAt", provider, "providerRef")
         VALUES ($1, $2, 0, $3, $4, 'JUDGE_RAPPORTEUR', $5, now(), 'SIMULATED', $6)`,
        [randomUUID(), circleId, rapporteur.id, rapporteur.roleAssignmentId, signedHash, `sim-${circleId}`],
      );
      await sql(`UPDATE "SignatureCircle" SET status = 'COMPLETED', "completedAt" = now() WHERE id = $1`, [circleId]);
    }
    return id;
  }

  it('prints nothing of an order whose stored bytes no longer match the hash that was signed', async () => {
    const w = await warned();
    const other = new TextEncoder().encode(`${JSON.stringify({ act: 'CURE_DEFECTS', caseFileId: w.fileId, days: 7, partyIds: [], partyNames: [], text: 'نص غير الذي وقع' })}\n`);
    await documentStore().put(w.storageKey, other, 'application/json');
    await runJobs();
    expect(await copiesOf(w.documentId)).toBe(0);
    expect(await printedOf(w.documentId)).toBe(0);
  });

  it('prints nothing of an order with no signing circle, or whose circle signed another hash', async () => {
    for (const circle of ['none', 'other-hash'] as const) {
      const documentId = await handWrittenOrder(circle);
      await printOrderCopy(documentId);
      expect(await copiesOf(documentId), circle).toBe(0);
      expect(await printedOf(documentId), circle).toBe(0);
    }
    // The same order, signed over its own hash, is printed: the refusals above are the guards'.
    const signed = await handWrittenOrder('own-hash');
    await printOrderCopy(signed);
    expect(await copiesOf(signed)).toBe(1);
    expect(await printedOf(signed)).toBe(1);
  });

  it('prints one copy when two prints of the same order run at once (the lock and the check inside it)', async () => {
    const w = await warned();
    await Promise.all([printOrderCopy(w.documentId), printOrderCopy(w.documentId)]);
    expect(await copiesOf(w.documentId)).toBe(1);
    expect(await printedOf(w.documentId)).toBe(1);
    // The queued job, run after, prints nothing more.
    await runJobs();
    expect(await copiesOf(w.documentId)).toBe(1);
  });
});

// Review of lot 4d (C-3, low): the ready text kept as given is recorded as kept, whatever invisible
// marks a party's name holds.
describe('the ready text kept (review of lot 4d, C-3)', () => {
  it('records readyTextKept when the judge sends the ready text unchanged, a party’s name holding a mark of direction', async () => {
    const fileId = await freshFile();
    await sql(`UPDATE "CaseParty" SET "displayName" = $2 WHERE "caseFileId" = $1`, [fileId, `شركة${String.fromCodePoint(0x200f)} جيم`]);
    const snapshot = await caseSnapshot(fileId, clock.now());
    const draft = await cureDraftOf(fileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    expect(draft?.text).toContain(String.fromCodePoint(0x200f));
    const res = await asRapporteur.post(path(fileId), { grounds: draft?.defaultGrounds, text: draft?.text, days: 6, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const ordered = (await events('case.cure-defects.ordered')).filter((e) => e.caseFileId === fileId);
    expect(ordered.map((e) => e.details.readyTextKept)).toEqual([true]);
  });
});

// Review of lot 4d (C-6, low): the database refuses an envelope of the warning without its days.
describe('the days of an envelope of the warning, in the database (review of lot 4d, C-6)', () => {
  it('refuses a CURE_DEFECTS envelope without fixedDays, and lets another purpose go without', async () => {
    const fileId = await freshFile();
    const [party] = await partiesOf(fileId);
    const insert = (purpose: string, days: number | null) =>
      sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "fixedDays", "createdAt") VALUES ($1, $2, $3, $4, 'BAILIFF', 'READY', $5, now())`, [
        randomUUID(),
        fileId,
        party?.id,
        purpose,
        days,
      ]);
    await expect(insert('CURE_DEFECTS', null)).rejects.toThrow(/check constraint/i);
    await expect(insert('CURE_DEFECTS', 5)).resolves.toBeDefined();
    await expect(insert('SUMMONS', null)).resolves.toBeDefined();
  });
});

// Review of the grounds of the warning (decision 124), written before the fix.
const LAW = (...articles: number[]) => ({ kind: 'LAW', law: '58.25', articles });
const PRIOR_LAW = 'مسطرة التحكيم الإلزامي المنصوص عليها في النظام الأساسي للمهنة';

/** The legal basis of each event the act writes on a file, and of its print job. */
async function basesOf(fileId: string) {
  const all = (await events()).filter((e) => e.caseFileId === fileId);
  const job = await sql<{ payload: { legalBasis: unknown } }>(
    `SELECT payload FROM "Job" WHERE type = 'case.order.print' AND payload->>'documentId' IN (SELECT id::text FROM "Document" WHERE "caseFileId" = $1)`,
    [fileId],
  );
  return {
    ordered: all.filter((e) => e.action === 'case.cure-defects.ordered').map((e) => e.legalBasis),
    prepared: [...new Set(all.filter((e) => e.action === 'case.envelope.prepared').map((e) => JSON.stringify(e.legalBasis)))].map((b) => JSON.parse(b) as unknown),
    facts: all.filter((e) => e.action === 'case.facts.set' && e.details.action === ACT).map((e) => e.legalBasis),
    job: job.map((j) => j.payload.legalBasis),
  };
}

/** The text of the printed copy of the order `documentId`, once the worker ran. */
async function printedPages(documentId: string): Promise<string[]> {
  await runJobs();
  const copy = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE "attestsDocumentId" = $1 AND "docType" = 'ORDER_COPY'`, [documentId]);
  return pdfPages((await documentStore().get(copy.storageKey)) ?? new Uint8Array()).flat();
}

describe('the procedure another law requires is named (review of the grounds, C-2)', () => {
  it('is refused without its name, with a name of blanks or past its bound, or with a name and no such procedure; nothing is written', async () => {
    const fileId = await freshFile();
    const before = await trace(fileId);
    const [party] = await partiesOf(fileId);
    const bodies = [
      { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW' },
      { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW', priorLaw: '  \u200f ' },
      { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW', priorLaw: 'ب'.repeat(1001) },
      { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'LABOUR_CONCILIATION', priorLaw: PRIOR_LAW },
      { grounds: ['STATEMENTS'], priorLaw: PRIOR_LAW },
    ];
    for (const body of bodies) {
      const res = await asRapporteur.post(path(fileId), { ...body, text: TEXT, days: 10, partyIds: [party?.id], secret });
      expect({ status: res.status, code: res.code }, `${JSON.stringify(body).slice(0, 90)}: ${describeResponse(res)}`).toEqual({ status: 422, code: 'INVALID_INPUT' });
    }
    expect(await trace(fileId)).toEqual(before);
  });

  it('its name is in the ready text and in the order alone, never in the event; the ready text sent is kept', async () => {
    const fileId = await freshFile();
    const snapshot = await caseSnapshot(fileId, clock.now());
    const draft = await cureDraftOf(fileId, await subjectOf(scenario.users.rapporteur), snapshot!, clock.now());
    const choice = { grounds: ['PRIOR_PROCEDURE'] as const, conditions: [], priorProcedure: 'OTHER_LAW' as const, priorLaw: PRIOR_LAW, otherGround: '' };
    const ready = composeCureText(draft!.parts, { ...choice, grounds: [...choice.grounds] });
    expect(ready).toContain(PRIOR_LAW);
    const res = await asRapporteur.post<{ documentId: string }>(path(fileId), { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW', priorLaw: PRIOR_LAW, text: ready, days: 10, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const documentId = (res.data as { documentId: string }).documentId;
    const row = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "Document" WHERE id = $1`, [documentId]);
    const content = JSON.parse(new TextDecoder().decode((await documentStore().get(row.storageKey)) ?? new Uint8Array())) as Record<string, unknown>;
    expect(content).toMatchObject({ grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'OTHER_LAW', priorLaw: PRIOR_LAW });
    const ordered = (await events('case.cure-defects.ordered')).filter((e) => e.caseFileId === fileId);
    expect(ordered.map((e) => e.details.readyTextKept)).toEqual([true]);
    expect(ordered.every((e) => !('priorLaw' in e.details))).toBe(true);
    expect(await count(`SELECT count(*) FROM "Event" WHERE details::text LIKE $1`, [`%${PRIOR_LAW.slice(0, 14)}%`])).toBe(0);
  });
});

describe('the basis of the act, carried by its effects and its print (review of the grounds, C-4 and C-5)', () => {
  it('a warning on the conditions of the action alone rests on art. 11: its event, its envelopes, its declared effect and its print job', async () => {
    const fileId = await freshFile();
    const res = await asRapporteur.post(path(fileId), { grounds: ['ACTION_CONDITIONS'], conditions: ['STANDING'], text: TEXT, days: 10, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await basesOf(fileId)).toEqual({ ordered: [LAW(11)], prepared: [LAW(11)], facts: [LAW(11)], job: [LAW(11)] });
  });

  it('a warning on the statements of an appeal rests on art. 216, in each of them', async () => {
    const fileId = await freshFile('RAPPORTEUR_ASSIGNED', 'APPEAL');
    const res = await asRapporteur.post(path(fileId), { grounds: ['STATEMENTS'], text: TEXT, days: 10, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await basesOf(fileId)).toEqual({ ordered: [LAW(216)], prepared: [LAW(216)], facts: [LAW(216)], job: [LAW(216)] });
  });

  it('the print computes the basis from the grounds of the order and the file’s degree when its job carries none', () => {
    expect(cureOrderTerms({ act: 'CURE_DEFECTS', grounds: ['STATEMENTS', 'ACTION_CONDITIONS'], priorProcedure: null }, 'FIRST_INSTANCE', null)).toEqual({
      basis: LAW(11, 77),
      provisional: false,
      penalty: true,
    });
    expect(cureOrderTerms({ act: 'CURE_DEFECTS', grounds: ['UNSIGNED'], priorProcedure: null }, 'APPEAL', null)).toEqual({ basis: LAW(216), provisional: false, penalty: true });
    expect(cureOrderTerms({ act: 'CURE_DEFECTS', grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'LABOUR_CONCILIATION' }, 'FIRST_INSTANCE', null)).toEqual({
      basis: LAW(313),
      provisional: false,
      penalty: false,
    });
    // No ground of an article: the warning's power under art. 77 (art. 216 in appeal), marked provisional.
    expect(cureOrderTerms({ act: 'CURE_DEFECTS', grounds: ['OTHER'], priorProcedure: null }, 'APPEAL', null)).toEqual({ basis: LAW(216), provisional: true, penalty: false });
    // The basis the job carries is the one printed; the provisional mark and the penalty follow the grounds.
    expect(cureOrderTerms({ act: 'CURE_DEFECTS', grounds: ['OTHER'], priorProcedure: null }, 'FIRST_INSTANCE', LAW(77) as never)).toEqual({ basis: LAW(77), provisional: true, penalty: false });
    // An order of before decision 124, with no grounds: the statements of art. 77, as it was given.
    expect(cureOrderTerms({ act: 'CURE_DEFECTS' }, 'FIRST_INSTANCE', null)).toEqual({ basis: LAW(77), provisional: false, penalty: true });
    expect(cureOrderTerms({ act: 'CURE_DEFECTS' }, 'APPEAL', null)).toEqual({ basis: LAW(216), provisional: false, penalty: true });
  });
});

describe('the printed order threatens inadmissibility only where the law does (review of the grounds, C-1 and C-4)', () => {
  it('a prior procedure of art. 313: the limit without the penalty, the basis not provisional', async () => {
    const fileId = await freshFile();
    const res = await asRapporteur.post<{ documentId: string }>(path(fileId), { grounds: ['PRIOR_PROCEDURE'], priorProcedure: 'LABOUR_CONCILIATION', text: TEXT, days: 10, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const pages = await printedPages((res.data as { documentId: string }).documentId);
    expect(containsRightToLeft(pages, 'الإدلاء بنسختين')).toBe(true);
    expect(containsRightToLeft(pages, 'طائلة')).toBe(false);
    expect(containsRightToLeft(pages, 'عدم القبول')).toBe(false);
    expect(containsRightToLeft(pages, t('common.provisionalValue'))).toBe(false);
  });

  it('the judge’s own ground alone: the limit without the penalty, and the basis marked provisional', async () => {
    const fileId = await freshFile();
    const res = await asRapporteur.post<{ documentId: string }>(path(fileId), { grounds: ['OTHER'], otherGround: OTHER_TEXT, text: TEXT, days: 10, secret });
    expect(res.status, describeResponse(res)).toBe(200);
    const pages = await printedPages((res.data as { documentId: string }).documentId);
    expect(containsRightToLeft(pages, 'طائلة')).toBe(false);
    expect(containsRightToLeft(pages, t('common.provisionalValue'))).toBe(true);
  });
});
