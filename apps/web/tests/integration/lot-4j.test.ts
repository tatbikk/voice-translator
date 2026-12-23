// Phase 4, lot 4ي, written before the code: the lawyer's accounts and the change of address (docs/phases/phase-4.md,
// «الشطر 4ي»; arts. 77, 78, 353, 625 and 627; س28, س120, س121, س122).
//   - «إشعار بتغيير العنوان»: counsel's, for his client, in every running file where he represents that client and in no other;
//   - «تعيين محل المخابرة»: in the file alone, within the district of its court;
//   - an assistant reads the files of the lawyers who delegated him and prepares their drafts; he never signs, pays, files nor acts;
//   - «حساب المكتب»: a lawyer delegates the assistants of his own firm; a member of a firm opens no file of his colleague.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { clock } from '@/server/clock';
import { loadBriefDraft, pasteBriefText } from '@/server/briefs/drafts';
import { addressChangeOptions } from '@/server/cases/address-notice';
import { appearanceOf } from '@/server/cases/deposit';
import { caseSnapshot } from '@/server/cases/snapshot';
import { loadDraft } from '@/server/filings/drafts';
import { pasteApplication } from '@/server/filings/service';
import { getDb } from '@/server/db';
import { login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { count, one, runtime, sql } from '../helpers/db';
import { createCaseFile, createCourt, createOrganization, createUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

const SECRET = ['Signing', 'secret', '2026'].join('-');
const CHANGE = 'case.address.change-notice';
const ELECT = 'case.address.elect';
const sessions = new Map<string, Client>();
async function as(user: TestUser): Promise<Client> {
  let client = sessions.get(user.id);
  if (!client) {
    client = await login(user);
    sessions.set(user.id, client);
  }
  return client;
}
/** With a fresh re-authentication, as a sensitive act asks. */
async function sure(user: TestUser): Promise<Client> {
  const client = await as(user);
  await reauthenticate(client, user.password ?? '');
  return client;
}
const expectIs = (res: ApiResponse, status: number, what = '') => { expect(res.status, `${what} ${describeResponse(res)}`).toBe(status); };

let scenario: CaseScenario;
let plaintiff: TestUser;
let defense: TestUser;
let firm: string;
let otherFirm: string;
let admin: TestUser;

const act = async (user: TestUser, fileId: string, code: string, body: Record<string, unknown>, key?: string) =>
  (await as(user)).post<Record<string, unknown>>(`/api/v1/cases/${fileId}/actions/${code}`, body, key ? { headers: { 'idempotency-key': key } } : {});
const place = (value: string, extra: Record<string, unknown> = { locality: 'casablanca' }, kind = 'REGISTERED_OFFICE') => ({ kind: 'PLACE', place: kind, value, ...extra });
const opens = async (user: TestUser, fileId: string) => (await (await as(user)).get(`/api/v1/cases/${fileId}/available-actions`)).status;

interface PartySpec {
  readonly name: string;
  readonly idNumber?: string | null;
  readonly personKind?: 'NATURAL' | 'LEGAL';
  readonly side?: string;
}
/** A file with one party, represented by the lawyer given, its declared address in Casablanca. */
async function fileWith(lawyer: TestUser | null, party: PartySpec, options: { status?: string; courtId?: string } = {}): Promise<{ id: string; partyId: string }> {
  const file = await createCaseFile({ courtId: options.courtId ?? scenario.courtId, status: options.status ?? 'IN_PREPARATION' });
  await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [file.id, scenario.users.rapporteur.id]);
  const partyId = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, $3::"PartySide", $4::"PersonKind", $5, $6, 1)`, [
    partyId, file.id, party.side ?? 'PLAINTIFF', party.personKind ?? 'LEGAL', party.name, party.idNumber ?? null,
  ]);
  if (lawyer) await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyer.id]);
  await address(partyId, party.personKind === 'NATURAL' ? 'DOMICILE' : 'REGISTERED_OFFICE', `العنوان القديم ${partyId}`);
  return { id: file.id, partyId };
}
async function address(partyId: string, kind: string, value: string, options: { source?: string; locality?: string | null; within?: boolean | null } = {}): Promise<void> {
  const locality = options.locality === undefined ? 'casablanca' : options.locality;
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, $3::"AddressKind", $4, $5::"AddressSource", $6, $7, now() - interval '10 days')`,
    [randomUUID(), partyId, kind, value, options.source ?? 'DECLARED', locality, options.within === undefined ? (locality === null ? null : true) : options.within],
  );
}
const current = async (partyId: string, kind = 'REGISTERED_OFFICE') =>
  (await sql<{ value: string }>(`SELECT value FROM "PartyAddress" WHERE "partyId" = $1 AND kind = $2::"AddressKind" AND "supersededAt" IS NULL ORDER BY "validFrom"`, [partyId, kind])).map((r) => r.value);
const events = (fileId: string, action: string) => count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1 AND action = $2`, [fileId, action]);
const told = (userId: string, fileId: string, templateKey: string) => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND "templateKey" = $3`, [userId, fileId, templateKey]);

/** The digest of a brief's draft as its reader sees it now. */
const seen = async (user: TestUser, draftId: string) => (await (await as(user)).get<{ contentSha256: string }>(`/api/v1/brief-drafts/${draftId}`)).data?.contentSha256 ?? '';
const lawyerOf = async (organizationId: string | null, label: string) => {
  const user = await createUser({ roles: [{ role: 'LAWYER', organizationId }], label });
  await giveSigningSecret(user.id, SECRET);
  return user;
};
const assistantOf = (organizationId: string, label: string) => createUser({ roles: [{ role: 'LAWYER_ASSISTANT', organizationId }], label });
const delegate = async (lawyer: TestUser, assistant: TestUser) => (await sure(lawyer)).post<{ delegationId: string }>('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId });
const delegated = async (lawyer: TestUser, assistant: TestUser): Promise<string> => {
  const res = await delegate(lawyer, assistant);
  expectIs(res, 200, 'delegate');
  return res.data?.delegationId ?? '';
};
const endDelegation = async (user: TestUser, id: string) => (await as(user)).post(`/api/v1/office/delegations/${id}/end`, {});

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'IN_PREPARATION' });
  await makeModelCourt(scenario.courtId);
  plaintiff = scenario.users.plaintiffLawyer;
  defense = scenario.users.defenseLawyer;
  for (const user of [plaintiff, defense]) await giveSigningSecret(user.id, SECRET);
  firm = await createOrganization('LAW_FIRM');
  otherFirm = await createOrganization('LAW_FIRM');
  admin = await createUser({ roles: ['SYSTEM_ADMIN'], label: 'firm-admin', isDemo: false });
}, 120_000);

