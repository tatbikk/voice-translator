// Phase 4, lot 4ي (decision 154; art. 625; س28 and س120): what the core opens to the assistant of a lawyer, and what of a client
// is one in two files (س121). Deny by default: no delegation, no file, no draft; a delegation, the lawyer's files to read and
// drafts to prepare; never an act.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  authorize,
  availableActions,
  documentVisible,
  knowsCase,
  namesKingdom,
  opposingSides,
  partyFieldsFor,
  placesOf,
  placesReplacedBy,
  sameClient,
  sameClientName,
  standsFor,
  viewScope,
  type AuthorizationContext,
  type CaseSnapshot,
  type ClientIdentity,
  type Resource,
  type RoleCode,
  type UserSubject,
} from '../src/index';

const context: AuthorizationContext = { mode: 'production', demoToolsEnabled: false, now: new Date('2027-03-15T09:30:00Z') };
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LAWYER, OPPONENT, ASSISTANT, SECOND, FIRM, OTHER_FIRM, PLAINTIFF, DEFENDANT] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [string, string, string, string, string, string, string, string];

const snapshot: CaseSnapshot = {
  caseFileId: id(20), kind: 'FIRST_INSTANCE', status: 'IN_PREPARATION', courtId: id(21), panelId: null, administrativeCourt: false, rapporteurUserId: id(22), expertUserId: null, facts: [],
  parties: [
    { partyId: PLAINTIFF, side: 'PLAINTIFF', counselUserIds: [LAWYER], litigantUserId: null, organizationId: null, facts: [] },
    { partyId: DEFENDANT, side: 'DEFENDANT', counselUserIds: [OPPONENT], litigantUserId: null, organizationId: null, facts: [] },
  ],
  deadlines: [], nextSignerUserIds: [], minutesNextSignerUserIds: [], garnisheeOrganizationIds: [], summonsCodeHolderUserIds: [], cassationAccreditedUserIds: [], procedure: 'WRITTEN', presidentDeputyUserIds: [],
};
const file: Resource = { kind: 'case', snapshot };
const subject = (role: RoleCode, userId: string, extra: Partial<UserSubject> = {}): UserSubject => ({
  kind: 'user', userId, role, roleAssignmentId: id(30), courtId: null, panelId: null, organizationId: FIRM, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED', ...extra,
});
const assistant = (delegatingLawyerUserIds: readonly string[] = [LAWYER]) => subject('LAWYER_ASSISTANT', ASSISTANT, { delegatingLawyerUserIds });
const reason = (s: UserSubject, action: string, resource?: Resource) => {
  const decision = authorize(s, action, resource, context);
  return decision.allowed ? 'ALLOWED' : decision.reason;
};

describe('the assistant of a lawyer reads his files and holds no act', () => {
  it('knows no file without a delegation, nor a file of a lawyer who did not delegate him', () => {
    for (const s of [assistant([]), assistant([SECOND]), subject('LAWYER_ASSISTANT', ASSISTANT)]) {
      expect(knowsCase(s, snapshot)).toBe(false);
      expect(reason(s, 'case.view', file)).toBe('NOT_FOUND');
    }
    expect(viewScope(assistant([])).every((b) => b.relations.length > 0)).toBe(true);
  });

  it('a delegation read for another role opens nothing', () => {
    for (const role of ['LAWYER', 'LITIGANT', 'BAILIFF', 'EXPERT'] as const) expect(reason(subject(role, ASSISTANT, { delegatingLawyerUserIds: [LAWYER] }), 'case.view', file), role).not.toBe('ALLOWED');
  });

  it("opens his lawyer's file and holds none of the acts of the procedure in it", () => {
    expect(reason(assistant(), 'case.view', file)).toBe('ALLOWED');
    for (const rule of Object.values(ACTIONS)) {
      if (!rule?.procedure) continue;
      expect(rule.procedure.holders.some((h) => h.roles.includes('LAWYER_ASSISTANT')), rule.code).toBe(false);
    }
    expect(availableActions(assistant(), file, context)).toEqual([]);
  });

  it("stands for his lawyer's client alone: what the opponent filed and is not served is not his to read", () => {
    expect(standsFor(assistant(), snapshot, PLAINTIFF)).toBe(true);
    expect(standsFor(assistant(), snapshot, DEFENDANT)).toBe(false);
    expect(documentVisible(assistant(), snapshot, 'PARTY_AND_COURT', id(40), OPPONENT, null, DEFENDANT)).toBe(false);
    expect(documentVisible(assistant(), snapshot, 'PARTY_AND_COURT', id(40), LAWYER, null, PLAINTIFF)).toBe(true);
    expect(documentVisible(assistant(), snapshot, 'PANEL', id(40), null)).toBe(false);
    expect(partyFieldsFor(assistant(), { litigantUserId: null, organizationId: null })).toEqual([]);
  });
});

