// Memo row 2 and contract §13 item 5: the refusal matrix over the endpoint
// registry. Every endpoint of ENDPOINTS is called
//   (a) without the access cookie,
//   (b) past the gate without a session,
//   (c) with a pending session (before the second factor, and before role selection),
//   (d) with an active session for each of the 26 roles (and a user holding two roles),
// and the answer is compared with the expectation written below, which states
// contract §6 independently of the registry and of the core's action table.
// Every expected refusal must leave an access.denied event naming its step.
// The set of endpoints usable without a session must equal an explicit
// allow-list, and every non-GET endpoint must append an event on success
// (an endpoint without a success fixture fails the test).
// Phase 1 adds the endpoints of a case file: the matrix file belongs to the
// court of the test users, has no counsel, no panel and no rapporteur, so that
// only the court's own staff are related to it (interface book).
// Phase 2 adds the filing path: the draft and its payment belong to a lawyer
// of the fixtures, so that every other holder of the action meets a draft that
// does not exist (404) and every other role is refused the action (403).
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROLE_CODES, moroccoCalendarDate, moroccoDay, type RoleCode } from '@mahkama/core';
import { accountDraft, activationLinkFor, adminSession, createAccount, emailIds } from '../helpers/admin';
import { accessCode, login, startLogin, visitor, wrongCode } from '../helpers/auth';
import { hearingToPreside, openExpertMission } from '../helpers/cases';
import { measurementUnderWay, summaryOfFile } from '../helpers/ai-fixtures';
import { capturingEvents, count, notificationsOf, sql, type EventRow } from '../helpers/db';
import {
  createCaseFile,
  createCourt,
  createHearing,
  createOrganization,
  createUser,
  newEmail,
  newPassword,
  theCourt,
  userIdByEmail,
  type CaseFileFixture,
  type TestUser,
} from '../helpers/factories';
import { Client, describeResponse, loadEndpoints, routePattern, type ApiResponse, type EndpointEntry } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { trackSensitive } from '../helpers/sensitive';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { createDraft, fileCase, giveSigningSecret, openPayment, prepareDraft, sign, upload } from '../helpers/filings';
import { MODEL_CASE, COMMERCIAL_PAYMENT, PUBLIC_DEFENDANT_CASE, PUBLIC_ESTABLISHMENT, withParties } from '../acceptance/model-case-filing.fixture';
import { pdfBytes } from '../helpers/samples';
import { setAiFunctionForTests } from '@/server/ai/functions';
import { storeDocument } from '@/server/documents/service';
import { setOutboundTransportForTests } from '@/server/outbound/client';

const ENDPOINTS: readonly EndpointEntry[] = await loadEndpoints();
const keyOf = (e: EndpointEntry) => `${e.method} ${routePattern(e.module)}`;

/** A lawyer of a firm, recently re-authenticated, and an assistant of the same firm (lot 4ي). */
async function officeCast() {
  const organizationId = await createOrganization('LAW_FIRM');
  const lawyer = await createUser({ roles: [{ role: 'LAWYER', organizationId }] });
  const assistant = await createUser({ roles: [{ role: 'LAWYER_ASSISTANT', organizationId }] });
  const client = await login(lawyer);
  await client.csrf();
  await client.post('/api/v1/auth/reauth', { password: lawyer.password });
  return { client, lawyer, assistant };
}

/** A fictitious provider's key (Phase 8, lot 8أ), and a key of the settings: no request of these probes leaves the platform. */
const aiKeyValue = () => `sk-test-${randomBytes(20).toString('hex')}`;
async function aiKeyRow(client: Client): Promise<string> {
  setOutboundTransportForTests(() => Promise.resolve(new Response('{}', { status: 503 })));
  const res = await client.post('/api/v1/admin/ai/keys', { provider: 'DEEPSEEK', label: 'مفتاح', key: aiKeyValue(), dailyCap: 10 });
  return (res.data as { keyId: string }).keyId;
}
/** A far past hour of its own for each outage the probes record, so that two never overlap (lot «سجل الأعطال والشهادة الورقية»). */
const pastHour = () => new Date(Date.now() - (200 + Math.floor(Math.random() * 20_000)) * 3_600_000 * 24 + Math.floor(Math.random() * 20) * 3_600_000);
/** An outage written by the owner connection: ended an hour after its start, or ongoing since a minute ago. */
async function outageRow(ongoing: boolean): Promise<string> {
  const admin = await createUser({ roles: ['SYSTEM_ADMIN'], isDemo: false });
  const start = ongoing ? new Date(Date.now() - 60_000) : pastHour();
  const rows = await sql<{ id: string }>(
    `INSERT INTO "PlatformOutage" (id, "startedAt", "endedAt", "recordedByUserId", "recordedAt", "endedByUserId", "endRecordedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, now(), $4, $5) RETURNING id`,
    [start, ongoing ? null : new Date(start.getTime() + 3_600_000), admin.id, ongoing ? null : admin.id, ongoing ? null : new Date()],
  );
  return rows[0]!.id;
}

// ---------------------------------------------------------------------------
// Subjects

type SubjectKind =
  | { readonly kind: 'no-access' }
  | { readonly kind: 'visitor' }
  | { readonly kind: 'pending-second-factor' }
  | { readonly kind: 'pending-role' }
  | { readonly kind: 'active'; readonly role: RoleCode; readonly roleCount: 1 | 2 };

interface Subject {
  readonly label: string;
  readonly is: SubjectKind;
  readonly hasSession: boolean;
}

const SUBJECTS: readonly Subject[] = [
  { label: 'without the access cookie', is: { kind: 'no-access' }, hasSession: false },
  { label: 'past the gate, without a session', is: { kind: 'visitor' }, hasSession: false },
  { label: 'with a session waiting for the second factor', is: { kind: 'pending-second-factor' }, hasSession: true },
  { label: 'with a session waiting for role selection', is: { kind: 'pending-role' }, hasSession: true },
  ...ROLE_CODES.map(
    (role): Subject => ({ label: `with an active session as ${role}`, is: { kind: 'active', role, roleCount: 1 }, hasSession: true }),
  ),
  {
    label: 'with an active session of a user holding two roles',
    is: { kind: 'active', role: 'JUDGE_RAPPORTEUR', roleCount: 2 },
    hasSession: true,
  },
];

// ---------------------------------------------------------------------------
// Expected answers (contract §6), written out independently

type Expectation = { readonly usable: true } | { readonly status: number; readonly code: string | null; readonly step?: string };

const USABLE: Expectation = { usable: true };
const GATE: Expectation = { status: 401, code: 'ACCESS_CODE_REQUIRED', step: 'GATE' };
const SESSION: Expectation = { status: 401, code: 'SESSION_REQUIRED', step: 'SESSION' };
const FORBIDDEN: Expectation = { status: 403, code: 'FORBIDDEN', step: 'AUTHZ' };
const REAUTH: Expectation = { status: 403, code: 'REAUTH_REQUIRED', step: 'REAUTH' };
const UNKNOWN_PATH: Expectation = { status: 404, code: 'NOT_FOUND' };
/** a resource the subject is not related to: the same answer as an unknown one */
const UNRELATED: Expectation = { status: 404, code: 'NOT_FOUND' };
const NOT_PERMITTED: Expectation = { status: 403, code: 'FORBIDDEN', step: 'AUTHZ' };
const HEALTHY: Expectation = { status: 200, code: null };

const none = (s: Subject) => s.is.kind === 'no-access';
const active = (s: Subject) => s.is.kind === 'active';
const admin = (s: Subject) => s.is.kind === 'active' && s.is.role === 'SYSTEM_ADMIN';

/** gate-level: anyone past the gate, with or without a session */
const gateLevel = (s: Subject): Expectation => (none(s) ? GATE : USABLE);
/** session-level: an active session of any role */
const anyActive = (s: Subject): Expectation => (none(s) ? GATE : active(s) ? USABLE : SESSION);
/** administrator only (no re-authentication needed) */
const adminOnly = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : admin(s) ? USABLE : FORBIDDEN);
/** administrator only, after a recent re-authentication (the matrix sessions have none) */
const adminWithReauth = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : admin(s) ? REAUTH : FORBIDDEN);

/** The staff of the file's court, related to every file of that court (interface book). */
const COURT_STAFF: readonly RoleCode[] = [
  'COURT_PRESIDENT',
  'ENFORCEMENT_JUDGE',
  'CLERK_REGISTRATION',
  'CLERK_CASHIER',
  'CLERK_NOTIFICATION',
  'CLERK_HEARING',
  'CLERK_COPIES_ENFORCEMENT',
  'CHIEF_CLERK',
];
const staff = (s: Subject) => s.is.kind === 'active' && s.is.roleCount === 1 && COURT_STAFF.includes(s.is.role);
/** reading the file: its court's staff; anyone else meets a file that does not exist */
const caseRead = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : staff(s) ? USABLE : UNRELATED);
/** stamping a file already in preparation: refused to its staff, unknown to the others */
const caseStamp = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : staff(s) ? NOT_PERMITTED : UNRELATED);
/** opening a file from «ملفات جديدة» (lot 4a): its rapporteur only; anyone else, its staff included, meets a file that does not exist */
const caseOpen = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : UNRELATED);
/** an action of these roles only, with no resource: usable by them, refused to the others */
const rolesOnly = (roles: readonly RoleCode[]) => (s: Subject): Expectation =>
  none(s) ? GATE : !active(s) ? SESSION : s.is.kind === 'active' && s.is.roleCount === 1 && roles.includes(s.is.role) ? USABLE : FORBIDDEN;
/** a draft or a payment of someone else: unknown to the holders of the action, refused to the others */
const someoneElses = (holders: readonly RoleCode[]) => (s: Subject): Expectation =>
  none(s) ? GATE : !active(s) ? SESSION : s.is.kind === 'active' && s.is.roleCount === 1 && holders.includes(s.is.role) ? UNRELATED : FORBIDDEN;
// Decision 120: the litigant without a lawyer files from his own account; the register lookup stays
// the lawyer's and the registry office's (phase-2 memo, row 40).
const FILERS: readonly RoleCode[] = ['LAWYER', 'LITIGANT', 'CLERK_REGISTRATION'];
// Lot 4ي (decision 154): the assistant prepares a draft for a lawyer who delegated him; he never pays nor submits. Here nobody did.
const PREPARERS: readonly RoleCode[] = [...FILERS, 'LAWYER_ASSISTANT'];
const BRIEF_DRAFTERS: readonly RoleCode[] = ['LAWYER', 'LAWYER_ASSISTANT', 'CLERK_REGISTRATION'];
// Phase 3, lot 7: the litigant's space, and the space of public-law persons (decision 144).
const holds = (s: Subject, roles: readonly RoleCode[]) => s.is.kind === 'active' && s.is.roleCount === 1 && roles.includes(s.is.role);
/** an act of these roles after a recent re-authentication (the matrix sessions have none) */
const rolesWithReauth = (roles: readonly RoleCode[]) => (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : holds(s, roles) ? REAUTH : FORBIDDEN);
/** an act of these roles on a resource the probe names at random: unknown to them, refused to the others */
const unknownTo = (roles: readonly RoleCode[]) => (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : holds(s, roles) ? UNRELATED : FORBIDDEN);
const ORGANISATION_STAFF: readonly RoleCode[] = ['PUBLIC_ADMIN_SUPERVISOR', 'PUBLIC_ADMIN_LITIGATION', 'STATE_JUDICIAL_AGENT'];
/** the allocation of a file: unknown to the supervisor (the probe names none of his), refused to the staff without the deputy's capacity and to the others */
const allocation = (s: Subject): Expectation => (none(s) ? GATE : !active(s) ? SESSION : holds(s, ['PUBLIC_ADMIN_SUPERVISOR']) ? UNRELATED : FORBIDDEN);
const REGISTER_READERS: readonly RoleCode[] = ['LAWYER', 'CLERK_REGISTRATION'];
/** a brief's draft in the matrix file (lot 4ب): its registration clerk may draft on paper; a lawyer not counsel there meets no file */
const briefDraftCreate = (s: Subject): Expectation =>
  none(s) ? GATE : !active(s) ? SESSION : holds(s, ['CLERK_REGISTRATION']) ? USABLE : holds(s, ['LAWYER', 'LAWYER_ASSISTANT']) ? UNRELATED : FORBIDDEN;

