// Decision 120, lot 2 (docs/security/phase-2-memo.md, rows 30 to 34 and 42),
// written before the code: on the electronic channel the lawyer signs on screen
// 5 («فحص المقال والتوقيع») before «أداء الرسوم القضائية», and the payment that
// succeeds registers the file in the transaction that records it. So:
//   - no payment opens for an electronic draft without a live signature: the core
//     refuses it, the service checks again on its own, and the refusal is recorded (row 30);
//   - the signature is an act of its own, kept in "FilingSignature" with the digest
//     of what it is bound to; it registers nothing until the fee is paid;
//   - every change to what it is bound to (the card, the bailiff, the application,
//     an exhibit, its nature or its title) voids it with its event, and the payment
//     lapses with the reason UNSIGNED, leaving no payment and no file; a change made
//     behind the platform's back is caught by the digest read again (row 31);
//   - the payment that succeeds registers the file at once, with the circle built
//     from the earlier signature, which verifies; two settlements at once of one
//     payment, or of several drafts, give one file each and consecutive numbers (row 32);
//   - a stored signature altered in the database is refused before any money is
//     recorded; the table keeps its rows: no deletion, a voiding once, a link once (row 33);
//   - the signing secret is guessed at signing: three wrong, the third locks (row 34);
//   - a draft paid and signed but not registered (the previous version still running
//     during a deployment) is registered once by the worker's sweep, which records a
//     registration it cannot make once, with a notification to the lawyer; and signing
//     a draft already paid registers it (row 42).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { clock } from '@/server/clock';
import { documentStore } from '@/server/documents/store';
import { basisOf } from '@/server/events/basis';
import { loadDraft } from '@/server/filings/drafts';
import { registerPaidSignedDrafts } from '@/server/filings/registration';
import { openPayment as openPaymentService } from '@/server/payments/service';
import { verifyDocumentSignatures } from '@/server/signature/service';
import { CARD_SECTIONS, MODEL_CASE, MODEL_CASE_APPLICATION_TEXT } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { capturingEvents, count, one, runtime, sql, type EventRow } from '../helpers/db';
import { createUser, theCourt, type TestUser } from '../helpers/factories';
import {
  getDraft,
  giveSigningSecret,
  openPayment,
  pasteApplication,
  prepareDraft,
  runJobs,
  settle,
  sign,
  updateDocument,
  updateDraft,
  upload,
} from '../helpers/filings';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';

useFreshDatabase();

interface Cast {
  readonly lawyer: TestUser;
  readonly bailiff: TestUser;
  readonly otherBailiff: TestUser;
}
let cast: Cast;
let secret: string;
const clients = new Map<string, Client>();
async function as(name: keyof Cast): Promise<Client> {
  let client = clients.get(name);
  if (!client) {
    client = await login(cast[name]);
    clients.set(name, client);
  }
  return client;
}

// One lawyer session prepares many drafts: each test starts with its upload window empty.
beforeEach(async () => {
  await sql(`DELETE FROM "RateLimitHit" WHERE key LIKE 'uploads:%' OR key LIKE 'filing-writes:%'`);
});

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  cast = {
    lawyer: await createUser({ roles: ['LAWYER'], label: 'signing-lawyer' }),
    bailiff: await createUser({ roles: [{ role: 'BAILIFF', courtId: court.id }], label: 'bailiff' }),
    otherBailiff: await createUser({ roles: [{ role: 'BAILIFF', courtId: court.id }], label: 'other-bailiff' }),
  };
  secret = await giveSigningSecret(cast.lawyer.id);
}, 120_000);

// ---------------------------------------------------------------------------

const refusalEvents = (events: readonly EventRow[]) => events.filter((e) => e.action === 'access.denied' || e.action === 'filing.refused');

async function expectRefused(fn: () => Promise<ApiResponse>, status: number, code?: string): Promise<EventRow[]> {
  const { result, events } = await capturingEvents(fn);
  expect(result.status, describeResponse(result)).toBe(status);
  if (code) expect(result.code).toBe(code);
  expect(refusalEvents(events).length, 'the refusal is recorded').toBeGreaterThan(0);
  return events;
}

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null }>(`SELECT role, "courtId" FROM "RoleAssignment" WHERE id = $1`, [user.roleAssignmentId]);
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}
const actorOf = (user: TestUser) => ({ userId: user.id, roleAssignmentId: user.roleAssignmentId, role: 'LAWYER', viaDemoSwitch: false });

const HOUR = 3_600_000;
/** Advances the platform clock by `ms` (the demo clock; it never moves back). */
async function advance(ms: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [Math.round(ms / 1000)]);
  await forgetAppClockCache();
  await clock.refresh();
}