// ---------------------------------------------------------------------------
describe('lot 4ي: «إشعار بتغيير العنوان» (art. 77)', () => {
  it("reaches every running file where the lawyer represents that client, and no other file", async () => {
    const client = { name: 'شركة العنوان الموحد', idNumber: 'RC-4J-100' };
    const first = await fileWith(plaintiff, client);
    const second = await fileWith(plaintiff, { ...client, name: ' شركة  العنوان الموحد ', idNumber: 'rc 4j 100' });
    const closed = await fileWith(plaintiff, client, { status: 'CLOSED' });
    const colleague = await fileWith(defense, client);
    const homonymRegister = await fileWith(plaintiff, { name: 'شركة أخرى بالرقم نفسه', idNumber: 'RC-4J-100' });
    const sameNameOnly = await fileWith(plaintiff, { name: client.name });
    const res = await act(plaintiff, first.id, CHANGE, { partyId: first.partyId, change: place('شارع جديد، رقم 5'), secret: SECRET });
    expectIs(res, 200);
    expect(res.data).toMatchObject({ files: 2, remaining: 0, sameNameElsewhere: 1 });
    expect(await current(first.partyId)).toEqual(['شارع جديد، رقم 5']);
    expect(await current(second.partyId)).toEqual(['شارع جديد، رقم 5']);
    for (const untouched of [closed, colleague, homonymRegister, sameNameOnly]) {
      expect(await current(untouched.partyId)).toEqual([`العنوان القديم ${untouched.partyId}`]);
      expect(await events(untouched.id, 'case.address.changed')).toBe(0);
    }
    for (const reached of [first, second]) {
      expect(await events(reached.id, 'case.address.changed')).toBe(1);
      expect(await told(scenario.users.rapporteur.id, reached.id, 'notifications.case.address-changed')).toBe(1);
    }
  });

  it('gives a receipt with its instant in each file, read by the court and the side that filed it, never by the opponent', async () => {
    const client = { name: 'شركة الوصل', idNumber: 'RC-4J-101' };
    const file = await fileWith(plaintiff, client);
    const opponent = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة الخصم', 2)`, [opponent, file.id]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), opponent, defense.id]);
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: { kind: 'EMAIL', value: 'client-4j@example.test' } }), 200);
    await runJobs();
    const receipts = await sql<{ id: string; visibility: string }>(`SELECT id, visibility::text AS visibility FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ADDRESS_NOTICE'`, [file.id]);
    expect(receipts).toHaveLength(1);
    const read = async (user: TestUser) => (await (await as(user)).get(`/api/v1/cases/${file.id}/documents/${receipts[0]?.id ?? ''}/file`)).status;
    expect(await read(plaintiff)).toBe(200);
    expect(await read(scenario.users.rapporteur)).toBe(200);
    expect(await read(defense)).toBe(404);
    await runJobs();
    expect(await count(`SELECT count(*) FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ADDRESS_NOTICE'`, [file.id])).toBe(1);
  });

  it("is refused for a party the lawyer does not represent, for whoever is not counsel, and once his representation ended", async () => {
    const file = await fileWith(plaintiff, { name: 'شركة الرفض', idNumber: 'RC-4J-102' });
    const body = { partyId: file.partyId, change: place('عنوان دخيل') };
    expect([403, 404]).toContain((await act(defense, file.id, CHANGE, body)).status);
    expectIs(await act(scenario.users.rapporteur, file.id, CHANGE, body), 403);
    expectIs(await act(scenario.users.registrationClerk, file.id, CHANGE, body), 403);
    // Counsel of the file, naming its other party.
    expectIs(await act(plaintiff, scenario.caseFileId, CHANGE, { partyId: scenario.defendantPartyId, change: place('عنوان دخيل') }), 403);
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: randomUUID(), change: place('عنوان دخيل') }), 403);
    await sql(`UPDATE "Representation" SET "endedAt" = now() WHERE "partyId" = $1`, [file.partyId]);
    expectIs(await act(plaintiff, file.id, CHANGE, body), 404);
    expect(await current(file.partyId)).toEqual([`العنوان القديم ${file.partyId}`]);
    expect(await events(file.id, 'case.address.changed')).toBe(0);
  });

  it('refuses a place that is not of the person, both a locality and a country, an unknown locality, an extra field, and no change', async () => {
    const file = await fileWith(plaintiff, { name: 'السيد موكل المفترض', idNumber: 'DEMO-4J-1', personKind: 'NATURAL' });
    const refused = async (change: Record<string, unknown>, status = 422) => { expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change }), status, JSON.stringify(change)); };
    await refused(place('مقر', { locality: 'casablanca' }, 'REGISTERED_OFFICE'));
    await refused(place('هنا وهناك', { locality: 'casablanca', country: 'إسبانيا' }, 'DOMICILE'));
    await refused(place('مدينة مجهولة', { locality: 'atlantis' }, 'DOMICILE'));
    // R4J-4: a place left unknown, or the Kingdom named as abroad, would open the longest time to appear.
    await refused(place('بلا مكان', {}, 'DOMICILE'));
    for (const country of ['المغرب', ' المملكة  المغربية ', 'Maroc', 'MOROCCO']) await refused(place('الدار البيضاء', { country }, 'DOMICILE'));
    await refused({ ...place('زيادة', { locality: 'rabat' }, 'DOMICILE'), source: 'COMMERCIAL_REGISTER' });
    await refused(place('   ', { locality: 'rabat' }, 'DOMICILE'));
    await refused({ kind: 'EMAIL', value: 'not-an-address' });
    expect(await current(file.partyId, 'DOMICILE')).toEqual([`العنوان القديم ${file.partyId}`]);
    await refused(place(`العنوان القديم ${file.partyId}`, { locality: 'casablanca' }, 'DOMICILE'), 409);
  });

  it("replaces a natural person's domicile by his new residence, and leaves what the court found in the national database", async () => {
    const file = await fileWith(plaintiff, { name: 'السيدة موكلة المفترضة', idNumber: 'DEMO-4J-2', personKind: 'NATURAL' });
    await address(file.partyId, 'DOMICILE', 'عنوان البطاقة', { source: 'NATIONAL_ID_DATABASE' });
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: place('حي جديد', { locality: 'rabat' }, 'RESIDENCE') }), 200);
    expect(await current(file.partyId, 'DOMICILE')).toEqual(['عنوان البطاقة']);
    expect(await current(file.partyId, 'RESIDENCE')).toEqual(['حي جديد']);
    const row = await one<{ within: boolean; source: string }>(`SELECT "withinCourtDistrict" AS within, source::text AS source FROM "PartyAddress" WHERE "partyId" = $1 AND kind = 'RESIDENCE'`, [file.partyId]);
    expect(row).toEqual({ within: false, source: 'DECLARED' });
    // A city of the Kingdom the districts table does not list: whether it lies within the district is unknown, that it is in the Kingdom is not (R4J-4).
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: place('فاس، حي المثال', { locality: 'other-in-kingdom' }, 'DOMICILE') }), 200);
    expect((await appearanceOf(getDb(), file.partyId, clock.now())).uncertainties).toEqual([]);
    expect(await current(file.partyId, 'RESIDENCE')).toEqual([]);
    expect((await one<{ within: boolean | null }>(`SELECT "withinCourtDistrict" AS within FROM "PartyAddress" WHERE "partyId" = $1 AND value = 'فاس، حي المثال'`, [file.partyId])).within).toBeNull();
  });

  it("never touches the e-mail of the client's own account, where he is served (art. 627)", async () => {
    const litigant = await createUser({ roles: ['LITIGANT'], label: 'client-account' });
    const file = await fileWith(plaintiff, { name: 'السيد صاحب الحساب', idNumber: 'DEMO-4J-3', personKind: 'NATURAL' });
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2, "eServiceAcceptedAt" = now() WHERE id = $1`, [file.partyId, litigant.id]);
    await address(file.partyId, 'ELECTRONIC', litigant.email, { source: 'PLATFORM', locality: null });
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: { kind: 'EMAIL', value: 'declared-4j@example.test' } }), 200);
    expect((await current(file.partyId, 'ELECTRONIC')).sort()).toEqual(['declared-4j@example.test', litigant.email].sort());
    expect((await one<{ email: string }>(`SELECT email FROM "User" WHERE id = $1`, [litigant.id])).email).toBe(litigant.email);
    // The client himself is told that his counsel notified a change.
    expect(await told(litigant.id, file.id, 'notifications.case.address-changed')).toBe(1);
  });

  it('answers the same key with the first result, and two requests at once write one notice', async () => {
    const file = await fileWith(plaintiff, { name: 'شركة المفتاح', idNumber: 'RC-4J-103' });
    const body = { partyId: file.partyId, change: place('عنوان المفتاح') };
    const key = randomUUID();
    const [a, b] = await Promise.all([act(plaintiff, file.id, CHANGE, body, key), act(plaintiff, file.id, CHANGE, body, key)]);
    expectIs(a, 200);
    expectIs(b, 200);
    expect(b.data).toEqual(a.data);
    expect(await events(file.id, 'case.address.changed')).toBe(1);
    expect(await current(file.partyId)).toEqual(['عنوان المفتاح']);
  });

  it('two notices for the same client from two of his files at once both end, one address standing in each', async () => {
    const client = { name: 'شركة التسابق', idNumber: 'RC-4J-104' };
    const [one1, two] = [await fileWith(plaintiff, client), await fileWith(plaintiff, client)];
    const results = await Promise.all([
      act(plaintiff, one1.id, CHANGE, { partyId: one1.partyId, change: place('عنوان أول'), secret: SECRET }),
      act(plaintiff, two.id, CHANGE, { partyId: two.partyId, change: place('عنوان ثان'), secret: SECRET }),
    ]);
    for (const res of results) expectIs(res, 200);
    const [x, y] = [await current(one1.partyId), await current(two.partyId)];
    expect(x).toHaveLength(1);
    expect(y).toEqual(x);
  });

  it('tells the bailiff who holds an envelope of the party, and leaves the time to appear of an envelope prepared before', async () => {
    const file = await fileWith(plaintiff, { name: 'شركة الطي', idNumber: 'RC-4J-105', side: 'DEFENDANT' });
    const { bailiff } = scenario.users;
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "agentUserId", "dispatchedAt", "createdAt") VALUES ($1, $2, $3, 'READY_NOTICE', 'BAILIFF', 'DISPATCHED', $4, now(), now() - interval '1 day')`,
      [randomUUID(), file.id, file.partyId, bailiff.id],
    );
    const before = new Date(clock.now().getTime() - 86_400_000);
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: place('مدريد، شارع المثال', { country: 'إسبانيا' }) }), 200);
    // He is sent to his box, never to the file: his notice names none.
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.bailiff.address-changed' AND "caseFileId" IS NULL AND "targetPath" = '/bailiff'`, [bailiff.id])).toBe(1);
    // R4J-5 (س123): the limit is the one of the place then, and says that the place changed since.
    expect(await appearanceOf(getDb(), file.partyId, before)).toEqual({ code: 'APPEARANCE_IN_DISTRICT', uncertainties: [{ kind: 'APPEARANCE_PLACE' }] });
    expect((await appearanceOf(getDb(), file.partyId, clock.now())).code).toBe('APPEARANCE_ABROAD');
  });
});

