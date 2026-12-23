import { describe, expect, it } from 'vitest';
import {
  deadlineState,
  ACTION_CODES,
  ACTIONS,
  ROLE_CODES,
  ROLES,
  authorize,
  holdsActionRole,
  availableActions,
  knowsCase,
  resolveLegalBasis,
  type AuthorizationContext,
  type CaseSnapshot,
  type HearingSnapshot,
  type Resource,
  type RoleCode,
  type Subject,
  type UserSubject,
} from '../src/index';

const NOW = new Date('2027-03-15T09:30:00Z');
const demo: AuthorizationContext = { mode: 'demo', demoToolsEnabled: true, now: NOW };
const demoNoTools: AuthorizationContext = { mode: 'demo', demoToolsEnabled: false, now: NOW };
const production: AuthorizationContext = { mode: 'production', demoToolsEnabled: false, now: NOW };

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const COURT_ID = '44444444-4444-4444-8444-444444444444';
const ORGANIZATION_ID = '55555555-5555-4555-8555-555555555555';

function userSubject(role: RoleCode, roleCount = 1): Subject {
  return {
    kind: 'user',
    userId: USER_ID,
    role,
    roleAssignmentId: '33333333-3333-4333-8333-333333333333',
    courtId: null,
    panelId: null,
    organizationId: null,
    isDemoAccount: true,
    roleCount,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

const anonymous: Subject = { kind: 'anonymous' };

// The resource each action is checked against, chosen so that every
// resource-level condition passes: the matrix below then isolates the role rule.
// A file the subject counsels in, and the snapshot of a file in preparation.
const counselledCase: Resource = {
  kind: 'case',
  snapshot: {
    caseFileId: OTHER_ID,
    kind: 'FIRST_INSTANCE',
    status: 'IN_PREPARATION',
    courtId: OTHER_ID,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: null,
    expertUserId: null,
    facts: [],
    parties: [{ partyId: OTHER_ID, side: 'PLAINTIFF', counselUserIds: [USER_ID], litigantUserId: null, organizationId: null, facts: [] }],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
  },
};

// A file the subject is the rapporteur of (case.file.open, lot 4a).
const rapporteurCase: Resource = {
  kind: 'case',
  snapshot: { ...counselledCase.snapshot, status: 'RAPPORTEUR_ASSIGNED', courtId: COURT_ID, rapporteurUserId: USER_ID, parties: [] },
};

// A file whose open mission is the subject's, an expert (lot 4هـ).
const missionCase = {
  kind: 'case' as const,
  snapshot: {
    ...counselledCase.snapshot,
    status: 'IN_EXPERTISE' as const,
    parties: [],
    expertUserId: USER_ID,
    appointedExpertUserId: USER_ID,
    mission: { documentIds: [OTHER_ID], briefIds: [], orderDocumentIds: [], ownDocumentIds: [] },
  },
};

const SITTING = { version: 1, presidentUserId: USER_ID, memberUserIds: [], clerkUserId: OTHER_ID };
// A hearing to come of the panel OTHER_ID (lot 5أ).
const hearing = (panelKind: 'COLLEGIAL' | 'SINGLE', shape: Partial<HearingSnapshot> = {}): Resource => ({
  kind: 'hearing',
  snapshot: { hearingId: OTHER_ID, courtId: COURT_ID, panelId: OTHER_ID, panelKind, kind: 'ORDINARY', startsAt: new Date('2027-03-20T09:30:00Z'), openedAt: null, heldAt: null, decided: false, pronounces: false, composition: null, ...shape },
});

const passingResource: Partial<Record<string, Resource>> = {
  'notifications.mark-read-own': { kind: 'notification', ownerUserId: USER_ID },
  // The envelope of the subject, a bailiff, whatever its status (lot 6أ).
  'envelope.view': {
    kind: 'envelope',
    snapshot: { envelopeId: '33333333-3333-4333-8333-333333333333', caseFileId: '44444444-4444-4444-8444-444444444444', courtId: COURT_ID, purpose: 'SERVICE', agentUserId: USER_ID, status: 'DONE', facts: [], deadlines: [] },
  },
  'admin.accounts.create': { kind: 'account-draft', role: 'LAWYER' },
  'admin.accounts.reissue-activation': {
    kind: 'account',
    userId: OTHER_ID,
    isDemo: false,
    activated: false,
    disabled: false,
    role: 'LAWYER', lifecycleDemo: false
  },
  'admin.accounts.disable': { kind: 'account', userId: OTHER_ID, isDemo: false, activated: true, disabled: false, role: 'LAWYER', lifecycleDemo: false },
  'admin.accounts.enable': { kind: 'account', userId: OTHER_ID, isDemo: false, activated: true, disabled: true, role: 'LAWYER', lifecycleDemo: false },
  'admin.roles.revoke': { kind: 'role-assignment', roleAssignmentId: OTHER_ID, userId: OTHER_ID, role: 'JUDGE_RAPPORTEUR', revoked: false, barStanding: 'PRACTISING', isDemo: false, lifecycleDemo: false },
  'admin.lawyers.firm': { kind: 'role-assignment', roleAssignmentId: OTHER_ID, userId: OTHER_ID, role: 'LAWYER', revoked: false, barStanding: 'PRACTISING', isDemo: false, lifecycleDemo: false },
  // Lot 4ي: an assistant of the subject's firm, and a delegation he granted.
  'office.assistant.delegate': { kind: 'office-assistant', organizationId: ORGANIZATION_ID, role: 'LAWYER_ASSISTANT', usable: true },
  'office.delegation.end': { kind: 'office-delegation', organizationId: ORGANIZATION_ID, lawyerUserId: USER_ID, ended: false },
  'admin.lawyers.standing': { kind: 'role-assignment', roleAssignmentId: OTHER_ID, userId: OTHER_ID, role: 'LAWYER', revoked: false, barStanding: 'PRACTISING', isDemo: false, lifecycleDemo: false },
  'case.view': counselledCase,
  'case.actions.list': counselledCase,
  'case.document.read': { ...counselledCase, kind: 'case-document', visibility: 'CASE', documentId: OTHER_ID, depositorUserId: null },
  'demo.account.switch': { kind: 'demo-account', userId: OTHER_ID, isDemo: true },
  // Phase 2: a draft of the subject's own, not yet paid, and its payment. Since decision 120 it is signed
  // before its fee: paying it needs a live signature, signing it needs no payment.
  'filing.draft.read': { kind: 'filing-draft', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', channel: 'ELECTRONIC', courtId: null, status: 'DRAFT', paid: false, signed: false },
  'filing.draft.edit': { kind: 'filing-draft', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', channel: 'ELECTRONIC', courtId: null, status: 'DRAFT', paid: false, signed: false },
  'filing.draft.pay': { kind: 'filing-draft', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', channel: 'ELECTRONIC', courtId: null, status: 'DRAFT', paid: false, signed: true },
  'filing.draft.submit': { kind: 'filing-draft', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', channel: 'ELECTRONIC', courtId: null, status: 'DRAFT', paid: false, signed: false },
  'payment.simulate': { kind: 'payment-intent', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', status: 'PENDING' },
  'payment.view': { kind: 'payment-intent', ownerUserId: USER_ID, ownerRoleAssignmentId: '33333333-3333-4333-8333-333333333333', status: 'SUCCEEDED' },
  // Phase 3: the subject's own court, of which he is the president's deputy, and a delegation of it not ended (decision 87).
  'court.delegation.grant': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [USER_ID] },
  'court.assignment.list': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [USER_ID] },
  'court.distribution.view': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [USER_ID] },
  'court.files.list': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [USER_ID] },
  'court.hearing-roll.view': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [] },
  'court.service-office.view': { kind: 'court', courtId: COURT_ID, presidentDeputyUserIds: [] },
  'case.file.open': rapporteurCase,
  // Lot 4ب: a file the subject is counsel in, in preparation; a draft of his own there.
  'brief.draft.create': counselledCase,
  'brief.draft.edit': { kind: 'brief-draft', snapshot: (counselledCase as { snapshot: CaseSnapshot }).snapshot, ownerUserId: USER_ID, channel: 'ELECTRONIC', filed: false },
  'case.judge-notes.write': counselledCase,
  'case.calculator.use': counselledCase,
  'case.file.download': counselledCase,
  'case.mission.view': missionCase,
  'case.mission.document.read': { kind: 'mission-document', snapshot: missionCase.snapshot, documentId: OTHER_ID },
  'case.mission.report-draft.create': missionCase,
  'case.mission.report-draft.edit': { kind: 'report-draft', snapshot: missionCase.snapshot, ownerUserId: USER_ID, filed: false },
  'court.delegation.end': { kind: 'court-delegation', courtId: COURT_ID, ended: false },
  // Lot 5أ: a hearing of the subject's own court and panel (test/hearing-day.test.ts has every other case).
  'hearing.roll.view': hearing('COLLEGIAL'),
  'hearing.composition.fix': hearing('COLLEGIAL'),
  'hearing.mode.decide': hearing('COLLEGIAL'),
  // Its composition fixed by the subject, its hour come; then opened (lot 5ب).
  'hearing.session.open': hearing('COLLEGIAL', { startsAt: NOW, composition: SITTING }),
  'hearing.session.raise': hearing('COLLEGIAL', { startsAt: NOW, openedAt: NOW, composition: SITTING }),
  // Lot 5ج: its clerk signs first, whoever else he is (test/hearing-minutes.test.ts has every other case).
  'hearing.register.sign': hearing('COLLEGIAL', { startsAt: NOW, openedAt: NOW, heldAt: NOW, composition: { ...SITTING, clerkUserId: SITTING.presidentUserId } }),
  'case.hearing-sheet.view': counselledCase,
  // Phase 3, lot 7: the subject's own organisation, and a staff member of its litigation service.
  'organization.space.view': { kind: 'organization', organizationId: ORGANIZATION_ID },
  'organization.contacts.manage': { kind: 'organization', organizationId: ORGANIZATION_ID },
  'organization.units.manage': { kind: 'organization', organizationId: ORGANIZATION_ID },
  'organization.staff.manage': { kind: 'organization-staff', organizationId: ORGANIZATION_ID, role: 'PUBLIC_ADMIN_LITIGATION', revoked: false },
  'organization.case.allocate': { kind: 'organization', organizationId: ORGANIZATION_ID },
  // Lot 8 (F3-45): «سجل الاطلاع» of the subject's own organisation.
  'organization.opening-log.view': { kind: 'organization', organizationId: ORGANIZATION_ID },
};

/** The subject of the matrix: of the court the court's actions name, of none otherwise. */
const matrixSubject = (action: string, role: RoleCode): Subject =>
  // A court's own actions, and the opening of a file by its rapporteur, are held in the subject's court; an
  // organisation's, by its staff, here the deputy for service (lot 7).
  action.startsWith('office.') || action === 'filing.draft.prepare'
    ? { ...(userSubject(role, 2) as UserSubject), organizationId: ORGANIZATION_ID, delegatingLawyerUserIds: [OTHER_ID] }
    : action.startsWith('organization.')
    ? { ...(userSubject(role, 2) as UserSubject), organizationId: ORGANIZATION_ID, serviceDeputy: true }
    : action.startsWith('hearing.')
      ? { ...(userSubject(role, 2) as UserSubject), courtId: COURT_ID, panelId: OTHER_ID }
    : action.startsWith('court.') || action === 'case.file.open' || action === 'envelope.view'
      ? { ...(userSubject(role, 2) as UserSubject), courtId: COURT_ID }
      : userSubject(role, 2);

// Independent statement of who may do what in Phase 0 (contract §4.2). It is
// written out here on purpose, not derived from ACTIONS.
const ALL = 'ALL' as const;
const EXPECTED: Record<(typeof ACTION_CODES)[number], readonly RoleCode[] | typeof ALL> = {
  'dashboard.view': ALL,
  'notifications.view-own': ALL,
  'notifications.mark-read-own': ALL,
  'account.view-own': ALL,
  'account.switch-role': ALL, // with two roles; see the dedicated test
  'admin.accounts.list': ['SYSTEM_ADMIN'],
  'admin.accounts.create': ['SYSTEM_ADMIN'],
  'admin.accounts.reissue-activation': ['SYSTEM_ADMIN'],
  'admin.accounts.disable': ['SYSTEM_ADMIN'],
  'admin.accounts.enable': ['SYSTEM_ADMIN'],
  'admin.roles.revoke': ['SYSTEM_ADMIN'],
  'admin.lawyers.standing': ['SYSTEM_ADMIN'],
  // Lot 4ي (decision 154): «حساب المكتب» of a lawyer and his assistant; an assistant acts only for a lawyer who delegated him,
  // on his files (test/law-firm.test.ts): not on the files and drafts of this matrix.
  'admin.lawyers.firm': ['SYSTEM_ADMIN'],
  'office.view': ['LAWYER', 'LAWYER_ASSISTANT'],
  'office.assistant.delegate': ['LAWYER'],
  'office.delegation.end': ['LAWYER'],
  'filing.draft.prepare': ['LAWYER_ASSISTANT'],
  'case.view': ['LAWYER'],
  'case.actions.list': ['LAWYER'],
  'case.document.read': ['LAWYER'],
  'events.chain-status.view': ['SYSTEM_ADMIN'],
  'environment.view': ALL,
  'demo.accounts.list': ALL,
  'demo.account.switch': ALL,
  'demo.outbox.view': ALL,
  // Phase 2 (docs/phases/phase-2.md): the lawyer's drafts, the simulated payment,
  // the registry office, the cashier, the prosecution's referrals, the register
  // lookup, and the list of files (whoever may open a file).
  // Decision 120: the litigant without a lawyer files from his own account; the register lookup stays
  // the lawyer's and the registry office's (memo row 40).
  'filing.drafts.list': ['LAWYER', 'LAWYER_ASSISTANT', 'LITIGANT', 'CLERK_REGISTRATION'],
  'filing.draft.read': ['LAWYER', 'LITIGANT'],
  'filing.draft.edit': ['LAWYER', 'LITIGANT'],
  'filing.draft.pay': ['LAWYER', 'LITIGANT'],
  'filing.draft.submit': ['LAWYER', 'LITIGANT'],
  'payment.simulate': ['LAWYER', 'LITIGANT', 'CLERK_REGISTRATION'],
  'payment.view': ['LAWYER', 'LITIGANT', 'CLERK_REGISTRATION'],
  'registers.commercial.lookup': ['LAWYER', 'CLERK_REGISTRATION'],
  'registry.incoming.list': ['CLERK_REGISTRATION'],
  'cashier.ledger.view': ['CLERK_CASHIER'],
  'prosecution.referrals.list': ['PUBLIC_PROSECUTOR'],
  'cases.list': [
    'LAWYER',
    'LAWYER_ASSISTANT',
    'JUDGE_RAPPORTEUR',
    'JUDGE_IN_CHARGE',
    'COUNSELLOR_RAPPORTEUR',
    'PANEL_PRESIDENT',
    'PANEL_MEMBER',
    'COURT_PRESIDENT',
    'ENFORCEMENT_JUDGE',
    'CLERK_REGISTRATION',
    'CLERK_CASHIER',
    'CLERK_NOTIFICATION',
    'CLERK_HEARING',
    'CLERK_COPIES_ENFORCEMENT',
    'CHIEF_CLERK',
    'PUBLIC_PROSECUTOR',
    'ROYAL_COMMISSIONER',
    'LITIGANT',
    'PUBLIC_ADMIN_SUPERVISOR',
    'PUBLIC_ADMIN_LITIGATION',
    'STATE_JUDICIAL_AGENT',
  ],
  // Phase 3: the president alone delegates in his court, and ends the delegation (decision 87).
  'court.delegation.grant': ['COURT_PRESIDENT'],
  'court.delegation.end': ['COURT_PRESIDENT'],
  // The assignment screen: the president, and the judge he delegated (decision 113).
  'court.assignment.list': ['COURT_PRESIDENT', 'JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR', 'PANEL_PRESIDENT', 'PANEL_MEMBER'],
  // «قواعد التوزيع»: the president, and the deputy who reads its log (lot 3d); the court's running files: the president alone.
  'court.distribution.view': ['COURT_PRESIDENT', 'JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR', 'PANEL_PRESIDENT', 'PANEL_MEMBER'],
  'court.files.list': ['COURT_PRESIDENT'],
  // Lot 5أ: the roll of a hearing with its indicators, its panel's judges' and the hearing clerks'; what is decided of it, its
  // president's; the sheet of a file, its judges', none of whom is related to the file of this matrix.
  'hearing.roll.view': ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR', 'PANEL_PRESIDENT', 'PANEL_MEMBER', 'CLERK_HEARING'],
  'hearing.composition.fix': ['PANEL_PRESIDENT'],
  'hearing.mode.decide': ['PANEL_PRESIDENT'],
  'hearing.session.open': ['PANEL_PRESIDENT'],
  'hearing.session.raise': ['PANEL_PRESIDENT'],
  'hearing.register.sign': ['CLERK_HEARING'],
  'case.hearing-sheet.view': [],
  'case.file.open': ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'],
  // «جدول الجلسة» (art. 90; lot 4هـ, memo row 43): the court's side of the court and its prosecution, never
  // counsel, a party, the bailiff, the expert, the enforcement judge, nor the administrators.
  'court.hearing-roll.view': [
    'JUDGE_RAPPORTEUR',
    'JUDGE_IN_CHARGE',
    'COUNSELLOR_RAPPORTEUR',
    'PANEL_PRESIDENT',
    'PANEL_MEMBER',
    'COURT_PRESIDENT',
    'CLERK_REGISTRATION',
    'CLERK_CASHIER',
    'CLERK_NOTIFICATION',
    'CLERK_HEARING',
    'CLERK_COPIES_ENFORCEMENT',
    'CHIEF_CLERK',
    'PUBLIC_PROSECUTOR',
  ],
  // «مكتب التبليغ» (study, «واجهة كتابة الضبط»; شطر 5أ): «طيات جاهزة» and «لوحة التتبع», the notification
  // office's alone, in its own court.
  'court.service-office.view': ['CLERK_NOTIFICATION'],
  // «سجل الأعطال» (lot «سجل الأعطال والشهادة الورقية»; decision 111): the system administrator's alone; and the
  // judge's list of his files whose last day an outage met.
  'admin.outages.list': ['SYSTEM_ADMIN'],
  // Phase 8, lot 8أ: «إعدادات الذكاء الاصطناعي»
  'admin.ai.view': ['SYSTEM_ADMIN'],
  'admin.ai.key.add': ['SYSTEM_ADMIN'],
  'admin.ai.key.replace': ['SYSTEM_ADMIN'],
  'admin.ai.key.settings': ['SYSTEM_ADMIN'],
  'admin.ai.key.delete': ['SYSTEM_ADMIN'],
  'admin.ai.key.test': ['SYSTEM_ADMIN'],
  'admin.ai.assignment.set': ['SYSTEM_ADMIN'],
  'admin.ai.trial.run': ['SYSTEM_ADMIN'],
  'admin.ai.function.activate': ['SYSTEM_ADMIN'],
  'admin.ai.function.deactivate': ['SYSTEM_ADMIN'],
  'admin.ai.user-cap.set': ['SYSTEM_ADMIN'],
  'admin.outages.record': ['SYSTEM_ADMIN'],
  'admin.outages.end': ['SYSTEM_ADMIN'],
  'admin.outages.bulletin': ['SYSTEM_ADMIN'],
  'court.outage-files.list': ['JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR'],
  // Phase 3, lot 6أ: the bailiff's box, and his own envelope.
  'bailiff.envelopes.view': ['BAILIFF'],
  'envelope.view': ['BAILIFF'],
  // Phase 3, lot 7: the space of the organisation (art. 626), its staff's; its management, its supervisor's; the
  // allocation of its files, its supervisor's and his deputy's for service (study: «ويمنح الصلاحيات لموظفي مصلحة المنازعات»).
  'organization.space.view': ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'],
  'organization.contacts.manage': ['PUBLIC_ADMIN_SUPERVISOR'],
  'organization.units.manage': ['PUBLIC_ADMIN_SUPERVISOR'],
  'organization.staff.manage': ['PUBLIC_ADMIN_SUPERVISOR'],
  'organization.case.allocate': ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION'],
  // Lot 8 (F3-45): «سجل الاطلاع», for whoever reaches every file of the organisation (here the deputy for service).
  'organization.opening-log.view': ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'],
  // Lot 8: «سجل الوصولات», the lawyer's and the litigant's.
  'receipts.list': ['LAWYER', 'LITIGANT'],
  'counsel.appearance.file': ['LAWYER'],
  // Lot 4ب: on a file the subject is counsel in; the registration clerk drafts on paper in his court's files
  // (test/brief-visibility.test.ts).
  'brief.draft.create': ['LAWYER'],
  'brief.draft.edit': ['LAWYER'],
  'expert.missions.list': ['EXPERT'],
  'case.mission.view': ['EXPERT'],
  'case.mission.document.read': ['EXPERT'],
  'case.mission.report-draft.create': ['EXPERT'],
  'case.mission.report-draft.edit': ['EXPERT'],
  // Phase 4, lot 4ك (test/space-tools.test.ts): the judges of the file for their notes and their calculator, none of whom this matrix
  // relates to its file; the parties' side for the download; the lawyer and his assistant for the calendar.
  'case.judge-notes.write': [],
  'case.calculator.use': [],
  'case.file.download': ['LAWYER'],
  'deadlines.calendar.view': ['LAWYER', 'LAWYER_ASSISTANT'],
};

describe('authorization matrix: every role against every action', () => {
  for (const action of ACTION_CODES) {
    for (const role of ROLE_CODES) {
      const holders = EXPECTED[action];
      const expected = holders === ALL || holders.includes(role);
      it(`${role} ${expected ? 'may' : 'may not'} ${action}`, () => {
        const decision = authorize(matrixSubject(action, role), action, passingResource[action], demo);
        expect(decision.allowed).toBe(expected);
      });
    }
  }

  it('covers every action of the table', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...ACTION_CODES].sort());
  });
});