const caseFiles = () => count('SELECT count(*) FROM "CaseFile"');
const filesOf = (draftId: string) => count(`SELECT count(*) FROM "CaseFile" f JOIN "FilingDraft" d ON d."caseFileId" = f.id WHERE d.id = $1`, [draftId]);
const paymentsOf = (draftId: string) => count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1`, [draftId]);
const statusOf = async (draftId: string) => (await one<{ status: string }>(`SELECT status::text AS status FROM "FilingDraft" WHERE id = $1`, [draftId])).status;

interface SignatureRow {
  readonly id: string;
  readonly circleId: string;
  readonly documentSha256: string;
  readonly bindingDigest: string;
  readonly signerUserId: string;
  readonly signedAt: Date;
  readonly voidedAt: Date | null;
  readonly voidReason: string | null;
  readonly caseFileId: string | null;
}
const signaturesOf = (draftId: string) =>
  sql<SignatureRow>(
    `SELECT id, "circleId", "documentSha256", "bindingDigest", "signerUserId", "signedAt", "voidedAt", "voidReason", "caseFileId"
       FROM "FilingSignature" WHERE "draftId" = $1 ORDER BY "signedAt", id`,
    [draftId],
  );

/** A prepared draft signed by its lawyer, the signature checked as the API answers it. */
async function signedDraft(client: Client, options: Parameters<typeof prepareDraft>[1] = {}): Promise<{ draftId: string; signatureId: string }> {
  const draftId = await prepareDraft(client, { exhibits: 1, bailiffUserId: cast.bailiff.id, ...options });
  const signed = await sign(client, draftId, secret);
  expect(signed.status, describeResponse(signed)).toBe(200);
  expect(signed.data!.registered, 'nothing is registered before the fee is paid').toBeNull();
  return { draftId, signatureId: signed.data!.signatureId };
}

/**
 * The previous version of the code, still running during a deployment, records a successful payment
 * without registering: the payment, the treasury entry and the fee assessed, as its settlement wrote them.
 */
async function settledByThePreviousVersion(intentId: string): Promise<void> {
  await sql(
    `INSERT INTO "Payment" (id, "caseFileId", "courtId", "draftId", "intentId", method, purpose, "amountCents", "payerUserId", status, "operationRef", "paidAt")
     SELECT gen_random_uuid(), NULL, d."courtId", i."draftId", i.id, i.method, 'COURT_FEE', i."amountCents", i."createdByUserId", 'SUCCEEDED', 'SIM-PREVIOUS-' || replace(i.id::text, '-', ''), now()
       FROM "PaymentIntent" i JOIN "FilingDraft" d ON d.id = i."draftId" WHERE i.id = $1`,
    [intentId],
  );
  await sql(`UPDATE "PaymentIntent" SET status = 'SUCCEEDED', "completedAt" = now() WHERE id = $1`, [intentId]);
  await sql(
    `INSERT INTO "TreasuryEntry" (id, "courtId", "draftId", "paymentId", direction, "amountCents", purpose, at)
     SELECT gen_random_uuid(), p."courtId", p."draftId", p.id, 'IN', p."amountCents", 'COURT_FEE', now() FROM "Payment" p WHERE p."intentId" = $1`,
    [intentId],
  );
  await sql(
    `INSERT INTO "FeeAssessment" (id, "draftId", filing, "ruleSetId", "totalCents", breakdown, "inputsDigest", "assessedAt")
     SELECT gen_random_uuid(), "draftId", 'APPLICATION', "ruleSetId", "amountCents", breakdown, "inputsDigest", now() FROM "PaymentIntent" WHERE id = $1`,
    [intentId],
  );
}

/** The reason each lapse of the payment recorded, wherever it was recorded (at the edit or at the settlement). */
const lapsesOf = async (intentId: string) =>
  (await sql<{ reason: string | null }>(`SELECT details->>'reason' AS reason FROM "Event" WHERE action = 'payment.expired' AND details->>'intentId' = $1 ORDER BY seq`, [intentId])).map((r) => r.reason);

// ---------------------------------------------------------------------------

describe('no payment without a live signature (memo row 30)', () => {
  it('refuses to open the payment of an electronic draft that is not signed, in the core and again in the service, and records each refusal', async () => {
    const lawyer = await as('lawyer');
    const draftId = await prepareDraft(lawyer, { exhibits: 1, bailiffUserId: cast.bailiff.id });
    const view = await getDraft(lawyer, draftId);
    expect(view.checks.filter((c) => c.level === 'BLOCKING')).toEqual([]);
    expect(view.signature).toEqual({ status: 'NONE', signedAt: null });

    const denied = await expectRefused(() => lawyer.post(`/api/v1/filings/${draftId}/payment`, {}), 403, 'FORBIDDEN');
    expect(denied.some((e) => e.action === 'access.denied' && e.details.step === 'AUTHZ')).toBe(true);
    expect(await count(`SELECT count(*) FROM "PaymentIntent" WHERE "draftId" = $1`, [draftId])).toBe(0);

    // The service does not rely on the core alone: a signature can be voided between the two.
    const draft = await loadDraft(draftId);
    const { result, events } = await capturingEvents(async () => openPaymentService(draft!, await subjectOf(cast.lawyer), actorOf(cast.lawyer)));
    expect(result).toEqual({ ok: false, status: 409, code: 'DRAFT_NOT_SIGNED' });
    expect(events.filter((e) => e.action === 'filing.refused').map((e) => e.details)).toEqual([{ draftId, reason: 'DRAFT_NOT_SIGNED' }]);
    expect(await count(`SELECT count(*) FROM "PaymentIntent" WHERE "draftId" = $1`, [draftId])).toBe(0);

    // Signed, it opens.
    const signed = await sign(lawyer, draftId, secret);
    expect(signed.status, describeResponse(signed)).toBe(200);
    expect((await getDraft(lawyer, draftId)).signature.status).toBe('VALID');
    const opened = await lawyer.post<{ intentId: string }>(`/api/v1/filings/${draftId}/payment`, {});
    expect(opened.status, describeResponse(opened)).toBe(200);
  });

  it('records the signature as an act of its own, bound to the copy and to what the lawyer saw, and registers nothing before the fee is paid', async () => {
    const lawyer = await as('lawyer');
    const draftId = await prepareDraft(lawyer, { exhibits: 1, bailiffUserId: cast.bailiff.id });
    const before = { files: await caseFiles(), circles: await count('SELECT count(*) FROM "SignatureCircle"'), sequences: await count('SELECT count(*) FROM "CaseSequence"') };
    const { result, events } = await capturingEvents(() => sign(lawyer, draftId, secret));
    expect(result.status, describeResponse(result)).toBe(200);
    expect(result.data!.registered).toBeNull();

    const copy = await one<{ id: string; sha256: string }>(`SELECT id, sha256 FROM "FilingDocument" WHERE "draftId" = $1 AND kind = 'APPLICATION_COPY' AND "removedAt" IS NULL`, [draftId]);
    const [row, ...more] = await signaturesOf(draftId);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: result.data!.signatureId, documentSha256: copy.sha256, signerUserId: cast.lawyer.id, voidedAt: null, voidReason: null, caseFileId: null });
    expect(row!.bindingDigest).toMatch(/^[0-9a-f]{64}$/);

    // One event, with identifiers and digests only, the basis of «التوقيع والإيداع», and no file.
    const signedEvents = events.filter((e) => e.action === 'filing.signed');
    expect(signedEvents.map((e) => e.details)).toEqual([
      { draftId, signatureId: row!.id, circleId: row!.circleId, documentSha256: copy.sha256, bindingDigest: row!.bindingDigest, provider: 'SIMULATED' },
    ]);
    expect(signedEvents[0]!.caseFileId).toBeNull();
    expect(signedEvents[0]!.actorUserId).toBe(cast.lawyer.id);
    expect(signedEvents[0]!.legalBasis).toEqual(basisOf('filing.draft.submit', new Date()));
    expect(events.map((e) => e.action)).not.toContain('case.registered');

    expect(await statusOf(draftId)).toBe('DRAFT');
    expect(await caseFiles()).toBe(before.files);
    expect(await count('SELECT count(*) FROM "SignatureCircle"'), 'the circle is built at registration only').toBe(before.circles);
    expect(await count('SELECT count(*) FROM "CaseSequence"')).toBe(before.sequences);
    expect((await getDraft(lawyer, draftId)).signature).toEqual({ status: 'VALID', signedAt: expect.any(String) as string });

    // Signing again replaces the signature: the earlier one is voided with its event, one stays live.
    const { result: again, events: replacing } = await capturingEvents(() => sign(lawyer, draftId, secret));
    expect(again.status, describeResponse(again)).toBe(200);
    expect(replacing.filter((e) => e.action === 'filing.signature.voided').map((e) => e.details)).toEqual([{ draftId, signatureId: row!.id, reason: 'SUPERSEDED' }]);
    const rows = await signaturesOf(draftId);
    expect(rows.filter((r) => r.voidedAt === null).map((r) => r.id)).toEqual([again.data!.signatureId]);
  });
});

// ---------------------------------------------------------------------------

describe('every change to what the signature is bound to voids it (memo row 31)', () => {
  const voidedOf = (events: readonly EventRow[]) => events.filter((e) => e.action === 'filing.signature.voided').map((e) => e.details);

  it('voids it on a change of the card after a payment was opened, and the payment lapses as UNSIGNED: no payment, no file', async () => {
    const lawyer = await as('lawyer');
    const { draftId, signatureId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    // The summary only: the claims and the court are those the fee was computed on.
    const changed = { ...MODEL_CASE, summary: `${MODEL_CASE.summary} (مصحح بعد التوقيع)` };
    const { result: edit, events } = await capturingEvents(() => updateDraft(lawyer, draftId, { card: changed, attest: [...CARD_SECTIONS] }));
    expect(edit.status, describeResponse(edit)).toBe(200);
    expect(voidedOf(events)).toEqual([{ draftId, signatureId, reason: 'DRAFT_CHANGED' }]);
    expect(edit.data!.signature.status).toBe('VOID');
    expect(edit.data!.checks.filter((c) => c.level === 'BLOCKING')).toEqual([]);

    const before = await caseFiles();
    const settled = await expectRefused(() => settle(lawyer, intentId, 'SUCCEEDED'), 409, 'PAYMENT_LAPSED');
    expect(settled.map((e) => e.action)).not.toContain('payment.succeeded');
    expect(await lapsesOf(intentId)).toEqual(['UNSIGNED']);
    expect(await paymentsOf(draftId)).toBe(0);
    expect(await caseFiles()).toBe(before);
    expect(await statusOf(draftId)).toBe('DRAFT');
    // And no new payment opens before it is signed again.
    await expectRefused(() => lawyer.post(`/api/v1/filings/${draftId}/payment`, {}), 403, 'FORBIDDEN');
  });

  it('voids it on a change of the bailiff, of the application, of an exhibit, its nature or its title, an exhibit added or removed', async () => {
    const lawyer = await as('lawyer');
    const exhibitOf = async (draftId: string) =>
      (await one<{ id: string }>(`SELECT id FROM "FilingDocument" WHERE "draftId" = $1 AND kind = 'EXHIBIT' AND "removedAt" IS NULL ORDER BY position LIMIT 1`, [draftId])).id;
    const changes: readonly { readonly name: string; readonly apply: (draftId: string) => Promise<ApiResponse> }[] = [
      { name: 'another bailiff', apply: (draftId) => updateDraft(lawyer, draftId, { bailiffUserId: cast.otherBailiff.id }) },
      { name: 'no bailiff', apply: (draftId) => updateDraft(lawyer, draftId, { bailiffUserId: null }) },
      { name: 'the application pasted again', apply: (draftId) => pasteApplication(lawyer, draftId, `${MODEL_CASE_APPLICATION_TEXT}\nفقرة أضيفت بعد التوقيع.`) },
      { name: 'the nature of an exhibit', apply: async (draftId) => updateDocument(lawyer, draftId, await exhibitOf(draftId), { nature: 'PHOTOCOPY' }) },
      { name: 'the title of an exhibit', apply: async (draftId) => updateDocument(lawyer, draftId, await exhibitOf(draftId), { title: 'عنوان آخر للمستند' }) },
      { name: 'an exhibit removed', apply: async (draftId) => updateDocument(lawyer, draftId, await exhibitOf(draftId), { remove: true }) },
      {
        name: 'an exhibit added',
        apply: (draftId) => upload(lawyer, draftId, { kind: 'EXHIBIT', name: 'late.pdf', bytes: pdfBytes('exhibit added after signing'), title: 'مستند لاحق', nature: 'ORIGINAL' }),
      },
    ];
    for (const change of changes) {
      const { draftId, signatureId } = await signedDraft(lawyer);
      const { result, events } = await capturingEvents(() => change.apply(draftId));
      expect(result.status, `${change.name}: ${describeResponse(result)}`).toBe(200);
      expect(voidedOf(events), change.name).toEqual([{ draftId, signatureId, reason: 'DRAFT_CHANGED' }]);
      expect((await signaturesOf(draftId)).map((r) => r.voidReason), change.name).toEqual(['DRAFT_CHANGED']);
      expect((await getDraft(lawyer, draftId)).signature.status, change.name).toBe('VOID');
      await expectRefused(() => lawyer.post(`/api/v1/filings/${draftId}/payment`, {}), 403, 'FORBIDDEN');
    }
  });

  it('keeps it on what it is not bound to: the defendant’s locality, a saving that changes nothing', async () => {
    const lawyer = await as('lawyer');
    const { draftId } = await signedDraft(lawyer);
    for (const body of [{ defendantLocality: 'rabat' }, { attest: [...CARD_SECTIONS] }, { card: MODEL_CASE }]) {
      const { result, events } = await capturingEvents(() => updateDraft(lawyer, draftId, body));
      expect(result.status, describeResponse(result)).toBe(200);
      expect(voidedOf(events), JSON.stringify(body)).toEqual([]);
      expect(result.data!.signature.status).toBe('VALID');
    }
  });

  it('refuses at settlement a signature whose draft changed behind the platform’s back: the digest is read again (UNSIGNED)', async () => {
    const lawyer = await as('lawyer');
    for (const statement of [
      `UPDATE "FilingDraft" SET card = jsonb_set(card, '{summary}', '"ملخص غير ما وقع عليه"'::jsonb) WHERE id = $1`,
      `UPDATE "FilingDocument" SET "declaredNature" = 'PHOTOCOPY' WHERE "draftId" = $1 AND kind = 'EXHIBIT'`,
      `UPDATE "FilingDraft" SET "designatedBailiffUserId" = NULL WHERE id = $1`,
    ]) {
      const { draftId } = await signedDraft(lawyer);
      const { intentId } = await openPayment(lawyer, draftId);
      await sql(statement, [draftId]);
      expect((await getDraft(lawyer, draftId)).signature.status, statement).toBe('VOID');
      const before = await caseFiles();
      await expectRefused(() => settle(lawyer, intentId, 'SUCCEEDED'), 409, 'PAYMENT_LAPSED');
      expect(await lapsesOf(intentId), statement).toEqual(['UNSIGNED']);
      expect(await paymentsOf(draftId)).toBe(0);
      expect(await caseFiles()).toBe(before);
    }
  });

  it('lapses the payment before the gateway when registration could not follow: a bailiff no longer of the court', async () => {
    const lawyer = await as('lawyer');
    const leaving = await createUser({ roles: [{ role: 'BAILIFF', courtId: (await theCourt()).id }], label: 'leaving-bailiff' });
    const { draftId } = await signedDraft(lawyer, { bailiffUserId: leaving.id });
    const { intentId } = await openPayment(lawyer, draftId);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now() WHERE "userId" = $1`, [leaving.id]);
    const before = await caseFiles();
    const events = await expectRefused(() => settle(lawyer, intentId, 'SUCCEEDED'), 409, 'PAYMENT_LAPSED');
    expect(events.map((e) => e.action)).not.toContain('payment.succeeded');
    expect(await lapsesOf(intentId)).toEqual(['DRAFT_CHANGED']);
    expect(await paymentsOf(draftId)).toBe(0);
    expect(await caseFiles()).toBe(before);
  });
});