const EXPECTED: Readonly<Record<string, (s: Subject) => Expectation>> = {
  'GET /healthz': () => HEALTHY,
  'POST /api/v1/access': () => USABLE,
  'GET /api/v1/csrf': () => USABLE,
  'POST /api/v1/auth/login': gateLevel,
  'POST /api/v1/auth/second-factor': (s) => (none(s) ? GATE : s.is.kind === 'pending-second-factor' ? USABLE : SESSION),
  'POST /api/v1/auth/second-factor/resend': (s) => (none(s) ? GATE : s.is.kind === 'pending-second-factor' ? USABLE : SESSION),
  'POST /api/v1/auth/role': (s) => {
    if (none(s)) return GATE;
    if (s.is.kind === 'pending-role') return USABLE;
    if (s.is.kind === 'active') return s.is.roleCount > 1 ? USABLE : FORBIDDEN;
    return SESSION;
  },
  'POST /api/v1/auth/logout': (s) => (none(s) ? GATE : s.hasSession ? USABLE : SESSION),
  'POST /api/v1/auth/reauth': anyActive,
  'POST /api/v1/auth/activate': gateLevel,
  'GET /api/v1/notifications': anyActive,
  'POST /api/v1/notifications/:id/read': anyActive,
  'POST /api/v1/preferences': gateLevel,
  'GET /api/v1/admin/accounts': adminOnly,
  'POST /api/v1/admin/accounts': adminWithReauth,
  'POST /api/v1/admin/accounts/:id/activation': adminWithReauth,
  // Phase 3, شطر 5ب: the account's lifecycle (decision 130).
  'POST /api/v1/admin/accounts/:id/disable': adminWithReauth,
  'POST /api/v1/admin/accounts/:id/enable': adminWithReauth,
  'POST /api/v1/admin/roles/:id/revoke': adminWithReauth,
  'POST /api/v1/admin/roles/:id/standing': adminWithReauth,
  // Phase 4, lot 4ي: «حساب المكتب». The assistant and the delegation are named at random; no lawyer delegated the matrix's assistant.
  'POST /api/v1/admin/roles/:id/firm': adminWithReauth,
  'POST /api/v1/office/delegations': unknownTo(['LAWYER']),
  'POST /api/v1/office/delegations/:delegationId/end': unknownTo(['LAWYER']),
  'POST /api/v1/filings/prepared': rolesOnly([]),
  // Phase 8, lot 8أ: the settings of the AI layer (decision 302).
  'POST /api/v1/admin/ai/keys': adminWithReauth,
  'POST /api/v1/admin/ai/keys/:id/replace': adminWithReauth,
  'POST /api/v1/admin/ai/keys/:id/settings': adminWithReauth,
  'POST /api/v1/admin/ai/keys/:id/delete': adminWithReauth,
  'POST /api/v1/admin/ai/keys/:id/test': adminWithReauth,
  'POST /api/v1/admin/ai/assignments': adminWithReauth,
  'POST /api/v1/admin/ai/functions/:code/trial': adminWithReauth,
  'POST /api/v1/admin/ai/functions/:code/activate': adminWithReauth,
  'POST /api/v1/admin/ai/functions/:code/deactivate': adminWithReauth,
  'POST /api/v1/admin/ai/user-cap': adminWithReauth,
  'POST /api/v1/admin/ai/functions/:code/measurements': adminWithReauth,
  'POST /api/v1/admin/ai/measurements/:id/next': adminWithReauth,
  'POST /api/v1/admin/ai/measurements/:id/assess': adminWithReauth,
  // Lot «سجل الأعطال والشهادة الورقية»: the outage register (decision 111).
  'POST /api/v1/admin/outages': adminWithReauth,
  'POST /api/v1/admin/outages/:id/end': adminWithReauth,
  'POST /api/v1/admin/outages/:id/bulletin': adminWithReauth,
  'GET /api/v1/public/case-status': gateLevel,
  'GET /api/v1/public/hearings': gateLevel,
  'POST /api/v1/account/contact/verify': rolesOnly(['LITIGANT']),
  'POST /api/v1/account/contact/verify/confirm': rolesOnly(['LITIGANT']),
  'POST /api/v1/account/contact/change': rolesWithReauth(['LITIGANT']),
  'POST /api/v1/account/contact/change/confirm': rolesWithReauth(['LITIGANT']),
  'POST /api/v1/account/e-service': rolesWithReauth(['LITIGANT']),
  'POST /api/v1/organization/units': rolesOnly(['PUBLIC_ADMIN_SUPERVISOR']),
  'POST /api/v1/organization/staff/:roleAssignmentId': unknownTo(['PUBLIC_ADMIN_SUPERVISOR']),
  'POST /api/v1/organization/allocations': allocation,
  'POST /api/v1/organization/contacts': rolesWithReauth(['PUBLIC_ADMIN_SUPERVISOR']),
  'POST /api/v1/organization/contacts/:contactId/confirm': unknownTo(['PUBLIC_ADMIN_SUPERVISOR']),
  'GET /api/v1/organization/files': rolesOnly(ORGANISATION_STAFF),
  'GET /api/v1/cases/:caseId/available-actions': caseRead,
  'POST /api/v1/cases/:caseId/actions/:action': caseStamp,
  // Phase 3, lot 6أ: an envelope exists only for its bailiff; for every other subject, the bailiff of the matrix
  // included, it is unknown.
  'POST /api/v1/envelopes/:envelopeId/actions/:action': caseOpen,
  // Lot 6ب-2: the scan of the certificate, filed on the bailiff's envelope (decision 142).
  'POST /api/v1/envelopes/:envelopeId/uploads/:action': caseOpen,
  'GET /api/v1/envelopes/:envelopeId/document': caseOpen,
  'GET /api/v1/envelopes/:envelopeId/attachments/:documentId': caseOpen,
  // Lot 4هـ: an expert's mission and his report's draft are unknown to anyone but him, the staff of the court included.
  'GET /api/v1/expert/missions/:caseId/documents/:documentId': caseOpen,
  'POST /api/v1/expert/missions/:caseId/report-drafts': caseOpen,
  'POST /api/v1/report-drafts/:draftId/text': caseOpen,
  'POST /api/v1/report-drafts/:draftId/main': caseOpen,
  'POST /api/v1/report-drafts/:draftId/annexes': caseOpen,
  'POST /api/v1/report-drafts/:draftId/annexes/:annexId/remove': caseOpen,
  'GET /api/v1/cases/:caseId/documents/:documentId/file': caseRead,
  'GET /api/v1/cases/:caseId/documents/:documentId/signatures': caseRead,
  // Phase 4, lot 4ك: the file is downloaded by the side of a party, and the private notes are the judges' of the file: neither exists
  // for the staff of the court, nor for anyone else here.
  'GET /api/v1/cases/:caseId/archive': caseOpen,
  'POST /api/v1/cases/:caseId/judge-notes': caseOpen,
  // Phase 8, lot 8ب: the summary of a file is its rapporteur's, none of the matrix's subjects.
  'POST /api/v1/cases/:caseId/ai/summary': caseOpen,
  'POST /api/v1/cases/:caseId/ai/summary/:proposalId/close': caseOpen,
  'POST /api/v1/cases/:caseId/uploads/:action': caseStamp,
  'POST /api/v1/cases/:caseId/open': caseOpen,
  // Phase 4, lot 4ب: «الإدلاء بالنيابة» from the lawyer's space; a brief's draft by whoever may file one in the file (on
  // the matrix file the registration clerk of its court; the lawyer, not counsel there, meets a file that does not
  // exist); a draft named at random is unknown to the drafters, refused to the others; a brief named at random is unknown.
  'POST /api/v1/appearances': rolesOnly(['LAWYER']),
  'POST /api/v1/cases/:caseId/brief-drafts': briefDraftCreate,
  'GET /api/v1/brief-drafts/:draftId': unknownTo(BRIEF_DRAFTERS),
  'POST /api/v1/brief-drafts/:draftId/text': unknownTo(BRIEF_DRAFTERS),
  'POST /api/v1/brief-drafts/:draftId/claims': unknownTo(BRIEF_DRAFTERS),
  'POST /api/v1/brief-drafts/:draftId/main': unknownTo(BRIEF_DRAFTERS),
  'POST /api/v1/brief-drafts/:draftId/exhibits': unknownTo(BRIEF_DRAFTERS),
  'POST /api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove': unknownTo(BRIEF_DRAFTERS),
  'GET /api/v1/cases/:caseId/briefs/:briefId': caseOpen,
  'POST /api/v1/filings': rolesOnly(['LAWYER', 'LITIGANT']),
  'POST /api/v1/filings/paper': rolesOnly(['CLERK_REGISTRATION']),
  'GET /api/v1/filings/:draftId': someoneElses(PREPARERS),
  'POST /api/v1/filings/:draftId': someoneElses(PREPARERS),
  'POST /api/v1/filings/:draftId/application-text': someoneElses(PREPARERS),
  'POST /api/v1/filings/:draftId/documents': someoneElses(PREPARERS),
  'POST /api/v1/filings/:draftId/documents/:documentId': someoneElses(PREPARERS),
  'GET /api/v1/filings/:draftId/documents/:documentId/file': someoneElses(PREPARERS),
  'POST /api/v1/filings/:draftId/payment': someoneElses(FILERS),
  'POST /api/v1/filings/:draftId/submit': someoneElses(FILERS),
  'POST /api/v1/payments/:intentId/outcome': someoneElses(FILERS),
  'GET /api/v1/registers/commercial': rolesOnly(REGISTER_READERS),
  // Phase 3: the president's delegation (decision 87). The probe names a deputy who is no judge
  // (422 past every check); the delegation to end is of another court, unknown to the president.
  'POST /api/v1/court/delegations': rolesOnly(['COURT_PRESIDENT']),
  'POST /api/v1/court/delegations/:delegationId/end': someoneElses(['COURT_PRESIDENT']),
  // Phase 5, lot 5أ: a hearing named at random is unknown to whoever presides over one, refused to the others.
  'POST /api/v1/court/hearings/:hearingId/composition': unknownTo(['PANEL_PRESIDENT', 'JUDGE_IN_CHARGE']),
  'POST /api/v1/court/hearings/:hearingId/mode': unknownTo(['PANEL_PRESIDENT', 'JUDGE_IN_CHARGE']),
  'GET /api/demo/outbox': gateLevel,
  'GET /api/demo/accounts': gateLevel,
  'POST /api/demo/switch-account': gateLevel,
  'GET /api/*': () => UNKNOWN_PATH,
  'POST /api/*': () => UNKNOWN_PATH,
};

/** Usable without a session (answer (b) is no gate or session refusal). */
const USABLE_WITHOUT_SESSION = [
  'GET /healthz',
  'POST /api/v1/access',
  'GET /api/v1/csrf',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/activate',
  'POST /api/v1/preferences',
  'GET /api/v1/public/case-status',
  'GET /api/v1/public/hearings',
  'GET /api/demo/outbox',
  'GET /api/demo/accounts',
  'POST /api/demo/switch-account',
  'GET /api/*',
  'POST /api/*',
].sort();

/** Usable without the access cookie (answer (a) is no gate refusal). */
const USABLE_WITHOUT_ACCESS_COOKIE = ['GET /healthz', 'POST /api/v1/access', 'GET /api/v1/csrf', 'GET /api/*', 'POST /api/*'].sort();

