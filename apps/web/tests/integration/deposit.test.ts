// Phase 3, lot 5د, written before the code: the deposit in the electronic account and the receipt notice (art. 629),
// in «تنفيذ» itself (decision 126), and what they open.
//   - nothing is deposited and no receipt notice is issued before «تنفيذ», nor for an envelope of the bailiff or
//     of a paper channel;
//   - each electronic envelope is deposited in the accounts of its party that receive service now, each told by a
//     legal notification and a text message sent by the worker once the act committed; one receipt notice per
//     envelope, the envelope «سلم»; never in an account disabled or withdrawn, nor its holder told;
//   - the summons establishes its party served and opens the time to appear (arts. 88 and 89) from the receipt
//     notice, counted electronically; an unknown place is taken as the longest, marked (س88);
//   - the warning opens its limit from the receipt notice by the days the judge fixed, its party not «مبلغ»;
//   - in the litigant's account the receipt notice and its limit are provisional (س2);
//   - each party sees its own summons and the service copy of its warning, never another's (L4D-S2);
//   - the warning's envelope to an account lost is sent by the law's channel now, recorded (F3-04);
//   - the addressee of a warning sees it in the timeline once its envelope left «جاهز», no other party does (C-8);
//   - the events carry identifiers and codes only.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, moroccoDay, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, outboundTo, sql } from '../helpers/db';
import { createCaseFile, createOrganization, createUser, disableUser, type TestUser } from '../helpers/factories';
import { giveSigningSecret, runJobs } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables } from '../helpers/rules';

useFreshDatabase();

const DISPATCH = 'case.envelopes.dispatch';
const SUMMONS = 'case.summons.order';
const CURE = 'case.order.cure-defects';
/** the event of the warning on the timeline */
const CURE_ORDERED = 'case.cure-defects.ordered';
/** A summons code standing alone: never a run of digits inside an identifier, which may look like one by chance. */
const CODE = /(?<![0-9A-Za-z-])[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}(?![0-9A-Za-z-])/;

let scenario: CaseScenario;
let rapporteurSecret: string;
let clerkSecret: string;
let clerk: TestUser;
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
  return caseView(fileId, await subjectOf(user), snapshot);
}

interface FileOptions {
  /** counsel of the plaintiff; none: unrepresented (the bailiff) */
  readonly plaintiffCounsel?: readonly TestUser[];
  /** counsel of the defendant; none: unrepresented (the bailiff) */
  readonly defendantCounsel?: readonly TestUser[];
  /** the defendant's own account, electronic service accepted (art. 627) */
  readonly defendantLitigant?: TestUser;
}

/**
 * A file of the rapporteur, its hearing set: a plaintiff with no known place, a defendant domiciled in a locality
 * within the court's district.
 */
async function fileOf(options: FileOptions): Promise<{ id: string; plaintiff: string; defendant: string }> {
  const f = await createCaseFile({ courtId: scenario.courtId, status: 'RAPPORTEUR_ASSIGNED' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء', "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() - interval '10 days', "nextHearingId" = $4 WHERE id = $1`,
    [f.id, scenario.panelId, scenario.users.rapporteur.id, hearingId],
  );
  const plaintiff = randomUUID();
  const defendant = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "litigantUserId", "eServiceAcceptedAt")
     VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة سين للتوزيع', 1, NULL, NULL), ($2, $3, 'DEFENDANT', 'NATURAL', 'السيد عين المفترض', 2, $4, CASE WHEN $4::uuid IS NULL THEN NULL ELSE now() END)`,
    [plaintiff, defendant, f.id, options.defendantLitigant?.id ?? null],
  );
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, locality, "withinCourtDistrict", "validFrom") VALUES ($1, $2, 'DOMICILE', 'زنقة الاختبار رقم 9 الدار البيضاء', 'DECLARED', 'casablanca', true, now())`,
    [randomUUID(), defendant],
  );
  for (const lawyer of options.plaintiffCounsel ?? []) await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), plaintiff, lawyer.id]);
  for (const lawyer of options.defendantCounsel ?? []) await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), defendant, lawyer.id]);
  return { id: f.id, plaintiff, defendant };
}

async function order(fileId: string, code: string, body: Record<string, unknown> = {}): Promise<void> {
  const res = await (await as(scenario.users.rapporteur)).post(path(fileId, code), { ...body, secret: rapporteurSecret });
  expect(res.status, describeResponse(res)).toBe(200);
}

async function dispatch(fileId: string) {
  const ready = await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND status = 'READY' ORDER BY id`, [fileId]);
  return (await as(clerk)).post(path(fileId, DISPATCH), { envelopeIds: ready.map((e) => e.id), secret: clerkSecret });
}

