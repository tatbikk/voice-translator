// Independent review IR-08, written before the code: what Phase 3 needs about the
// parties is kept when the case is registered (arts. 77, 88 and 89).
//   - each party keeps its «صفة» (quality), and each of its addresses its kind,
//     its locality, or its country when it lies outside the Kingdom;
//   - each address knows whether it lies within the district of the court the
//     case is registered in, from the districts table in force: yes or no when
//     the locality is known, unknown when it is not; an address abroad is not;
//   - a residence stays a residence (G012), never a domicile;
//   - a locality the districts table does not know is refused with the card;
//   - the case page shows the quality with the party, under the rules of the
//     contacts, which stay as visible as they were.
// The review of that fix, written before its code:
//   - an office or a branch claimed from the register that does not give it
//     as it is keeps no place, and whether it lies within the district is
//     unknown;
//   - «خارج تراب المملكة» with «البلد» left blank is refused on the country;
//   - a litigant reads his own quality, not the other parties', as their
//     identity numbers (amended by the owner on 27 November 2026, decision 69
//     «رابعا»: whoever sees a party reads its quality; the contacts keep their rules);
//   - the database refuses «within» or «outside» the district for an address
//     with neither locality nor country, and the migration turns into
//     «unknown» what the seed of Phase 1 assumed.
import { beforeAll, describe, expect, it } from 'vitest';
import { caseTabsFor, type FilingCard, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { attestationsFor } from '@/server/filings/drafts';
import { ruleSourceFiles } from '@/server/rules/store';
import { CARD_SECTIONS, MODEL_CASE, withParties, type CardParty } from '../acceptance/model-case-filing.fixture';
import { login } from '../helpers/auth';
import { migrateDeploy } from '../helpers/cli';
import { capturingEvents, events, one, sql } from '../helpers/db';
import { createOrganization, createUser, theCourt, type TestUser } from '../helpers/factories';
import { createDraft, fileCase, getDraft, giveSigningSecret, payDraft, prepareDraft, runJobs, submit, updateDraft, type FiledCase } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

/** A defendant whose residence is in Rabat: a locality of the table, outside the district of the model court. */
const RESIDENT_IN_RABAT: CardParty = {
  key: 'zay',
  side: 'DEFENDANT',
  personKind: 'NATURAL',
  name: 'السيد زاي',
  quality: 'مدعى عليه',
  idNumber: 'DEMO-CIN-0011',
  residence: { value: 'الرباط، حي المثال، رقم 8', locality: 'rabat', source: 'DECLARED' },
};

/** A guarantor whose domicile is outside the Kingdom (art. 89). */
const DOMICILED_ABROAD: CardParty = {
  key: 'taa',
  side: 'GUARANTOR',
  personKind: 'NATURAL',
  name: 'السيدة طاء',
  quality: 'كفيلة متضامنة',
  domicile: { value: 'مدريد، شارع المثال، رقم 3', country: 'إسبانيا', source: 'DECLARED' },
};

/**
 * A company whose office was fetched from the register, then typed again: the form kept the
 * register's locality with the office it no longer showed as the register's (review of IR-08). The
 * form now sends an office typed by hand with no place; the server, for a card that still claims the
 * register for it, keeps it declared and with no place. And a branch claimed «from the register»
 * that the register does not give, with a locality typed beside it.
 */
const OFFICE_TYPED_AGAIN: CardParty = {
  key: 'taa-sad',
  side: 'DEFENDANT',
  personKind: 'LEGAL',
  name: 'شركة تاء صاد للنقل',
  quality: 'مدعى عليها',
  idNumber: 'RC-DEMO-3003',
  registeredOffice: { value: 'الرباط، شارع المثال، رقم 9', locality: 'berrechid', source: 'COMMERCIAL_REGISTER' },
  branch: { value: 'الرباط، حي المثال، رقم 4', locality: 'casablanca', source: 'COMMERCIAL_REGISTER' },
};

/** A guarantor whose domicile names no locality: whether it lies within the district is unknown. */
const LOCALITY_UNKNOWN: CardParty = {
  key: 'sin',
  side: 'GUARANTOR',
  personKind: 'NATURAL',
  name: 'السيد سين',
  domicile: { value: 'حي المثال، رقم 12', source: 'DECLARED' },
};

/**
 * Parties that carry what the card no longer shows for their kind of person (review of the IR-08 fix):
 * a natural person with an office, a legal form and a representative, as a company switched to a
 * natural person on a form before the fix leaves him; a company with a domicile; a public-law person
 * with an identity number.
 */
const PERSON_WITH_OFFICE: CardParty = {
  key: 'mim',
  side: 'GUARANTOR',
  personKind: 'NATURAL',
  name: 'السيد ميم',
  quality: 'كفيل',
  domicile: { value: 'الرباط، حي المثال، رقم 6', locality: 'rabat', source: 'DECLARED' },
  registeredOffice: { value: 'الدار البيضاء، شارع النموذج، رقم 7', locality: 'casablanca', source: 'DECLARED' },
  legalForm: 'شركة مساهمة',
  legalRepresentative: 'السيد نون',
};
const COMPANY_WITH_DOMICILE: CardParty = {
  key: 'lam',
  side: 'DEFENDANT',
  personKind: 'LEGAL',
  name: 'شركة لام',
  quality: 'مدعى عليها',
  legalForm: 'شركة مساهمة',
  legalRepresentative: 'السيد هاء',
  registeredOffice: { value: 'الرباط، شارع المثال، رقم 2', locality: 'rabat', source: 'DECLARED' },
  domicile: { value: 'الدار البيضاء، حي المثال، رقم 3', locality: 'casablanca', source: 'DECLARED' },
};
const PUBLIC_WITH_NUMBER: CardParty = {
  key: 'waw',
  side: 'GUARANTOR',
  personKind: 'PUBLIC',
  publicEntityKind: 'OTHER_PUBLIC',
  name: 'الهيئة النموذجية واو',
  quality: 'كفيلة',
  idNumber: 'DEMO-PUB-0001',
  registeredOffice: { value: 'الرباط، شارع المثال، رقم 11', locality: 'rabat', source: 'DECLARED' },
};
/**
 * A natural person sent with a domicile and a residence both (V-17): the form shows one address, the
 * domicile when there is one, so the residence it never showed decides nothing.
 */
const PERSON_WITH_TWO_PLACES: CardParty = {
  key: 'kaf',
  side: 'GUARANTOR',
  personKind: 'NATURAL',
  name: 'السيد كاف',
  quality: 'كفيل',
  domicile: { value: 'الرباط، حي المثال، رقم 8', locality: 'rabat', source: 'DECLARED' },
  residence: { value: 'الدار البيضاء، حي المثال، رقم 9', locality: 'casablanca', source: 'DECLARED' },
};
const OTHER_KIND = [PERSON_WITH_OFFICE, COMPANY_WITH_DOMICILE, PUBLIC_WITH_NUMBER, PERSON_WITH_TWO_PLACES];

interface AddressRow {
  readonly name: string;
  readonly quality: string | null;
  readonly kind: string;
  readonly locality: string | null;
  readonly country: string | null;
  readonly within: boolean | null;
}

async function addressesOf(caseFileId: string): Promise<AddressRow[]> {
  return sql<AddressRow>(
    `SELECT p."displayName" AS name, p.quality, a.kind::text AS kind, a.locality, a.country, a."withinCourtDistrict" AS within
       FROM "PartyAddress" a JOIN "CaseParty" p ON p.id = a."partyId"
      WHERE p."caseFileId" = $1
      ORDER BY p.position, a.kind::text`,
    [caseFileId],
  );
}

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

async function viewAs(user: TestUser, caseFileId: string) {
  const snapshot = await caseSnapshot(caseFileId, new Date());
  if (!snapshot) throw new Error('no snapshot');
  return caseView(caseFileId, await subjectOf(user), snapshot);
}

const DISTRICTS_VERSION = ruleSourceFiles().find((r) => r.kind === 'DISTRICTS' && r.validTo === null)?.version;

let lawyer: Client;
let secret: string;
let lawyerUser: TestUser;
let registry: TestUser;
let litigant: TestUser;
let model: FiledCase & { draftId: string };
let mixed: FiledCase & { draftId: string };

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  lawyerUser = await createUser({ roles: ['LAWYER'], label: 'addresses-lawyer' });
  registry = await createUser({ roles: ['CLERK_REGISTRATION'], label: 'addresses-registry' });
  litigant = await createUser({ roles: ['LITIGANT'], label: 'addresses-litigant' });
  secret = await giveSigningSecret(lawyerUser.id);
  lawyer = await login(lawyerUser);
  model = await fileCase(lawyer, secret, { exhibits: 1 });
  mixed = await fileCase(lawyer, secret, { exhibits: 1, card: withParties(MODEL_CASE, [RESIDENT_IN_RABAT, DOMICILED_ABROAD, LOCALITY_UNKNOWN, OFFICE_TYPED_AGAIN]) });
}, 180_000);

