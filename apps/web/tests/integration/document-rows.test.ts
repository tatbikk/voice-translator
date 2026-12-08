// Review P2-A-11 (and the receipt of IR-29), written before the code: a document
// joins a file in one place, which writes its row and its document.stored event
// in the same transaction. Before Phase 3 prints its summonses and certificates,
// every document of a file, whatever wrote it (the registration, an act of the
// file, the worker that prints the receipts and the certificate), has one
// document.stored event naming it, with its hash and its type. The payment receipt
// printed after the draft was filed joins the file with its event, and its own
// event names the document of the file, not only the draft's.
import { beforeAll, describe, expect, it } from 'vitest';
import { login } from '../helpers/auth';
import { events, sql } from '../helpers/db';
import { createUser, theCourt, type TestUser } from '../helpers/factories';
import { createPaperDraft, fileCase, giveSigningSecret, openPayment, payDraft, prepareDraft, runJobs, settle, sign, submit, updateDraft, upload } from '../helpers/filings';
import { describeResponse } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import { CARD_SECTIONS, COMMERCIAL_PAYMENT, MODEL_CASE, PUBLIC_DEFENDANT_CASE, PUBLIC_ESTABLISHMENT, withParties } from '../acceptance/model-case-filing.fixture';

useFreshDatabase();

let prosecutor: TestUser;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  prosecutor = await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor' });
}, 120_000);

async function filingLawyer() {
  const user = await createUser({ roles: ['LAWYER'], label: 'lawyer' });
  const secret = await giveSigningSecret(user.id, 'Signing-document-rows-2026');
  return { client: await login(user), secret };
}

interface DocRow {
  readonly id: string;
  readonly docType: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly generated: boolean;
}

/** Each document of the file with the document.stored events that name it. */
async function storedEventsOf(caseFileId: string) {
  const docs = await sql<DocRow>(`SELECT id, "docType", sha256, "byteSize", generated FROM "Document" WHERE "caseFileId" = $1 ORDER BY "depositedAt", id`, [caseFileId]);
  const stored = (await events('document.stored')).filter((e) => e.caseFileId === caseFileId);
  return docs.map((d) => ({ doc: d, events: stored.filter((e) => e.details.documentId === d.id) }));
}

function expectOneEventEach(rows: Awaited<ReturnType<typeof storedEventsOf>>): void {
  expect(rows.length).toBeGreaterThan(0);
  for (const { doc, events: named } of rows) {
    expect(named.map((e) => e.details), `${doc.docType} ${doc.id}`).toEqual([
      { documentId: doc.id, sha256: doc.sha256, byteSize: doc.byteSize, generated: doc.generated, docType: doc.docType },
    ]);
  }
  // And no document.stored event names a document the file does not hold.
}

describe('one document.stored event for every document of a file (review P2-A-11)', () => {
  it('for a file whose payment receipt is printed after it was filed: the receipt joins the file with its event', async () => {
    const { client, secret } = await filingLawyer();
    // The payment that succeeds registers the signed draft (decision 120): the receipt is printed once the draft is a file.
    const draftId = await prepareDraft(client, { exhibits: 2 });
    expect((await sign(client, draftId, secret)).status).toBe(200);
    const { intentId } = await openPayment(client, draftId);
    const res = await settle(client, intentId, 'SUCCEEDED');
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await sql(`SELECT id FROM "FilingDocument" WHERE "draftId" = $1 AND kind = 'PAYMENT_RECEIPT'`, [draftId])).toEqual([]);
    await runJobs();
    const filed = { caseFileId: res.data!.registered!.caseFileId, draftId };
    const rows = await storedEventsOf(filed.caseFileId);
    expect(rows.map((r) => r.doc.docType)).toEqual(expect.arrayContaining(['APPLICATION', 'EXHIBIT', 'PAYMENT_RECEIPT', 'FILING_RECEIPT', 'SIGNATURE_CERTIFICATE']));
    expectOneEventEach(rows);
    const stored = (await events('document.stored')).filter((e) => e.caseFileId === filed.caseFileId);
    expect(stored).toHaveLength(rows.length);

    // The receipt's own event names the document of the file as well as the draft's (IR-29).
    const receipt = rows.find((r) => r.doc.docType === 'PAYMENT_RECEIPT')!.doc;
    const issued = (await events('payment.receipt.issued')).filter((e) => e.details.draftId === filed.draftId);
    expect(issued).toHaveLength(1);
    const draftDocument = await sql<{ id: string; documentId: string | null }>(`SELECT id, "documentId" FROM "FilingDocument" WHERE "draftId" = $1 AND kind = 'PAYMENT_RECEIPT'`, [filed.draftId]);
    expect(draftDocument).toEqual([{ id: issued[0]!.details.documentId, documentId: receipt.id }]);
    expect(issued[0]!.details.caseDocumentId).toBe(receipt.id);
    expect(issued[0]!.caseFileId).toBe(filed.caseFileId);
  });

  // Since decision 120 a receipt printed before the filing is a counter payment's, before the clerk's authentication.
  it('for a file whose payment receipt was printed before it was filed: the registration brings it with its event', async () => {
    const clerkUser = await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registration-clerk' });
    const client = await login(clerkUser);
    const draftId = await createPaperDraft(client);
    const saved = await updateDraft(client, draftId, {
      caseType: COMMERCIAL_PAYMENT,
      card: MODEL_CASE,
      paperDepositor: { name: 'السيد نون', idNumber: 'DEMO-CIN-0004', quality: 'ممثل الشركة المدعية' },
      attest: [...CARD_SECTIONS],
    });
    expect(saved.status, describeResponse(saved)).toBe(200);
    expect((await upload(client, draftId, { kind: 'APPLICATION', name: 'scan.pdf', bytes: pdfBytes('scan-receipt-first'), pages: 2, location: 'خزانة التقييد' })).status).toBe(200);
    await payDraft(client, draftId);
    await runJobs();
    const res = await submit(client, draftId, {});
    expect(res.status, describeResponse(res)).toBe(200);
    await runJobs();
    const caseFileId = res.data!.caseFileId;
    const rows = await storedEventsOf(caseFileId);
    expect(rows.map((r) => r.doc.docType)).toContain('PAYMENT_RECEIPT');
    expectOneEventEach(rows);
    const issued = (await events('payment.receipt.issued')).filter((e) => e.details.draftId === draftId);
    // Printed while the draft was a draft: no document of the file yet.
    expect(issued.map((e) => e.details.caseDocumentId ?? null)).toEqual([null]);
  });

  it('for a document an act of the file files: the conclusions of the prosecution', async () => {
    const { client, secret } = await filingLawyer();
    const filed = await fileCase(client, secret, { exhibits: 1, card: withParties(PUBLIC_DEFENDANT_CASE, [PUBLIC_ESTABLISHMENT]) });
    const c = await login(prosecutor);
    const res = await c.post(`/api/v1/cases/${filed.caseFileId}/uploads/case.prosecution.conclusions`, undefined, {
      rawBody: Buffer.from(pdfBytes('conclusions')),
      headers: { 'content-type': 'application/octet-stream' },
      query: { name: 'conclusions.pdf' },
    });
    expect(res.status, describeResponse(res)).toBe(200);
    const rows = await storedEventsOf(filed.caseFileId);
    expect(rows.map((r) => r.doc.docType)).toContain('PROSECUTION_CONCLUSIONS');
    expectOneEventEach(rows);
  });
});