interface EnvelopeRow {
  id: string;
  partyId: string;
  purpose: string;
  channel: string;
  status: string;
  documentId: string | null;
  servedAt: Date | null;
}
const envelopesOf = (fileId: string) =>
  sql<EnvelopeRow>(
    `SELECT e.id, e."partyId", e.purpose, e.channel::text AS channel, e.status::text AS status, e."documentId", e."servedAt"
       FROM "Envelope" e JOIN "CaseParty" p ON p.id = e."partyId" WHERE e."caseFileId" = $1 ORDER BY e."createdAt", p.position`,
    [fileId],
  );
const receiptsOf = (fileId: string) =>
  sql<{ envelopeId: string; issuedAt: Date; provisional: boolean }>(
    `SELECT r."envelopeId", r."issuedAt", r.provisional FROM "ReceiptNotice" r JOIN "Envelope" e ON e.id = r."envelopeId" WHERE e."caseFileId" = $1`,
    [fileId],
  );
const legalNotices = (userId: string, fileId: string) =>
  count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "caseFileId" = $2 AND kind = 'LEGAL_NOTIFICATION'`, [userId, fileId]);
const limitsOf = (fileId: string) =>
  sql<{ ruleCode: string; partyId: string | null; electronic: boolean; status: string; computation: { action?: string; trigger?: string; fixedDate?: string | null; uncertainties?: { kind: string }[] } }>(
    `SELECT "ruleCode", "partyId", electronic, status::text AS status, computation FROM "TimeLimit" WHERE "caseFileId" = $1 ORDER BY "ruleCode"`,
    [fileId],
  );

beforeAll(async () => {
  loadRuleTables();
  scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
  rapporteurSecret = await giveSigningSecret(scenario.users.rapporteur.id, 'Rapporteur-secret-2026');
  clerk = await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'deposit-clerk' });
  clerkSecret = await giveSigningSecret(clerk.id, 'Clerk-secret-2026');
  hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 5', now() + interval '120 days')`, [hearingId, scenario.courtId, scenario.panelId]);
}, 120_000);

describe('before «تنفيذ» nothing is deposited', () => {
  it('no receipt notice, no legal notification, and counsel sees neither summons', async () => {
    const counsel = scenario.users.defenseLawyer;
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantCounsel: [counsel] });
    await order(f.id, SUMMONS);
    expect((await envelopesOf(f.id)).map((e) => [e.channel, e.status])).toEqual([
      ['ELECTRONIC', 'READY'],
      ['ELECTRONIC', 'READY'],
    ]);
    await runJobs();
    expect(await receiptsOf(f.id)).toEqual([]);
    expect(await legalNotices(counsel.id, f.id)).toBe(0);
    const docTypes = (await viewFor(counsel, f.id))?.documents.map((d) => d.docType) ?? [];
    expect(docTypes).not.toContain('SUMMONS');
    expect(docTypes).not.toContain('SUMMONS_COPY');
    expect(await limitsOf(f.id)).toEqual([]);
  });
});