describe('the president\'s delegation (decision 87)', () => {
  const president = { ...(userSubject('COURT_PRESIDENT') as UserSubject), courtId: COURT_ID };
  const court = (courtId: string, presidentDeputyUserIds: readonly string[] = []): Resource => ({ kind: 'court', courtId, presidentDeputyUserIds });
  it('opens the assignment screen to the president and to the judge he delegated alone, in their court', () => {
    const judge = { ...president, role: 'JUDGE_RAPPORTEUR' as const };
    expect(authorize(president, 'court.assignment.list', court(COURT_ID), demo).allowed).toBe(true);
    expect(authorize(judge, 'court.assignment.list', court(COURT_ID, [USER_ID]), demo).allowed).toBe(true);
    expect(authorize(judge, 'court.assignment.list', court(COURT_ID, [OTHER_ID]), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(judge, 'court.assignment.list', court(OTHER_ID, [USER_ID]), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(president, 'court.assignment.list', court(OTHER_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize({ ...president, role: 'CLERK_REGISTRATION' }, 'court.assignment.list', court(COURT_ID, [USER_ID]), demo)).toEqual({ allowed: false, reason: 'ROLE_NOT_PERMITTED' });
  });
  it('opens «قواعد التوزيع» as the assignment screen, and the court\'s running files to its president alone', () => {
    const judge = { ...president, role: 'JUDGE_RAPPORTEUR' as const };
    expect(authorize(judge, 'court.distribution.view', court(COURT_ID, [USER_ID]), demo).allowed).toBe(true);
    expect(authorize(judge, 'court.distribution.view', court(COURT_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(president, 'court.files.list', court(COURT_ID), demo).allowed).toBe(true);
    expect(authorize(president, 'court.files.list', court(OTHER_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(judge, 'court.files.list', court(COURT_ID, [USER_ID]), demo)).toEqual({ allowed: false, reason: 'ROLE_NOT_PERMITTED' });
  });
  it('opens «مكتب التبليغ» to the notification clerk of the court alone (شطر 5أ)', () => {
    const clerk = { ...president, role: 'CLERK_NOTIFICATION' as const };
    expect(authorize(clerk, 'court.service-office.view', court(COURT_ID), demo).allowed).toBe(true);
    expect(authorize(clerk, 'court.service-office.view', court(OTHER_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize({ ...clerk, courtId: null }, 'court.service-office.view', court(COURT_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    for (const role of ['CLERK_REGISTRATION', 'CLERK_HEARING', 'CHIEF_CLERK', 'JUDGE_RAPPORTEUR', 'COURT_PRESIDENT', 'LAWYER', 'BAILIFF', 'SYSTEM_ADMIN'] as const) {
      expect(authorize({ ...clerk, role }, 'court.service-office.view', court(COURT_ID), demo).allowed, role).toBe(false);
    }
  });
  it('opens «جدول الجلسة» to the court\'s side and its prosecution, in their own court only (memo row 43)', () => {
    const prosecutor = { ...president, role: 'PUBLIC_PROSECUTOR' as const };
    const clerk = { ...president, role: 'CLERK_HEARING' as const };
    expect(authorize(prosecutor, 'court.hearing-roll.view', court(COURT_ID), demo).allowed).toBe(true);
    expect(authorize(clerk, 'court.hearing-roll.view', court(COURT_ID), demo).allowed).toBe(true);
    // The prosecution of another court: the roll of this one does not exist for it.
    expect(authorize(prosecutor, 'court.hearing-roll.view', court(OTHER_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize({ ...prosecutor, courtId: null }, 'court.hearing-roll.view', court(COURT_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    for (const role of ['LAWYER', 'LITIGANT', 'BAILIFF', 'EXPERT', 'ROYAL_COMMISSIONER', 'SYSTEM_ADMIN'] as const) {
      expect(authorize({ ...president, role }, 'court.hearing-roll.view', court(COURT_ID), demo).allowed, role).toBe(false);
    }
  });
  it('is granted and ended in his own court only: another court does not exist for him', () => {
    expect(authorize(president, 'court.delegation.grant', court(OTHER_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize(president, 'court.delegation.end', { kind: 'court-delegation', courtId: OTHER_ID, ended: false }, demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
    expect(authorize({ ...president, courtId: null }, 'court.delegation.grant', court(COURT_ID), demo)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });
  it('is not ended twice', () => {
    expect(authorize(president, 'court.delegation.end', { kind: 'court-delegation', courtId: COURT_ID, ended: true }, demo)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
  });
  it('is refused to the judge of the court, whatever the resource', () => {
    const judge = { ...president, role: 'JUDGE_RAPPORTEUR' as const };
    expect(authorize(judge, 'court.delegation.grant', court(COURT_ID, [USER_ID]), demo)).toEqual({ allowed: false, reason: 'ROLE_NOT_PERMITTED' });
    expect(authorize(judge, 'court.delegation.end', { kind: 'court-delegation', courtId: COURT_ID, ended: false }, demo)).toEqual({ allowed: false, reason: 'ROLE_NOT_PERMITTED' });
  });
});

describe('deny by default', () => {
  it('refuses an unknown action', () => {
    expect(authorize(userSubject('SYSTEM_ADMIN'), 'admin.everything', undefined, demo)).toEqual({
      allowed: false,
      reason: 'UNKNOWN_ACTION',
    });
  });

  it('refuses prototype keys used as action names', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(authorize(userSubject('SYSTEM_ADMIN'), name, undefined, demo).allowed).toBe(false);
    }
  });

  it('refuses every session-bound action to an anonymous visitor', () => {
    for (const action of ACTION_CODES) {
      const rule = ACTIONS[action];
      const decision = authorize(anonymous, action, passingResource[action], demo);
      if (rule.holders === 'ANY_VISITOR') {
        expect(decision.allowed).toBe(true);
      } else {
        expect(decision).toEqual({ allowed: false, reason: 'UNAUTHENTICATED' });
      }
    }
  });

  it('refuses an action applied to the wrong kind of resource, or without its resource', () => {
    expect(authorize(userSubject('LAWYER'), 'notifications.mark-read-own', undefined, demo)).toEqual({
      allowed: false,
      reason: 'NOT_FOUND',
    });
    expect(
      authorize(userSubject('SYSTEM_ADMIN'), 'admin.accounts.create', { kind: 'notification', ownerUserId: USER_ID }, demo),
    ).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });
});

describe('resource conditions', () => {
  it("answers 'not found' for someone else's notification", () => {
    const decision = authorize(
      userSubject('LAWYER'),
      'notifications.mark-read-own',
      { kind: 'notification', ownerUserId: OTHER_ID },
      demo,
    );
    expect(decision).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });

  it('allows a role switch only to a user holding more than one role', () => {
    expect(authorize(userSubject('JUDGE_RAPPORTEUR', 1), 'account.switch-role', undefined, demo)).toEqual({
      allowed: false,
      reason: 'CONDITION_NOT_MET',
    });
    expect(authorize(userSubject('JUDGE_RAPPORTEUR', 2), 'account.switch-role', undefined, demo).allowed).toBe(true);
  });

  it('reissues an activation link only for an account not yet activated', () => {
    const decision = authorize(
      userSubject('SYSTEM_ADMIN'),
      'admin.accounts.reissue-activation',
      { kind: 'account', userId: OTHER_ID, isDemo: false, activated: true, disabled: false, role: 'LAWYER', lifecycleDemo: false },
      demo,
    );
    expect(decision).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
  });

  it('never reissues an activation link for a disabled account', () => {
    const decision = authorize(
      userSubject('SYSTEM_ADMIN'),
      'admin.accounts.reissue-activation',
      { kind: 'account', userId: OTHER_ID, isDemo: false, activated: false, disabled: true, role: 'LAWYER', lifecycleDemo: false },
      demo,
    );
    expect(decision).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
  });

  // Phase 3, شطر 5ب (decision 130).
  it('never disables the administrator\'s own account, nor withdraws his own capacity', () => {
    const self = userSubject('SYSTEM_ADMIN');
    const own = { kind: 'account', userId: self.kind === 'user' ? self.userId : '', isDemo: false, activated: true, disabled: false, role: 'SYSTEM_ADMIN', lifecycleDemo: false } as const;
    expect(authorize(self, 'admin.accounts.disable', own, demo)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
    const ownRole = { kind: 'role-assignment', roleAssignmentId: OTHER_ID, userId: own.userId, role: 'SYSTEM_ADMIN', revoked: false, barStanding: 'PRACTISING', isDemo: false, lifecycleDemo: false } as const;
    expect(authorize(self, 'admin.roles.revoke', ownRole, demo)).toEqual({ allowed: false, reason: 'CONDITION_NOT_MET' });
  });

  it('records a standing for a lawyer\'s capacity alone, still held', () => {
    const admin = userSubject('SYSTEM_ADMIN');
    const judge = { kind: 'role-assignment', roleAssignmentId: OTHER_ID, userId: OTHER_ID, role: 'JUDGE_RAPPORTEUR', revoked: false, barStanding: 'PRACTISING', isDemo: false, lifecycleDemo: false } as const;
    expect(authorize(admin, 'admin.lawyers.standing', judge, demo).allowed).toBe(false);
    expect(authorize(admin, 'admin.lawyers.standing', { ...judge, role: 'LAWYER', revoked: true }, demo).allowed).toBe(false);
    expect(authorize(admin, 'admin.lawyers.standing', { ...judge, role: 'LAWYER' }, demo).allowed).toBe(true);
  });

  it('enables an account only when it is disabled, and disables it only when it is not', () => {
    const admin = userSubject('SYSTEM_ADMIN');
    const account = { kind: 'account', userId: OTHER_ID, isDemo: false, activated: true, disabled: false, role: 'LAWYER', lifecycleDemo: false } as const;
    expect(authorize(admin, 'admin.accounts.enable', account, demo).allowed).toBe(false);
    expect(authorize(admin, 'admin.accounts.disable', { ...account, disabled: true }, demo).allowed).toBe(false);
  });
});

describe('demo tools', () => {
  it('do not exist in production mode, whoever asks', () => {
    for (const action of ['demo.accounts.list', 'demo.account.switch', 'demo.outbox.view'] as const) {
      for (const subject of [anonymous, userSubject('SYSTEM_ADMIN')]) {
        expect(authorize(subject, action, passingResource[action], production)).toEqual({
          allowed: false,
          reason: 'MODE_NOT_PERMITTED',
        });
        expect(authorize(subject, action, passingResource[action], demoNoTools)).toEqual({
          allowed: false,
          reason: 'MODE_NOT_PERMITTED',
        });
      }
    }
  });

  it('switch only to an account flagged as a demo account, answering "not found" otherwise', () => {
    expect(
      authorize(anonymous, 'demo.account.switch', { kind: 'demo-account', userId: OTHER_ID, isDemo: false }, demo),
    ).toEqual({ allowed: false, reason: 'NOT_FOUND' });
  });
});

describe('permanent invariants (kept in every phase)', () => {
  const caseActions = Object.keys(ACTIONS).filter((a) => a.startsWith('case.'));

  it('the system administrator and the rules validator never read case content', () => {
    expect(caseActions.length).toBeGreaterThan(0);
    for (const role of ['SYSTEM_ADMIN', 'RULES_LEGAL_VALIDATOR'] as const) {
      for (const action of caseActions) {
        const resource = counselledCase;
        expect(authorize(userSubject(role), action, resource, demo).allowed).toBe(false);
      }
    }
  });

  it('the system administrator and the rules validator meet a file that does not exist, even as its expert or its summons holder (independent review IR-44)', () => {
    // A relation the file's snapshot grants by user alone, whatever the role: the guard of these two roles
    // must answer before it, as for a file they do not know, never «not permitted».
    const related: Resource = {
      kind: 'case',
      snapshot: { ...counselledCase.snapshot, expertUserId: USER_ID, summonsCodeHolderUserIds: [USER_ID] },
    };
    for (const role of ['SYSTEM_ADMIN', 'RULES_LEGAL_VALIDATOR'] as const) {
      const subject = userSubject(role) as UserSubject;
      expect(knowsCase(subject, related.snapshot), role).toBe(false);
      for (const action of caseActions) {
        expect(authorize(subject, action, related, demo), `${role} ${action}`).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      }
      expect(availableActions(subject, related, demo), role).toEqual([]);
    }
  });

  it('availableActions never contains an action that authorize would refuse', () => {
    const resources: (Resource | undefined)[] = [undefined, ...Object.values(passingResource)];
    for (const role of ROLE_CODES) {
      for (const context of [demo, demoNoTools, production]) {
        for (const resource of resources) {
          for (const subject of [userSubject(role, 1), userSubject(role, 2), anonymous]) {
            for (const rule of availableActions(subject, resource, context)) {
              expect(authorize(subject, rule.code, resource, context).allowed).toBe(true);
            }
          }
        }
      }
    }
  });

  it('every action declares its level, its three confirmation lines and a legal basis', () => {
    for (const action of Object.keys(ACTIONS)) {
      const rule = ACTIONS[action];
      if (!rule) throw new Error(action);
      expect(['HUMAN_DECISION', 'SCRIPT', 'AI_ASSIST']).toContain(rule.level);
      expect(rule.labelKey).toBe(`actions.${action}.label`);
      expect(rule.effectKey).toBe(`actions.${action}.effect`);
      expect(rule.notifiedKey).toBe(`actions.${action}.notified`);
      expect(resolveLegalBasis(rule, passingResource[action])).toBeDefined();
    }
  });
});

describe('legal basis of account creation (Law 58.25)', () => {
  const basisOf = (role: RoleCode) =>
    resolveLegalBasis(ACTIONS['admin.accounts.create'], { kind: 'account-draft', role });

  it('rests on article 624 for users of the information system', () => {
    for (const role of ['CLERK_REGISTRATION', 'JUDGE_RAPPORTEUR', 'PUBLIC_PROSECUTOR', 'SYSTEM_ADMIN'] as const) {
      expect(basisOf(role)).toEqual({ kind: 'LAW', law: '58.25', articles: [624] });
    }
  });

  it('rests on article 625 for professional accounts', () => {
    for (const role of ['LAWYER', 'LAWYER_ASSISTANT', 'BAILIFF', 'EXPERT'] as const) {
      expect(basisOf(role)).toEqual({ kind: 'LAW', law: '58.25', articles: [625] });
    }
  });

  it('rests on article 626 for public-law persons and 627 for private-law persons', () => {
    expect(basisOf('PUBLIC_ADMIN_SUPERVISOR')).toEqual({ kind: 'LAW', law: '58.25', articles: [626] });
    expect(basisOf('STATE_JUDICIAL_AGENT')).toEqual({ kind: 'LAW', law: '58.25', articles: [626] });
    expect(basisOf('LITIGANT')).toEqual({ kind: 'LAW', law: '58.25', articles: [627] });
    expect(basisOf('GARNISHEE_BANK')).toEqual({ kind: 'LAW', law: '58.25', articles: [627] });
  });

  it('assigns a basis group to every role', () => {
    for (const role of ROLE_CODES) {
      expect(['INTERNAL', 'PROFESSIONAL', 'PUBLIC_PERSON', 'PRIVATE_PERSON']).toContain(ROLES[role].accountBasis);
    }
  });
});

describe('stored time-limit status (review P1-S-02)', () => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);
  const now = new Date();
  it('keeps a limit recorded ELAPSED elapsed, even before its end', () => {
    expect(deadlineState([{ code: 'APPEAL', partyId: 'p', endsAt: future, status: 'ELAPSED' }], 'APPEAL', 'p', now)).toBe('ELAPSED');
  });
  it('reads a running limit against its end', () => {
    expect(deadlineState([{ code: 'APPEAL', partyId: 'p', endsAt: future }], 'APPEAL', 'p', now)).toBe('OPEN');
    expect(deadlineState([{ code: 'APPEAL', partyId: 'p', endsAt: past, status: 'RUNNING' }], 'APPEAL', 'p', now)).toBe('ELAPSED');
  });
  it('treats a limit met or closed as neither open nor absent', () => {
    expect(deadlineState([{ code: 'APPEAL', partyId: 'p', endsAt: future, status: 'MET' }], 'APPEAL', 'p', now)).toBe('CLOSED');
    expect(deadlineState([], 'APPEAL', 'p', now)).toBe('ABSENT');
  });
});

describe('holdsActionRole (lot 4b)', () => {
  it('answers whether the role may hold the action, the resource aside, and refuses an unknown action and a visitor', () => {
    expect(holdsActionRole(userSubject('JUDGE_RAPPORTEUR'), 'case.file.open')).toBe(true);
    expect(holdsActionRole(userSubject('COUNSELLOR_RAPPORTEUR'), 'case.file.open')).toBe(true);
    for (const role of ['LAWYER', 'PANEL_PRESIDENT', 'CLERK_REGISTRATION', 'SYSTEM_ADMIN'] as const) {
      expect(holdsActionRole(userSubject(role), 'case.file.open'), role).toBe(false);
    }
    expect(holdsActionRole(userSubject('JUDGE_RAPPORTEUR'), 'no.such.action')).toBe(false);
    expect(holdsActionRole({ kind: 'anonymous' }, 'case.file.open')).toBe(false);
  });
});

// Review of شطر 5ب, F3-R-07: in the demo environment, the lifecycle acts touch only the demo accounts open to them.
describe('the lifecycle acts on demo accounts (F3-R-07)', () => {
  const admin = { kind: 'user', userId: '99999999-9999-4999-8999-999999999999', role: 'SYSTEM_ADMIN', roleAssignmentId: '99999999-9999-4999-8999-999999999998', courtId: null, panelId: null, organizationId: null, isDemoAccount: true, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' } as const;
  const role = { kind: 'role-assignment', roleAssignmentId: '88888888-8888-4888-8888-888888888888', userId: '77777777-7777-4777-8777-777777777777', role: 'CLERK_HEARING', revoked: false, barStanding: 'PRACTISING', isDemo: true, lifecycleDemo: false } as const;
  const context = { mode: 'demo', demoToolsEnabled: true } as const;
  it('refuses a demo account not open to them, in the demo environment alone', () => {
    expect(authorize(admin, 'admin.roles.revoke', role, context).allowed).toBe(false);
    expect(authorize(admin, 'admin.roles.revoke', { ...role, lifecycleDemo: true }, context).allowed).toBe(true);
    expect(authorize(admin, 'admin.roles.revoke', { ...role, isDemo: false }, context).allowed).toBe(true);
    expect(authorize(admin, 'admin.roles.revoke', role, { mode: 'production', demoToolsEnabled: false }).allowed).toBe(true);
  });
});