// ---------------------------------------------------------------------------

describe('the payment that succeeds registers the file, once (memo row 32)', () => {
  it('registers the file in the transaction that records the payment, with the circle built from the earlier signature', async () => {
    const lawyer = await as('lawyer');
    const { draftId, signatureId } = await signedDraft(lawyer);
    const [signature] = await signaturesOf(draftId);
    const { intentId } = await openPayment(lawyer, draftId);
    const { result, events } = await capturingEvents(() => settle(lawyer, intentId, 'SUCCEEDED'));
    expect(result.status, describeResponse(result)).toBe(200);
    expect(result.data!.status).toBe('SUCCEEDED');
    const registered = result.data!.registered;
    expect(registered, 'no second step: the file is registered').not.toBeNull();
    const caseFileId = registered!.caseFileId;

    const actions = events.map((e) => e.action);
    for (const action of ['payment.succeeded', 'filing.submitted', 'case.registered', 'case.referrals.reviewed', 'signature.circle.opened', 'signature.signed', 'signature.circle.completed']) {
      expect(actions, action).toContain(action);
    }
    expect(actions.indexOf('payment.succeeded')).toBeLessThan(actions.indexOf('case.registered'));
    // The registration's events keep the basis of «التوقيع والإيداع» (decision 74), and the payer as actor.
    for (const e of events.filter((x) => x.action === 'case.registered' || x.action === 'filing.submitted')) {
      expect(e.legalBasis, e.action).toEqual(basisOf('filing.draft.submit', new Date()));
      expect(e.actorUserId, e.action).toBe(cast.lawyer.id);
    }

    const draft = await one<{ status: string; caseFileId: string }>(`SELECT status::text AS status, "caseFileId" FROM "FilingDraft" WHERE id = $1`, [draftId]);
    expect(draft).toEqual({ status: 'FILED', caseFileId });
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1 AND "caseFileId" = $2`, [draftId, caseFileId])).toBe(1);
    expect(await count(`SELECT count(*) FROM "TreasuryEntry" WHERE "draftId" = $1 AND "caseFileId" = $2`, [draftId, caseFileId])).toBe(1);

    // The circle: the id the provider signed, the signer, the time of the signature, verified VALID.
    const circle = await one<{ id: string; status: string; documentId: string; documentSha256: string }>(
      `SELECT c.id, c.status::text AS status, c."documentId", c."documentSha256" FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" WHERE d."caseFileId" = $1`,
      [caseFileId],
    );
    expect(circle).toMatchObject({ id: signature!.circleId, status: 'COMPLETED', documentSha256: signature!.documentSha256 });
    const stored = await one<{ signerUserId: string; signedAt: Date }>(`SELECT "signerUserId", "signedAt" FROM "Signature" WHERE "circleId" = $1`, [circle.id]);
    expect(stored.signerUserId).toBe(cast.lawyer.id);
    expect(stored.signedAt.getTime(), 'the signature keeps the time it was made').toBe(signature!.signedAt.getTime());
    expect((await verifyDocumentSignatures(circle.documentId)).map((v) => v.status)).toEqual(['VALID']);
    const linked = await one<{ caseFileId: string | null; voidedAt: Date | null }>(`SELECT "caseFileId", "voidedAt" FROM "FilingSignature" WHERE id = $1`, [signatureId]);
    expect(linked).toEqual({ caseFileId, voidedAt: null });

    // The receipts the worker prints: «وصل الإيداع», «شهادة توقيع», and the payment's, which joins the file.
    await runJobs();
    const docTypes = (await sql<{ docType: string }>(`SELECT "docType"::text AS "docType" FROM "Document" WHERE "caseFileId" = $1`, [caseFileId])).map((d) => d.docType);
    for (const docType of ['FILING_RECEIPT', 'SIGNATURE_CERTIFICATE', 'PAYMENT_RECEIPT']) expect(docTypes, docType).toContain(docType);
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1 AND "receiptDocumentId" IS NOT NULL`, [draftId])).toBe(1);
  });

  it('gives one file and one number to two settlements at once of one payment', async () => {
    const lawyer = await as('lawyer');
    const { draftId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    const before = await caseFiles();
    const [a, b] = await Promise.all([settle(lawyer, intentId, 'SUCCEEDED'), settle(lawyer.clone(), intentId, 'SUCCEEDED')]);
    expect([a.status, b.status].filter((s) => s === 200), `${describeResponse(a)} / ${describeResponse(b)}`).toHaveLength(1);
    expect([403, 409]).toContain([a, b].find((r) => r.status !== 200)!.status);
    expect(await caseFiles()).toBe(before + 1);
    expect(await paymentsOf(draftId)).toBe(1);
    expect(await count(`SELECT count(*) FROM "SignatureCircle" c JOIN "FilingSignature" s ON s."circleId" = c.id WHERE s."draftId" = $1`, [draftId])).toBe(1);
  });

  it('gives consecutive numbers to drafts settled at once', async () => {
    const lawyer = await as('lawyer');
    const intents: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const { draftId } = await signedDraft(lawyer, { exhibits: 0 });
      intents.push((await openPayment(lawyer, draftId)).intentId);
    }
    const settled = await Promise.all(intents.map((intentId, i) => settle(i === 0 ? lawyer : lawyer.clone(), intentId, 'SUCCEEDED')));
    for (const res of settled) expect(res.status, describeResponse(res)).toBe(200);
    const numbers = settled.map((res) => res.data!.registered!.number).sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(5);
    expect(numbers[4]! - numbers[0]!).toBe(4);
  });
});

// ---------------------------------------------------------------------------

describe('a stored signature is checked before it registers anything (memo row 33)', () => {
  it('lapses the payment of a draft whose stored signature was altered in the database, and records no payment', async () => {
    const lawyer = await as('lawyer');
    const tampering = [
      `UPDATE "FilingSignature" SET "signedAt" = "signedAt" + interval '1 second' WHERE "draftId" = $1`,
      `UPDATE "FilingSignature" SET "providerRef" = 'sim-v2:' || repeat('0', 64) WHERE "draftId" = $1`,
      `UPDATE "FilingSignature" SET "signerUserId" = (SELECT id FROM "User" WHERE id <> "FilingSignature"."signerUserId" LIMIT 1) WHERE "draftId" = $1`,
    ];
    for (const statement of tampering) {
      const { draftId } = await signedDraft(lawyer);
      const { intentId } = await openPayment(lawyer, draftId);
      // The guard keeps the row as signed: it is set aside for this arrangement only.
      await sql(`ALTER TABLE "FilingSignature" DISABLE TRIGGER filing_signature_guard`);
      try {
        await sql(statement, [draftId]);
      } finally {
        await sql(`ALTER TABLE "FilingSignature" ENABLE TRIGGER filing_signature_guard`);
      }
      const before = await caseFiles();
      await expectRefused(() => settle(lawyer, intentId, 'SUCCEEDED'), 409, 'PAYMENT_LAPSED');
      expect(await lapsesOf(intentId), statement).toEqual(['UNSIGNED']);
      expect(await paymentsOf(draftId)).toBe(0);
      expect(await caseFiles()).toBe(before);
      expect(await count('SELECT count(*) FROM "SignatureCircle" c JOIN "FilingSignature" s ON s."circleId" = c.id WHERE s."draftId" = $1', [draftId])).toBe(0);
    }
  });

  it('keeps every signature row: never deleted, changed only by its voiding or its link to the file, each once', async () => {
    const lawyer = await as('lawyer');
    const { signatureId } = await signedDraft(lawyer);
    for (const statement of [
      'DELETE FROM "FilingSignature" WHERE id = $1',
      `UPDATE "FilingSignature" SET "providerRef" = 'sim-v2:forged' WHERE id = $1`,
      `UPDATE "FilingSignature" SET "documentSha256" = repeat('0', 64) WHERE id = $1`,
      `UPDATE "FilingSignature" SET "bindingDigest" = repeat('0', 64) WHERE id = $1`,
      `UPDATE "FilingSignature" SET "signedAt" = "signedAt" - interval '1 day' WHERE id = $1`,
      `UPDATE "FilingSignature" SET "voidReason" = 'DRAFT_CHANGED' WHERE id = $1`,
      `UPDATE "FilingSignature" SET "voidedAt" = now() WHERE id = $1`,
    ]) {
      await expect(sql(statement, [signatureId]), statement).rejects.toThrow();
    }
    await expect(sql('TRUNCATE "FilingSignature"')).rejects.toThrow();
    // The runtime role may not even try to delete one.
    await expect(runtime().query('DELETE FROM "FilingSignature" WHERE id = $1', [signatureId])).rejects.toThrow(/permission denied/);
    // Voided once: never again, never brought back.
    await sql(`UPDATE "FilingSignature" SET "voidedAt" = now(), "voidReason" = 'DRAFT_CHANGED' WHERE id = $1`, [signatureId]);
    for (const statement of [
      `UPDATE "FilingSignature" SET "voidedAt" = NULL, "voidReason" = NULL WHERE id = $1`,
      `UPDATE "FilingSignature" SET "voidedAt" = now() + interval '1 minute' WHERE id = $1`,
      `UPDATE "FilingSignature" SET "voidReason" = 'SUPERSEDED' WHERE id = $1`,
      // a voided signature registers nothing
      `UPDATE "FilingSignature" SET "caseFileId" = (SELECT id FROM "CaseFile" LIMIT 1) WHERE id = $1`,
    ]) {
      await expect(sql(statement, [signatureId]), statement).rejects.toThrow();
    }
  });

  it('links the signature to its file once', async () => {
    const lawyer = await as('lawyer');
    const { draftId, signatureId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    expect((await settle(lawyer, intentId, 'SUCCEEDED')).status).toBe(200);
    const other = await one<{ id: string }>(`SELECT id FROM "CaseFile" WHERE id <> (SELECT "caseFileId" FROM "FilingDraft" WHERE id = $1) LIMIT 1`, [draftId]);
    for (const statement of [
      `UPDATE "FilingSignature" SET "caseFileId" = '${other.id}' WHERE id = $1`,
      `UPDATE "FilingSignature" SET "caseFileId" = NULL WHERE id = $1`,
      `UPDATE "FilingSignature" SET "voidedAt" = now(), "voidReason" = 'DRAFT_CHANGED' WHERE id = $1`,
    ]) {
      await expect(sql(statement, [signatureId]), statement).rejects.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------

describe('the signing secret is guessed at signing (memo row 34)', () => {
  it('refuses a wrong secret, locks after the third, records no signature and opens no payment', async () => {
    const guessing = await createUser({ roles: ['LAWYER'], label: 'guessing-lawyer' });
    const own = await giveSigningSecret(guessing.id, 'Right-secret-2026');
    const client = await login(guessing);
    const draftId = await prepareDraft(client, { exhibits: 1 });
    for (let i = 0; i < 3; i += 1) {
      await expectRefused(() => sign(client, draftId, `Wrong-secret-${String(i)}`), 422, 'SIGNING_SECRET_INVALID');
    }
    await expectRefused(() => sign(client, draftId, own), 423, 'SIGNING_LOCKED');
    expect(await signaturesOf(draftId)).toEqual([]);
    expect((await getDraft(client, draftId)).signature.status).toBe('NONE');
    await expectRefused(() => client.post(`/api/v1/filings/${draftId}/payment`, {}), 403, 'FORBIDDEN');
  });

  it('refuses to sign without a secret, or a draft whose copy changed in the store, and records nothing', async () => {
    const lawyer = await as('lawyer');
    const draftId = await prepareDraft(lawyer, { exhibits: 1 });
    await expectRefused(() => lawyer.post(`/api/v1/filings/${draftId}/submit`, {}), 422, 'SIGNING_SECRET_INVALID');
    const copy = await one<{ storageKey: string }>(`SELECT "storageKey" FROM "FilingDocument" WHERE "draftId" = $1 AND kind = 'APPLICATION_COPY' AND "removedAt" IS NULL`, [draftId]);
    const { documentStore } = await import('@/server/documents/store');
    const stored = await documentStore().get(copy.storageKey);
    const tampered = new Uint8Array(stored!);
    tampered[tampered.length - 2] = (tampered[tampered.length - 2]! + 1) % 256;
    await documentStore().put(copy.storageKey, tampered, 'application/pdf');
    await expectRefused(() => sign(lawyer, draftId, secret), 409, 'DOCUMENT_CHANGED');
    expect(await signaturesOf(draftId)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe('what is paid and signed is registered, by the sweep or by the signature (memo row 42)', () => {
  it('registers once, by the worker’s sweep, a draft paid and signed that the previous version did not register', async () => {
    const lawyer = await as('lawyer');
    const { draftId, signatureId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);
    expect(await statusOf(draftId)).toBe('DRAFT');

    const { events } = await capturingEvents(() => Promise.all([registerPaidSignedDrafts(), registerPaidSignedDrafts()]));
    expect(await statusOf(draftId)).toBe('FILED');
    expect(await filesOf(draftId)).toBe(1);
    const registered = events.filter((e) => e.action === 'case.registered' && e.details.draftId === draftId);
    expect(registered).toHaveLength(1);
    // A script of the platform registers it: no person acts, the basis is still that of the filing.
    expect(registered[0]!.actorUserId).toBeNull();
    expect(registered[0]!.legalBasis).toEqual(basisOf('filing.draft.submit', new Date()));
    const caseFileId = registered[0]!.caseFileId!;
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1 AND "caseFileId" = $2`, [draftId, caseFileId])).toBe(1);
    expect((await one<{ caseFileId: string | null }>(`SELECT "caseFileId" FROM "FilingSignature" WHERE id = $1`, [signatureId])).caseFileId).toBe(caseFileId);

    // A later sweep finds nothing more to do for it.
    const { events: later } = await capturingEvents(() => registerPaidSignedDrafts());
    expect(later.filter((e) => e.details.draftId === draftId)).toEqual([]);
    expect(await filesOf(draftId)).toBe(1);
  });

  it('records once, with a notification to the lawyer, a registration the sweep cannot make', async () => {
    const lawyer = await as('lawyer');
    const leaving = await createUser({ roles: [{ role: 'BAILIFF', courtId: (await theCourt()).id }], label: 'leaving-bailiff-2' });
    const { draftId, signatureId } = await signedDraft(lawyer, { bailiffUserId: leaving.id });
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now() WHERE "userId" = $1`, [leaving.id]);

    const failures = async () =>
      (await sql<{ details: Record<string, unknown>; outcome: string }>(`SELECT details, outcome FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'draftId' = $1`, [draftId]));
    await registerPaidSignedDrafts();
    await registerPaidSignedDrafts();
    expect(await failures()).toEqual([{ details: { draftId, signatureId, reason: 'DRAFT_CHANGED' }, outcome: 'FAILED' }]);
    expect(await statusOf(draftId)).toBe('DRAFT');
    expect(await filesOf(draftId)).toBe(0);
    const notes = await sql<{ templateKey: string; targetPath: string | null }>(
      `SELECT "templateKey", "targetPath" FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.filing.registrationFailed'`,
      [cast.lawyer.id],
    );
    expect(notes).toEqual([{ templateKey: 'notifications.filing.registrationFailed', targetPath: `/filings/${draftId}` }]);

    // Another bailiff designated (the signature voided with it) and the draft signed again: registered at once.
    expect((await updateDraft(lawyer, draftId, { bailiffUserId: cast.bailiff.id })).status).toBe(200);
    const again = await sign(lawyer, draftId, secret);
    expect(again.status, describeResponse(again)).toBe(200);
    expect(again.data!.registered).not.toBeNull();
    expect(await statusOf(draftId)).toBe('FILED');
  });

  it('registers at once a draft already paid when it is signed (a draft paid before the deployment)', async () => {
    const lawyer = await as('lawyer');
    const { draftId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);
    // Paid, then its signature voided by a change the payment allows (the summary).
    const changed = await updateDraft(lawyer, draftId, { card: { ...MODEL_CASE, summary: `${MODEL_CASE.summary} (مصحح)` }, attest: [...CARD_SECTIONS] });
    expect(changed.status, describeResponse(changed)).toBe(200);
    expect(changed.data!.signature.status).toBe('VOID');
    expect(changed.data!.payment.status).toBe('SUCCEEDED');
    // The sweep leaves an unsigned draft alone.
    await registerPaidSignedDrafts();
    expect(await statusOf(draftId)).toBe('DRAFT');

    const { result, events } = await capturingEvents(() => sign(lawyer, draftId, secret));
    expect(result.status, describeResponse(result)).toBe(200);
    const registered = result.data!.registered;
    expect(registered).not.toBeNull();
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(['filing.signed', 'filing.submitted', 'case.registered', 'signature.circle.completed']));
    expect(await statusOf(draftId)).toBe('FILED');
    expect(await count(`SELECT count(*) FROM "Payment" WHERE "draftId" = $1 AND "caseFileId" = $2`, [draftId, registered!.caseFileId])).toBe(1);
    // And a filed draft is signed no more.
    await expectRefused(() => sign(lawyer, draftId, secret), 403, 'FORBIDDEN');
  });
});