describe('the drafts an assistant prepares', () => {
  const brief = (extra: Record<string, unknown> = {}): Resource => ({ kind: 'brief-draft', snapshot, ownerUserId: LAWYER, preparedByUserId: ASSISTANT, channel: 'ELECTRONIC', filed: false, ...extra });
  const filing = (extra: Record<string, unknown> = {}): Resource =>
    ({ kind: 'filing-draft', ownerUserId: LAWYER, ownerRoleAssignmentId: id(31), preparedByUserId: ASSISTANT, channel: 'ELECTRONIC', courtId: null, status: 'DRAFT', paid: false, signed: false, ...extra });

  it('are his own preparations for a lawyer who still delegates him', () => {
    expect(reason(assistant(), 'brief.draft.create', file)).toBe('ALLOWED');
    expect(reason(assistant([]), 'brief.draft.create', file)).toBe('NOT_FOUND');
    expect(reason(assistant(), 'brief.draft.edit', brief())).toBe('ALLOWED');
    expect(reason(assistant(), 'filing.draft.edit', filing())).toBe('ALLOWED');
    for (const [action, draft] of [['brief.draft.edit', brief], ['filing.draft.edit', filing], ['filing.draft.read', filing]] as const) {
      expect(reason(assistant([]), action, draft()), action).toBe('NOT_FOUND');
      expect(reason(assistant(), action, draft({ preparedByUserId: SECOND })), action).toBe('NOT_FOUND');
      expect(reason(assistant(), action, draft({ preparedByUserId: null })), action).toBe('NOT_FOUND');
      expect(reason(assistant(), action, draft({ channel: 'PAPER' })), action).toBe('NOT_FOUND');
    }
  });

  it('are not written when the lawyer himself could not file, nor once he signed or paid', () => {
    const closed = { ...snapshot, status: 'IN_DELIBERATION' as const };
    expect(reason(assistant(), 'brief.draft.create', { kind: 'case', snapshot: closed })).toBe('CONDITION_NOT_MET');
    expect(reason(assistant(), 'brief.draft.edit', brief({ snapshot: closed }))).toBe('CONDITION_NOT_MET');
    const former = { ...snapshot, parties: snapshot.parties.map((p) => ({ ...p, counselUserIds: [OPPONENT] })) };
    expect(reason(assistant(), 'brief.draft.edit', brief({ snapshot: former }))).toBe('NOT_FOUND');
    expect(reason(assistant(), 'filing.draft.edit', filing({ signed: true }))).toBe('CONDITION_NOT_MET');
    expect(reason(assistant(), 'filing.draft.edit', filing({ paid: true }))).toBe('CONDITION_NOT_MET');
    expect(reason(assistant(), 'filing.draft.read', filing({ signed: true }))).toBe('ALLOWED');
  });

  it("stay the lawyer's to sign, to pay and to file", () => {
    for (const action of ['filing.draft.submit', 'filing.draft.pay']) expect(reason(assistant(), action, filing({ signed: true })), action).toBe('ROLE_NOT_PERMITTED');
    expect(reason(assistant(), 'case.brief.file', file)).toBe('ROLE_NOT_PERMITTED');
    expect(reason(subject('LAWYER', LAWYER), 'brief.draft.edit', brief())).toBe('ALLOWED');
  });
});