/** The access kind each endpoint must declare in the registry. */
const EXPECTED_ACCESS: Readonly<Record<string, { kinds: readonly string[]; action?: string; states?: readonly string[] }>> = {
  'GET /healthz': { kinds: ['public'] },
  'POST /api/v1/access': { kinds: ['pre-gate'] },
  'GET /api/v1/csrf': { kinds: ['pre-gate'] },
  'POST /api/v1/auth/login': { kinds: ['gate'] },
  'POST /api/v1/auth/second-factor': { kinds: ['pending-session'], states: ['PENDING_SECOND_FACTOR'] },
  'POST /api/v1/auth/second-factor/resend': { kinds: ['pending-session'], states: ['PENDING_SECOND_FACTOR'] },
  'POST /api/v1/auth/role': { kinds: ['pending-session', 'action'] },
  'POST /api/v1/auth/logout': { kinds: ['session', 'pending-session'] },
  'POST /api/v1/auth/reauth': { kinds: ['action'], action: 'account.view-own' },
  'POST /api/v1/auth/activate': { kinds: ['gate'] },
  'GET /api/v1/notifications': { kinds: ['action'], action: 'notifications.view-own' },
  'POST /api/v1/notifications/:id/read': { kinds: ['action'], action: 'notifications.mark-read-own' },
  'POST /api/v1/preferences': { kinds: ['gate'] },
  'GET /api/v1/admin/accounts': { kinds: ['action'], action: 'admin.accounts.list' },
  'POST /api/v1/admin/accounts': { kinds: ['action'], action: 'admin.accounts.create' },
  'POST /api/v1/admin/accounts/:id/activation': { kinds: ['action'], action: 'admin.accounts.reissue-activation' },
  'POST /api/v1/admin/accounts/:id/disable': { kinds: ['action'], action: 'admin.accounts.disable' },
  'POST /api/v1/admin/accounts/:id/enable': { kinds: ['action'], action: 'admin.accounts.enable' },
  'POST /api/v1/admin/roles/:id/revoke': { kinds: ['action'], action: 'admin.roles.revoke' },
  'POST /api/v1/admin/roles/:id/standing': { kinds: ['action'], action: 'admin.lawyers.standing' },
  'POST /api/v1/admin/roles/:id/firm': { kinds: ['action'], action: 'admin.lawyers.firm' },
  'POST /api/v1/office/delegations': { kinds: ['action'], action: 'office.assistant.delegate' },
  'POST /api/v1/office/delegations/:delegationId/end': { kinds: ['action'], action: 'office.delegation.end' },
  'POST /api/v1/filings/prepared': { kinds: ['action'], action: 'filing.draft.prepare' },
  'POST /api/v1/admin/ai/keys': { kinds: ['action'], action: 'admin.ai.key.add' },
  'POST /api/v1/admin/ai/keys/:id/replace': { kinds: ['action'], action: 'admin.ai.key.replace' },
  'POST /api/v1/admin/ai/keys/:id/settings': { kinds: ['action'], action: 'admin.ai.key.settings' },
  'POST /api/v1/admin/ai/keys/:id/delete': { kinds: ['action'], action: 'admin.ai.key.delete' },
  'POST /api/v1/admin/ai/keys/:id/test': { kinds: ['action'], action: 'admin.ai.key.test' },
  'POST /api/v1/admin/ai/assignments': { kinds: ['action'], action: 'admin.ai.assignment.set' },
  'POST /api/v1/admin/ai/functions/:code/trial': { kinds: ['action'], action: 'admin.ai.trial.run' },
  'POST /api/v1/admin/ai/functions/:code/activate': { kinds: ['action'], action: 'admin.ai.function.activate' },
  'POST /api/v1/admin/ai/functions/:code/deactivate': { kinds: ['action'], action: 'admin.ai.function.deactivate' },
  'POST /api/v1/admin/ai/user-cap': { kinds: ['action'], action: 'admin.ai.user-cap.set' },
  'POST /api/v1/admin/ai/functions/:code/measurements': { kinds: ['action'], action: 'admin.ai.measurement.run' },
  'POST /api/v1/admin/ai/measurements/:id/next': { kinds: ['action'], action: 'admin.ai.measurement.run' },
  'POST /api/v1/admin/ai/measurements/:id/assess': { kinds: ['action'], action: 'admin.ai.measurement.assess' },
  'POST /api/v1/admin/outages': { kinds: ['action'], action: 'admin.outages.record' },
  'POST /api/v1/admin/outages/:id/end': { kinds: ['action'], action: 'admin.outages.end' },
  'POST /api/v1/admin/outages/:id/bulletin': { kinds: ['action'], action: 'admin.outages.bulletin' },
  'GET /api/v1/public/case-status': { kinds: ['gate'] },
  'POST /api/v1/account/contact/verify': { kinds: ['action'], action: 'litigant.verify-contact' },
  'POST /api/v1/account/contact/verify/confirm': { kinds: ['action'], action: 'litigant.verify-contact' },
  'POST /api/v1/account/contact/change': { kinds: ['action'], action: 'litigant.change-contact' },
  'POST /api/v1/account/contact/change/confirm': { kinds: ['action'], action: 'litigant.change-contact' },
  'POST /api/v1/account/e-service': { kinds: ['action'], action: 'litigant.accept-e-service' },
  'POST /api/v1/organization/units': { kinds: ['action'], action: 'organization.units.manage' },
  'POST /api/v1/organization/staff/:roleAssignmentId': { kinds: ['action'], action: 'organization.staff.manage' },
  'POST /api/v1/organization/allocations': { kinds: ['action'], action: 'organization.case.allocate' },
  'POST /api/v1/organization/contacts': { kinds: ['action'], action: 'organization.contacts.manage' },
  'POST /api/v1/organization/contacts/:contactId/confirm': { kinds: ['action'], action: 'organization.contacts.manage' },
  'GET /api/v1/organization/files': { kinds: ['action'], action: 'organization.space.view' },
  'GET /api/v1/public/hearings': { kinds: ['gate'] },
  'GET /api/v1/cases/:caseId/available-actions': { kinds: ['action'], action: 'case.actions.list' },
  'POST /api/v1/cases/:caseId/actions/:action': { kinds: ['named-action'] },
  'POST /api/v1/envelopes/:envelopeId/actions/:action': { kinds: ['named-action'] },
  'POST /api/v1/envelopes/:envelopeId/uploads/:action': { kinds: ['named-action'] },
  'GET /api/v1/envelopes/:envelopeId/document': { kinds: ['action'], action: 'envelope.view' },
  'GET /api/v1/envelopes/:envelopeId/attachments/:documentId': { kinds: ['action'], action: 'envelope.view' },
  'GET /api/v1/expert/missions/:caseId/documents/:documentId': { kinds: ['action'], action: 'case.mission.document.read' },
  'POST /api/v1/expert/missions/:caseId/report-drafts': { kinds: ['action'], action: 'case.mission.report-draft.create' },
  'POST /api/v1/report-drafts/:draftId/text': { kinds: ['action'], action: 'case.mission.report-draft.edit' },
  'POST /api/v1/report-drafts/:draftId/main': { kinds: ['action'], action: 'case.mission.report-draft.edit' },
  'POST /api/v1/report-drafts/:draftId/annexes': { kinds: ['action'], action: 'case.mission.report-draft.edit' },
  'POST /api/v1/report-drafts/:draftId/annexes/:annexId/remove': { kinds: ['action'], action: 'case.mission.report-draft.edit' },
  'GET /api/v1/cases/:caseId/documents/:documentId/file': { kinds: ['action'], action: 'case.document.read' },
  'GET /api/v1/cases/:caseId/documents/:documentId/signatures': { kinds: ['action'], action: 'case.document.read' },
  'GET /api/v1/cases/:caseId/archive': { kinds: ['action'], action: 'case.file.download' },
  'POST /api/v1/cases/:caseId/judge-notes': { kinds: ['action'], action: 'case.judge-notes.write' },
  'POST /api/v1/cases/:caseId/ai/summary': { kinds: ['action'], action: 'case.ai.summary' },
  'POST /api/v1/cases/:caseId/ai/summary/:proposalId/close': { kinds: ['action'], action: 'case.ai.summary' },
  'POST /api/v1/cases/:caseId/uploads/:action': { kinds: ['named-action'] },
  'POST /api/v1/cases/:caseId/open': { kinds: ['action'], action: 'case.file.open' },
  'POST /api/v1/appearances': { kinds: ['action'], action: 'counsel.appearance.file' },
  'POST /api/v1/cases/:caseId/brief-drafts': { kinds: ['action'], action: 'brief.draft.create' },
  'GET /api/v1/brief-drafts/:draftId': { kinds: ['action'], action: 'brief.draft.edit' },
  'POST /api/v1/brief-drafts/:draftId/text': { kinds: ['action'], action: 'brief.draft.edit' },
  'POST /api/v1/brief-drafts/:draftId/claims': { kinds: ['action'], action: 'brief.draft.edit' },
  'POST /api/v1/brief-drafts/:draftId/main': { kinds: ['action'], action: 'brief.draft.edit' },
  'POST /api/v1/brief-drafts/:draftId/exhibits': { kinds: ['action'], action: 'brief.draft.edit' },
  'POST /api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove': { kinds: ['action'], action: 'brief.draft.edit' },
  'GET /api/v1/cases/:caseId/briefs/:briefId': { kinds: ['action'], action: 'case.view' },
  'POST /api/v1/filings': { kinds: ['action'], action: 'filing.new' },
  'POST /api/v1/filings/paper': { kinds: ['action'], action: 'filing.paper' },
  'GET /api/v1/filings/:draftId': { kinds: ['action'], action: 'filing.draft.read' },
  'POST /api/v1/filings/:draftId': { kinds: ['action'], action: 'filing.draft.edit' },
  'POST /api/v1/filings/:draftId/application-text': { kinds: ['action'], action: 'filing.draft.edit' },
  'POST /api/v1/filings/:draftId/documents': { kinds: ['action'], action: 'filing.draft.edit' },
  'POST /api/v1/filings/:draftId/documents/:documentId': { kinds: ['action'], action: 'filing.draft.edit' },
  'GET /api/v1/filings/:draftId/documents/:documentId/file': { kinds: ['action'], action: 'filing.draft.read' },
  'POST /api/v1/filings/:draftId/payment': { kinds: ['action'], action: 'filing.draft.pay' },
  'POST /api/v1/filings/:draftId/submit': { kinds: ['action'], action: 'filing.draft.submit' },
  'POST /api/v1/payments/:intentId/outcome': { kinds: ['action'], action: 'payment.simulate' },
  'GET /api/v1/registers/commercial': { kinds: ['action'], action: 'registers.commercial.lookup' },
  'POST /api/v1/court/delegations': { kinds: ['action'], action: 'court.delegation.grant' },
  'POST /api/v1/court/delegations/:delegationId/end': { kinds: ['action'], action: 'court.delegation.end' },
  'POST /api/v1/court/hearings/:hearingId/composition': { kinds: ['action'], action: 'hearing.composition.fix' },
  'POST /api/v1/court/hearings/:hearingId/mode': { kinds: ['action'], action: 'hearing.mode.decide' },
  'GET /api/demo/outbox': { kinds: ['demo'], action: 'demo.outbox.view' },
  'GET /api/demo/accounts': { kinds: ['demo'], action: 'demo.accounts.list' },
  'POST /api/demo/switch-account': { kinds: ['demo'], action: 'demo.account.switch' },
  'GET /api/*': { kinds: ['public'] },
  'POST /api/*': { kinds: ['public'] },
};

/** A response refused at one of the steps of §6 (or throttled, or failed). */
function stepRefusal(res: ApiResponse): string | null {
  if (res.status === 401 && (res.code === 'ACCESS_CODE_REQUIRED' || res.code === 'SESSION_REQUIRED')) return res.code;
  if (res.status === 403 && (res.code === 'CSRF_REJECTED' || res.code === 'FORBIDDEN')) return res.code;
  if (res.status === 404 && res.code === 'NOT_FOUND') return 'NOT_FOUND';
  if (res.status === 429) return 'TOO_MANY_REQUESTS';
  if (res.status >= 500) return `server error ${String(res.status)}`;
  return null;
}

// ---------------------------------------------------------------------------
// Fixtures and probes

interface Fixtures {
  readonly caseFile: CaseFileFixture;
  readonly hearingDate: string;
  readonly unactivated: TestUser;
  readonly demoTarget: TestUser;
  readonly someoneElse: TestUser;
  readonly someoneElsesNotification: string;
  readonly documentId: string;
  /** Phase 2: a draft of another lawyer, one of its documents, and its pending payment */
  readonly draftId: string;
  readonly draftDocumentId: string;
  readonly intentId: string;
  /** Phase 3: a delegation of another court's president */
  readonly delegationId: string;
  /** Phase 3, شطر 5ب: a lawyer whose account, capacity and standing the administrator may change, and a disabled account */
  readonly lifecycleLawyer: TestUser;
  readonly disabledAccount: TestUser;
  /** Phase 3, lot 6أ: an envelope of the file given to a bailiff who is none of the matrix's subjects */
  readonly envelopeId: string;
}

let fixtures!: Fixtures;

interface SubjectState {
  readonly client: Client;
  readonly user: TestUser | null;
  readonly code: string | null;
  readonly notificationId: string | null;
  /** role assignment sent to POST /api/v1/auth/role */
  readonly roleTarget: string | null;
}

type Probe = (state: SubjectState) => Promise<ApiResponse>;

/** The newest confirmation code sent to the address given (lot 7). */
async function sentCode(address: string): Promise<string> {
  const rows = await sql<{ body: string }>(`SELECT body FROM "OutboundMessage" WHERE "recipientAddress" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [address]);
  const code = /(?<!\d)\d{6}(?!\d)/.exec(rows[0]?.body ?? '')?.[0];
  if (!code) throw new Error('no code sent');
  trackSensitive('code', code);
  return code;
}

const randomToken = () => randomBytes(32).toString('base64url');

/** A lawyer who is counsel of the defendant of a file in preparation (lot 4ب). */
async function counselOfFile(): Promise<{ client: Client; caseFileId: string; partyId: string }> {
  const court = await theCourt();
  const file = await createCaseFile({ courtId: court.id, status: 'IN_PREPARATION' });
  const partyId = randomUUID();
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة باء', 1)`, [partyId, file.id]);
  const lawyer = await createUser({ roles: ['LAWYER'] });
  await sql(`INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now())`, [randomUUID(), partyId, lawyer.id]);
  const client = await login(lawyer);
  await client.csrf();
  return { client, caseFileId: file.id, partyId };
}
async function briefDraftOf(): Promise<{ client: Client; draftId: string }> {
  const { client, caseFileId, partyId } = await counselOfFile();
  const created = await client.post<{ draftId: string }>(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId, kind: 'REPLY' });
  if (!created.data) throw new Error(describeResponse(created));
  return { client, draftId: created.data.draftId };
}
const addExhibitTo = (client: Client, draftId: string) =>
  client.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, {
    query: { name: 'exhibit.pdf', title: 'فاتورة', nature: 'PHOTOCOPY' },
    rawBody: Buffer.from(pdfBytes('exhibit')),
    headers: { 'content-type': 'application/octet-stream' },
  });

/** An expert on his open mission, with the draft of his report when asked (lot 4هـ). */
async function expertOnMission(): Promise<{ client: Client; caseFileId: string }> {
  const { caseFileId } = await counselOfFile();
  const { expert } = await openExpertMission(caseFileId);
  const client = await login(expert);
  await client.csrf();
  return { client, caseFileId };
}
async function reportDraftOf(): Promise<{ client: Client; draftId: string }> {
  const { client, caseFileId } = await expertOnMission();
  const created = await client.post<{ draftId: string }>(`/api/v1/expert/missions/${caseFileId}/report-drafts`, {});
  if (!created.data) throw new Error(describeResponse(created));
  return { client, draftId: created.data.draftId };
}
const addAnnexTo = (client: Client, draftId: string) =>
  client.post<{ annexes: { id: string }[] }>(`/api/v1/report-drafts/${draftId}/annexes`, undefined, { query: { name: 'annex.pdf', title: 'كشف الحساب' }, rawBody: Buffer.from(pdfBytes('annex')), headers: { 'content-type': 'application/octet-stream' } });