// The review of decision 120 (docs/security/phase-2-rebaseline-review.md), written before the fixes.
describe('the review of decision 120: the sweep is not held back by the drafts it cannot register', () => {
  /** A paid and signed draft whose registration stays blocked: its bailiff has left the court. */
  async function stuckDraft(label: string): Promise<{ draftId: string; signatureId: string }> {
    const lawyer = await as('lawyer');
    const leaving = await createUser({ roles: [{ role: 'BAILIFF', courtId: (await theCourt()).id }], label });
    const signed = await signedDraft(lawyer, { bailiffUserId: leaving.id });
    const { intentId } = await openPayment(lawyer, signed.draftId);
    await settledByThePreviousVersion(intentId);
    await sql(`UPDATE "RoleAssignment" SET "revokedAt" = now() WHERE "userId" = $1`, [leaving.id]);
    return signed;
  }

  it('F1: a newer paid and signed draft is registered although older ones keep failing, and each failure is recorded once', async () => {
    // Whatever earlier tests left paid and signed is swept first.
    await registerPaidSignedDrafts();
    const stuck = [await stuckDraft('stuck-bailiff-1'), await stuckDraft('stuck-bailiff-2')];
    // The first runs meet the stuck drafts (the oldest first) and record their failure.
    await registerPaidSignedDrafts(2);
    await registerPaidSignedDrafts(2);
    const lawyer = await as('lawyer');
    const { draftId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);

    // Room for two drafts per run: the newer one is not starved by those already known to fail.
    await registerPaidSignedDrafts(2);
    expect(await statusOf(draftId)).toBe('FILED');
    for (const { draftId: id, signatureId } of stuck) {
      expect(await statusOf(id)).toBe('DRAFT');
      expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'signatureId' = $1`, [signatureId])).toBe(1);
    }
  });

  it('F1: the sweep stops between drafts once the worker is stopping', async () => {
    const lawyer = await as('lawyer');
    const { draftId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);
    expect(await registerPaidSignedDrafts(25, () => true)).toBe(0);
    expect(await statusOf(draftId)).toBe('DRAFT');
    await registerPaidSignedDrafts();
    expect(await statusOf(draftId)).toBe('FILED');
  });

  it('F3: a copy the store does not return for a moment is no failure: nothing is recorded, nobody is told, and the next run registers the file', async () => {
    const lawyer = await as('lawyer');
    const { draftId, signatureId } = await signedDraft(lawyer);
    const { intentId } = await openPayment(lawyer, draftId);
    await settledByThePreviousVersion(intentId);
    const store = documentStore();
    const get = store.get.bind(store);
    let missed = false;
    const spy = vi.spyOn(store, 'get').mockImplementation(async (key: string) => {
      if (!missed) {
        missed = true;
        return null;
      }
      return get(key);
    });
    try {
      await registerPaidSignedDrafts();
    } finally {
      spy.mockRestore();
    }
    expect(missed).toBe(true);
    expect(await statusOf(draftId)).toBe('DRAFT');
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'signatureId' = $1`, [signatureId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.filing.registrationFailed' AND "targetPath" = $2`, [cast.lawyer.id, `/filings/${draftId}`])).toBe(0);
    await registerPaidSignedDrafts();
    expect(await statusOf(draftId)).toBe('FILED');
  });

  it('F3: a lasting blocker that appears after an earlier one on the same signature is recorded too', async () => {
    const { draftId, signatureId } = await stuckDraft('stuck-bailiff-3');
    await registerPaidSignedDrafts();
    // A second blocker, of another kind, on the same signature: the copy's bytes in the store no longer match.
    const spy = vi.spyOn(documentStore(), 'get').mockResolvedValue(Buffer.from('altered bytes'));
    try {
      await registerPaidSignedDrafts();
    } finally {
      spy.mockRestore();
    }
    const reasons = await sql<{ reason: string }>(`SELECT details->>'reason' AS reason FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'signatureId' = $1 ORDER BY seq`, [signatureId]);
    expect(reasons.map((r) => r.reason)).toEqual(['DRAFT_CHANGED', 'DOCUMENT_CHANGED']);
    expect(await statusOf(draftId)).toBe('DRAFT');
  });

  // The check after the fixes (NEW-1): a copy lost for good is retried silently for a bounded time only
  // (one hour of platform time since the later of the settlement and the signature), then recorded
  // once with a notification, and the draft no longer holds back the newer ones.
  it('NEW-1: a copy the store never returns is recorded once, with one notification, past the bound, and no longer starves a newer draft', async () => {
    await registerPaidSignedDrafts();
    const lawyer = await as('lawyer');
    const lost: { draftId: string; signatureId: string }[] = [];
    for (let i = 0; i < 2; i += 1) {
      const signed = await signedDraft(lawyer);
      const { intentId } = await openPayment(lawyer, signed.draftId);
      await settledByThePreviousVersion(intentId);
      lost.push(signed);
    }
    const keys = new Set(
      (await sql<{ storageKey: string }>(`SELECT "storageKey" FROM "FilingDocument" WHERE "draftId" = ANY($1::uuid[]) AND kind = 'APPLICATION_COPY' AND "removedAt" IS NULL`, [lost.map((d) => d.draftId)])).map(
        (r) => r.storageKey,
      ),
    );
    expect(keys.size).toBe(2);
    const store = documentStore();
    const get = store.get.bind(store);
    const spy = vi.spyOn(store, 'get').mockImplementation(async (key: string) => (keys.has(key) ? null : get(key)));
    const failures = (signatureId: string) =>
      sql<{ reason: string }>(`SELECT details->>'reason' AS reason FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'signatureId' = $1`, [signatureId]);
    const notices = (draftId: string) =>
      count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.filing.registrationFailed' AND "targetPath" = $2`, [cast.lawyer.id, `/filings/${draftId}`]);
    try {
      // Within the bound: retried silently, nothing recorded, nobody told.
      await registerPaidSignedDrafts(2);
      await registerPaidSignedDrafts(2);
      for (const { draftId, signatureId } of lost) {
        expect(await failures(signatureId)).toEqual([]);
        expect(await notices(draftId)).toBe(0);
      }
      // Past the bound: each is recorded once, told once, however many runs meet it.
      await advance(2 * HOUR);
      await registerPaidSignedDrafts(2);
      await registerPaidSignedDrafts(2);
      const { draftId } = await signedDraft(lawyer);
      const { intentId } = await openPayment(lawyer, draftId);
      await settledByThePreviousVersion(intentId);
      await registerPaidSignedDrafts(2);
      expect(await statusOf(draftId)).toBe('FILED');
    } finally {
      spy.mockRestore();
    }
    for (const { draftId, signatureId } of lost) {
      expect(await statusOf(draftId)).toBe('DRAFT');
      expect(await failures(signatureId)).toEqual([{ reason: 'DOCUMENT_MISSING' }]);
      expect(await notices(draftId)).toBe(1);
    }
  });
});