describe('lot 4ي: «تعيين محل المخابرة» (arts. 78 and 353)', () => {
  it("is within the district of the file's court, in that file alone, and replaces the one before", async () => {
    const client = { name: 'شركة المخابرة', idNumber: 'RC-4J-110' };
    const file = await fileWith(plaintiff, client);
    const other = await fileWith(plaintiff, client);
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'الرباط، مكتب زميل', locality: 'rabat' }), 422);
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'مدينة مجهولة', locality: 'atlantis' }), 422);
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'بلا مدينة' }), 422);
    expect(await current(file.partyId, 'ELECTED')).toEqual([]);
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'الدار البيضاء، مكتب زميل', locality: 'casablanca' }), 200);
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'المحمدية، مكتب زميلة', locality: 'mohammedia' }), 200);
    expect(await current(file.partyId, 'ELECTED')).toEqual(['المحمدية، مكتب زميلة']);
    expect(await current(other.partyId, 'ELECTED')).toEqual([]);
    expect(await current(file.partyId)).toEqual([`العنوان القديم ${file.partyId}`]);
    expect([403, 404]).toContain((await act(defense, file.id, ELECT, { partyId: file.partyId, value: 'دخيل', locality: 'casablanca' })).status);
  });

  it('is refused where the district of the court is not known', async () => {
    const court = await createCourt();
    const file = await fileWith(plaintiff, { name: 'شركة بلا دائرة', idNumber: 'RC-4J-111' }, { courtId: court.id });
    expectIs(await act(plaintiff, file.id, ELECT, { partyId: file.partyId, value: 'الدار البيضاء', locality: 'casablanca' }), 422);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ي: the assistant (art. 625; س28)', () => {
  it('reads nothing without a delegation, then the files of his lawyer alone, and nothing again once it ends', async () => {
    const lawyer = await lawyerOf(firm, 'delegating');
    const colleague = await lawyerOf(firm, 'colleague');
    const assistant = await assistantOf(firm, 'assistant-reads');
    const mine = await fileWith(lawyer, { name: 'شركة الموكل' });
    const his = await fileWith(colleague, { name: 'شركة موكل الزميل' });
    expect(await opens(assistant, mine.id)).toBe(404);
    const id = await delegated(lawyer, assistant);
    expect(await opens(assistant, mine.id)).toBe(200);
    expect(await opens(assistant, his.id)).toBe(404);
    expect(await opens(assistant, scenario.caseFileId)).toBe(404);
    expectIs(await endDelegation(lawyer, id), 200);
    expect(await opens(assistant, mine.id)).toBe(404);
  });

  it('holds no act of the file, whatever he sends', async () => {
    const lawyer = await lawyerOf(firm, 'no-act');
    const assistant = await assistantOf(firm, 'assistant-no-act');
    await giveSigningSecret(assistant.id, SECRET);
    const file = await fileWith(lawyer, { name: 'شركة بلا إجراء', idNumber: 'RC-4J-120' });
    await delegated(lawyer, assistant);
    const listed = await (await as(assistant)).get<{ actions: unknown[] }>(`/api/v1/cases/${file.id}/available-actions`);
    expect(listed.data?.actions ?? []).toEqual([]);
    for (const code of ['case.brief.file', CHANGE, ELECT, 'case.extension.request', 'case.production.request', 'case.brief.serve']) {
      expectIs(await act(assistant, file.id, code, { partyId: file.partyId, secret: SECRET }), 403, code);
    }
    expectIs(await (await as(assistant)).post('/api/v1/appearances', {}), 403);
  });

  it("prepares his lawyer's brief, which the lawyer alone files; and meets no draft he did not prepare", async () => {
    const lawyer = await lawyerOf(firm, 'brief-owner');
    const assistant = await assistantOf(firm, 'assistant-brief');
    const second = await assistantOf(firm, 'assistant-second');
    const file = await fileWith(lawyer, { name: 'شركة المذكرة', side: 'DEFENDANT' });
    const drafts = `/api/v1/cases/${file.id}/brief-drafts`;
    expectIs(await (await as(assistant)).post(drafts, { partyId: file.partyId, kind: 'REPLY' }), 404);
    await delegated(lawyer, assistant);
    await delegated(lawyer, second);
    const created = await (await as(assistant)).post<{ draftId: string }>(drafts, { partyId: file.partyId, kind: 'REPLY' });
    expectIs(created, 200);
    const draftId = created.data?.draftId ?? '';
    const text = (user: TestUser, id = draftId) => as(user).then((c) => c.post(`/api/v1/brief-drafts/${id}/text`, { text: 'أولا: في الشكل.' }));
    expectIs(await text(assistant), 200);
    expectIs(await text(second), 404);
    expect(await one(`SELECT "ownerUserId", "preparedByUserId" FROM "BriefDraft" WHERE id = $1`, [draftId])).toEqual({ ownerUserId: lawyer.id, preparedByUserId: assistant.id });
    // The lawyer's own draft is not the assistant's to read nor to write.
    const own = (await (await as(lawyer)).post<{ draftId: string }>(drafts, { partyId: file.partyId, kind: 'REPLY' })).data?.draftId ?? '';
    expectIs(await text(assistant, own), 404);
    expectIs(await (await as(assistant)).get(`/api/v1/brief-drafts/${own}`), 404);
    expectIs(await act(assistant, file.id, 'case.brief.file', { draftId, secret: SECRET }), 403);
    expectIs(await act(lawyer, file.id, 'case.brief.file', { draftId, secret: SECRET, contentSha256: await seen(lawyer, draftId) }), 200);
    expect((await one<{ by: string }>(`SELECT "filedByUserId" AS by FROM "Brief" WHERE "draftId" = $1`, [draftId])).by).toBe(lawyer.id);
    expectIs(await text(assistant), 404);
  });

  it("prepares his lawyer's application, never signs, pays nor files it, and changes nothing once it is signed", async () => {
    const lawyer = await lawyerOf(firm, 'application-owner');
    const stranger = await lawyerOf(firm, 'application-stranger');
    const assistant = await assistantOf(firm, 'assistant-application');
    const client = await as(assistant);
    const prepare = (lawyerUserId: string) => client.post<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId });
    expectIs(await prepare(lawyer.id), 403);
    const id = await delegated(lawyer, assistant);
    expectIs(await prepare(stranger.id), 404);
    expectIs(await client.post('/api/v1/filings', {}), 403);
    const created = await prepare(lawyer.id);
    expectIs(created, 200);
    const draftId = created.data?.draftId ?? '';
    const update = (c: Client) => c.post(`/api/v1/filings/${draftId}`, { defendantLocality: 'casablanca' });
    expectIs(await update(client), 200);
    expectIs(await client.post(`/api/v1/filings/${draftId}/submit`, { secret: SECRET }), 403);
    expectIs(await client.post(`/api/v1/filings/${draftId}/payment`, {}), 403);
    const owner = await one<{ user: string; assignment: string }>(`SELECT "ownerUserId" AS user, "ownerRoleAssignmentId" AS assignment FROM "FilingDraft" WHERE id = $1`, [draftId]);
    expect(owner).toEqual({ user: lawyer.id, assignment: lawyer.roleAssignmentId });
    expectIs(await (await as(lawyer)).get(`/api/v1/filings/${draftId}`), 200);
    expectIs(await (await as(stranger)).get(`/api/v1/filings/${draftId}`), 404);
    expectIs(await endDelegation(lawyer, id), 200);
    expectIs(await update(client), 404);
    expectIs(await client.get(`/api/v1/filings/${draftId}`), 404);
  });

  it('loses his reading with the standing of his lawyer, his own capacity, and his account disabled and enabled again', async () => {
    const lawyer = await lawyerOf(firm, 'standing');
    const assistant = await assistantOf(firm, 'assistant-standing');
    const file = await fileWith(lawyer, { name: 'شركة الوضعية' });
    await delegated(lawyer, assistant);
    expect(await opens(assistant, file.id)).toBe(200);
    await sql(`UPDATE "RoleAssignment" SET "barStanding" = 'SUSPENDED' WHERE id = $1`, [lawyer.roleAssignmentId]);
    expect(await opens(assistant, file.id)).toBe(404);
    await sql(`UPDATE "RoleAssignment" SET "barStanding" = 'PRACTISING' WHERE id = $1`, [lawyer.roleAssignmentId]);
    expect(await opens(assistant, file.id)).toBe(200);
    const c = await sure(admin);
    await sql(`UPDATE "User" SET "lifecycleDemo" = true WHERE id = $1`, [assistant.id]);
    expectIs(await c.post(`/api/v1/admin/accounts/${assistant.id}/disable`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-4J-1' }), 200);
    expectIs(await c.post(`/api/v1/admin/accounts/${assistant.id}/enable`, { reason: 'ERROR_CORRECTION', requestReference: 'REQ-4J-2' }), 200);
    sessions.delete(assistant.id);
    expect(await opens(assistant, file.id)).toBe(404);
    expect(await count(`SELECT count(*) FROM "AssistantDelegation" WHERE "assistantAssignmentId" = $1 AND "endedAt" IS NULL`, [assistant.roleAssignmentId])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ي: «حساب المكتب» (art. 625; س120)', () => {
  it('is delegated by a lawyer, after a re-authentication, to an assistant of his own firm, once', async () => {
    const lawyer = await lawyerOf(firm, 'grants');
    const alone = await lawyerOf(null, 'without-firm');
    const assistant = await assistantOf(firm, 'granted');
    const foreign = await assistantOf(otherFirm, 'foreign-assistant');
    const colleague = await lawyerOf(firm, 'granted-lawyer');
    expectIs(await (await as(lawyer)).post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId }), 403, 'no re-authentication');
    expectIs(await delegate(lawyer, foreign), 404);
    expectIs(await delegate(lawyer, colleague), 404);
    expectIs(await delegate(alone, assistant), 404);
    expectIs(await delegate(assistant, assistant), 403);
    expectIs(await delegate(scenario.users.rapporteur, assistant), 403);
    await delegated(lawyer, assistant);
    expectIs(await delegate(lawyer, assistant), 409);
  });

  it("is ended by who granted it or the firm's manager, never by a colleague nor the manager of another firm", async () => {
    const lawyer = await lawyerOf(firm, 'ends');
    const colleague = await lawyerOf(firm, 'ends-colleague');
    const manager = await lawyerOf(firm, 'ends-manager');
    const outsider = await lawyerOf(otherFirm, 'ends-outsider');
    await sql(`UPDATE "RoleAssignment" SET "firmManager" = true WHERE id = ANY($1)`, [[manager.roleAssignmentId, outsider.roleAssignmentId]]);
    const assistant = await assistantOf(firm, 'ends-assistant');
    const id = await delegated(lawyer, assistant);
    for (const user of [colleague, outsider]) expectIs(await endDelegation(user, id), 404);
    expectIs(await endDelegation(assistant, id), 403);
    expectIs(await endDelegation(manager, id), 200);
    expect([403, 409]).toContain((await endDelegation(lawyer, id)).status);
  });

  it("opens no colleague's file to a member nor to the manager", async () => {
    const member = await lawyerOf(firm, 'member');
    const manager = await lawyerOf(firm, 'manager');
    await sql(`UPDATE "RoleAssignment" SET "firmManager" = true WHERE id = $1`, [manager.roleAssignmentId]);
    const file = await fileWith(member, { name: 'شركة ملف العضو' });
    expect(await opens(member, file.id)).toBe(200);
    expect(await opens(manager, file.id)).toBe(404);
  });

  it("is entered by the administrator's decision alone, who ends the delegations of a lawyer who leaves", async () => {
    const lawyer = await lawyerOf(firm, 'moves');
    const assistant = await assistantOf(firm, 'left-behind');
    const file = await fileWith(lawyer, { name: 'شركة المنتقل' });
    await delegated(lawyer, assistant);
    const path = `/api/v1/admin/roles/${lawyer.roleAssignmentId}/firm`;
    await sql(`UPDATE "User" SET "lifecycleDemo" = true WHERE id = $1`, [lawyer.id]);
    const body = { firm: { name: 'شركة مدنية مهنية مفترضة', kind: 'PROFESSIONAL_COMPANY' }, manager: true, requestReference: 'REQ-4J-3' };
    expectIs(await (await sure(lawyer)).post(path, body), 403);
    const c = await sure(admin);
    expectIs(await c.post(path, { ...body, firm: { organizationId: await createOrganization('BANK') } }), 422);
    expectIs(await c.post(path, { ...body, firm: null }), 422, 'a manager of no firm');
    expectIs(await c.post(`/api/v1/admin/roles/${assistant.roleAssignmentId}/firm`, body), 403);
    expectIs(await c.post(path, body), 200);
    expect(await opens(assistant, file.id)).toBe(404);
    const row = await one<{ kind: string; manager: boolean }>(`SELECT o."firmKind"::text AS kind, r."firmManager" AS manager FROM "RoleAssignment" r JOIN "Organization" o ON o.id = r."organizationId" WHERE r.id = $1`, [lawyer.roleAssignmentId]);
    expect(row).toEqual({ kind: 'PROFESSIONAL_COMPANY', manager: true });
    expect(await count(`SELECT count(*) FROM "AssistantDelegation" WHERE "lawyerAssignmentId" = $1 AND "endedAt" IS NULL`, [lawyer.roleAssignmentId])).toBe(0);
  });

  it('is kept by the database: no delegation between two firms, none reopened, no notice changed', async () => {
    const lawyer = await lawyerOf(firm, 'db');
    const foreign = await assistantOf(otherFirm, 'db-foreign');
    const assistant = await assistantOf(firm, 'db-assistant');
    const insert = (assistantAssignmentId: string, assistantUserId: string) =>
      runtime().query(
        `INSERT INTO "AssistantDelegation" (id, "organizationId", "lawyerAssignmentId", "lawyerUserId", "assistantAssignmentId", "assistantUserId", "grantedAt") VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
        [firm, lawyer.roleAssignmentId, lawyer.id, assistantAssignmentId, assistantUserId],
      );
    await expect(insert(foreign.roleAssignmentId, foreign.id)).rejects.toThrow();
    const id = await delegated(lawyer, assistant);
    await expect(insert(assistant.roleAssignmentId, assistant.id)).rejects.toThrow();
    expectIs(await endDelegation(lawyer, id), 200);
    await expect(runtime().query(`UPDATE "AssistantDelegation" SET "endedAt" = NULL, "endReason" = NULL, "endedByUserId" = NULL WHERE id = $1`, [id])).rejects.toThrow();
    await expect(runtime().query(`DELETE FROM "AssistantDelegation" WHERE id = $1`, [id])).rejects.toThrow();
    const file = await fileWith(plaintiff, { name: 'شركة القيد', idNumber: 'RC-4J-130' });
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: place('عنوان القيد') }), 200);
    await expect(runtime().query(`UPDATE "AddressNotice" SET "filedAt" = now() + interval '1 day' WHERE "caseFileId" = $1`, [file.id])).rejects.toThrow();
    await expect(runtime().query(`DELETE FROM "AddressNotice" WHERE "caseFileId" = $1`, [file.id])).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('lot 4ي: the findings of its review', () => {
  const prepared = async (label: string) => {
    const lawyer = await lawyerOf(firm, `${label}-lawyer`);
    const assistant = await assistantOf(firm, `${label}-assistant`);
    const file = await fileWith(lawyer, { name: 'شركة المراجعة', side: 'DEFENDANT' });
    const delegationId = await delegated(lawyer, assistant);
    const created = await (await as(assistant)).post<{ draftId: string }>(`/api/v1/cases/${file.id}/brief-drafts`, { partyId: file.partyId, kind: 'REPLY' });
    const draftId = created.data?.draftId ?? '';
    const text = async (user: TestUser, value: string) => (await as(user)).post(`/api/v1/brief-drafts/${draftId}/text`, { text: value });
    expectIs(await text(assistant, 'أولا: في الشكل.'), 200);
    return { lawyer, assistant, file, delegationId, draftId, text };
  };

  it('R4J-1: the lawyer files the prepared brief he read, never one changed since', async () => {
    const { lawyer, assistant, file, draftId, text } = await prepared('bound');
    const read = await seen(lawyer, draftId);
    expect(read).toMatch(/^[0-9a-f]{64}$/);
    expectIs(await text(assistant, 'أولا: نص آخر لم يقرأه المحامي.'), 200);
    const send = async (contentSha256?: string) => act(lawyer, file.id, 'case.brief.file', { draftId, secret: SECRET, ...(contentSha256 ? { contentSha256 } : {}) });
    for (const res of [await send(read), await send()]) {
      expectIs(res, 409);
      expect(res.code).toBe('DRAFT_CHANGED');
    }
    expect(await count(`SELECT count(*) FROM "Brief" WHERE "draftId" = $1`, [draftId])).toBe(0);
    expectIs(await send(await seen(lawyer, draftId)), 200);
  });

  it('R4J-1: nor signs a prepared application changed since he read it', async () => {
    const lawyer = await lawyerOf(firm, 'signed-lawyer');
    const assistant = await assistantOf(firm, 'signed-assistant');
    await delegated(lawyer, assistant);
    const c = await as(assistant);
    const draftId = (await c.post<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId: lawyer.id })).data?.draftId ?? '';
    const l = await as(lawyer);
    const read = (await l.get<{ contentSha256: string }>(`/api/v1/filings/${draftId}`)).data?.contentSha256;
    expect(read).toMatch(/^[0-9a-f]{64}$/);
    expectIs(await c.post(`/api/v1/filings/${draftId}`, { caseType: '8201' }), 200);
    for (const body of [{ secret: SECRET, contentSha256: read }, { secret: SECRET }]) {
      const res = await l.post(`/api/v1/filings/${draftId}/submit`, body);
      expectIs(res, 409);
      expect(res.code).toBe('DRAFT_CHANGED');
    }
    expect(await count(`SELECT count(*) FROM "FilingSignature" WHERE "draftId" = $1`, [draftId])).toBe(0);
  });

  it('R4J-2: an assistant attests no section of the card for his lawyer', async () => {
    const lawyer = await lawyerOf(firm, 'attest-lawyer');
    const assistant = await assistantOf(firm, 'attest-assistant');
    await delegated(lawyer, assistant);
    const c = await as(assistant);
    const draftId = (await c.post<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId: lawyer.id })).data?.draftId ?? '';
    expectIs(await c.post(`/api/v1/filings/${draftId}`, { attest: ['SUMMARY'] }), 403);
    expect((await one<{ attestations: unknown }>(`SELECT attestations FROM "FilingDraft" WHERE id = $1`, [draftId])).attestations).toEqual({});
  });

  it('R4J-3: what an assistant writes is asked again under the lock: his delegation, and the draft not filed', async () => {
    const { assistant, delegationId, draftId, lawyer } = await prepared('race');
    // The draft as the route read it, before the delegation ended.
    const draft = await loadBriefDraft(draftId);
    if (!draft) throw new Error('no draft');
    const actor = { userId: assistant.id, roleAssignmentId: assistant.roleAssignmentId, role: 'LAWYER_ASSISTANT', viaDemoSwitch: false };
    expectIs(await endDelegation(lawyer, delegationId), 200);
    const late = await pasteBriefText(draft, actor, 'كتب بعد إنهاء التفويض', clock.now());
    expect(late.ok).toBe(false);
    expect((await one<{ text: string }>(`SELECT paragraphs::text AS text FROM "BriefDraft" WHERE id = $1`, [draftId])).text).not.toContain('كتب بعد');
  });

  it('R4J-3: nor does he write an application his lawyer took back or signed since it was read', async () => {
    const lawyer = await lawyerOf(firm, 'late-lawyer');
    const assistant = await assistantOf(firm, 'late-assistant');
    const delegationId = await delegated(lawyer, assistant);
    const draftId = (await (await as(assistant)).post<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId: lawyer.id })).data?.draftId ?? '';
    const draft = await loadDraft(draftId);
    if (!draft) throw new Error('no draft');
    const actor = { userId: assistant.id, roleAssignmentId: assistant.roleAssignmentId, role: 'LAWYER_ASSISTANT', viaDemoSwitch: false };
    expect((await pasteApplication(draft, 'كتب والتفويض جار', actor)).ok).toBe(true);
    expectIs(await endDelegation(lawyer, delegationId), 200);
    expect(await pasteApplication(draft, 'كتب بعد إنهاء التفويض', actor)).toMatchObject({ ok: false, status: 409, code: 'DRAFT_CHANGED' });
  });

  it('R4J-11: saving the card, he keeps the address the register gave his lawyer, and gives none that source himself', async () => {
    const lawyer = await lawyerOf(firm, 'register-lawyer');
    const assistant = await assistantOf(firm, 'register-assistant');
    await delegated(lawyer, assistant);
    const c = await as(assistant);
    const draftId = (await c.post<{ draftId: string }>('/api/v1/filings/prepared', { lawyerUserId: lawyer.id })).data?.draftId ?? '';
    const office = { value: 'شارع المثال، الرباط', source: 'COMMERCIAL_REGISTER', locality: 'rabat' };
    const card = (summary: string, registeredOffice: object) => ({ parties: [{ key: 'p1', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة السجل', idNumber: 'DEMO-RC-4J', registeredOffice }], summary, claims: [] });
    await sql(`UPDATE "FilingDraft" SET card = $2::jsonb WHERE id = $1`, [draftId, JSON.stringify(card('قبل', office))]);
    const saved = async () => (await one<{ office: unknown }>(`SELECT card->'parties'->0->'registeredOffice' AS office FROM "FilingDraft" WHERE id = $1`, [draftId])).office;
    expectIs(await c.post(`/api/v1/filings/${draftId}`, { card: card('بعد', office) }), 200);
    expect(await saved()).toEqual(office);
    expectIs(await c.post(`/api/v1/filings/${draftId}`, { card: card('بعد', { ...office, value: 'عنوان آخر' }) }), 200);
    expect(await saved()).toEqual({ value: 'عنوان آخر', source: 'DECLARED' });
  });

  it('R4J-6: an organisation known already is joined by an assistant alone, and the log names it', async () => {
    const c = await sure(admin);
    const create = (role: string, organizationId: string, n: number) =>
      c.post<{ userId: string }>('/api/v1/admin/accounts', { fullName: 'حساب مفترض', email: `known-${String(n)}-4j@itest.mahkama.example`, phone: '+212600000077', role, organizationId, requestReference: 'REQ-4J-9' });
    expectIs(await create('PUBLIC_ADMIN_SUPERVISOR', await createOrganization('PUBLIC_ADMINISTRATION'), 1), 422);
    expectIs(await create('STATE_JUDICIAL_AGENT', await createOrganization('STATE_JUDICIAL_AGENCY'), 2), 422);
    expectIs(await create('GARNISHEE_BANK', await createOrganization('BANK'), 3), 422);
    expectIs(await create('LAWYER_ASSISTANT', await createOrganization('BANK'), 4), 422);
    const joined = await create('LAWYER_ASSISTANT', firm, 5);
    expectIs(joined, 200);
    const event = await one<{ org: string }>(`SELECT details->>'organizationId' AS org FROM "Event" WHERE action = 'admin.account.created' AND details->>'newUserId' = $1`, [joined.data?.userId]);
    expect(event.org).toBe(firm);
  });

  it('R4J-7: an assistant of two lawyers who oppose each other reads what neither has had served, and prepares for neither', async () => {
    const { lawyer, assistant, file, draftId } = await prepared('conflict');
    expectIs(await act(lawyer, file.id, 'case.brief.file', { draftId, secret: SECRET, contentSha256: await seen(lawyer, draftId) }), 200);
    const briefId = (await one<{ id: string }>(`SELECT id FROM "Brief" WHERE "draftId" = $1`, [draftId])).id;
    const read = async () => (await (await as(assistant)).get(`/api/v1/cases/${file.id}/briefs/${briefId}`)).status;
    expect(await read()).toBe(200);
    const opponent = await lawyerOf(firm, 'conflict-opponent');
    const other = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'PLAINTIFF', 'LEGAL', 'شركة الخصم', 2)`, [other, file.id]);
    await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), other, opponent.id]);
    await delegated(opponent, assistant);
    expect(await read()).toBe(404);
    for (const partyId of [file.partyId, other]) expect([403, 404]).toContain((await (await as(assistant)).post(`/api/v1/cases/${file.id}/brief-drafts`, { partyId, kind: 'REPLY' })).status);
  });

  it('R4J-8: a lawyer suspended loses the delegations he gave, and practising again gives them anew', async () => {
    const { lawyer, assistant, file } = await prepared('suspended');
    await sql(`UPDATE "User" SET "lifecycleDemo" = true WHERE id = $1`, [lawyer.id]);
    const c = await sure(admin);
    const standing = (to: string) => c.post(`/api/v1/admin/roles/${lawyer.roleAssignmentId}/standing`, { standing: to, reason: 'BAR_DECISION', requestReference: 'REQ-4J-8' });
    expectIs(await standing('SUSPENDED'), 200);
    expectIs(await standing('PRACTISING'), 200);
    expect(await opens(assistant, file.id)).toBe(404);
  });

  it("R4J-9: tells the staff of an administration that its counsel notified a change of its seat", async () => {
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    const supervisor = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'told-supervisor' });
    const file = await fileWith(plaintiff, { name: 'إدارة مفترضة' });
    await sql(`UPDATE "CaseParty" SET "personKind" = 'PUBLIC', "publicEntityKind" = 'STATE', "organizationId" = $2 WHERE id = $1`, [file.partyId, organizationId]);
    expectIs(await act(plaintiff, file.id, CHANGE, { partyId: file.partyId, change: place('مقر جديد') }), 200);
    expect(await told(supervisor.id, file.id, 'notifications.case.address-changed')).toBe(1);
  });

  it('R4J-13: a firm of the demo takes neither a new manager nor a lawyer who is not of the demo', async () => {
    const demoFirm = await createOrganization('LAW_FIRM', true);
    const real = await createUser({ roles: ['LAWYER'], isDemo: false, label: 'not-demo' });
    const demo = await lawyerOf(null, 'demo-lawyer');
    await sql(`UPDATE "User" SET "lifecycleDemo" = true WHERE id = $1`, [demo.id]);
    const c = await sure(admin);
    const join = (user: TestUser, manager: boolean) => c.post(`/api/v1/admin/roles/${user.roleAssignmentId}/firm`, { firm: { organizationId: demoFirm }, manager, requestReference: 'REQ-4J-13' });
    expectIs(await join(real, false), 422);
    expectIs(await join(demo, true), 422);
    expectIs(await join(demo, false), 200);
  });

  it('R4J-14: shows the files reached under another name, and rests a change of place on art. 77 alone', async () => {
    const one1 = await fileWith(plaintiff, { name: 'السيد ألف المفترض', idNumber: 'DEMO-4J-14', personKind: 'NATURAL' });
    await fileWith(plaintiff, { name: 'السيد باء المفترض', idNumber: 'DEMO-4J-14', personKind: 'NATURAL' });
    const snapshot = await caseSnapshot(one1.id, clock.now());
    if (!snapshot) throw new Error('no snapshot');
    const subject = { kind: 'user', userId: plaintiff.id, role: 'LAWYER', roleAssignmentId: plaintiff.roleAssignmentId, courtId: null, panelId: null, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' } as const;
    const options = await addressChangeOptions(subject, snapshot, clock.now());
    expect(options.clients[0]?.otherNames.map((o) => o.name)).toEqual(['السيد باء المفترض']);
    const articlesOf = async () => (await one<{ articles: number[] }>(`SELECT "legalBasis"->'articles' AS articles FROM "Event" WHERE "caseFileId" = $1 AND action = 'case.address.changed' ORDER BY seq DESC LIMIT 1`, [one1.id])).articles;
    expectIs(await act(plaintiff, one1.id, CHANGE, { partyId: one1.partyId, change: place('حي المادة', { locality: 'rabat' }, 'DOMICILE'), secret: SECRET }), 200);
    expect(await articlesOf()).toEqual([77]);
    expectIs(await act(plaintiff, one1.id, CHANGE, { partyId: one1.partyId, change: { kind: 'EMAIL', value: 'article-4j@example.test' }, secret: SECRET }), 200);
    expect(await articlesOf()).toEqual([77, 627]);
  });
});