const PROBES: Readonly<Record<string, Probe>> = {
  'GET /healthz': ({ client }) => client.get('/healthz'),
  'POST /api/v1/access': ({ client }) => client.post('/api/v1/access', { code: accessCode() }),
  'GET /api/v1/csrf': ({ client }) => client.get('/api/v1/csrf'),
  'POST /api/v1/auth/login': ({ client }) =>
    client.post('/api/v1/auth/login', { email: newEmail('unknown'), password: 'Not-the-password-2026' }),
  'POST /api/v1/auth/second-factor': ({ client, code }) =>
    client.post('/api/v1/auth/second-factor', { code: wrongCode(code ?? '000000') }),
  'POST /api/v1/auth/second-factor/resend': ({ client }) => client.post('/api/v1/auth/second-factor/resend'),
  'POST /api/v1/auth/role': ({ client, roleTarget }) =>
    client.post('/api/v1/auth/role', { roleAssignmentId: roleTarget ?? fixtures.demoTarget.roleAssignmentId }),
  'POST /api/v1/auth/logout': ({ client }) => client.post('/api/v1/auth/logout'),
  'POST /api/v1/auth/reauth': ({ client, user }) =>
    client.post('/api/v1/auth/reauth', { password: user?.password ?? 'Not-the-password-2026' }),
  'POST /api/v1/auth/activate': ({ client }) =>
    client.post('/api/v1/auth/activate', { token: randomToken(), password: 'Activation-password-2026' }),
  'GET /api/v1/notifications': ({ client }) => client.get('/api/v1/notifications'),
  'POST /api/v1/notifications/:id/read': ({ client, notificationId }) =>
    client.post(`/api/v1/notifications/${notificationId ?? fixtures.someoneElsesNotification}/read`),
  'POST /api/v1/preferences': ({ client }) => client.post('/api/v1/preferences', { locale: 'ar' }),
  'GET /api/v1/admin/accounts': ({ client }) => client.get('/api/v1/admin/accounts'),
  'POST /api/v1/admin/accounts': ({ client }) => createAccount(client, accountDraft()),
  'POST /api/v1/admin/accounts/:id/activation': ({ client }) =>
    client.post(`/api/v1/admin/accounts/${fixtures.unactivated.id}/activation`),
  'POST /api/v1/admin/accounts/:id/disable': ({ client }) =>
    client.post(`/api/v1/admin/accounts/${fixtures.lifecycleLawyer.id}/disable`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-MATRIX-5B-1' }),
  'POST /api/v1/admin/accounts/:id/enable': ({ client }) =>
    client.post(`/api/v1/admin/accounts/${fixtures.disabledAccount.id}/enable`, { reason: 'ERROR_CORRECTION', requestReference: 'REQ-MATRIX-5B-2' }),
  'POST /api/v1/admin/roles/:id/revoke': ({ client }) =>
    client.post(`/api/v1/admin/roles/${fixtures.lifecycleLawyer.roleAssignmentId}/revoke`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-MATRIX-5B-3' }),
  'POST /api/v1/admin/roles/:id/firm': ({ client }) =>
    client.post(`/api/v1/admin/roles/${fixtures.lifecycleLawyer.roleAssignmentId}/firm`, { firm: { name: 'مكتب المصفوفة', kind: 'OFFICE' }, manager: false, requestReference: 'REQ-MATRIX-4J-1' }),
  'POST /api/v1/office/delegations': ({ client }) => client.post('/api/v1/office/delegations', { assistantAssignmentId: randomUUID() }),
  'POST /api/v1/office/delegations/:delegationId/end': ({ client }) => client.post(`/api/v1/office/delegations/${randomUUID()}/end`, {}),
  'POST /api/v1/filings/prepared': ({ client }) => client.post('/api/v1/filings/prepared', { lawyerUserId: randomUUID() }),
  'POST /api/v1/admin/roles/:id/standing': ({ client }) =>
    client.post(`/api/v1/admin/roles/${fixtures.lifecycleLawyer.roleAssignmentId}/standing`, { standing: 'SUSPENDED', reason: 'BAR_DECISION', requestReference: 'REQ-MATRIX-5B-4' }),
  'POST /api/v1/admin/ai/keys': ({ client }) => client.post('/api/v1/admin/ai/keys', { provider: 'DEEPSEEK', label: 'مفتاح', key: aiKeyValue(), dailyCap: 10 }),
  'POST /api/v1/admin/ai/keys/:id/replace': ({ client }) => client.post(`/api/v1/admin/ai/keys/${randomUUID()}/replace`, { key: aiKeyValue() }),
  'POST /api/v1/admin/ai/keys/:id/settings': ({ client }) => client.post(`/api/v1/admin/ai/keys/${randomUUID()}/settings`, { dailyCap: 5, disabled: true }),
  'POST /api/v1/admin/ai/keys/:id/delete': ({ client }) => client.post(`/api/v1/admin/ai/keys/${randomUUID()}/delete`, {}),
  'POST /api/v1/admin/ai/keys/:id/test': ({ client }) => client.post(`/api/v1/admin/ai/keys/${randomUUID()}/test`, {}),
  'POST /api/v1/admin/ai/assignments': ({ client }) => client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [] }),
  'POST /api/v1/admin/ai/functions/:code/trial': ({ client }) => client.post('/api/v1/admin/ai/functions/SUMMARY/trial', {}),
  'POST /api/v1/admin/ai/functions/:code/activate': ({ client }) => client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId: randomUUID() }),
  'POST /api/v1/admin/ai/functions/:code/deactivate': ({ client }) => client.post('/api/v1/admin/ai/functions/SUMMARY/deactivate', { courtId: randomUUID() }),
  'POST /api/v1/admin/ai/user-cap': ({ client }) => client.post('/api/v1/admin/ai/user-cap', { dailyCap: 40 }),
  'POST /api/v1/admin/ai/functions/:code/measurements': ({ client }) => client.post('/api/v1/admin/ai/functions/SUMMARY/measurements', { rank: 3 }),
  'POST /api/v1/admin/ai/measurements/:id/next': ({ client }) => client.post(`/api/v1/admin/ai/measurements/${randomUUID()}/next`, {}),
  'POST /api/v1/admin/ai/measurements/:id/assess': ({ client }) => client.post(`/api/v1/admin/ai/measurements/${randomUUID()}/assess`, { itemCode: 'x', verdict: 'ACCEPTED' }),
  'POST /api/v1/cases/:caseId/ai/summary': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/ai/summary`, { sources: [{ kind: 'document', id: fixtures.documentId }] }),
  'POST /api/v1/cases/:caseId/ai/summary/:proposalId/close': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/ai/summary/${randomUUID()}/close`, { decision: 'ACCEPT' }),
  'POST /api/v1/admin/outages': ({ client }) => client.post('/api/v1/admin/outages', { startedAt: pastHour().toISOString() }),
  'POST /api/v1/admin/outages/:id/end': ({ client }) => client.post(`/api/v1/admin/outages/${randomUUID()}/end`, { endedAt: new Date().toISOString() }),
  'POST /api/v1/admin/outages/:id/bulletin': ({ client }) => client.post(`/api/v1/admin/outages/${randomUUID()}/bulletin`, { reference: 'BLG-MATRIX-1' }),
  'GET /api/v1/public/case-status': ({ client }) =>
    client.get('/api/v1/public/case-status', {
      query: {
        courtId: fixtures.caseFile.courtId,
        number: fixtures.caseFile.number,
        code: fixtures.caseFile.code,
        year: fixtures.caseFile.year,
      },
    }),
  'GET /api/v1/public/hearings': ({ client }) =>
    client.get('/api/v1/public/hearings', { query: { courtId: fixtures.caseFile.courtId, date: fixtures.hearingDate } }),
  'GET /api/v1/cases/:caseId/available-actions': ({ client }) => client.get(`/api/v1/cases/${fixtures.caseFile.id}/available-actions`),
  'POST /api/v1/cases/:caseId/actions/:action': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/actions/case.registration.stamp`, {}),
  'POST /api/v1/envelopes/:envelopeId/actions/:action': ({ client }) => client.post(`/api/v1/envelopes/${fixtures.envelopeId}/actions/envelope.accept`, {}),
  'POST /api/v1/envelopes/:envelopeId/uploads/:action': ({ client }) =>
    client.post(`/api/v1/envelopes/${fixtures.envelopeId}/uploads/envelope.certificate.file`, undefined, {
      query: { name: 'certificate.pdf' },
      rawBody: Buffer.from(pdfBytes('matrix certificate')),
      headers: { 'content-type': 'application/octet-stream' },
    }),
  'GET /api/v1/envelopes/:envelopeId/document': ({ client }) => client.get(`/api/v1/envelopes/${fixtures.envelopeId}/document`),
  'GET /api/v1/expert/missions/:caseId/documents/:documentId': ({ client }) => client.get(`/api/v1/expert/missions/${fixtures.caseFile.id}/documents/${randomUUID()}`),
  'POST /api/v1/expert/missions/:caseId/report-drafts': ({ client }) => client.post(`/api/v1/expert/missions/${fixtures.caseFile.id}/report-drafts`, {}),
  'POST /api/v1/report-drafts/:draftId/text': ({ client }) => client.post(`/api/v1/report-drafts/${randomUUID()}/text`, { text: 'نص' }),
  'POST /api/v1/report-drafts/:draftId/main': ({ client }) =>
    client.post(`/api/v1/report-drafts/${randomUUID()}/main`, undefined, { query: { name: 'report.pdf' }, rawBody: Buffer.from(pdfBytes('matrix report')), headers: { 'content-type': 'application/octet-stream' } }),
  'POST /api/v1/report-drafts/:draftId/annexes': ({ client }) => addAnnexTo(client, randomUUID()),
  'POST /api/v1/report-drafts/:draftId/annexes/:annexId/remove': ({ client }) => client.post(`/api/v1/report-drafts/${randomUUID()}/annexes/${randomUUID()}/remove`, {}),
  'GET /api/v1/envelopes/:envelopeId/attachments/:documentId': ({ client }) => client.get(`/api/v1/envelopes/${fixtures.envelopeId}/attachments/${randomUUID()}`),
  'POST /api/v1/account/contact/verify': ({ client }) => client.post('/api/v1/account/contact/verify', { channel: 'EMAIL' }),
  'POST /api/v1/account/contact/verify/confirm': ({ client }) => client.post('/api/v1/account/contact/verify/confirm', { channel: 'EMAIL', code: '000000' }),
  'POST /api/v1/account/contact/change': ({ client }) => client.post('/api/v1/account/contact/change', { channel: 'PHONE', value: '+212600000009' }),
  'POST /api/v1/account/contact/change/confirm': ({ client }) => client.post('/api/v1/account/contact/change/confirm', { channel: 'PHONE', code: '000000' }),
  'POST /api/v1/account/e-service': ({ client }) => client.post('/api/v1/account/e-service', { accept: true }),
  'POST /api/v1/organization/units': ({ client }) => client.post('/api/v1/organization/units', { name: 'مصلحة المصفوفة', kind: 'LEGAL_SERVICE' }),
  'POST /api/v1/organization/staff/:roleAssignmentId': ({ client }) => client.post(`/api/v1/organization/staff/${randomUUID()}`, { unitId: null, serviceDeputy: false }),
  'POST /api/v1/organization/allocations': ({ client }) => client.post('/api/v1/organization/allocations', { caseFileId: randomUUID(), unitId: null }),
  'POST /api/v1/organization/contacts': ({ client }) => client.post('/api/v1/organization/contacts', { channel: 'PHONE', value: '+212600000008' }),
  'POST /api/v1/organization/contacts/:contactId/confirm': ({ client }) => client.post(`/api/v1/organization/contacts/${randomUUID()}/confirm`, { code: '000000' }),
  'GET /api/v1/organization/files': ({ client }) => client.get('/api/v1/organization/files'),
  'GET /api/v1/cases/:caseId/documents/:documentId/file': ({ client }) =>
    client.get(`/api/v1/cases/${fixtures.caseFile.id}/documents/${fixtures.documentId}/file`),
  'GET /api/v1/cases/:caseId/archive': ({ client }) => client.get(`/api/v1/cases/${fixtures.caseFile.id}/archive`),
  'POST /api/v1/cases/:caseId/judge-notes': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/judge-notes`, { text: 'ملاحظة', revision: 0 }),
  'GET /api/v1/cases/:caseId/documents/:documentId/signatures': ({ client }) =>
    client.get(`/api/v1/cases/${fixtures.caseFile.id}/documents/${fixtures.documentId}/signatures`),
  'POST /api/v1/cases/:caseId/uploads/:action': ({ client }) =>
    client.post(`/api/v1/cases/${fixtures.caseFile.id}/uploads/case.prosecution.conclusions`, undefined, {
      query: { name: 'conclusions.pdf' },
      rawBody: Buffer.from(pdfBytes('matrix conclusions')),
      headers: { 'content-type': 'application/octet-stream' },
    }),
  'POST /api/v1/cases/:caseId/open': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/open`, {}),
  'POST /api/v1/appearances': ({ client }) =>
    client.post('/api/v1/appearances', { courtId: randomUUID(), number: 1, code: 8201, year: 2026, party: { idNumber: 'MX000000' }, powerText: 'نيابة', secret: 'not-a-secret' }),
  'POST /api/v1/cases/:caseId/brief-drafts': ({ client }) => client.post(`/api/v1/cases/${fixtures.caseFile.id}/brief-drafts`, { partyId: randomUUID(), kind: 'REPLY' }),
  'GET /api/v1/brief-drafts/:draftId': ({ client }) => client.get(`/api/v1/brief-drafts/${randomUUID()}`),
  'POST /api/v1/brief-drafts/:draftId/text': ({ client }) => client.post(`/api/v1/brief-drafts/${randomUUID()}/text`, { text: 'نص' }),
  'POST /api/v1/brief-drafts/:draftId/claims': ({ client }) => client.post(`/api/v1/brief-drafts/${randomUUID()}/claims`, { claims: [] }),
  'POST /api/v1/brief-drafts/:draftId/main': ({ client }) =>
    client.post(`/api/v1/brief-drafts/${randomUUID()}/main`, undefined, { query: { name: 'brief.pdf' }, rawBody: Buffer.from(pdfBytes('matrix brief')), headers: { 'content-type': 'application/octet-stream' } }),
  'POST /api/v1/brief-drafts/:draftId/exhibits': ({ client }) =>
    client.post(`/api/v1/brief-drafts/${randomUUID()}/exhibits`, undefined, {
      query: { name: 'exhibit.pdf', title: 'فاتورة', nature: 'PHOTOCOPY' },
      rawBody: Buffer.from(pdfBytes('matrix exhibit')),
      headers: { 'content-type': 'application/octet-stream' },
    }),
  'POST /api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove': ({ client }) => client.post(`/api/v1/brief-drafts/${randomUUID()}/exhibits/${randomUUID()}/remove`, {}),
  'GET /api/v1/cases/:caseId/briefs/:briefId': ({ client }) => client.get(`/api/v1/cases/${fixtures.caseFile.id}/briefs/${randomUUID()}`),
  'POST /api/v1/filings': ({ client }) => client.post('/api/v1/filings', {}),
  'POST /api/v1/filings/paper': ({ client }) => client.post('/api/v1/filings/paper', {}),
  'GET /api/v1/filings/:draftId': ({ client }) => client.get(`/api/v1/filings/${fixtures.draftId}`),
  'POST /api/v1/filings/:draftId': ({ client }) => client.post(`/api/v1/filings/${fixtures.draftId}`, { card: MODEL_CASE }),
  'POST /api/v1/filings/:draftId/application-text': ({ client }) =>
    client.post(`/api/v1/filings/${fixtures.draftId}/application-text`, { text: 'نص المقال' }),
  'POST /api/v1/filings/:draftId/documents': ({ client }) =>
    upload(client, fixtures.draftId, { kind: 'EXHIBIT', name: 'matrix.pdf', bytes: pdfBytes('matrix'), nature: 'ORIGINAL' }),
  'POST /api/v1/filings/:draftId/documents/:documentId': ({ client }) =>
    client.post(`/api/v1/filings/${fixtures.draftId}/documents/${fixtures.draftDocumentId}`, { title: 'عنوان' }),
  'GET /api/v1/filings/:draftId/documents/:documentId/file': ({ client }) =>
    client.get(`/api/v1/filings/${fixtures.draftId}/documents/${fixtures.draftDocumentId}/file`),
  'POST /api/v1/filings/:draftId/payment': ({ client }) => client.post(`/api/v1/filings/${fixtures.draftId}/payment`, {}),
  'POST /api/v1/filings/:draftId/submit': ({ client }) => client.post(`/api/v1/filings/${fixtures.draftId}/submit`, { secret: 'Not-the-secret-2026' }),
  'POST /api/v1/payments/:intentId/outcome': ({ client }) => client.post(`/api/v1/payments/${fixtures.intentId}/outcome`, { outcome: 'SUCCEEDED' }),
  'GET /api/v1/registers/commercial': ({ client }) => client.get('/api/v1/registers/commercial', { query: { number: 'RC-DEMO-0000' } }),
  'POST /api/v1/court/delegations': ({ client }) =>
    client.post('/api/v1/court/delegations', { deputyUserId: fixtures.someoneElse.id, startsOn: moroccoDay(new Date()), endsOn: moroccoDay(new Date()), secret: 'Not-the-secret-2026' }),
  'POST /api/v1/court/delegations/:delegationId/end': ({ client }) =>
    client.post(`/api/v1/court/delegations/${fixtures.delegationId}/end`, { secret: 'Not-the-secret-2026' }),
  'POST /api/v1/court/hearings/:hearingId/composition': ({ client }) =>
    client.post(`/api/v1/court/hearings/${randomUUID()}/composition`, { expectedVersion: 0, memberUserIds: [randomUUID(), randomUUID()], clerkUserId: randomUUID() }),
  'POST /api/v1/court/hearings/:hearingId/mode': ({ client }) => client.post(`/api/v1/court/hearings/${randomUUID()}/mode`, { mode: 'ELECTRONIC' }),
  'GET /api/demo/outbox': ({ client }) => client.get('/api/demo/outbox'),
  'GET /api/demo/accounts': ({ client }) => client.get('/api/demo/accounts'),
  'POST /api/demo/switch-account': ({ client }) =>
    client.post('/api/demo/switch-account', undefined, { query: { roleAssignmentId: fixtures.demoTarget.roleAssignmentId } }),
  'GET /api/*': ({ client }) => client.get('/api/v1/no-such-endpoint'),
  'POST /api/*': ({ client }) => client.post('/api/v1/no-such-endpoint', {}),
};

/**
 * Probes that end or change the caller's session (logout, account switch,
 * role selection with token rotation, re-authentication) run on a session of
 * their own, so that they do not disturb the other probes of the subject.
 */
function changesSession(key: string, subject: Subject): boolean {
  if (!subject.hasSession) return false;
  if (key === 'POST /api/v1/auth/logout' || key === 'POST /api/demo/switch-account') return true;
  if (key === 'POST /api/v1/auth/reauth') return true;
  if (key === 'POST /api/v1/auth/role') {
    return subject.is.kind === 'pending-role' || (subject.is.kind === 'active' && subject.is.roleCount > 1);
  }
  return false;
}

async function ownNotification(user: TestUser): Promise<string | null> {
  return (await notificationsOf(user.id))[0]?.id ?? null;
}

const SECOND_ROLE: RoleCode = 'PANEL_PRESIDENT';

/** A fresh client in the state of the subject. */
async function prepare(subject: Subject): Promise<SubjectState> {
  const empty = { user: null, code: null, notificationId: null, roleTarget: null };
  switch (subject.is.kind) {
    case 'no-access':
      return { client: new Client(), ...empty };
    case 'visitor':
      return { client: await visitor(), ...empty };
    case 'pending-second-factor': {
      const user = await createUser({ roles: ['LAWYER'] });
      const pending = await startLogin(user);
      return { client: pending.client, user, code: pending.code, notificationId: await ownNotification(user), roleTarget: user.roleAssignmentId };
    }
    case 'pending-role': {
      const user = await createUser({ roles: ['JUDGE_RAPPORTEUR', SECOND_ROLE] });
      const client = await login(user, { stopAtRole: true });
      return { client, user, code: null, notificationId: await ownNotification(user), roleTarget: user.roleAssignmentId };
    }
    case 'active': {
      const { role, roleCount } = subject.is;
      const roles: RoleCode[] = roleCount > 1 ? [role, role === SECOND_ROLE ? 'JUDGE_RAPPORTEUR' : SECOND_ROLE] : [role];
      const user = await createUser({ roles });
      const client = await login(user, { role });
      const roleTarget = roleCount > 1 ? user.roles[1]!.id : user.roleAssignmentId;
      return { client, user, code: null, notificationId: await ownNotification(user), roleTarget };
    }
  }
}

function check(res: ApiResponse, expected: Expectation, context: string): void {
  if ('usable' in expected) {
    expect(stepRefusal(res), `${context}: expected the request to pass every check, got ${describeResponse(res)}`).toBeNull();
  } else {
    expect({ status: res.status, code: res.code }, `${context}: ${describeResponse(res)}`).toEqual({
      status: expected.status,
      code: expected.code,
    });
  }
}

function expectRefusalLogged(events: readonly EventRow[], expected: Expectation, endpoint: EndpointEntry, context: string): void {
  if ('usable' in expected || expected.step === undefined) return;
  const denied = events.filter((e) => e.action === 'access.denied');
  expect(
    denied.some((e) => e.details.step === expected.step),
    `${context}: the refusal must leave an access.denied event with step ${expected.step} (got ${JSON.stringify(denied.map((e) => e.details))})`,
  ).toBe(true);
  expect(
    denied.some((e) => e.details.target === endpoint.id),
    `${context}: the access.denied event must name the endpoint id ${endpoint.id}`,
  ).toBe(true);
}

// ---------------------------------------------------------------------------

const observed = new Map<string, Map<string, ApiResponse>>();

describe('refusal matrix over the endpoint registry (memo row 2, contract §13.5)', () => {
  useFreshDatabase();

  beforeAll(async () => {
    const court = await theCourt();
    loadRuleTables();
    await makeModelCourt(court.id);
    const startsAt = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    startsAt.setUTCHours(10, 0, 0, 0);
    const hearingId = await createHearing(court.id, startsAt);
    const caseFile = await createCaseFile({ courtId: court.id, hearingId, status: 'IN_PREPARATION' });
    const unactivated = await createUser({ roles: ['LAWYER'], password: null, isDemo: false });
    const demoTarget = await createUser({ roles: ['LITIGANT'], isDemo: true });
    const someoneElse = await createUser({ roles: ['EXPERT'] });
    const someoneElsesNotification = (await ownNotification(someoneElse)) ?? '';
    const document = await storeDocument({
      caseFileId: caseFile.id,
      bytes: new TextEncoder().encode('%PDF-1.7\n% matrix exhibit\n'),
      mediaType: 'application/pdf',
      docType: 'EXHIBIT',
      visibility: 'CASE',
      channel: 'ELECTRONIC',
      declaredNature: 'ORIGINAL',
      generated: false,
      depositedByUserId: null,
      depositedByPartyId: null,
    });
    const draftOwner = await createUser({ roles: ['LAWYER'], label: 'draft-owner' });
    const ownerClient = await login(draftOwner);
    const draftId = await createDraft(ownerClient);
    const uploaded = await upload(ownerClient, draftId, { kind: 'APPLICATION', name: 'maqal.pdf', bytes: pdfBytes('matrix application') });
    expect(uploaded.status, describeResponse(uploaded)).toBe(200);
    const set = await ownerClient.post(`/api/v1/filings/${draftId}`, { caseType: COMMERCIAL_PAYMENT, courtId: court.id, card: MODEL_CASE, attest: ['PLAINTIFFS', 'DEFENDANTS', 'SUMMARY', 'CLAIMS'] });
    expect(set.status, describeResponse(set)).toBe(200);
    // Signed before its fee (decision 120).
    const signed = await sign(ownerClient, draftId, await giveSigningSecret(draftOwner.id));
    expect(signed.status, describeResponse(signed)).toBe(200);
    const { intentId } = await openPayment(ownerClient, draftId);
    const elsewhere = await createCourt();
    const otherPresident = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: elsewhere.id }], label: 'president-elsewhere' });
    const otherJudge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: elsewhere.id }], label: 'judge-elsewhere' });
    const delegationId = randomUUID();
    await sql(
      `INSERT INTO "CourtDelegation" (id, "courtId", "grantedByUserId", "grantedByRoleAssignmentId", "deputyUserId", "startsAt", "endsAt", "createdAt")
       VALUES ($1, $2, $3, $4, $5, now() - interval '1 hour', now() + interval '30 days', now() - interval '1 hour')`,
      [delegationId, elsewhere.id, otherPresident.id, otherPresident.roleAssignmentId, otherJudge.id],
    );
    const envelopeParty = randomUUID();
    await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $2, 'DEFENDANT', 'LEGAL', 'شركة للمصفوفة', 9)`, [envelopeParty, caseFile.id]);
    const envelopeBailiff = await createUser({ roles: ['BAILIFF'], label: 'envelope-bailiff' });
    const envelopeId = randomUUID();
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, "agentUserId", status, "dispatchedAt", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', $4, 'DISPATCHED', now(), now())`,
      [envelopeId, caseFile.id, envelopeParty, envelopeBailiff.id],
    );
    fixtures = {
      envelopeId,
      delegationId,
      documentId: document.id,
      draftId,
      draftDocumentId: uploaded.data!.documentId,
      intentId,
      caseFile,
      hearingDate: moroccoCalendarDate(startsAt),
      unactivated,
      demoTarget,
      someoneElse,
      someoneElsesNotification,
      lifecycleLawyer: await createUser({ roles: ['LAWYER'], label: 'lifecycle-lawyer', isDemo: false }),
      disabledAccount: await createUser({ roles: ['LAWYER'], label: 'disabled-account', isDemo: false, disabled: true }),
    };
  });

  describe('the registry', () => {
    it('lists every endpoint of contract §6, and nothing else', () => {
      expect(ENDPOINTS.map(keyOf).sort()).toEqual(Object.keys(EXPECTED).sort());
    });

    it('has one entry per method and path, with unique ids', () => {
      const keys = ENDPOINTS.map(keyOf);
      expect(new Set(keys).size).toBe(keys.length);
      const ids = ENDPOINTS.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('declares for each endpoint the access kind of contract §6', () => {
      for (const endpoint of ENDPOINTS) {
        const expected = EXPECTED_ACCESS[keyOf(endpoint)];
        expect(expected, `no expected access for ${keyOf(endpoint)}`).toBeDefined();
        if (!expected) continue;
        expect(expected.kinds, `${keyOf(endpoint)} access kind`).toContain(endpoint.access.kind);
        if (expected.action) expect(endpoint.access.action, `${keyOf(endpoint)} action`).toBe(expected.action);
        if (expected.states) expect([...(endpoint.access.states ?? [])].sort(), `${keyOf(endpoint)} states`).toEqual([...expected.states].sort());
      }
    });

    it('has a probe and an expectation for every endpoint, so none escapes the matrix', () => {
      for (const endpoint of ENDPOINTS) {
        expect(PROBES[keyOf(endpoint)], `no probe for ${keyOf(endpoint)}`).toBeDefined();
        expect(EXPECTED[keyOf(endpoint)], `no expectation for ${keyOf(endpoint)}`).toBeDefined();
      }
    });

    it('reaches a case file only through its reading and the two endpoints that name the action (Phase 1 memo row 9, Phase 2)', () => {
      // and the opening of a file by its rapporteur (lot 4a), which writes a record of its own and no act of the file.
      // The expert's mission is read by its own two endpoints, never the file (lot 4هـ).
      // The file downloaded, and the private notes of its judges, no act of the file either (lot 4ك); nor its summary (lot 8ب).
      const reads = ['case.ai.summary', 'case.view', 'case.actions.list', 'case.file.download', 'case.judge-notes.write', 'case.document.read', 'case.file.open', 'case.mission.document.read', 'case.mission.report-draft.create', 'case.mission.report-draft.edit'];
      for (const endpoint of ENDPOINTS) {
        const action = endpoint.access.action ?? '';
        if (action.startsWith('case.')) expect(reads, endpoint.id).toContain(action);
      }
      expect(ENDPOINTS.filter((e) => e.access.kind === 'named-action').map((e) => e.id).sort()).toEqual(['cases.action', 'cases.upload', 'envelopes.action', 'envelopes.upload']);
    });

    it('declares the demo endpoints as demo-only, behind a demo action', () => {
      for (const endpoint of ENDPOINTS.filter((e) => e.module.endsWith('.demo'))) {
        expect(endpoint.access.kind, endpoint.id).toBe('demo');
        expect(endpoint.access.action ?? '', endpoint.id).toMatch(/^demo\./);
      }
    });
  });

  for (const subject of SUBJECTS) {
    describe(`called ${subject.label}`, () => {
      let main: SubjectState | null = null;
      const results = new Map<string, ApiResponse>();
      observed.set(subject.label, results);

      beforeAll(async () => {
        if (subject.hasSession) main = await prepare(subject);
      }, 60_000);

      for (const endpoint of ENDPOINTS) {
        const key = keyOf(endpoint);
        const expectation = EXPECTED[key];
        const probe = PROBES[key];
        if (!expectation || !probe) continue;
        const expected = expectation(subject);
        const label =
          'usable' in expected
            ? `${key} passes every check`
            : `${key} answers ${String(expected.status)}${expected.code ? ` ${expected.code}` : ''}`;
        it(label, async () => {
          // The refusals recorded per session and minute are capped (SECURITY_POLICY.refusals, 60): the registry holds more
          // endpoints than one session may be refused, so the subject takes a new one halfway.
          if (subject.hasSession && ENDPOINTS.indexOf(endpoint) === Math.floor(ENDPOINTS.length / 2)) main = await prepare(subject);
          const state = !subject.hasSession || changesSession(key, subject) || !main ? await prepare(subject) : main;
          const { result: res, events } = await capturingEvents(() => probe(state));
          results.set(key, res);
          const context = `${subject.label}, ${key}`;
          check(res, expected, context);
          expectRefusalLogged(events, expected, endpoint, context);
        });
      }
    });
  }

  describe('allow-lists', () => {
    it('the endpoints usable without a session are exactly the explicit allow-list', () => {
      const results = observed.get('past the gate, without a session');
      expect(results?.size, 'the matrix did not run for the visitor').toBe(ENDPOINTS.length);
      const usable = [...(results ?? new Map<string, ApiResponse>())]
        .filter(([, res]) => !(res.status === 401 && (res.code === 'ACCESS_CODE_REQUIRED' || res.code === 'SESSION_REQUIRED')))
        .map(([key]) => key)
        .sort();
      expect(usable).toEqual(USABLE_WITHOUT_SESSION);
    });

    it('the endpoints usable without the access cookie are exactly the explicit allow-list', () => {
      const results = observed.get('without the access cookie');
      expect(results?.size, 'the matrix did not run without the access cookie').toBe(ENDPOINTS.length);
      const usable = [...(results ?? new Map<string, ApiResponse>())]
        .filter(([, res]) => !(res.status === 401 && res.code === 'ACCESS_CODE_REQUIRED'))
        .map(([key]) => key)
        .sort();
      expect(usable).toEqual(USABLE_WITHOUT_ACCESS_COOKIE);
    });

    it('the registry agrees: only public, pre-gate, gate and demo endpoints need no session', () => {
      const noSession = ENDPOINTS.filter((e) => ['public', 'pre-gate', 'gate', 'demo'].includes(e.access.kind)).map(keyOf).sort();
      expect(noSession).toEqual(USABLE_WITHOUT_SESSION);
      const noGate = ENDPOINTS.filter((e) => ['public', 'pre-gate'].includes(e.access.kind)).map(keyOf).sort();
      expect(noGate).toEqual(USABLE_WITHOUT_ACCESS_COOKIE);
    });
  });

  describe('every non-GET endpoint appends at least one event on success', () => {
    interface Success {
      /** the successful request itself; events are counted around it only */
      readonly run: () => Promise<ApiResponse>;
      /** one of these actions must be among the appended events (empty: any event) */
      readonly actions: readonly string[];
      /** a request to a model: two rows of the technical log and no event (decision 301) */
      readonly technicalLogAlone?: true;
    }
    /** Endpoints with no success path, and why. */
    const NO_SUCCESS_PATH: Readonly<Record<string, string>> = {
      'POST /api/*': 'answers 404 NOT_FOUND to every request (unknown path)',
    };

    /** Each fixture prepares the state, then returns the successful request. */
    const SUCCESS: Readonly<Record<string, () => Promise<Success>>> = {
      'POST /api/v1/access': async () => {
        const client = new Client();
        await client.csrf();
        return { run: () => client.post('/api/v1/access', { code: accessCode() }), actions: ['access.code.accepted'] };
      },
      'POST /api/v1/auth/login': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const client = await visitor();
        await client.csrf();
        return {
          run: () => client.post('/api/v1/auth/login', { email: user.email, password: user.password }),
          actions: ['auth.login.succeeded', 'auth.second-factor.issued'],
        };
      },
      'POST /api/v1/auth/second-factor': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const pending = await startLogin(user);
        await pending.client.csrf();
        return {
          run: () => pending.client.post('/api/v1/auth/second-factor', { code: pending.code }),
          actions: ['auth.second-factor.succeeded'],
        };
      },
      'POST /api/v1/auth/second-factor/resend': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const pending = await startLogin(user);
        await pending.client.csrf();
        return { run: () => pending.client.post('/api/v1/auth/second-factor/resend'), actions: ['auth.second-factor.issued'] };
      },
      'POST /api/v1/auth/role': async () => {
        const user = await createUser({ roles: ['JUDGE_RAPPORTEUR', SECOND_ROLE] });
        const client = await login(user, { stopAtRole: true });
        await client.csrf();
        return {
          run: () => client.post('/api/v1/auth/role', { roleAssignmentId: user.roles[1]!.id }),
          actions: ['auth.role.selected'],
        };
      },
      // Phase 3, lot 7 (decision 144).
      'POST /api/v1/account/contact/verify': async () => {
        const client = await login(await createUser({ roles: ['LITIGANT'] }));
        await client.csrf();
        return { run: () => client.post('/api/v1/account/contact/verify', { channel: 'EMAIL' }), actions: ['account.contact.code-sent'] };
      },
      'POST /api/v1/account/contact/verify/confirm': async () => {
        const user = await createUser({ roles: ['LITIGANT'] });
        const client = await login(user);
        await client.csrf();
        expect((await client.post('/api/v1/account/contact/verify', { channel: 'EMAIL' })).status).toBe(200);
        const code = await sentCode(user.email);
        return { run: () => client.post('/api/v1/account/contact/verify/confirm', { channel: 'EMAIL', code }), actions: ['account.contact.verified'] };
      },
      'POST /api/v1/account/contact/change': async () => {
        const user = await createUser({ roles: ['LITIGANT'] });
        const client = await login(user);
        await client.csrf();
        await client.post('/api/v1/auth/reauth', { password: user.password });
        return { run: () => client.post('/api/v1/account/contact/change', { channel: 'PHONE', value: '+212611111111' }), actions: ['account.contact.code-sent'] };
      },
      'POST /api/v1/account/contact/change/confirm': async () => {
        const user = await createUser({ roles: ['LITIGANT'] });
        const client = await login(user);
        await client.csrf();
        await client.post('/api/v1/auth/reauth', { password: user.password });
        expect((await client.post('/api/v1/account/contact/change', { channel: 'PHONE', value: '+212622222222' })).status).toBe(200);
        const code = await sentCode('+212622222222');
        return { run: () => client.post('/api/v1/account/contact/change/confirm', { channel: 'PHONE', code }), actions: ['account.contact.changed'] };
      },
      'POST /api/v1/account/e-service': async () => {
        const user = await createUser({ roles: ['LITIGANT'] });
        await sql(`UPDATE "User" SET "emailVerifiedAt" = now(), "phoneVerifiedAt" = now() WHERE id = $1`, [user.id]);
        const client = await login(user);
        await client.csrf();
        await client.post('/api/v1/auth/reauth', { password: user.password });
        return { run: () => client.post('/api/v1/account/e-service', { accept: true }), actions: ['litigant.e-service.accepted'] };
      },
      'POST /api/v1/organization/units': async () => {
        const client = await login(await createUser({ roles: ['PUBLIC_ADMIN_SUPERVISOR'] }));
        await client.csrf();
        return { run: () => client.post('/api/v1/organization/units', { name: 'المصلحة القانونية', kind: 'LEGAL_SERVICE' }), actions: ['organization.unit.created'] };
      },
      'POST /api/v1/organization/staff/:roleAssignmentId': async () => {
        const client = await login(await createUser({ roles: ['PUBLIC_ADMIN_SUPERVISOR'] }));
        const staffMember = await createUser({ roles: ['PUBLIC_ADMIN_LITIGATION'] });
        await client.csrf();
        return { run: () => client.post(`/api/v1/organization/staff/${staffMember.roleAssignmentId}`, { unitId: null, serviceDeputy: true }), actions: ['organization.staff.set'] };
      },
      'POST /api/v1/organization/allocations': async () => {
        const supervisor = await createUser({ roles: ['PUBLIC_ADMIN_SUPERVISOR'] });
        const organizationId = (await sql<{ organizationId: string }>(`SELECT "organizationId" FROM "RoleAssignment" WHERE id = $1`, [supervisor.roleAssignmentId]))[0]?.organizationId;
        const file = await createCaseFile({ courtId: (await theCourt()).id });
        await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "organizationId", "publicEntityKind") VALUES ($1, $2, 'DEFENDANT', 'PUBLIC', 'الإدارة', $3, 'STATE')`, [randomUUID(), file.id, organizationId]);
        const client = await login(supervisor);
        await client.csrf();
        return { run: () => client.post('/api/v1/organization/allocations', { caseFileId: file.id, unitId: null }), actions: ['organization.case.allocated'] };
      },
      'POST /api/v1/organization/contacts': async () => {
        const user = await createUser({ roles: ['PUBLIC_ADMIN_SUPERVISOR'] });
        const client = await login(user);
        await client.csrf();
        await client.post('/api/v1/auth/reauth', { password: user.password });
        return { run: () => client.post('/api/v1/organization/contacts', { channel: 'PHONE', value: '+212633333333' }), actions: ['organization.contact.added', 'account.contact.code-sent'] };
      },
      'POST /api/v1/organization/contacts/:contactId/confirm': async () => {
        const user = await createUser({ roles: ['PUBLIC_ADMIN_SUPERVISOR'] });
        const client = await login(user);
        await client.csrf();
        await client.post('/api/v1/auth/reauth', { password: user.password });
        const added = await client.post('/api/v1/organization/contacts', { channel: 'PHONE', value: '+212644444444' });
        const id = (added.data as { id: string } | undefined)?.id ?? '';
        const code = await sentCode('+212644444444');
        return { run: () => client.post(`/api/v1/organization/contacts/${id}/confirm`, { code }), actions: ['organization.contact.verified'] };
      },
      'POST /api/v1/auth/logout': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const client = await login(user);
        await client.csrf();
        return { run: () => client.post('/api/v1/auth/logout'), actions: ['auth.logout'] };
      },
      'POST /api/v1/auth/reauth': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const client = await login(user);
        await client.csrf();
        return { run: () => client.post('/api/v1/auth/reauth', { password: user.password }), actions: ['auth.reauth.succeeded'] };
      },
      'POST /api/v1/auth/activate': async () => {
        const { client } = await adminSession();
        const draft = accountDraft();
        const created = await createAccount(client, draft);
        expect(created.status, describeResponse(created)).toBeLessThan(300);
        const userId = await userIdByEmail(draft.email);
        const { token } = await activationLinkFor(userId);
        const someone = await visitor();
        await someone.csrf();
        return { run: () => someone.post('/api/v1/auth/activate', { token, password: newPassword() }), actions: ['account.activated'] };
      },
      'POST /api/v1/notifications/:id/read': async () => {
        const user = await createUser({ roles: ['LAWYER'] });
        const client = await login(user);
        const id = (await ownNotification(user)) ?? '';
        await client.csrf();
        return { run: () => client.post(`/api/v1/notifications/${id}/read`), actions: ['notification.read'] };
      },
      'POST /api/v1/preferences': async () => {
        const client = await visitor();
        await client.csrf();
        return { run: () => client.post('/api/v1/preferences', { locale: 'fr', readingSize: 1 }), actions: ['preferences.updated'] };
      },
      'POST /api/v1/admin/accounts': async () => {
        const { client } = await adminSession();
        const draft = accountDraft();
        await client.csrf();
        return { run: () => createAccount(client, draft), actions: ['admin.account.created'] };
      },
      'POST /api/v1/admin/accounts/:id/activation': async () => {
        const { client } = await adminSession();
        const draft = accountDraft();
        const created = await createAccount(client, draft);
        expect(created.status, describeResponse(created)).toBeLessThan(300);
        const userId = await userIdByEmail(draft.email);
        const before = await emailIds(userId);
        await client.csrf();
        return {
          run: async () => {
            const res = await client.post(`/api/v1/admin/accounts/${userId}/activation`);
            if (res.status < 300) await activationLinkFor(userId, before);
            return res;
          },
          actions: ['admin.account.activation-reissued'],
        };
      },
      'POST /api/v1/admin/ai/keys': async () => {
        const { client } = await adminSession();
        await client.csrf();
        return { run: () => client.post('/api/v1/admin/ai/keys', { provider: 'DEEPSEEK', label: 'مفتاح', key: aiKeyValue(), dailyCap: 10 }), actions: ['ai.key.added'] };
      },
      'POST /api/v1/admin/ai/keys/:id/replace': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        return { run: () => client.post(`/api/v1/admin/ai/keys/${keyId}/replace`, { key: aiKeyValue() }), actions: ['ai.key.replaced'] };
      },
      'POST /api/v1/admin/ai/keys/:id/settings': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        return { run: () => client.post(`/api/v1/admin/ai/keys/${keyId}/settings`, { dailyCap: 5, disabled: true }), actions: ['ai.key.settings-changed'] };
      },
      'POST /api/v1/admin/ai/keys/:id/delete': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        return { run: () => client.post(`/api/v1/admin/ai/keys/${keyId}/delete`, {}), actions: ['ai.key.deleted'] };
      },
      'POST /api/v1/admin/ai/keys/:id/test': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        return { run: () => client.post(`/api/v1/admin/ai/keys/${keyId}/test`, {}), actions: ['ai.key.tested'] };
      },
      'POST /api/v1/admin/ai/assignments': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        return { run: () => client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] }), actions: ['ai.assignment.changed'] };
      },
      'POST /api/v1/admin/ai/functions/:code/trial': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
        return { run: () => client.post('/api/v1/admin/ai/functions/SUMMARY/trial', {}), actions: ['ai.trial.run'] };
      },
      'POST /api/v1/admin/ai/functions/:code/activate': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
        setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
        const { id: courtId } = await createCourt();
        return { run: () => client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId }), actions: ['ai.function.activated'] };
      },
      'POST /api/v1/admin/ai/functions/:code/deactivate': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const keyId = await aiKeyRow(client);
        await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
        setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
        const { id: courtId } = await createCourt();
        await client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId });
        return { run: () => client.post('/api/v1/admin/ai/functions/SUMMARY/deactivate', { courtId }), actions: ['ai.function.deactivated'] };
      },
      'POST /api/v1/admin/ai/user-cap': async () => {
        const { client } = await adminSession();
        await client.csrf();
        return { run: () => client.post('/api/v1/admin/ai/user-cap', { dailyCap: 40 }), actions: ['ai.user-cap.changed'] };
      },
      'POST /api/v1/admin/ai/functions/:code/measurements': async () => {
        const { client } = await adminSession();
        const keyId = await aiKeyRow(client);
        await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-matrix' }] });
        return { run: () => client.post('/api/v1/admin/ai/functions/SUMMARY/measurements', { rank: 0 }), actions: ['ai.measurement.started'] };
      },
      // What is asked of a model is in the technical log, never in the event log (decision 301).
      'POST /api/v1/admin/ai/measurements/:id/next': async () => {
        const { client, measurementId } = await measurementUnderWay();
        return { run: () => client.post(`/api/v1/admin/ai/measurements/${measurementId}/next`, {}), actions: [], technicalLogAlone: true };
      },
      'POST /api/v1/admin/ai/measurements/:id/assess': async () => {
        const { client, measurementId } = await measurementUnderWay();
        const ran = await client.post<{ itemCode: string }>(`/api/v1/admin/ai/measurements/${measurementId}/next`, {});
        return { run: () => client.post(`/api/v1/admin/ai/measurements/${measurementId}/assess`, { itemCode: ran.data!.itemCode, verdict: 'ACCEPTED' }), actions: ['ai.measurement.assessed'] };
      },
      'POST /api/v1/cases/:caseId/ai/summary': async () => {
        const { c, path, body } = await summaryOfFile();
        return { run: () => c.post(path, body), actions: [], technicalLogAlone: true };
      },
      'POST /api/v1/cases/:caseId/ai/summary/:proposalId/close': async () => {
        const { c, path, body } = await summaryOfFile();
        const asked = await c.post<{ proposalId: string }>(path, body);
        return { run: () => c.post(`${path}/${asked.data!.proposalId}/close`, { decision: 'ACCEPT' }), actions: ['ai.proposal.closed'] };
      },
      'POST /api/v1/admin/outages': async () => {
        const { client } = await adminSession();
        await client.csrf();
        const startedAt = pastHour();
        return {
          run: () => client.post('/api/v1/admin/outages', { startedAt: startedAt.toISOString(), endedAt: new Date(startedAt.getTime() + 3_600_000).toISOString() }),
          actions: ['platform.outage.recorded'],
        };
      },
      'POST /api/v1/admin/outages/:id/end': async () => {
        const { client } = await adminSession();
        const id = await outageRow(true);
        await client.csrf();
        return { run: () => client.post(`/api/v1/admin/outages/${id}/end`, { endedAt: new Date().toISOString() }), actions: ['platform.outage.ended'] };
      },
      'POST /api/v1/admin/outages/:id/bulletin': async () => {
        const { client } = await adminSession();
        const id = await outageRow(false);
        await client.csrf();
        return { run: () => client.post(`/api/v1/admin/outages/${id}/bulletin`, { reference: 'BLG-MATRIX-2' }), actions: ['platform.outage.bulletin-recorded'] };
      },
      'POST /api/v1/admin/accounts/:id/disable': async () => {
        const { client } = await adminSession();
        const target = await createUser({ roles: ['LAWYER'], isDemo: false });
        await client.csrf();
        return {
          run: () => client.post(`/api/v1/admin/accounts/${target.id}/disable`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-MATRIX-5B-5' }),
          actions: ['admin.account.disabled'],
        };
      },
      'POST /api/v1/admin/accounts/:id/enable': async () => {
        const { client } = await adminSession();
        const target = await createUser({ roles: ['LAWYER'], isDemo: false, disabled: true });
        await client.csrf();
        return {
          run: () => client.post(`/api/v1/admin/accounts/${target.id}/enable`, { reason: 'ERROR_CORRECTION', requestReference: 'REQ-MATRIX-5B-6' }),
          actions: ['admin.account.enabled'],
        };
      },
      'POST /api/v1/admin/roles/:id/revoke': async () => {
        const { client } = await adminSession();
        const target = await createUser({ roles: ['LAWYER'], isDemo: false });
        await client.csrf();
        return {
          run: () => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/revoke`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-MATRIX-5B-7' }),
          actions: ['admin.role.revoked'],
        };
      },
      'POST /api/v1/admin/roles/:id/firm': async () => {
        const { client } = await adminSession();
        const target = await createUser({ roles: ['LAWYER'], isDemo: false });
        await client.csrf();
        return {
          run: () => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/firm`, { firm: { name: 'مكتب مفترض', kind: 'OFFICE' }, manager: true, requestReference: 'REQ-MATRIX-4J-2' }),
          actions: ['admin.lawyer.firm-set'],
        };
      },
      'POST /api/v1/office/delegations': async () => {
        const { client, assistant } = await officeCast();
        return { run: () => client.post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId }), actions: ['office.assistant.delegated'] };
      },
      'POST /api/v1/office/delegations/:delegationId/end': async () => {
        const { client, assistant } = await officeCast();
        const granted = await client.post<{ delegationId: string }>('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId });
        return { run: () => client.post(`/api/v1/office/delegations/${granted.data?.delegationId ?? ''}/end`, {}), actions: ['office.delegation.ended'] };
      },
      'POST /api/v1/filings/prepared': async () => {
        const { client, lawyer, assistant } = await officeCast();
        await client.post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId });
        const own = await login(assistant);
        await own.csrf();
        return { run: () => own.post('/api/v1/filings/prepared', { lawyerUserId: lawyer.id }), actions: ['filing.draft.created'] };
      },
      'POST /api/v1/admin/roles/:id/standing': async () => {
        const { client } = await adminSession();
        const target = await createUser({ roles: ['LAWYER'], isDemo: false });
        await client.csrf();
        return {
          run: () => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/standing`, { standing: 'SUSPENDED', reason: 'BAR_DECISION', requestReference: 'REQ-MATRIX-5B-8' }),
          actions: ['admin.lawyer.standing-changed'],
        };
      },
      'POST /api/v1/filings': async () => {
        const client = await login(await createUser({ roles: ['LAWYER'] }));
        await client.csrf();
        return { run: () => client.post('/api/v1/filings', {}), actions: ['filing.draft.created'] };
      },
      'POST /api/v1/filings/paper': async () => {
        const client = await login(await createUser({ roles: ['CLERK_REGISTRATION'] }));
        await client.csrf();
        return { run: () => client.post('/api/v1/filings/paper', {}), actions: ['filing.draft.created'] };
      },
      'POST /api/v1/filings/:draftId': async () => {
        const client = await login(await createUser({ roles: ['LAWYER'] }));
        const draftId = await createDraft(client);
        return { run: () => client.post(`/api/v1/filings/${draftId}`, { caseType: COMMERCIAL_PAYMENT }), actions: ['filing.draft.updated'] };
      },
      'POST /api/v1/filings/:draftId/application-text': async () => {
        const client = await login(await createUser({ roles: ['LAWYER'] }));
        const draftId = await createDraft(client);
        return { run: () => client.post(`/api/v1/filings/${draftId}/application-text`, { text: 'نص المقال' }), actions: ['filing.application.pasted'] };
      },
      'POST /api/v1/filings/:draftId/documents': async () => {
        const client = await login(await createUser({ roles: ['LAWYER'] }));
        const draftId = await createDraft(client);
        return {
          run: () => upload(client, draftId, { kind: 'EXHIBIT', name: 'exhibit.pdf', bytes: pdfBytes('exhibit'), nature: 'ORIGINAL' }),
          actions: ['filing.document.uploaded'],
        };
      },
      'POST /api/v1/filings/:draftId/documents/:documentId': async () => {
        const client = await login(await createUser({ roles: ['LAWYER'] }));
        const draftId = await createDraft(client);
        const res = await upload(client, draftId, { kind: 'EXHIBIT', name: 'exhibit.pdf', bytes: pdfBytes('exhibit') });
        return {
          run: () => client.post(`/api/v1/filings/${draftId}/documents/${res.data!.documentId}`, { nature: 'PHOTOCOPY' }),
          actions: ['filing.document.updated'],
        };
      },
      // Since decision 120 the lawyer signs before «أداء الرسوم القضائية», whose success registers the file.
      'POST /api/v1/filings/:draftId/payment': async () => {
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const client = await login(lawyer);
        const draftId = await prepareDraft(client, { exhibits: 1 });
        expect((await sign(client, draftId, secret)).status).toBe(200);
        return { run: () => client.post(`/api/v1/filings/${draftId}/payment`, {}), actions: ['payment.intent.opened'] };
      },
      'POST /api/v1/payments/:intentId/outcome': async () => {
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const client = await login(lawyer);
        const draftId = await prepareDraft(client, { exhibits: 1 });
        expect((await sign(client, draftId, secret)).status).toBe(200);
        const { intentId } = await openPayment(client, draftId);
        return { run: () => client.post(`/api/v1/payments/${intentId}/outcome`, { outcome: 'SUCCEEDED' }), actions: ['payment.succeeded', 'case.registered'] };
      },
      'POST /api/v1/filings/:draftId/submit': async () => {
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const client = await login(lawyer);
        const draftId = await prepareDraft(client, { exhibits: 1 });
        return { run: () => client.post(`/api/v1/filings/${draftId}/submit`, { secret }), actions: ['filing.signed'] };
      },
      'POST /api/v1/cases/:caseId/actions/:action': async () => {
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const filed = await fileCase(await login(lawyer), secret, { exhibits: 1 });
        const registry = await login(await createUser({ roles: ['CLERK_REGISTRATION'] }));
        await registry.csrf();
        return { run: () => registry.post(`/api/v1/cases/${filed.caseFileId}/actions/case.registration.stamp`, {}), actions: ['case.registration.stamped'] };
      },
      'POST /api/v1/envelopes/:envelopeId/uploads/:action': async () => {
        const bailiff = await createUser({ roles: ['BAILIFF'] });
        const secret = await giveSigningSecret(bailiff.id);
        const envelopeId = randomUUID();
        const partyId = (await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 LIMIT 1`, [fixtures.caseFile.id]))[0]?.id;
        await sql(
          `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, "agentUserId", status, "dispatchedAt", "createdAt")
           VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', $4, 'IN_PROGRESS', now() - interval '2 days', now() - interval '2 days')`,
          [envelopeId, fixtures.caseFile.id, partyId, bailiff.id],
        );
        // Accepted and started after it is written (Envelope_insert_guard, lot 7).
        await sql(`UPDATE "Envelope" SET "acceptedAt" = now() - interval '1 day', "startedAt" = now() - interval '1 day' WHERE id = $1`, [envelopeId]);
        const client = await login(bailiff);
        await client.csrf();
        const header = Buffer.from(JSON.stringify({ actAt: new Date(Date.now() - 3_600_000).toISOString(), note: 'سلم الاستدعاء', secret }), 'utf8').toString('base64url');
        return {
          run: () =>
            client.post(`/api/v1/envelopes/${envelopeId}/uploads/envelope.certificate.file`, undefined, {
              query: { name: 'certificate.pdf' },
              rawBody: Buffer.from(pdfBytes('matrix certificate')),
              headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
            }),
          actions: ['case.certificate.filed'],
        };
      },
      'POST /api/v1/envelopes/:envelopeId/actions/:action': async () => {
        const bailiff = await createUser({ roles: ['BAILIFF'] });
        const envelopeId = randomUUID();
        const partyId = (await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 LIMIT 1`, [fixtures.caseFile.id]))[0]?.id;
        await sql(
          `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, "agentUserId", status, "dispatchedAt", "createdAt") VALUES ($1, $2, $3, 'SUMMONS', 'BAILIFF', $4, 'DISPATCHED', now(), now())`,
          [envelopeId, fixtures.caseFile.id, partyId, bailiff.id],
        );
        const client = await login(bailiff);
        await client.csrf();
        return { run: () => client.post(`/api/v1/envelopes/${envelopeId}/actions/envelope.accept`, {}), actions: ['envelope.accepted'] };
      },
      'POST /api/v1/cases/:caseId/uploads/:action': async () => {
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const filed = await fileCase(await login(lawyer), secret, { exhibits: 1, card: withParties(PUBLIC_DEFENDANT_CASE, [PUBLIC_ESTABLISHMENT]) });
        const prosecutor = await login(await createUser({ roles: ['PUBLIC_PROSECUTOR'] }));
        await prosecutor.csrf();
        return {
          run: () =>
            prosecutor.post(`/api/v1/cases/${filed.caseFileId}/uploads/case.prosecution.conclusions`, undefined, {
              query: { name: 'conclusions.pdf' },
              rawBody: Buffer.from(pdfBytes('conclusions')),
              headers: { 'content-type': 'application/octet-stream' },
            }),
          actions: ['case.document.filed'],
        };
      },
      // Phase 4, lot 4ب.
      'POST /api/v1/appearances': async () => {
        const court = await theCourt();
        const file = await createCaseFile({ courtId: court.id, status: 'IN_PREPARATION' });
        await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "idNumber", position) VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد عين', 'MX778899', 1)`, [randomUUID(), file.id]);
        const lawyer = await createUser({ roles: ['LAWYER'] });
        const secret = await giveSigningSecret(lawyer.id);
        const client = await login(lawyer);
        await client.csrf();
        return {
          run: () => client.post('/api/v1/appearances', { courtId: court.id, number: file.number, code: file.code, year: file.year, party: { idNumber: 'MX778899' }, powerText: 'نيابة مكتوبة', secret }),
          actions: ['case.counsel.appeared'],
        };
      },
      'POST /api/v1/cases/:caseId/brief-drafts': async () => {
        const { client, caseFileId, partyId } = await counselOfFile();
        return { run: () => client.post(`/api/v1/cases/${caseFileId}/brief-drafts`, { partyId, kind: 'REPLY' }), actions: ['brief.draft.created'] };
      },
      'POST /api/v1/brief-drafts/:draftId/text': async () => {
        const { client, draftId } = await briefDraftOf();
        return { run: () => client.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: في الشكل.' }), actions: ['brief.draft.updated'] };
      },
      'POST /api/v1/brief-drafts/:draftId/claims': async () => {
        const { client, draftId } = await briefDraftOf();
        return { run: () => client.post(`/api/v1/brief-drafts/${draftId}/claims`, { claims: [{ nature: 'DAMAGES', amountCents: 100_000 }] }), actions: ['brief.draft.updated'] };
      },
      'POST /api/v1/brief-drafts/:draftId/main': async () => {
        const { client, draftId } = await briefDraftOf();
        return {
          run: () => client.post(`/api/v1/brief-drafts/${draftId}/main`, undefined, { query: { name: 'brief.pdf' }, rawBody: Buffer.from(pdfBytes('brief')), headers: { 'content-type': 'application/octet-stream' } }),
          actions: ['brief.draft.updated'],
        };
      },
      'POST /api/v1/brief-drafts/:draftId/exhibits': async () => {
        const { client, draftId } = await briefDraftOf();
        return { run: () => addExhibitTo(client, draftId), actions: ['brief.draft.updated'] };
      },
      'POST /api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove': async () => {
        const { client, draftId } = await briefDraftOf();
        const added = await addExhibitTo(client, draftId);
        return { run: () => client.post(`/api/v1/brief-drafts/${draftId}/exhibits/${(added.data as { exhibitId: string }).exhibitId}/remove`, {}), actions: ['brief.draft.updated'] };
      },
      'POST /api/v1/expert/missions/:caseId/report-drafts': async () => {
        const { client, caseFileId } = await expertOnMission();
        return { run: () => client.post(`/api/v1/expert/missions/${caseFileId}/report-drafts`, {}), actions: ['expert.report-draft.created'] };
      },
      'POST /api/v1/report-drafts/:draftId/text': async () => {
        const { client, draftId } = await reportDraftOf();
        return { run: () => client.post(`/api/v1/report-drafts/${draftId}/text`, { text: 'خلاصة الخبرة.' }), actions: ['expert.report-draft.updated'] };
      },
      'POST /api/v1/report-drafts/:draftId/main': async () => {
        const { client, draftId } = await reportDraftOf();
        return {
          run: () => client.post(`/api/v1/report-drafts/${draftId}/main`, undefined, { query: { name: 'report.pdf' }, rawBody: Buffer.from(pdfBytes('report')), headers: { 'content-type': 'application/octet-stream' } }),
          actions: ['expert.report-draft.updated'],
        };
      },
      'POST /api/v1/report-drafts/:draftId/annexes': async () => {
        const { client, draftId } = await reportDraftOf();
        return { run: () => addAnnexTo(client, draftId), actions: ['expert.report-draft.updated'] };
      },
      'POST /api/v1/report-drafts/:draftId/annexes/:annexId/remove': async () => {
        const { client, draftId } = await reportDraftOf();
        const added = await addAnnexTo(client, draftId);
        return { run: () => client.post(`/api/v1/report-drafts/${draftId}/annexes/${added.data?.annexes[0]?.id ?? ''}/remove`, {}), actions: ['expert.report-draft.updated'] };
      },
      'POST /api/v1/cases/:caseId/open': async () => {
        const court = await theCourt();
        const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }] });
        const file = await createCaseFile({ courtId: court.id, status: 'RAPPORTEUR_ASSIGNED' });
        await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [file.id, judge.id]);
        const client = await login(judge);
        await client.csrf();
        return { run: () => client.post(`/api/v1/cases/${file.id}/open`, {}), actions: ['case.file.opened'] };
      },
      'POST /api/v1/cases/:caseId/judge-notes': async () => {
        const court = await theCourt();
        const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }] });
        const file = await createCaseFile({ courtId: court.id, status: 'RAPPORTEUR_ASSIGNED' });
        await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [file.id, judge.id]);
        const client = await login(judge);
        await client.csrf();
        return { run: () => client.post(`/api/v1/cases/${file.id}/judge-notes`, { text: 'ملاحظة', revision: 0 }), actions: ['case.judge-notes.saved'] };
      },
      'POST /api/v1/court/delegations': async () => {
        const court = await theCourt();
        const president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }] });
        const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }] });
        const secret = await giveSigningSecret(president.id);
        const client = await login(president);
        await client.csrf();
        const today = moroccoDay(new Date());
        return {
          run: () => client.post('/api/v1/court/delegations', { deputyUserId: judge.id, startsOn: today, endsOn: today, secret }),
          actions: ['court.delegation.granted'],
        };
      },
      'POST /api/v1/court/delegations/:delegationId/end': async () => {
        const court = await theCourt();
        const president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }] });
        const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }] });
        const secret = await giveSigningSecret(president.id);
        const client = await login(president);
        const today = moroccoDay(new Date());
        const granted = await client.post<{ delegationId: string }>('/api/v1/court/delegations', { deputyUserId: judge.id, startsOn: today, endsOn: today, secret });
        expect(granted.status, describeResponse(granted)).toBe(200);
        return { run: () => client.post(`/api/v1/court/delegations/${granted.data!.delegationId}/end`, { secret }), actions: ['court.delegation.ended'] };
      },
      'POST /api/v1/court/hearings/:hearingId/composition': async () => {
        const { hearingId, users } = await hearingToPreside();
        const client = await login(users.panelPresident);
        const body = { expectedVersion: 0, memberUserIds: [users.panelMember.id, users.rapporteur.id], clerkUserId: users.hearingClerk.id };
        return { run: () => client.post(`/api/v1/court/hearings/${hearingId}/composition`, body), actions: ['hearing.composition.fixed'] };
      },
      'POST /api/v1/court/hearings/:hearingId/mode': async () => {
        const { hearingId, users } = await hearingToPreside();
        const client = await login(users.panelPresident);
        return { run: () => client.post(`/api/v1/court/hearings/${hearingId}/mode`, { mode: 'ELECTRONIC' }), actions: ['hearing.mode.decided'] };
      },
      'POST /api/demo/switch-account': async () => {
        const target = await createUser({ roles: ['BAILIFF'], isDemo: true });
        const client = await visitor();
        await client.csrf();
        return {
          run: () => client.post('/api/demo/switch-account', undefined, { query: { roleAssignmentId: target.roleAssignmentId } }),
          actions: ['demo.account.switched'],
        };
      },
    };

    it('has a success fixture for every non-GET endpoint of the registry', () => {
      const missing = ENDPOINTS.filter((e) => e.method !== 'GET')
        .map(keyOf)
        .filter((key) => !SUCCESS[key] && !NO_SUCCESS_PATH[key]);
      expect(missing, 'non-GET endpoints without a success fixture').toEqual([]);
    });

    for (const endpoint of ENDPOINTS.filter((e) => e.method !== 'GET')) {
      const key = keyOf(endpoint);
      const fixture = SUCCESS[key];
      if (!fixture) continue;
      it(`${key} appends an event when it succeeds`, async () => {
        const success = await fixture();
        const usage = () => count(`SELECT count(*) FROM "AiUsage"`);
        const asked = await usage();
        const { result: res, events } = await capturingEvents(success.run);
        expect(res.status, describeResponse(res)).toBeGreaterThanOrEqual(200);
        expect(res.status, describeResponse(res)).toBeLessThan(300);
        if (success.technicalLogAlone) {
          expect(events.map((e) => e.action), `${key} says in the event log that a model was asked`).toEqual([]);
          expect(await usage(), `${key} left no row in the technical log`).toBe(asked + 2);
          return;
        }
        expect(events.length, `${key} appended no event`).toBeGreaterThan(0);
        if (success.actions.length > 0) {
          const actions = events.map((e) => e.action);
          expect(
            success.actions.some((a) => actions.includes(a)),
            `${key}: expected one of ${success.actions.join(', ')} among ${actions.join(', ')}`,
          ).toBe(true);
        }
      });
    }
  });
});
