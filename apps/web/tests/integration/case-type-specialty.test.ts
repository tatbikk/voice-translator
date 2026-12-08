// Independent review IR-24 (decision 91): a case is registered under a type of
// the register of the court it is filed in. The first screen offers every type,
// since the court is suggested from the type; but a type of another specialty
// than the court chosen is a blocking check before signing, so the draft is not
// signed, no payment is opened and nothing is filed, and the depositor chooses a type of the court or
// a court of the type. At the counter, the court is the clerk's own: only its
// types are offered, and another is refused. Once numbered, no one changes the
// file's type (decision 120): this check before signing is the only guard.
import { beforeAll, describe, expect, it } from 'vitest';
import { CARD_SECTIONS } from '@mahkama/core';
import { MODEL_CASE } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { capturingEvents, count } from '../helpers/db';
import { createUser, theCourt } from '../helpers/factories';
import { createPaperDraft, getDraft, prepareDraft, updateDraft } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

let lawyer: Client;
let clerk: Client;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  lawyer = await login(await createUser({ roles: ['LAWYER'], label: 'lawyer' }));
  clerk = await login(await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registration-clerk' }));
}, 120_000);

const GENERAL_TYPE = '1201';
const COMMERCIAL_TYPE = '8201';

describe('a case type of another specialty than the court chosen (independent review IR-24)', () => {
  it('is a blocking check before signing: no payment is opened, and a type of the court lifts it', async () => {
    const draftId = await prepareDraft(lawyer, { exhibits: 1 });
    expect((await getDraft(lawyer, draftId)).checks.map((c) => c.code)).not.toContain('CASE_TYPE_OF_ANOTHER_SPECIALTY');

    // The court stays the commercial one; the type is changed to one of general jurisdiction.
    const changed = await updateDraft(lawyer, draftId, { caseType: GENERAL_TYPE });
    expect(changed.status, describeResponse(changed)).toBe(200);
    const view = await getDraft(lawyer, draftId);
    expect(view.checks).toContainEqual(expect.objectContaining({ code: 'CASE_TYPE_OF_ANOTHER_SPECIALTY', level: 'BLOCKING' }));

    // Since decision 120 the draft is signed before its fee: it is not signed for it, and no payment opens unsigned.
    const { result, events } = await capturingEvents(() => lawyer.post(`/api/v1/filings/${draftId}/submit`, { secret: 'Any-secret-2026' }));
    expect({ status: result.status, code: result.code }, describeResponse(result)).toEqual({ status: 409, code: 'DRAFT_INCOMPLETE' });
    expect(events.map((e) => e.action)).toContain('filing.refused');
    expect(await count('SELECT count(*) FROM "FilingSignature" WHERE "draftId" = $1', [draftId])).toBe(0);
    const payment = await lawyer.post(`/api/v1/filings/${draftId}/payment`, {});
    expect({ status: payment.status, code: payment.code }, describeResponse(payment)).toEqual({ status: 403, code: 'FORBIDDEN' });
    expect(await count('SELECT count(*) FROM "PaymentIntent" WHERE "draftId" = $1', [draftId])).toBe(0);

    expect((await updateDraft(lawyer, draftId, { caseType: COMMERCIAL_TYPE })).status).toBe(200);
    expect((await getDraft(lawyer, draftId)).checks.map((c) => c.code)).not.toContain('CASE_TYPE_OF_ANOTHER_SPECIALTY');
  });

  it('is not offered at the counter, where the court is the clerk’s own, and is refused there', async () => {
    const draftId = await createPaperDraft(clerk);
    const view = await getDraft(clerk, draftId);
    expect(view.caseTypes.length).toBeGreaterThan(0);
    expect(view.caseTypes.every((t) => t.specialty === 'COMMERCIAL')).toBe(true);

    const refused = await updateDraft(clerk, draftId, { caseType: GENERAL_TYPE });
    expect(refused.status, describeResponse(refused)).toBe(422);
    expect(Object.keys(refused.error?.fields ?? {}), describeResponse(refused)).toEqual(['caseType']);
    const accepted = await updateDraft(clerk, draftId, {
      caseType: COMMERCIAL_TYPE,
      card: { ...MODEL_CASE, parties: MODEL_CASE.parties.map((p) => ({ ...p, representedByFiler: false })) },
      attest: [...CARD_SECTIONS],
    });
    expect(accepted.status, describeResponse(accepted)).toBe(200);
  });
});
