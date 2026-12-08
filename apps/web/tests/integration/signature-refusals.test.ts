// Audit G050 (P2-C-06), before Phase 3 signs summonses and certificates: the
// refusal branches of the signature service that no test reached.
//   - a circle that is completed, voided or unknown refuses a signature
//     (CIRCLE_CLOSED), and the refusal of a known circle is recorded;
//   - the signer's turn is the user under the role assignment named in the
//     circle: the same user under another assignment, or another user under it,
//     is refused (NOT_YOUR_TURN);
//   - a signer who has no signing secret is refused (NO_SECRET), at a circle and
//     at the filing (409 NO_SIGNING_SECRET), and an empty secret at the filing
//     (422), and nothing is filed;
//   - signatures of one signer sent at once record one signature;
//   - the lock of the signing secret runs on real time: advancing the platform
//     clock does not lift it; once its delay has elapsed the right secret signs.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { clock } from '@/server/clock';
import { openSignatureCircle, setSigningSecret, signDocument } from '@/server/signature/service';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { activeLockouts, count, events, expireLockouts, one, sql } from '../helpers/db';
import { createUser, theCourt } from '../helpers/factories';
import { prepareDraft, submit } from '../helpers/filings';
import { describeResponse } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

let scenario: CaseScenario;
const SECRET = 'signing-secret-for-refusals-1';

beforeAll(async () => {
  scenario = await caseScenario({ status: 'IN_DELIBERATION' });
  for (const user of [scenario.users.panelPresident, scenario.users.rapporteur]) await setSigningSecret(user.id, SECRET);
  // The hearing clerk is left without a signing secret.
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
}, 120_000);

type ScenarioUser = CaseScenario['users'][keyof CaseScenario['users']];
const signer = (user: ScenarioUser) => ({ userId: user.id, roleAssignmentId: user.roleAssignmentId });

function newCircle() {
  const { users } = scenario;
  return openSignatureCircle({
    documentId: scenario.draftDocumentId,
    purpose: 'JUDGMENT',
    signers: [signer(users.panelPresident), signer(users.rapporteur), signer(users.hearingClerk)],
  });
}

const refusalsOf = async (circleId: string) => (await events('signature.refused')).filter((e) => e.details.circleId === circleId).map((e) => e.details.reason);
const signaturesOf = (circleId: string) => count('SELECT count(*) FROM "Signature" WHERE "circleId" = $1', [circleId]);