describe('the parties of the model case, as registered (independent review IR-08)', () => {
  it('keeps for each party its quality, and for each address its kind, its locality and whether it lies within the district of the court', async () => {
    expect(await addressesOf(model.caseFileId)).toEqual([
      { name: 'شركة ألف للتوريدات', quality: 'مدعية', kind: 'ELECTRONIC', locality: null, country: null, within: null },
      { name: 'شركة ألف للتوريدات', quality: 'مدعية', kind: 'REGISTERED_OFFICE', locality: 'casablanca', country: null, within: true },
      { name: 'شركة باء للصناعة', quality: 'مدعى عليها', kind: 'REGISTERED_OFFICE', locality: 'casablanca', country: null, within: true },
      { name: 'السيد جيم', quality: 'كفيل متضامن', kind: 'DOMICILE', locality: 'casablanca', country: null, within: true },
    ]);
  });

  it('records with the registration the version of the districts table it read', async () => {
    expect(DISTRICTS_VERSION).toBeDefined();
    const registered = (await events('case.registered')).find((e) => e.details.caseFileId === model.caseFileId);
    expect(registered?.details.districtsVersion).toBe(DISTRICTS_VERSION);
  });
});

describe('a residence, a locality outside the district, an address abroad, a locality unknown', () => {
  it('keeps a residence as a residence, never as a domicile (G012), and a locality outside the district as outside it', async () => {
    const rows = (await addressesOf(mixed.caseFileId)).filter((r) => r.name === RESIDENT_IN_RABAT.name);
    expect(rows).toEqual([{ name: 'السيد زاي', quality: 'مدعى عليه', kind: 'RESIDENCE', locality: 'rabat', country: null, within: false }]);
  });

  it('keeps the country of an address outside the Kingdom, which lies within no district of the Kingdom (art. 89)', async () => {
    const rows = (await addressesOf(mixed.caseFileId)).filter((r) => r.name === DOMICILED_ABROAD.name);
    expect(rows).toEqual([{ name: 'السيدة طاء', quality: 'كفيلة متضامنة', kind: 'DOMICILE', locality: null, country: 'إسبانيا', within: false }]);
  });

  it('leaves unknown whether an address without locality lies within the district, and the quality not given empty', async () => {
    const rows = (await addressesOf(mixed.caseFileId)).filter((r) => r.name === LOCALITY_UNKNOWN.name);
    expect(rows).toEqual([{ name: 'السيد سين', quality: null, kind: 'DOMICILE', locality: null, country: null, within: null }]);
  });

  it('keeps the residence a residence in the saved card the lawyer reads again', async () => {
    const draftId = await createDraft(lawyer);
    const saved = await updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, [RESIDENT_IN_RABAT]) });
    expect(saved.status, describeResponse(saved)).toBe(200);
    const party = (await getDraft(lawyer, draftId)).draft.card.parties.find((p) => p.key === RESIDENT_IN_RABAT.key);
    expect(party?.domicile).toBeUndefined();
    expect(party?.residence).toEqual(RESIDENT_IN_RABAT.residence);
  });

  it('refuses, and records the refusal of, a card whose address names a locality the districts table does not know', async () => {
    const draftId = await createDraft(lawyer);
    const unknown: CardParty = { ...RESIDENT_IN_RABAT, residence: { value: 'طنجة، حي المثال، رقم 8', locality: 'tangier', source: 'DECLARED' } };
    const { result, events: appended } = await capturingEvents(() => updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, [unknown]) }));
    expect(result.status, describeResponse(result)).toBe(422);
    expect(result.code).toBe('INVALID_INPUT');
    expect(result.error?.fields).toEqual({ 'card.parties.3.residence.locality': 'errors.field.invalid' });
    expect(appended.some((e) => e.action === 'filing.refused')).toBe(true);
    expect((await getDraft(lawyer, draftId)).draft.card.parties).toEqual([]);
  });

  it('keeps no place with an office or a branch claimed from the register that does not give them so: whether they lie within the district is unknown (review of IR-08)', async () => {
    // The card saved: the office typed again, and the branch the register does not give, are declared, with no locality.
    const draftId = await createDraft(lawyer);
    const saved = await updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, [OFFICE_TYPED_AGAIN]) });
    expect(saved.status, describeResponse(saved)).toBe(200);
    const party = (await getDraft(lawyer, draftId)).draft.card.parties.find((p) => p.key === OFFICE_TYPED_AGAIN.key);
    expect(party?.registeredOffice).toEqual({ value: 'الرباط، شارع المثال، رقم 9', source: 'DECLARED' });
    expect(party?.branch).toEqual({ value: 'الرباط، حي المثال، رقم 4', source: 'DECLARED' });
    // The file registered: neither lies within the district on the strength of a locality it does not have.
    const rows = (await addressesOf(mixed.caseFileId)).filter((r) => r.name === OFFICE_TYPED_AGAIN.name);
    expect(rows).toEqual([
      { name: 'شركة تاء صاد للنقل', quality: 'مدعى عليها', kind: 'BRANCH', locality: null, country: null, within: null },
      { name: 'شركة تاء صاد للنقل', quality: 'مدعى عليها', kind: 'REGISTERED_OFFICE', locality: null, country: null, within: null },
    ]);
  });

  it('refuses, and records the refusal of, an address outside the Kingdom whose country is left blank (review of IR-08)', async () => {
    const draftId = await createDraft(lawyer);
    const blank: CardParty = { ...DOMICILED_ABROAD, domicile: { value: 'مدريد، شارع المثال، رقم 3', country: '', source: 'DECLARED' } };
    const { result, events: appended } = await capturingEvents(() => updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, [blank]) }));
    expect(result.status, describeResponse(result)).toBe(422);
    expect(result.error?.fields).toEqual({ 'card.parties.3.domicile.country': 'errors.field.invalid' });
    expect(appended.some((e) => e.action === 'filing.refused')).toBe(true);
    expect((await getDraft(lawyer, draftId)).draft.card.parties).toEqual([]);
  });

  it('refuses a card whose address names both a locality and a country', async () => {
    const draftId = await createDraft(lawyer);
    const both: CardParty = { ...DOMICILED_ABROAD, domicile: { value: 'مدريد، شارع المثال، رقم 3', locality: 'casablanca', country: 'إسبانيا', source: 'DECLARED' } };
    const res = await updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, [both]) });
    expect(res.status, describeResponse(res)).toBe(422);
    expect(res.error?.fields?.['card.parties.3.domicile.country']).toBe('errors.field.invalid');
  });
});