describe('the deposit at «تنفيذ» (art. 629)', () => {
  it('each electronic envelope deposited, told, its receipt notice issued once; each summons served and its time to appear running from it', async () => {
    const plaintiffCounsel = await createUser({ roles: ['LAWYER'], label: 'deposit-plaintiff-counsel' });
    const defendantCounsel = await createUser({ roles: ['LAWYER'], label: 'deposit-defendant-counsel' });
    const f = await fileOf({ plaintiffCounsel: [plaintiffCounsel], defendantCounsel: [defendantCounsel] });
    await order(f.id, SUMMONS);
    const { result: res, events: written } = await capturingEvents(() => dispatch(f.id));
    expect(res.status, describeResponse(res)).toBe(200);

    const envelopes = await envelopesOf(f.id);
    const receipts = await receiptsOf(f.id);
    expect(receipts).toHaveLength(2);
    for (const e of envelopes) {
      expect(e.status).toBe('SERVED');
      const receipt = receipts.find((r) => r.envelopeId === e.id);
      expect(receipt?.provisional).toBe(false);
      expect(e.servedAt?.getTime()).toBe(receipt?.issuedAt.getTime());
    }
    // A legal notification to each account it was deposited in.
    expect(await legalNotices(plaintiffCounsel.id, f.id)).toBe(1);
    expect(await legalNotices(defendantCounsel.id, f.id)).toBe(1);
    // The text message is information, sent by the worker after the act: no code, no text of the summons.
    expect(await outboundTo(defendantCounsel.id, 'SMS')).toEqual([]);
    await runJobs();
    const sms = await outboundTo(defendantCounsel.id, 'SMS');
    expect(sms).toHaveLength(1);
    expect(sms[0]?.body).not.toMatch(CODE);
    expect(sms[0]?.holdsSecret).toBe(false);

    // Each party served; the file leaves notification once every defendant is.
    const facts = await sql<{ id: string; facts: string[] }>(`SELECT id, facts FROM "CaseParty" WHERE "caseFileId" = $1`, [f.id]);
    for (const p of facts) expect(p.facts).toContain('SERVED');
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('IN_PREPARATION');

    // The time to appear, from the receipt notice, counted electronically (arts. 88, 89 and 602).
    const issued = receipts[0]?.issuedAt.toISOString();
    const limits = await limitsOf(f.id);
    const defendant = limits.find((l) => l.partyId === f.defendant);
    const plaintiff = limits.find((l) => l.partyId === f.plaintiff);
    expect(defendant).toMatchObject({ ruleCode: 'APPEARANCE_IN_DISTRICT', electronic: true, status: 'RUNNING' });
    expect(defendant?.computation).toMatchObject({ action: DISPATCH, trigger: issued });
    // No known place: the longest, marked (س88).
    expect(plaintiff).toMatchObject({ ruleCode: 'APPEARANCE_ABROAD', electronic: true });
    expect(plaintiff?.computation.uncertainties?.map((u) => u.kind)).toContain('APPEARANCE_PLACE');
    expect(limits).toHaveLength(2);

    // The events: identifiers and codes only.
    const issuedEvents = written.filter((e) => e.action === 'case.receipt-notice.issued');
    expect(issuedEvents.map((e) => e.details.envelopeId).sort()).toEqual(envelopes.map((e) => e.id).sort());
    const text = JSON.stringify(written);
    expect(text).not.toMatch(CODE);
    expect(text).not.toContain('شركة سين');
    expect(text).not.toContain('السيد عين');
    expect(text).not.toContain('زنقة الاختبار');
  });

  it('the database issues one receipt notice per envelope', async () => {
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantCounsel: [scenario.users.defenseLawyer] });
    await order(f.id, SUMMONS);
    expect((await dispatch(f.id)).status).toBe(200);
    const [envelope] = await envelopesOf(f.id);
    await expect(sql(`INSERT INTO "ReceiptNotice" (id, "envelopeId", "issuedAt") VALUES ($1, $2, now())`, [randomUUID(), envelope?.id])).rejects.toThrow();
    expect(await receiptsOf(f.id)).toHaveLength(2);
  });

  it('nothing is deposited for an envelope of the bailiff', async () => {
    const plaintiffCounsel = await createUser({ roles: ['LAWYER'], label: 'deposit-only-plaintiff' });
    const f = await fileOf({ plaintiffCounsel: [plaintiffCounsel] });
    await order(f.id, SUMMONS);
    expect((await dispatch(f.id)).status).toBe(200);
    const envelopes = await envelopesOf(f.id);
    const bailiff = envelopes.find((e) => e.partyId === f.defendant);
    expect(bailiff).toMatchObject({ channel: 'BAILIFF', status: 'DISPATCHED', servedAt: null });
    expect((await receiptsOf(f.id)).map((r) => r.envelopeId)).toEqual(envelopes.filter((e) => e.partyId === f.plaintiff).map((e) => e.id));
    expect((await limitsOf(f.id)).map((l) => l.partyId)).toEqual([f.plaintiff]);
    // The defendant is not served: the file stays in notification.
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "CaseFile" WHERE id = $1`, [f.id])).status).toBe('IN_NOTIFICATION');
  });

  it('never in an account disabled, nor its holder told', async () => {
    const kept = await createUser({ roles: ['LAWYER'], label: 'deposit-kept' });
    const disabled = await createUser({ roles: ['LAWYER'], label: 'deposit-disabled' });
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantCounsel: [kept, disabled] });
    await order(f.id, SUMMONS);
    await disableUser(disabled.id);
    expect((await dispatch(f.id)).status).toBe(200);
    await runJobs();
    expect(await legalNotices(kept.id, f.id)).toBe(1);
    expect(await legalNotices(disabled.id, f.id)).toBe(0);
    expect(await outboundTo(disabled.id, 'SMS')).toEqual([]);
    expect(await outboundTo(kept.id, 'SMS')).toHaveLength(1);
  });
});

describe('the warning (L4D-S2, F3-04, C-8)', () => {
  it('its limit runs from the receipt notice by the days the judge fixed; its party is not «مبلغ»; its copy is its addressee’s alone', async () => {
    const plaintiffCounsel = await createUser({ roles: ['LAWYER'], label: 'warning-plaintiff-counsel' });
    const defendantCounsel = await createUser({ roles: ['LAWYER'], label: 'warning-defendant-counsel' });
    const f = await fileOf({ plaintiffCounsel: [plaintiffCounsel], defendantCounsel: [defendantCounsel] });
    await order(f.id, CURE, { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [f.plaintiff] });
    // The warning is the court's until «تنفيذ»: its addressee does not read it in the timeline.
    expect((await viewFor(plaintiffCounsel, f.id))?.timeline.map((e) => e.action)).not.toContain(CURE_ORDERED);
    // Ordered days ago: the limit runs from the deposit, not from the order.
    await sql(`UPDATE "Envelope" SET "createdAt" = now() - interval '5 days' WHERE "caseFileId" = $1`, [f.id]);
    expect((await dispatch(f.id)).status).toBe(200);
    const [receipt] = await receiptsOf(f.id);
    expect(receipt).toBeDefined();
    const [limit] = await limitsOf(f.id);
    expect(limit).toMatchObject({ ruleCode: 'CURE_DEFECTS', partyId: f.plaintiff, electronic: true });
    expect(limit?.computation).toMatchObject({ action: DISPATCH, trigger: receipt?.issuedAt.toISOString(), fixedDate: addDays(moroccoDay(receipt?.issuedAt ?? new Date()), 10) });
    expect((await one<{ facts: string[] }>(`SELECT facts FROM "CaseParty" WHERE id = $1`, [f.plaintiff])).facts).not.toContain('SERVED');
    expect(await legalNotices(plaintiffCounsel.id, f.id)).toBe(1);

    // The service copy: printed by the worker, the addressee's and the court's; the order stays the court's.
    await runJobs();
    const copies = await sql<{ id: string; visibility: string; addresseePartyId: string | null }>(
      `SELECT id, visibility::text AS visibility, "addresseePartyId" FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'CURE_DEFECTS_COPY'`,
      [f.id],
    );
    expect(copies).toEqual([expect.objectContaining({ visibility: 'ADDRESSEE', addresseePartyId: f.plaintiff })]);
    const plaintiffDocs = (await viewFor(plaintiffCounsel, f.id))?.documents.map((d) => d.id) ?? [];
    const defendantDocs = (await viewFor(defendantCounsel, f.id))?.documents.map((d) => d.id) ?? [];
    expect(plaintiffDocs).toContain(copies[0]?.id);
    expect(defendantDocs).not.toContain(copies[0]?.id);
    const orderDoc = await one<{ visibility: string }>(`SELECT visibility::text AS visibility FROM "Document" WHERE "caseFileId" = $1 AND "docType" = 'ORDER'`, [f.id]);
    expect(orderDoc.visibility).toBe('DEPOSITOR_AND_COURT');

    // C-8: its addressee reads the warning in the timeline once dispatched; the other party does not.
    expect((await viewFor(plaintiffCounsel, f.id))?.timeline.map((e) => e.action)).toContain(CURE_ORDERED);
    expect((await viewFor(defendantCounsel, f.id))?.timeline.map((e) => e.action)).not.toContain(CURE_ORDERED);
  });

  it('to an account that no longer receives service: sent by the bailiff, recorded, never deposited there', async () => {
    const lost = await createUser({ roles: ['LAWYER'], label: 'warning-lost-counsel' });
    const f = await fileOf({ plaintiffCounsel: [lost] });
    await order(f.id, CURE, { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [f.plaintiff] });
    expect((await envelopesOf(f.id)).map((e) => e.channel)).toEqual(['ELECTRONIC']);
    await disableUser(lost.id);
    const { result: res, events: written } = await capturingEvents(() => dispatch(f.id));
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(f.id)).map((e) => [e.channel, e.status])).toEqual([['BAILIFF', 'DISPATCHED']]);
    expect(await receiptsOf(f.id)).toEqual([]);
    expect(await legalNotices(lost.id, f.id)).toBe(0);
    expect(await limitsOf(f.id)).toEqual([]);
    const redirected = written.filter((e) => e.action === 'case.envelope.redirected');
    expect(redirected.map((e) => e.details)).toEqual([expect.objectContaining({ caseFileId: f.id, from: 'ELECTRONIC', to: 'BAILIFF' })]);
  });

  it('a summons to an account that no longer receives service is still refused: the rapporteur summons again', async () => {
    const lost = await createUser({ roles: ['LAWYER'], label: 'summons-lost-counsel' });
    const f = await fileOf({ plaintiffCounsel: [lost] });
    await order(f.id, SUMMONS);
    await disableUser(lost.id);
    const res = await dispatch(f.id);
    expect(res.status).toBe(409);
    expect(res.code).toBe('ACCOUNT_UNAVAILABLE');
    expect(await receiptsOf(f.id)).toEqual([]);
  });
});

describe('who sees each summons (memo row 18)', () => {
  it('each party’s counsel sees its own summons and its printed copy, never the other’s; both see the receipt notices', async () => {
    const plaintiffCounsel = await createUser({ roles: ['LAWYER'], label: 'sees-plaintiff-counsel' });
    const defendantCounsel = await createUser({ roles: ['LAWYER'], label: 'sees-defendant-counsel' });
    const f = await fileOf({ plaintiffCounsel: [plaintiffCounsel], defendantCounsel: [defendantCounsel] });
    await order(f.id, SUMMONS);
    expect((await dispatch(f.id)).status).toBe(200);
    await runJobs();
    const envelopes = await envelopesOf(f.id);
    const own = (partyId: string) => envelopes.find((e) => e.partyId === partyId)?.documentId ?? '';
    const docsOf = async (user: TestUser) => (await viewFor(user, f.id))?.documents ?? [];
    for (const [user, mine, theirs] of [
      [defendantCounsel, own(f.defendant), own(f.plaintiff)],
      [plaintiffCounsel, own(f.plaintiff), own(f.defendant)],
    ] as const) {
      const docs = await docsOf(user);
      const copies = docs.filter((d) => d.docType === 'SUMMONS_COPY').map((d) => d.attestsDocumentId);
      expect(copies, user.email).toEqual([mine]);
      expect(docs.map((d) => d.id)).not.toContain(theirs);
      expect(docs.filter((d) => d.docType === 'RECEIPT_NOTICE')).toHaveLength(2);
    }
    const visibility = await sql<{ visibility: string; addresseePartyId: string | null }>(
      `SELECT visibility::text AS visibility, "addresseePartyId" FROM "Document" WHERE id = $1 OR "attestsDocumentId" = $1 ORDER BY "docType"`,
      [own(f.defendant)],
    );
    expect(visibility).toEqual([
      { visibility: 'ADDRESSEE', addresseePartyId: f.defendant },
      { visibility: 'ADDRESSEE', addresseePartyId: f.defendant },
    ]);
  });

  it('the database never moves a document to another party', async () => {
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantCounsel: [scenario.users.defenseLawyer] });
    await order(f.id, SUMMONS);
    expect((await dispatch(f.id)).status).toBe(200);
    const envelopes = await envelopesOf(f.id);
    const summons = envelopes.find((e) => e.partyId === f.defendant)?.documentId;
    await expect(sql(`UPDATE "Document" SET "addresseePartyId" = $2 WHERE id = $1`, [summons, f.plaintiff])).rejects.toThrow(/Document_addressee_guard/);
  });
});

describe('the litigant’s account (art. 627, س2)', () => {
  it('the receipt notice and the limit it opens are provisional; the litigant is told', async () => {
    const litigant = await createUser({ roles: ['LITIGANT'], label: 'deposit-litigant' });
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantLitigant: litigant });
    await order(f.id, SUMMONS);
    expect((await envelopesOf(f.id)).find((e) => e.partyId === f.defendant)?.channel).toBe('ELECTRONIC');
    expect((await dispatch(f.id)).status).toBe(200);
    const envelopes = await envelopesOf(f.id);
    const receipts = await receiptsOf(f.id);
    const defendantEnvelope = envelopes.find((e) => e.partyId === f.defendant);
    expect(receipts.find((r) => r.envelopeId === defendantEnvelope?.id)?.provisional).toBe(true);
    expect(receipts.find((r) => r.envelopeId !== defendantEnvelope?.id)?.provisional).toBe(false);
    const limit = (await limitsOf(f.id)).find((l) => l.partyId === f.defendant);
    expect(limit?.computation.uncertainties?.map((u) => u.kind)).toContain('RECEIPT_NOTICE');
    expect(await legalNotices(litigant.id, f.id)).toBe(1);
  });
});

describe('the institutional account (art. 626; review of lot 5د)', () => {
  /** A file whose plaintiff is an administration of the State linked to its organisation, unrepresented. */
  async function institutionFile(organizationId: string): Promise<{ id: string; plaintiff: string }> {
    const f = await fileOf({ defendantCounsel: [scenario.users.defenseLawyer] });
    await sql(`UPDATE "CaseParty" SET "personKind" = 'PUBLIC', "organizationId" = $2, "publicEntityKind" = 'STATE' WHERE id = $1`, [f.plaintiff, organizationId]);
    return f;
  }

  it('deposited in the account of the organisation: its staff told, the receipt notice provisional', async () => {
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    // Its supervisor, who reaches every file of it; a staff member of a unit the file is not allocated to is not told
    // (lot 7; core institution.ts).
    const officer = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'institution-officer' });
    const unitStaff = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId }], label: 'institution-unit-staff' });
    const f = await institutionFile(organizationId);
    await order(f.id, CURE, { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [f.plaintiff] });
    expect((await envelopesOf(f.id)).map((e) => e.channel)).toEqual(['ELECTRONIC']);
    expect((await dispatch(f.id)).status).toBe(200);
    expect((await receiptsOf(f.id)).map((r) => r.provisional)).toEqual([true]);
    expect(await legalNotices(officer.id, f.id)).toBe(1);
    expect(await legalNotices(unitStaff.id, f.id)).toBe(0);
  });

  it('5D-R-1: an organisation with no usable staff left is no account: its warning goes to the bailiff, and the rest is dispatched', async () => {
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    const officer = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'institution-officer-gone' });
    const f = await institutionFile(organizationId);
    await order(f.id, CURE, { grounds: ['STATEMENTS'], text: 'بيان الموطن الكامل للمدعى عليه', days: 10, partyIds: [f.plaintiff] });
    await disableUser(officer.id);
    const res = await dispatch(f.id);
    expect(res.status, describeResponse(res)).toBe(200);
    expect((await envelopesOf(f.id)).map((e) => [e.channel, e.status])).toEqual([['BAILIFF', 'DISPATCHED']]);
    expect(await receiptsOf(f.id)).toEqual([]);
    expect(await legalNotices(officer.id, f.id)).toBe(0);
  });
});

describe('the database keeps a summons to its party (review of lot 5د, 5D-R-6)', () => {
  it('never opens a document addressed to its party, nor a summons to the whole file', async () => {
    const f = await fileOf({ plaintiffCounsel: [scenario.users.plaintiffLawyer], defendantCounsel: [scenario.users.defenseLawyer] });
    await order(f.id, SUMMONS);
    const ready = await envelopesOf(f.id);
    // Before the deposit too: a summons is never open to the whole file.
    await expect(sql(`UPDATE "Document" SET visibility = 'CASE' WHERE id = $1`, [ready[0]?.documentId])).rejects.toThrow(/Document_addressee_guard/);
    expect((await dispatch(f.id)).status).toBe(200);
    const summons = (await envelopesOf(f.id)).find((e) => e.partyId === f.defendant)?.documentId;
    for (const visibility of ['CASE', 'DEPOSITOR_AND_COURT']) {
      await expect(sql(`UPDATE "Document" SET visibility = $2::"DocumentVisibility" WHERE id = $1`, [summons, visibility])).rejects.toThrow(/Document_addressee_guard/);
    }
  });
});