describe('the refusal branches of the signature service (audit G050)', () => {
  it('refuses a signature on a completed circle, on a voided one, and on an unknown one', async () => {
    const { users } = scenario;
    const completed = await openSignatureCircle({ documentId: scenario.draftDocumentId, purpose: 'JUDGMENT', signers: [signer(users.panelPresident)] });
    expect((await signDocument({ circleId: completed.id, ...signer(users.panelPresident), secret: SECRET })).ok).toBe(true);
    expect(await signDocument({ circleId: completed.id, ...signer(users.panelPresident), secret: SECRET })).toEqual({ ok: false, reason: 'CIRCLE_CLOSED' });
    expect(await refusalsOf(completed.id)).toEqual(['CIRCLE_CLOSED']);
    expect(await signaturesOf(completed.id)).toBe(1);

    const voided = await newCircle();
    await sql(`UPDATE "SignatureCircle" SET status = 'VOIDED', "voidReason" = 'DOCUMENT_CHANGED' WHERE id = $1`, [voided.id]);
    expect(await signDocument({ circleId: voided.id, ...signer(users.panelPresident), secret: SECRET })).toEqual({ ok: false, reason: 'CIRCLE_CLOSED' });
    expect(await refusalsOf(voided.id)).toEqual(['CIRCLE_CLOSED']);
    expect(await signaturesOf(voided.id)).toBe(0);

    const unknown = randomUUID();
    expect(await signDocument({ circleId: unknown, ...signer(users.panelPresident), secret: SECRET })).toEqual({ ok: false, reason: 'CIRCLE_CLOSED' });
    expect(await count('SELECT count(*) FROM "Signature" WHERE "circleId" = $1', [unknown])).toBe(0);
  });

  it('refuses the signer named in the circle under another role assignment, and another user under his', async () => {
    const { users } = scenario;
    const circle = await newCircle();
    // The president's user with the rapporteur's assignment, and the rapporteur's user with the president's.
    for (const ref of [
      { userId: users.panelPresident.id, roleAssignmentId: users.rapporteur.roleAssignmentId },
      { userId: users.rapporteur.id, roleAssignmentId: users.panelPresident.roleAssignmentId },
    ]) {
      expect(await signDocument({ circleId: circle.id, ...ref, secret: SECRET })).toEqual({ ok: false, reason: 'NOT_YOUR_TURN' });
    }
    expect(await refusalsOf(circle.id)).toEqual(['NOT_YOUR_TURN', 'NOT_YOUR_TURN']);
    expect(await signaturesOf(circle.id)).toBe(0);
    // The president under his own assignment signs.
    expect((await signDocument({ circleId: circle.id, ...signer(users.panelPresident), secret: SECRET })).ok).toBe(true);
  });

  it('refuses at a circle a signer who has no signing secret', async () => {
    const { users } = scenario;
    const circle = await newCircle();
    for (const user of [users.panelPresident, users.rapporteur]) expect((await signDocument({ circleId: circle.id, ...signer(user), secret: SECRET })).ok).toBe(true);
    expect(await signDocument({ circleId: circle.id, ...signer(users.hearingClerk), secret: SECRET })).toEqual({ ok: false, reason: 'NO_SECRET' });
    expect(await refusalsOf(circle.id)).toEqual(['NO_SECRET']);
    expect(await signaturesOf(circle.id)).toBe(2);
    expect((await one<{ status: string }>('SELECT status::text AS status FROM "SignatureCircle" WHERE id = $1', [circle.id])).status).toBe('OPEN');
  });

  it('records one signature when one signer signs twice at once', async () => {
    const circle = await newCircle();
    const president = signer(scenario.users.panelPresident);
    // Three at once, the number of attempts the secret allows (decision 39: each attempt is counted before it is checked).
    const results = await Promise.all(Array.from({ length: 3 }, () => signDocument({ circleId: circle.id, ...president, secret: SECRET })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) expect(r).toEqual({ ok: false, reason: 'CIRCLE_CLOSED' });
    expect(await signaturesOf(circle.id)).toBe(1);
    expect((await activeLockouts()).filter((l) => l.cause === 'SIGNING_SECRET')).toEqual([]);
  });

  it('keeps the lock of the signing secret when the platform clock is advanced, and lifts it only once its delay has elapsed', async () => {
    const circle = await newCircle();
    const rapporteur = scenario.users.rapporteur;
    // The president signs first, then the rapporteur's secret is locked by three wrong attempts.
    expect((await signDocument({ circleId: circle.id, ...signer(scenario.users.panelPresident), secret: SECRET })).ok).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      expect(await signDocument({ circleId: circle.id, ...signer(rapporteur), secret: `wrong-${String(i)}-secret` })).toEqual({ ok: false, reason: 'INVALID_SECRET' });
    }
    expect((await activeLockouts()).filter((l) => l.cause === 'SIGNING_SECRET')).toHaveLength(1);
    // A day of platform time: the demo clock moves the time limits, not the security timers.
    const before = clock.now();
    await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + 86400, "updatedAt" = now() WHERE id = 1`);
    await forgetAppClockCache();
    await clock.refresh();
    expect(clock.now().getTime() - before.getTime()).toBeGreaterThanOrEqual(86_400_000);
    expect(await signDocument({ circleId: circle.id, ...signer(rapporteur), secret: SECRET })).toEqual({ ok: false, reason: 'LOCKED' });
    // The lock row itself refuses, not only the count of the attempts (review finding 6): with the attempts
    // cleared, the row in force still locks after the platform clock advanced.
    await sql(`DELETE FROM "AuthAttempt" WHERE kind = 'SIGNING_SECRET'`);
    expect(await signDocument({ circleId: circle.id, ...signer(rapporteur), secret: SECRET })).toEqual({ ok: false, reason: 'LOCKED' });
    // Its delay elapsed (real time): the right secret signs.
    await expireLockouts();
    expect((await signDocument({ circleId: circle.id, ...signer(rapporteur), secret: SECRET })).ok).toBe(true);
    expect(await refusalsOf(circle.id)).toEqual(['INVALID_SECRET', 'INVALID_SECRET', 'INVALID_SECRET', 'LOCKED', 'LOCKED']);
  });
});

describe('the signature at the filing (audit G050)', () => {
  const caseFiles = () => count('SELECT count(*) FROM "CaseFile"');

  it('refuses a lawyer without a signing secret, and an empty secret, and files nothing', async () => {
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'lawyer-without-secret' });
    const client = await login(lawyer);
    // Since decision 120 the lawyer signs before the fee: the signature is refused on an unpaid draft.
    const draftId = await prepareDraft(client);
    const before = await caseFiles();
    const none = await submit(client, draftId, { secret: 'Any-secret-2026' });
    expect({ status: none.status, code: none.code }, describeResponse(none)).toEqual({ status: 409, code: 'NO_SIGNING_SECRET' });
    const empty = await submit(client, draftId, { secret: '' });
    expect(empty.status, describeResponse(empty)).toBe(422);
    const missing = await submit(client, draftId, {});
    expect(missing.status, describeResponse(missing)).toBe(422);
    expect(await caseFiles()).toBe(before);
    expect(await count(`SELECT count(*) FROM "FilingSignature" WHERE "draftId" = $1`, [draftId])).toBe(0);
    const refused = (await events('filing.refused')).filter((e) => e.details.draftId === draftId).map((e) => e.details.reason);
    expect(refused).toContain('NO_SIGNING_SECRET');
  });
});
