// Audit G098 (P2-C-06): a payment opened on «أداء (محاكاة)» lapses thirty
// minutes of platform time after it was opened (SECURITY_POLICY.paymentIntent),
// as the demo clock advances, not only when its expiry is written by hand.
// Before its time it is recorded; past it the outcome is refused (409
// PAYMENT_LAPSED) at the condition step, with the refusal recorded, nothing is
// paid or recorded in the treasury, and the draft cannot be filed. (The row keeps
// PENDING and no payment.expired is written for a lapse by time: noted with
// IR-29 in docs/security/findings.md.) The platform clock never moves
// back: this file advances it, and the next file recreates the schema.
import { beforeAll, describe, expect, it } from 'vitest';
import { SECURITY_POLICY } from '@mahkama/core';
import { clock } from '@/server/clock';
import { login } from '../helpers/auth';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createUser, theCourt } from '../helpers/factories';
import { giveSigningSecret, openPayment, prepareDraft, settle, sign } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

let lawyer: Client;
let secret: string;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  const user = await createUser({ roles: ['LAWYER'], label: 'lawyer' });
  secret = await giveSigningSecret(user.id, 'Signing-expiry-clock-2026');
  lawyer = await login(user);
}, 120_000);

/** Advances the platform clock by `ms` (the demo clock; it never moves back). */
async function advance(ms: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [Math.round(ms / 1000)]);
  await forgetAppClockCache();
  await clock.refresh();
}

const intentStatus = async (intentId: string) => (await one<{ status: string }>('SELECT status::text AS status FROM "PaymentIntent" WHERE id = $1', [intentId])).status;
const TTL = SECURITY_POLICY.paymentIntent.ttlMs;
const MINUTE = 60_000;

describe('a payment lapses when the platform clock passes its time (audit G098)', () => {
  it('is recorded a minute before its time', async () => {
    const draftId = await prepareDraft(lawyer, { exhibits: 1 });
    expect((await sign(lawyer, draftId, secret)).status).toBe(200);
    const { intentId } = await openPayment(lawyer, draftId);
    await advance(TTL - MINUTE);
    const res = await settle(lawyer, intentId, 'SUCCEEDED');
    expect(res.status, describeResponse(res)).toBe(200);
    expect(await intentStatus(intentId)).toBe('SUCCEEDED');
    expect(await count('SELECT count(*) FROM "TreasuryEntry" WHERE "draftId" = $1', [draftId])).toBe(1);
  });

  it('is refused a minute past its time, with the refusal recorded; pays nothing, and the draft is not filed', async () => {
    const draftId = await prepareDraft(lawyer, { exhibits: 1 });
    expect((await sign(lawyer, draftId, secret)).status).toBe(200);
    const { intentId } = await openPayment(lawyer, draftId);
    await advance(TTL + MINUTE);
    const { result, events } = await capturingEvents(() => settle(lawyer, intentId, 'SUCCEEDED'));
    expect({ status: result.status, code: result.code }, describeResponse(result)).toEqual({ status: 409, code: 'PAYMENT_LAPSED' });
    expect(events.map((e) => e.action)).toEqual(['access.denied']);
    expect(await count('SELECT count(*) FROM "Payment" WHERE "draftId" = $1', [draftId])).toBe(0);
    expect(await count('SELECT count(*) FROM "TreasuryEntry" WHERE "draftId" = $1', [draftId])).toBe(0);
    // The draft is not filed (decision 120: only the payment that succeeds registers it).
    expect(await count('SELECT count(*) FROM "CaseFile" f JOIN "FilingDraft" d ON d."caseFileId" = f.id WHERE d.id = $1', [draftId])).toBe(0);
    // A new payment, opened at the new platform time, is recorded, and registers the signed draft.
    const again = await openPayment(lawyer, draftId);
    const paid = await settle(lawyer, again.intentId, 'SUCCEEDED');
    expect(paid.status, describeResponse(paid)).toBe(200);
    expect(paid.data!.registered).not.toBeNull();
  });
});
