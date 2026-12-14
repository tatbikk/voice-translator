// Phase 3, lot 7, written before the code: the space of public-law persons («فضاء الإدارات والمؤسسات والجماعات
// الترابية»; art. 626; conception, line 405; study, «واجهة الإدارة العمومية»; map rows ت-290 and ت-291;
// questions 103 and 104).
//   - only the supervisor of the institutional account manages its space: its contacts (verified by a code), its
//     sub-accounts (units), the attachment of its own staff to them, its deputy for service; never another
//     organisation's staff, a role of another kind, nor a unit of another organisation;
//   - a file is allocated to a unit of the organisation by its supervisor or deputy, only a file it is a party to;
//   - the supervisor and the deputy see every file of the organisation; a unit's staff sees the files allocated
//     to its unit alone, and no file not allocated: the page, the unified list and the documents answer 404;
//   - the first opening of each served document by a staff member is recorded once in «سجل الاطلاع».
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { storeDocument } from '@/server/documents/service';
import { clock } from '@/server/clock';
import { codesIn, login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, sql } from '../helpers/db';
import { createCaseFile, createOrganization, createUser, roleAssignmentOf, theCourt, type TestUser } from '../helpers/factories';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { reauthenticate } from '../helpers/auth';
import { useFreshDatabase } from '../helpers/reset';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

function expectOk(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBe(200);
}
function expectStatusCode(res: ApiResponse, status: number, code: string): void {
  expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code });
}
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape the caller expects of the answer
const dataOf = <T,>(res: ApiResponse): T => res.data as T;

let scenario!: CaseScenario;
let orgA!: string;
let orgB!: string;
let supervisor!: TestUser;
let staff1!: TestUser;
let staff2!: TestUser;
let deputy!: TestUser;
let otherSupervisor!: TestUser;
let otherStaff!: TestUser;
let lawyer!: TestUser;
/** a file the organisation A is a party to, and another it is not */
let fileOfA!: string;
let partyOfA!: string;
let foreignFile!: string;
let servedDocument!: string;
const clients = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let c = clients.get(user.id);
  if (!c) {
    c = await login(user);
    clients.set(user.id, c);
  }
  return c;
}

const createUnit = (c: Client, name: string, kind = 'LEGAL_SERVICE') => c.post('/api/v1/organization/units', { name, kind });
const setStaff = (c: Client, roleAssignmentId: string, body: { unitId: string | null; serviceDeputy: boolean }) =>
  c.post(`/api/v1/organization/staff/${roleAssignmentId}`, body);
const allocate = (c: Client, caseFileId: string, unitId: string | null) => c.post('/api/v1/organization/allocations', { caseFileId, unitId });
const files = async (c: Client) => {
  const res = await c.get('/api/v1/organization/files');
  expectOk(res);
  return dataOf<{ items: { caseFileId: string }[] }>(res).items.map((i) => i.caseFileId);
};
const casePage = (c: Client, caseId: string) => c.get(`/api/v1/cases/${caseId}/available-actions`);
const documentFile = (c: Client, caseId: string, documentId: string) => c.get(`/api/v1/cases/${caseId}/documents/${documentId}/file`);