describe('«حساب المكتب»', () => {
  const target = (extra: Record<string, unknown> = {}): Resource => ({ kind: 'office-assistant', organizationId: FIRM, role: 'LAWYER_ASSISTANT', usable: true, ...extra });
  const granted = (extra: Record<string, unknown> = {}): Resource => ({ kind: 'office-delegation', organizationId: FIRM, lawyerUserId: LAWYER, ended: false, ...extra });

  it("a lawyer delegates an assistant of his own firm whose capacity stands, and nobody else's", () => {
    expect(reason(subject('LAWYER', LAWYER), 'office.assistant.delegate', target())).toBe('ALLOWED');
    for (const other of [target({ organizationId: OTHER_FIRM }), target({ organizationId: null }), target({ role: 'LAWYER' }), target({ usable: false })]) {
      expect(reason(subject('LAWYER', LAWYER), 'office.assistant.delegate', other)).toBe('NOT_FOUND');
    }
    expect(reason(subject('LAWYER', LAWYER, { organizationId: null }), 'office.assistant.delegate', target({ organizationId: null }))).toBe('NOT_FOUND');
  });

  it('is ended by its lawyer or the manager of its firm, once', () => {
    expect(reason(subject('LAWYER', LAWYER), 'office.delegation.end', granted())).toBe('ALLOWED');
    expect(reason(subject('LAWYER', SECOND), 'office.delegation.end', granted())).toBe('NOT_FOUND');
    expect(reason(subject('LAWYER', SECOND, { firmManager: true }), 'office.delegation.end', granted())).toBe('ALLOWED');
    expect(reason(subject('LAWYER', SECOND, { firmManager: true, organizationId: OTHER_FIRM }), 'office.delegation.end', granted())).toBe('NOT_FOUND');
    expect(reason(subject('LAWYER', LAWYER), 'office.delegation.end', granted({ ended: true }))).toBe('CONDITION_NOT_MET');
  });

  it("opens no colleague's file to a member nor to the manager", () => {
    expect(reason(subject('LAWYER', SECOND, { firmManager: true }), 'case.view', file)).toBe('NOT_FOUND');
  });
});

describe('one client in two files (س121)', () => {
  const party = (extra: Partial<ClientIdentity> = {}): ClientIdentity => ({ personKind: 'LEGAL', displayName: 'شركة ألف', idNumber: 'RC-100', litigantUserId: null, organizationId: null, ...extra });

  it('a natural person by his number, a company by its number and its name, whoever has an account by it', () => {
    expect(sameClient(party(), party({ idNumber: 'rc 100', displayName: ' شركة  ألف ' }))).toBe(true);
    expect(sameClient(party(), party({ displayName: 'شركة باء' }))).toBe(false);
    expect(sameClient(party(), party({ idNumber: null }))).toBe(false);
    expect(sameClient(party({ idNumber: null }), party({ idNumber: null }))).toBe(false);
    expect(sameClient(party({ idNumber: ' - ' }), party({ idNumber: '-' }))).toBe(false);
    const natural = (extra: Partial<ClientIdentity> = {}) => party({ personKind: 'NATURAL', displayName: 'السيد جيم', idNumber: 'AB1234', ...extra });
    expect(sameClient(natural(), natural({ displayName: 'جيم' }))).toBe(true);
    expect(sameClient(natural(), party({ idNumber: 'AB1234', displayName: 'السيد جيم' }))).toBe(false);
    expect(sameClient(natural({ idNumber: null, litigantUserId: ASSISTANT }), natural({ idNumber: null, litigantUserId: ASSISTANT }))).toBe(true);
    const publicBody = (organizationId: string | null) => party({ personKind: 'PUBLIC', displayName: 'وزارة', idNumber: 'X1', organizationId });
    expect(sameClient(publicBody(null), publicBody(null))).toBe(false);
    expect(sameClient(publicBody(FIRM), publicBody(FIRM))).toBe(true);
    expect(sameClientName(party({ idNumber: null }), party())).toBe(true);
  });

  it('has the places of his kind, one replacing the other for a natural person', () => {
    expect(placesOf('NATURAL')).toEqual(['DOMICILE', 'RESIDENCE']);
    expect(placesOf('PUBLIC')).toEqual(['REGISTERED_OFFICE', 'BRANCH']);
    expect(placesReplacedBy('RESIDENCE')).toEqual(['DOMICILE', 'RESIDENCE']);
    expect(placesReplacedBy('BRANCH')).toEqual(['BRANCH']);
  });
});