describe('the quality on the case page', () => {
  it('shows the quality with each party to the court and to counsel', async () => {
    for (const user of [registry, lawyerUser]) {
      const view = await viewAs(user, model.caseFileId);
      expect(view?.parties.map((p) => [p.displayName, p.quality]), user.id).toEqual(MODEL_CASE.parties.map((p) => [p.name, p.quality ?? null]));
    }
  });

  it('shows a litigant of the file the quality of every party, and the other parties’ contacts under their rules (decision 69 «رابعا», chosen by the owner on 27 November 2026)', async () => {
    await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2, "eServiceAcceptedAt" = now(), facts = array_append(facts, 'E_SERVICE_ACCEPTED') WHERE "caseFileId" = $1 AND "displayName" = 'السيد جيم'`, [
      model.caseFileId,
      litigant.id,
    ]);
    const view = await viewAs(litigant, model.caseFileId);
    expect(view).not.toBeNull();
    // Whoever sees a party reads its quality: the adversary needs it to plead the lack of
    // quality, and it is written in the summons and the judgment (decision 69, «رابعا»).
    expect(view!.parties.map((p) => [p.displayName, p.quality])).toEqual(MODEL_CASE.parties.map((p) => [p.name, p.quality ?? null]));
    expect(view!.parties.find((p) => p.displayName === 'السيد جيم')?.quality).toBe('كفيل متضامن');
    // The contacts keep their rules: no identity number, e-mail address or phone of the other parties.
    for (const party of view!.parties.filter((p) => p.displayName !== 'السيد جيم')) {
      expect(party.idNumber ?? null).toBeNull();
      expect(party.addresses.filter((a) => a.kind === 'ELECTRONIC' || a.kind === 'PHONE')).toEqual([]);
    }
  });
});

describe('what the case page shows each role, from the table of the core (review P1-S-14, IR-54, decision 93)', () => {
  it('shows a public administration the identity number and electronic address of the party that is its organization, and of no other', async () => {
    const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
    const admin = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId }], label: 'addresses-admin' });
    const own = MODEL_CASE.parties[0]!;
    await sql(`UPDATE "CaseParty" SET "organizationId" = $2 WHERE "caseFileId" = $1 AND "displayName" = $3`, [model.caseFileId, organizationId, own.name]);
    const view = await viewAs(admin, model.caseFileId);
    expect(view).not.toBeNull();
    const mine = view!.parties.find((p) => p.displayName === own.name);
    expect(mine?.idNumber).toBe(own.idNumber);
    expect(mine?.addresses.map((a) => a.kind)).toContain('ELECTRONIC');
    for (const party of view!.parties.filter((p) => p.displayName !== own.name)) {
      expect(party.idNumber ?? null, party.displayName).toBeNull();
      expect(party.addresses.filter((a) => a.kind === 'ELECTRONIC' || a.kind === 'PHONE'), party.displayName).toEqual([]);
    }
    expect(view!.tabs).toEqual(caseTabsFor(await subjectOf(admin)));
    await sql(`UPDATE "CaseParty" SET "organizationId" = NULL WHERE "caseFileId" = $1 AND "displayName" = $2`, [model.caseFileId, own.name]);
  });

  it('gives each viewer the tabs of its row in the table', async () => {
    for (const user of [registry, lawyerUser]) {
      const view = await viewAs(user, model.caseFileId);
      expect(view?.tabs, user.id).toEqual(caseTabsFor(await subjectOf(user)));
      expect(view?.tabs.length, user.id).toBeGreaterThan(0);
    }
  });
});

describe('whether an address lies within the district is known only with its place (review of IR-08)', () => {
  /** The migration that turns into «unknown» what the seed of Phase 1 assumed, and keeps it so. */
  const MIGRATION = '20261126140000_party_address_district_needs_place';
  const CHECK = 'PartyAddress_district_needs_place_check';

  /** The domicile of the guarantor of the model case: in Casablanca, within the district. */
  async function guarantorDomicile(): Promise<{ id: string; locality: string | null; within: boolean | null }> {
    return one(
      `SELECT a.id, a.locality, a."withinCourtDistrict" AS within
         FROM "PartyAddress" a JOIN "CaseParty" p ON p.id = a."partyId"
        WHERE p."caseFileId" = $1 AND p."displayName" = 'السيد جيم' AND a.kind = 'DOMICILE'`,
      [model.caseFileId],
    );
  }

  it('refuses an address said within or outside the district without its locality or its country', async () => {
    const { id } = await guarantorDomicile();
    await expect(sql(`UPDATE "PartyAddress" SET locality = NULL WHERE id = $1`, [id])).rejects.toMatchObject({ code: '23514', constraint: CHECK });
    await expect(sql(`UPDATE "PartyAddress" SET locality = NULL, "withinCourtDistrict" = FALSE WHERE id = $1`, [id])).rejects.toMatchObject({ code: '23514', constraint: CHECK });
    // Without its place, it is unknown.
    expect(await sql(`UPDATE "PartyAddress" SET locality = NULL, "withinCourtDistrict" = NULL WHERE id = $1 RETURNING id`, [id])).toHaveLength(1);
    await sql(`UPDATE "PartyAddress" SET locality = 'casablanca', "withinCourtDistrict" = TRUE WHERE id = $1`, [id]);
  });

  it('makes unknown, on a database seeded before, an address the seed wrote within the district without its locality', async () => {
    // Back to the state before the migration: the check gone, and the domicile as the seed of Phase 1
    // wrote every demo address, «within the district», with no locality.
    await sql(`ALTER TABLE "PartyAddress" DROP CONSTRAINT "${CHECK}"`);
    await sql(`DELETE FROM "_prisma_migrations" WHERE migration_name = $1`, [MIGRATION]);
    const { id } = await guarantorDomicile();
    await sql(`UPDATE "PartyAddress" SET locality = NULL, "withinCourtDistrict" = TRUE WHERE id = $1`, [id]);
    migrateDeploy();
    expect(await guarantorDomicile()).toEqual({ id, locality: null, within: null });
    // An address with its place keeps what the registration read: the offices of the model case.
    const offices = (await addressesOf(model.caseFileId)).filter((r) => r.kind === 'REGISTERED_OFFICE');
    expect(offices.map((r) => [r.locality, r.within])).toEqual([
      ['casablanca', true],
      ['casablanca', true],
    ]);
    const constraints = await sql<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conrelid = '"PartyAddress"'::regclass AND conname = $1`, [CHECK]);
    expect(constraints).toHaveLength(1);
  }, 120_000);
});