async function publicParty(caseFileId: string, organizationId: string): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "organizationId", "publicEntityKind", position)
     VALUES ($1, $2, 'DEFENDANT', 'PUBLIC', 'الإدارة المدعى عليها', $3, 'STATE', 8)`,
    [id, caseFileId, organizationId],
  );
  return id;
}

let unitA1!: string;
let unitA2!: string;
let unitB!: string;

beforeAll(async () => {
  scenario = await caseScenario();
  orgA = await createOrganization('PUBLIC_ADMINISTRATION');
  orgB = await createOrganization('PUBLIC_ADMINISTRATION');
  const inA = (role: 'PUBLIC_ADMIN_SUPERVISOR' | 'PUBLIC_ADMIN_LITIGATION', label: string) =>
    createUser({ roles: [{ role, organizationId: orgA }], label });
  supervisor = await inA('PUBLIC_ADMIN_SUPERVISOR', 'supervisor');
  staff1 = await inA('PUBLIC_ADMIN_LITIGATION', 'staff-one');
  staff2 = await inA('PUBLIC_ADMIN_LITIGATION', 'staff-two');
  deputy = await inA('PUBLIC_ADMIN_LITIGATION', 'deputy');
  otherSupervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId: orgB }], label: 'other-supervisor' });
  otherStaff = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId: orgB }], label: 'other-staff' });
  lawyer = scenario.users.otherLawyer;

  fileOfA = scenario.caseFileId;
  partyOfA = await publicParty(fileOfA, orgA);
  foreignFile = (await createCaseFile({ courtId: (await theCourt()).id, status: 'IN_PREPARATION' })).id;
  await publicParty(foreignFile, orgB);
  servedDocument = (
    await storeDocument({
      caseFileId: fileOfA,
      bytes: new TextEncoder().encode('%PDF-1.7\n% summons\n'),
      mediaType: 'application/pdf',
      docType: 'SUMMONS',
      visibility: 'ADDRESSEE',
      addresseePartyId: partyOfA,
      channel: 'ELECTRONIC',
      declaredNature: null,
      generated: true,
      depositedByUserId: null,
      depositedByPartyId: null,
    })
  ).id;
}, 120_000);

describe('the supervisor alone manages the space of his organisation', () => {
  it('creates the sub-accounts; staff and outsiders may not', async () => {
    const created = await createUnit(await as(supervisor), 'المصلحة القانونية');
    expectOk(created);
    unitA1 = dataOf<{ id: string }>(created).id;
    unitA2 = dataOf<{ id: string }>(await createUnit(await as(supervisor), 'المديرية الجهوية', 'REGIONAL_DIRECTORATE')).id;
    unitB = dataOf<{ id: string }>(await createUnit(await as(otherSupervisor), 'مصلحة أخرى')).id;
    expectStatusCode(await createUnit(await as(staff1), 'مصلحة'), 403, 'FORBIDDEN');
    expectStatusCode(await createUnit(await as(lawyer), 'مصلحة'), 403, 'FORBIDDEN');
    expect(await count(`SELECT count(*) FROM "OrganizationUnit" WHERE "organizationId" = $1`, [orgA])).toBe(2);
  });

  it('attaches his own staff to his own units, and names his deputy', async () => {
    const s = await as(supervisor);
    expectOk(await setStaff(s, staff1.roleAssignmentId, { unitId: unitA1, serviceDeputy: false }));
    expectOk(await setStaff(s, staff2.roleAssignmentId, { unitId: unitA2, serviceDeputy: false }));
    expectOk(await setStaff(s, deputy.roleAssignmentId, { unitId: null, serviceDeputy: true }));
  });

  it("never another organisation's staff, a role of another kind, nor another organisation's unit", async () => {
    const s = await as(supervisor);
    expectStatusCode(await setStaff(s, otherStaff.roleAssignmentId, { unitId: unitA1, serviceDeputy: false }), 404, 'NOT_FOUND');
    expectStatusCode(await setStaff(s, roleAssignmentOf(lawyer, 'LAWYER'), { unitId: unitA1, serviceDeputy: false }), 404, 'NOT_FOUND');
    expectStatusCode(await setStaff(s, staff1.roleAssignmentId, { unitId: unitB, serviceDeputy: false }), 404, 'NOT_FOUND');
    expectStatusCode(await setStaff(s, supervisor.roleAssignmentId, { unitId: unitA1, serviceDeputy: true }), 404, 'NOT_FOUND');
    expectStatusCode(await setStaff(await as(staff1), staff1.roleAssignmentId, { unitId: unitA2, serviceDeputy: true }), 403, 'FORBIDDEN');
    const row = await one<{ unit: string | null; deputy: boolean }>(
      `SELECT "organizationUnitId" AS unit, "serviceDeputy" AS deputy FROM "RoleAssignment" WHERE id = $1`,
      [staff1.roleAssignmentId],
    );
    expect(row).toEqual({ unit: unitA1, deputy: false });
  });

  it('records the contacts of the organisation once verified by their code (art. 626)', async () => {
    const s = await as(supervisor);
    const value = `greffe.${randomUUID().slice(0, 8)}@admin.example`;
    trackSensitive('email', value);
    expectStatusCode(await s.post('/api/v1/organization/contacts', { channel: 'EMAIL', value }), 403, 'REAUTH_REQUIRED');
    expectOk(await reauthenticate(s, supervisor.password!));
    const since = clock.now();
    const sent = await s.post('/api/v1/organization/contacts', { channel: 'EMAIL', value });
    expectOk(sent);
    const id = dataOf<{ id: string }>(sent).id;
    const body = (await sql<{ body: string }>(`SELECT body FROM "OutboundMessage" WHERE "recipientAddress" = $1 AND "createdAt" >= $2`, [value, since]))[0]!.body;
    const code = codesIn(body)[0]!;
    trackSensitive('code', code);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    expectStatusCode(await s.post(`/api/v1/organization/contacts/${id}/confirm`, { code: wrong }), 422, 'CONTACT_CODE_INVALID');
    expectStatusCode(await (await as(otherSupervisor)).post(`/api/v1/organization/contacts/${id}/confirm`, { code }), 404, 'NOT_FOUND');
    expectOk(await s.post(`/api/v1/organization/contacts/${id}/confirm`, { code }));
    expect(await count(`SELECT count(*) FROM "OrganizationContact" WHERE id = $1 AND "verifiedAt" IS NOT NULL`, [id])).toBe(1);
  });
});

// Lot 8, written before the code (F3-44, review R7-6): the contact of the organisation is created in the transaction
// that sends its code, after the account's limit of sends: past the limit, no contact is written; within it, the
// contact is recorded by its own event, which carries identifiers alone, never the address.
describe('a contact of the organisation and the limit of sends (F3-44)', () => {
  it('past the limit of codes, no contact is written; within it, an event names the contact by its identifier alone', async () => {
    const s = await as(supervisor);
    expectOk(await reauthenticate(s, supervisor.password!));
    const value = `limite.${randomUUID().slice(0, 8)}@admin.example`;
    trackSensitive('email', value);
    const sent = await s.post('/api/v1/organization/contacts', { channel: 'EMAIL', value });
    expectOk(sent);
    const id = dataOf<{ id: string }>(sent).id;
    const added = await sql<{ details: Record<string, unknown> }>(`SELECT details FROM "Event" WHERE action = 'organization.contact.added' AND details->>'contactId' = $1`, [id]);
    expect(added).toHaveLength(1);
    expect(Object.keys(added[0]!.details).sort()).toEqual(['channel', 'contactId', 'organizationId']);
    // The account has spent its sends of the hour.
    for (let i = 0; i < 5; i += 1) {
      await sql(
        `INSERT INTO "ContactVerification" (id, "userId", purpose, channel, value, "codeMac", "createdAt", "expiresAt", "voidedAt") VALUES ($1, $2, 'ORGANIZATION', 'EMAIL', 'spent@admin.example', $3, now(), now() + interval '10 minutes', now())`,
        [randomUUID(), supervisor.id, '0'.repeat(64)],
      );
    }
    const before = await count(`SELECT count(*) FROM "OrganizationContact" WHERE "organizationId" = $1`, [orgA]);
    const refused = await s.post('/api/v1/organization/contacts', { channel: 'EMAIL', value: `encore.${randomUUID().slice(0, 8)}@admin.example` });
    expect(refused.status, describeResponse(refused)).toBe(429);
    expect(await count(`SELECT count(*) FROM "OrganizationContact" WHERE "organizationId" = $1`, [orgA])).toBe(before);
  });
});

describe('the allocation of a file to a unit', () => {
  it('is refused for a file the organisation is not a party to, for a unit of another, and to plain staff', async () => {
    expectStatusCode(await allocate(await as(supervisor), foreignFile, unitA1), 404, 'NOT_FOUND');
    expectStatusCode(await allocate(await as(supervisor), fileOfA, unitB), 404, 'NOT_FOUND');
    expectStatusCode(await allocate(await as(staff1), fileOfA, unitA1), 403, 'FORBIDDEN');
    expectStatusCode(await allocate(await as(otherSupervisor), fileOfA, unitB), 404, 'NOT_FOUND');
    expect(await count(`SELECT count(*) FROM "OrganizationCaseAllocation" WHERE "caseFileId" = $1`, [fileOfA])).toBe(0);
  });
});

describe('who sees the files of the organisation (question 103)', () => {
  it('a file not allocated: the supervisor and the deputy, not the staff of a unit', async () => {
    expectOk(await casePage(await as(supervisor), fileOfA));
    expectOk(await casePage(await as(deputy), fileOfA));
    expectStatusCode(await casePage(await as(staff1), fileOfA), 404, 'NOT_FOUND');
    expect(await files(await as(staff1))).not.toContain(fileOfA);
    expect(await files(await as(supervisor))).toContain(fileOfA);
    expect(await files(await as(deputy))).toContain(fileOfA);
  });

  it('once allocated by the deputy: the staff of that unit alone', async () => {
    expectOk(await allocate(await as(deputy), fileOfA, unitA1));
    expectOk(await casePage(await as(staff1), fileOfA));
    expectStatusCode(await casePage(await as(staff2), fileOfA), 404, 'NOT_FOUND');
    expect(await files(await as(staff1))).toContain(fileOfA);
    expect(await files(await as(staff2))).not.toContain(fileOfA);
    expectStatusCode(await documentFile(await as(staff2), fileOfA, servedDocument), 404, 'NOT_FOUND');
    expectStatusCode(await casePage(await as(otherStaff), fileOfA), 404, 'NOT_FOUND');
    expect(await files(await as(otherSupervisor))).not.toContain(fileOfA);
  });
});

describe('«سجل الاطلاع»: the first opening of each served document', () => {
  it('is recorded once per staff member, never for a refused read', async () => {
    expectOk(await documentFile(await as(staff1), fileOfA, servedDocument));
    expectOk(await documentFile(await as(staff1), fileOfA, servedDocument));
    expect(await count(`SELECT count(*) FROM "DocumentOpening" WHERE "documentId" = $1 AND "userId" = $2`, [servedDocument, staff1.id])).toBe(1);
    expect(await count(`SELECT count(*) FROM "DocumentOpening" WHERE "documentId" = $1 AND "userId" = $2`, [servedDocument, staff2.id])).toBe(0);
  });
});
