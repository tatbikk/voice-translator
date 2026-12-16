// Phase 3, lot 8: «سجل الوصولات» (conception, line 191; arts. 628 and 629). The receipts of deposit and of payment and
// the receipt notices of the files the user may open, in one place, by file then by date:
//   - the plaintiff's lawyer sees the receipts of his file, among them the receipt notice addressed to his party;
//   - the defendant's lawyer sees the file's receipts open to the whole file, never a receipt notice addressed to the
//     other party (the core's read of the document decides it, as on the file's page);
//   - a lawyer who acts in no party of the file sees none of them; no other document is ever listed;
//   - whoever does not hold the register (a judge, a clerk) is given an empty page (the page itself asks the same rule).
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { clock } from '@/server/clock';
import { storeDocument } from '@/server/documents/service';
import { receiptsOf } from '@/server/filings/receipts';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { sql } from '../helpers/db';
import { createUser, type TestUser } from '../helpers/factories';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

let scenario: CaseScenario;
let filingReceipt: string;
let paymentReceipt: string;
let noticeToPlaintiff: string;
let noticeToDefendant: string;

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const [row] = await sql<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  if (!row) throw new Error('no role assignment');
  return { kind: 'user', userId: user.id, role: row.role, roleAssignmentId: user.roleAssignmentId, courtId: row.courtId, panelId: row.panelId, organizationId: row.organizationId, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
}

const context = () => ({ mode: 'demo' as const, demoToolsEnabled: false, now: clock.now() });
const listed = async (user: TestUser) => (await receiptsOf(await subjectOf(user), context())).rows.map((r) => r.documentId).sort();

async function receipt(docType: string, visibility: 'CASE' | 'ADDRESSEE', addresseePartyId: string | null = null): Promise<string> {
  const doc = await storeDocument({
    caseFileId: scenario.caseFileId,
    bytes: new TextEncoder().encode(`%PDF-1.7\n% ${docType} ${String(Math.random())}\n`),
    mediaType: 'application/pdf',
    docType,
    visibility,
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    depositedByUserId: null,
    depositedByPartyId: null,
    ...(addresseePartyId ? { addresseePartyId } : {}),
  });
  return doc.id;
}

beforeAll(async () => {
  scenario = await caseScenario({ status: 'IN_NOTIFICATION' });
  filingReceipt = await receipt('FILING_RECEIPT', 'CASE');
  paymentReceipt = await receipt('PAYMENT_RECEIPT', 'CASE');
  noticeToPlaintiff = await receipt('RECEIPT_NOTICE', 'ADDRESSEE', scenario.plaintiffPartyId);
  noticeToDefendant = await receipt('RECEIPT_NOTICE', 'ADDRESSEE', scenario.defendantPartyId);
}, 120_000);

describe('«سجل الوصولات» (lot 8)', () => {
  it('the plaintiff’s lawyer sees the file’s receipts and the receipt notice addressed to his party, nothing else', async () => {
    expect(await listed(scenario.users.plaintiffLawyer)).toEqual([filingReceipt, paymentReceipt, noticeToPlaintiff].sort());
  });

  it('the defendant’s lawyer never sees the receipt notice addressed to the other party', async () => {
    expect(await listed(scenario.users.defenseLawyer)).toEqual([filingReceipt, paymentReceipt, noticeToDefendant].sort());
  });

  it('a lawyer of no party of the file sees none; the application is never a receipt', async () => {
    expect(await listed(scenario.users.otherLawyer)).toEqual([]);
    expect(await listed(scenario.users.plaintiffLawyer)).not.toContain(scenario.applicationDocumentId);
  });

  it('a judge or a clerk does not hold the register: an empty list', async () => {
    expect(await listed(scenario.users.rapporteur)).toEqual([]);
    expect(await listed(scenario.users.registrationClerk)).toEqual([]);
  });
});

// F3-50 (consolidated review, PH3-R-4), written before the code:
//   - the total and the pages count what is shown, after the core's read of each receipt;
//   - the receipt notice is joined to the file as the platform prints it (deposit.ts: visibility CASE), so that the
//     register is tried on the receipts the platform makes;
//   - a litigant not a party of the file sees none; a litigant party sees none before he accepted electronic service
//     (his account does not open the file: scope.ts, LITIGANT), and his file's receipts after, as its page shows them.
describe('«سجل الوصولات»: what it counts and whom it shows (F3-50)', () => {
  it('the total counts the receipts shown, never one the core hides', async () => {
    for (const user of [scenario.users.plaintiffLawyer, scenario.users.defenseLawyer]) {
      const page = await receiptsOf(await subjectOf(user), context());
      expect(page.total).toBe(page.rows.length);
    }
  });

  it('a receipt notice as the platform prints it (visibility CASE) is in the register of both lawyers', async () => {
    const printed = await receipt('RECEIPT_NOTICE', 'CASE');
    expect(await listed(scenario.users.plaintiffLawyer)).toContain(printed);
    expect(await listed(scenario.users.defenseLawyer)).toContain(printed);
  });

  it('a litigant: none when not a party, none before he accepted electronic service, his file’s receipts after', async () => {
    const stranger = await createUser({ roles: ['LITIGANT'], label: 'receipts-stranger' });
    expect(await listed(stranger)).toEqual([]);
    const party = await createUser({ roles: ['LITIGANT'], label: 'receipts-party' });
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2 WHERE id = $1`, [scenario.plaintiffPartyId, party.id]);
    expect(await listed(party)).toEqual([]);
    await sql(`UPDATE "CaseParty" SET "eServiceAcceptedAt" = now() WHERE id = $1`, [scenario.plaintiffPartyId]);
    const accepted = await listed(party);
    expect(accepted).toContain(filingReceipt);
    expect(accepted).not.toContain(noticeToDefendant);
    const page = await receiptsOf(await subjectOf(party), context());
    expect(page.total).toBe(page.rows.length);
  });
});