describe('what the card no longer shows for the kind of a party (review of IR-08)', () => {
  const partiesOf = (caseFileId: string) =>
    sql<{ name: string; idNumber: string | null; legalForm: string | null; legalRepresentative: string | null }>(
      `SELECT "displayName" AS name, "idNumber", "legalForm", "legalRepresentative" FROM "CaseParty" WHERE "caseFileId" = $1 ORDER BY position`,
      [caseFileId],
    );

  it('is dropped when the card is saved, and the section it was in is not attested in that request', async () => {
    const draftId = await createDraft(lawyer);
    const saved = await updateDraft(lawyer, draftId, { card: withParties(MODEL_CASE, OTHER_KIND), attest: [...CARD_SECTIONS] });
    expect(saved.status, describeResponse(saved)).toBe(200);
    const { draft } = await getDraft(lawyer, draftId);
    const byKey = (key: string) => draft.card.parties.find((p) => p.key === key);
    expect(byKey(PERSON_WITH_OFFICE.key)).toEqual({ key: 'mim', side: 'GUARANTOR', personKind: 'NATURAL', name: 'السيد ميم', quality: 'كفيل', domicile: PERSON_WITH_OFFICE.domicile });
    expect(byKey(COMPANY_WITH_DOMICILE.key)?.domicile).toBeUndefined();
    expect(byKey(COMPANY_WITH_DOMICILE.key)?.registeredOffice).toEqual(COMPANY_WITH_DOMICILE.registeredOffice);
    expect(byKey(PUBLIC_WITH_NUMBER.key)?.idNumber).toBeUndefined();
    // One address for a natural person, the one the form shows: his domicile (V-17).
    expect(byKey(PERSON_WITH_TWO_PLACES.key)?.domicile).toEqual(PERSON_WITH_TWO_PLACES.domicile);
    expect(byKey(PERSON_WITH_TWO_PLACES.key)?.residence).toBeUndefined();
    // The depositor attests what he sees: the section the server rewrote waits for his attestation again.
    expect(draft.attestations).toContain('PLAINTIFFS');
    expect(draft.attestations).not.toContain('DEFENDANTS');
  });

  it('is never registered from a draft that kept it, with its place, and decides no district (a draft saved before the fix, or another client)', async () => {
    const draftId = await prepareDraft(lawyer, { exhibits: 1 });
    // The card as stored before the fix: the parties with what the card no longer shows, attested as they are.
    const card = withParties(MODEL_CASE, OTHER_KIND);
    await sql(`UPDATE "FilingDraft" SET card = $2::jsonb, attestations = $3::jsonb WHERE id = $1`, [draftId, JSON.stringify(card), JSON.stringify(attestationsFor(card as FilingCard, {}, CARD_SECTIONS))]);
    expect((await getDraft(lawyer, draftId)).draft.card.parties.map((p) => p.key)).toEqual(card.parties.map((p) => p.key));
    await payDraft(lawyer, draftId);
    const filed = await submit(lawyer, draftId, { secret });
    expect(filed.status, describeResponse(filed)).toBe(200);
    await runJobs();
    const caseFileId = filed.data!.caseFileId;

    const rows = await addressesOf(caseFileId);
    const of = (name: string) => rows.filter((r) => r.name === name).map((r) => [r.kind, r.locality, r.within]);
    // Rabat lies outside the district of the model court, Casablanca within it: only the address the card shows decides.
    expect(of(PERSON_WITH_OFFICE.name)).toEqual([['DOMICILE', 'rabat', false]]);
    expect(of(COMPANY_WITH_DOMICILE.name)).toEqual([['REGISTERED_OFFICE', 'rabat', false]]);
    expect(of(PUBLIC_WITH_NUMBER.name)).toEqual([['REGISTERED_OFFICE', 'rabat', false]]);
    // The residence the form never showed is not registered, and decides no district (V-17).
    expect(of(PERSON_WITH_TWO_PLACES.name)).toEqual([['DOMICILE', 'rabat', false]]);
    const parties = await partiesOf(caseFileId);
    expect(parties.find((p) => p.name === PERSON_WITH_OFFICE.name)).toEqual({ name: 'السيد ميم', idNumber: null, legalForm: null, legalRepresentative: null });
    expect(parties.find((p) => p.name === COMPANY_WITH_DOMICILE.name)).toEqual({ name: 'شركة لام', idNumber: null, legalForm: 'شركة مساهمة', legalRepresentative: 'السيد هاء' });
    expect(parties.find((p) => p.name === PUBLIC_WITH_NUMBER.name)?.idNumber).toBeNull();
  });
});