// The review of the lot: R4J-4 and R4J-7.
describe('an assistant between two sides, and a country that is the Kingdom', () => {
  const both = assistant([LAWYER, OPPONENT]);

  it('stands for neither side when the lawyers who delegated him oppose each other, and prepares for neither', () => {
    expect(standsFor(assistant([LAWYER]), snapshot, PLAINTIFF)).toBe(true);
    for (const party of [PLAINTIFF, DEFENDANT]) expect(standsFor(both, snapshot, party)).toBe(false);
    expect(knowsCase(both, snapshot)).toBe(true);
    expect(reason(assistant([LAWYER]), 'brief.draft.create', file)).toBe('ALLOWED');
    expect(reason(both, 'brief.draft.create', file)).toBe('CONDITION_NOT_MET');
  });

  it('stands for two parties of two sides that one lawyer represents, as that lawyer does', () => {
    const one: CaseSnapshot = { ...snapshot, parties: snapshot.parties.map((p) => ({ ...p, counselUserIds: [LAWYER] })) };
    for (const party of [PLAINTIFF, DEFENDANT]) expect(standsFor(assistant([LAWYER]), one, party)).toBe(true);
  });

  it('knows the Kingdom by its names, whatever their writing, and no other country by them', () => {
    for (const name of ['المغرب', 'المَغْرِب', ' المملكة المغربية', 'المغـرب', 'Maroc', 'MOROCCO', 'Royaume du Maroc', 'Marruecos', 'MA']) expect(namesKingdom(name), name).toBe(true);
    for (const name of ['فرنسا', 'France', 'الجزائر', 'Madagascar', 'موريتانيا', 'Mali']) expect(namesKingdom(name), name).toBe(false);
  });
});

// Lot 4ل: the acceptance path of Phase 4 («تنصب شركة باء والسيد جيم محاميا», study, station 5).
describe('the sides that oppose each other', () => {
  it('every side opposes every other, save the defendant and his guarantor', () => {
    expect(opposingSides('DEFENDANT', 'GUARANTOR')).toBe(false);
    expect(opposingSides('GUARANTOR', 'DEFENDANT')).toBe(false);
    for (const side of ['PLAINTIFF', 'DEFENDANT', 'GUARANTOR', 'APPELLANT', 'RESPONDENT', 'ENFORCEMENT_CREDITOR', 'ENFORCEMENT_DEBTOR', 'GARNISHEE']) expect(opposingSides(side, side), side).toBe(false);
    for (const [a, b] of [['PLAINTIFF', 'DEFENDANT'], ['PLAINTIFF', 'GUARANTOR'], ['APPELLANT', 'RESPONDENT'], ['APPELLANT', 'GUARANTOR'], ['ENFORCEMENT_CREDITOR', 'ENFORCEMENT_DEBTOR'], ['ENFORCEMENT_DEBTOR', 'GARNISHEE'], ['ENFORCEMENT_CREDITOR', 'GARNISHEE']] as const) {
      expect(opposingSides(a, b), `${a}/${b}`).toBe(true);
      expect(opposingSides(b, a), `${b}/${a}`).toBe(true);
    }
  });
});
