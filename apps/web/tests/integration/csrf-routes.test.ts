// Memo row 12 of Phase 0, extended to every state-changing route (Phase 1 and
// Phase 2 memo row 18; independent review IR-17). The routes are taken from the
// endpoint registry: every non-GET endpoint that is not public, and every GET it
// marks as having effects (the commercial-register lookup, decision 80), must
// have a probe here, so that a route added later is in this test or fails it. Each
// probe is the request a legitimate browser of the right role would send, on
// a session of its own (a pending one where the route needs it). Sent without
// a CSRF token, and with a wrong one, the request is refused at the CSRF step
// (403 CSRF_REJECTED, an access.denied record naming the step and the
// endpoint, and no other record), and no table of the platform changes. Sent
// with the token, the same request passes that step; for the routes of Phases
// 1 and 2 it succeeds and changes the database (the positive witness).
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { moroccoDay } from '@mahkama/core';
import { setAiFunctionForTests } from '@/server/ai/functions';
import { setOutboundTransportForTests } from '@/server/outbound/client';
import { accountDraft, adminSession, createAccount } from '../helpers/admin';
import { accessCode, login, startLogin, visitor, reauthenticate } from '../helpers/auth';
import { caseScenario, hearingToPreside, openExpertMission } from '../helpers/cases';
import { capturingEvents, notificationsOf, sql } from '../helpers/db';
import { createCaseFile, createCourt, createOrganization, createUser, theCourt, type TestUser } from '../helpers/factories';
import { createDraft, fileCase, giveSigningSecret, openPayment, prepareDraft, sign, upload } from '../helpers/filings';
import { Client, describeResponse, loadEndpoints, type ApiResponse, type EndpointEntry, type RequestOptions } from '../helpers/http';
import { HEARING_SECRET, registerToSign, sittingFile } from '../helpers/hearings';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';
import { pdfBytes } from '../helpers/samples';
import {
  COMMERCIAL_PAYMENT,
  MODEL_CASE_APPLICATION_TEXT,
  PUBLIC_DEFENDANT_CASE,
  PUBLIC_ESTABLISHMENT,
  withParties,
} from '../acceptance/model-case-filing.fixture';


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

useFreshDatabase();

const ENDPOINTS: readonly EndpointEntry[] = await loadEndpoints();
const STATE_CHANGING = ENDPOINTS.filter((e) => (e.method !== 'GET' || e.sideEffects === true) && e.access.kind !== 'public');

// ---------------------------------------------------------------------------
// What "nothing changed" means: every table but the event log (checked record
// by record) and the request counters (the refusal budget counts the refusal),
// with the last activity of a session left out.

let tables: string[] = [];

async function fingerprint(): Promise<Record<string, string>> {
  if (tables.length === 0) {
    const rows = await sql<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
    tables = rows.map((r) => r.tablename).filter((t) => !['_prisma_migrations', 'Event', 'RateLimitHit'].includes(t));
  }
  const query = tables
    .map((t) => {
      const name = t.replace(/"/g, '');
      return `SELECT '${name}' AS t, md5(coalesce(string_agg(x, ',' ORDER BY x), '')) AS h FROM (SELECT (to_jsonb(r) - 'lastSeenAt')::text AS x FROM "${name}" r) s`;
    })
    .join(' UNION ALL ');
  const rows = await sql<{ t: string; h: string }>(query);
  return Object.fromEntries(rows.map((r) => [r.t, r.h]));
}

function changedTables(before: Record<string, string>, after: Record<string, string>): string[] {
  return Object.keys({ ...before, ...after }).filter((t) => before[t] !== after[t]);
}

// ---------------------------------------------------------------------------
// Probes

interface Prepared {
  /** sends the request with these CSRF options (and nothing else changed) */
  readonly send: (csrf: Pick<RequestOptions, 'csrf'>) => Promise<ApiResponse>;
  /** what the request does with its token: change the database, or only pass the CSRF step */
  readonly witness: 'changes' | 'passes';
}

type Probe = () => Promise<Prepared>;

interface World {
  readonly registry: TestUser;
  readonly prosecutor: TestUser;
}
let world!: World;

/** A lawyer of its own for each probe: one account logging in two dozen times would be locked. */
async function lawyerSession(): Promise<Client> {
  return login(await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' }));
}

/** A lawyer with a signing secret, for the probes that file. */
async function filingLawyer(): Promise<{ client: Client; secret: string }> {
  const user = await createUser({ roles: ['LAWYER'], label: 'filing-lawyer' });
  const secret = await giveSigningSecret(user.id, `Signing-${randomBytes(6).toString('hex')}`);
  return { client: await login(user), secret };
}
/** A filed case, its signed application, and the filing lawyer's session that reads it. */
async function signedApplication(): Promise<{ client: Client; caseFileId: string; documentId: string }> {
  const lawyer = await filingLawyer();
  const filed = await fileCase(lawyer.client, lawyer.secret, { exhibits: 1 });
  const rows = await sql<{ id: string }>(
    `SELECT d.id FROM "Document" d JOIN "SignatureCircle" c ON c."documentId" = d.id WHERE d."caseFileId" = $1 ORDER BY d."depositedAt" LIMIT 1`,
    [filed.caseFileId],
  );
  const documentId = rows[0]?.id;
  if (!documentId) throw new Error('the filed case has no signed document');
  return { client: lawyer.client, caseFileId: filed.caseFileId, documentId };
}

/** A president of the court with a signing secret, and a judge of that court to delegate to. */
async function delegatingPresident(): Promise<{ client: Client; secret: string; judge: TestUser }> {
  const court = await theCourt();
  const president = await createUser({ roles: [{ role: 'COURT_PRESIDENT', courtId: court.id }], label: 'delegating-president' });
  const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }], label: 'deputy' });
  const secret = await giveSigningSecret(president.id, `Signing-${randomBytes(6).toString('hex')}`);
  return { client: await login(president), secret, judge };
}

/** A brief's draft of the defendant's counsel, in a file in preparation (lot 4ب). */
async function briefDraft(): Promise<{ c: Client; draftId: string }> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const c = await login(scenario.users.defenseLawyer);
  const created = await c.post<{ draftId: string }>(`/api/v1/cases/${scenario.caseFileId}/brief-drafts`, { partyId: scenario.defendantPartyId, kind: 'REPLY' });
  expect(created.status, describeResponse(created)).toBe(200);
  return { c, draftId: created.data!.draftId };
}

/** A report's draft of the expert of an open mission (lot 4هـ). */
async function reportDraft(): Promise<{ c: Client; draftId: string }> {
  const scenario = await caseScenario({ status: 'IN_PREPARATION' });
  const c = await login((await openExpertMission(scenario.caseFileId)).expert);
  const created = await c.post<{ draftId: string }>(`/api/v1/expert/missions/${scenario.caseFileId}/report-drafts`, {});
  expect(created.status, describeResponse(created)).toBe(200);
  return { c, draftId: created.data!.draftId };
}

const pdfBody = (note: string): RequestOptions => ({
  rawBody: Buffer.from(pdfBytes(note)),
  headers: { 'content-type': 'application/octet-stream' },
});

/** A litigant's session, re-authenticated when asked (lot 7). */
async function litigantSession(reauthenticated = false): Promise<Client> {
  const user = await createUser({ roles: ['LITIGANT'], label: 'csrf-litigant' });
  const c = await login(user);
  if (reauthenticated) await c.post('/api/v1/auth/reauth', { password: user.password });
  return c;
}
/** A lawyer of a firm, recently re-authenticated, and an assistant of the same firm (lot 4ي). */
async function officeSession() {
  const organizationId = await createOrganization('LAW_FIRM');
  const lawyer = await createUser({ roles: [{ role: 'LAWYER', organizationId }], label: 'csrf-office-lawyer' });
  const assistant = await createUser({ roles: [{ role: 'LAWYER_ASSISTANT', organizationId }], label: 'csrf-office-assistant' });
  const client = await login(lawyer);
  await reauthenticate(client, lawyer.password ?? '');
  return { client, lawyer, assistant };
}

/** A supervisor of an organisation's account, re-authenticated when asked, with a staff member of it (lot 7). */
async function supervisorSession(reauthenticated = false): Promise<{ client: Client; staff: TestUser }> {
  const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
  const user = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'csrf-supervisor' });
  const staff = await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId }], label: 'csrf-staff' });
  const client = await login(user);
  if (reauthenticated) await client.post('/api/v1/auth/reauth', { password: user.password });
  return { client, staff };
}

const PROBES: Readonly<Record<string, Probe>> = {
  // Phase 3, lot 7: the litigant's space and the space of public-law persons.
  'litigant.contact.verify': async () => {
    const c = await litigantSession();
    return { witness: 'changes', send: (o) => c.post('/api/v1/account/contact/verify', { channel: 'EMAIL' }, o) };
  },
  'litigant.contact.verify.confirm': async () => {
    const c = await litigantSession();
    return { witness: 'passes', send: (o) => c.post('/api/v1/account/contact/verify/confirm', { channel: 'EMAIL', code: '123456' }, o) };
  },
  'litigant.contact.change': async () => {
    const c = await litigantSession(true);
    return { witness: 'changes', send: (o) => c.post('/api/v1/account/contact/change', { channel: 'PHONE', value: '+212600000001' }, o) };
  },
  'litigant.contact.change.confirm': async () => {
    const c = await litigantSession(true);
    return { witness: 'passes', send: (o) => c.post('/api/v1/account/contact/change/confirm', { channel: 'PHONE', code: '123456' }, o) };
  },
  'litigant.e-service.accept': async () => {
    const c = await litigantSession(true);
    return { witness: 'passes', send: (o) => c.post('/api/v1/account/e-service', { accept: true }, o) };
  },
  'organization.units.create': async () => {
    const { client } = await supervisorSession();
    return { witness: 'changes', send: (o) => client.post('/api/v1/organization/units', { name: 'المصلحة القانونية', kind: 'LEGAL_SERVICE' }, o) };
  },
  'organization.staff.set': async () => {
    const { client, staff } = await supervisorSession();
    return { witness: 'changes', send: (o) => client.post(`/api/v1/organization/staff/${staff.roleAssignmentId}`, { unitId: null, serviceDeputy: true }, o) };
  },
  'organization.allocations.set': async () => {
    const { client } = await supervisorSession();
    return { witness: 'passes', send: (o) => client.post('/api/v1/organization/allocations', { caseFileId: randomUUID(), unitId: null }, o) };
  },
  'organization.contacts.add': async () => {
    const { client } = await supervisorSession(true);
    return { witness: 'changes', send: (o) => client.post('/api/v1/organization/contacts', { channel: 'PHONE', value: '+212600000002' }, o) };
  },
  'organization.contacts.confirm': async () => {
    const { client } = await supervisorSession();
    return { witness: 'passes', send: (o) => client.post(`/api/v1/organization/contacts/${randomUUID()}/confirm`, { code: '123456' }, o) };
  },
  // Phase 0
  'access.submit': () => {
    const c = new Client();
    return Promise.resolve({ witness: 'passes', send: (o) => c.post('/api/v1/access', { code: accessCode() }, o) });
  },
  'auth.login': async () => {
    const user = await createUser({ roles: ['LAWYER'] });
    const c = await visitor();
    return { witness: 'changes', send: (o) => c.post('/api/v1/auth/login', { email: user.email, password: user.password }, o) };
  },
  'auth.second-factor': async () => {
    const pending = await startLogin(await createUser({ roles: ['LAWYER'] }));
    return { witness: 'changes', send: (o) => pending.client.post('/api/v1/auth/second-factor', { code: pending.code }, o) };
  },
  'auth.second-factor.resend': async () => {
    const pending = await startLogin(await createUser({ roles: ['LAWYER'] }));
    return { witness: 'passes', send: (o) => pending.client.post('/api/v1/auth/second-factor/resend', undefined, o) };
  },
  'auth.role': async () => {
    const user = await createUser({ roles: ['JUDGE_RAPPORTEUR', 'PANEL_PRESIDENT'] });
    const c = await login(user, { stopAtRole: true });
    return { witness: 'changes', send: (o) => c.post('/api/v1/auth/role', { roleAssignmentId: user.roleAssignmentId }, o) };
  },
  'auth.logout': async () => {
    const c = await login(await createUser({ roles: ['LAWYER'] }));
    return { witness: 'changes', send: (o) => c.post('/api/v1/auth/logout', undefined, o) };
  },
  'auth.reauth': async () => {
    const user = await createUser({ roles: ['LAWYER'] });
    const c = await login(user);
    return { witness: 'changes', send: (o) => c.post('/api/v1/auth/reauth', { password: user.password }, o) };
  },
  'auth.activate': async () => {
    const c = await visitor();
    return { witness: 'passes', send: (o) => c.post('/api/v1/auth/activate', { token: randomBytes(32).toString('base64url'), password: 'Activation-password-2026' }, o) };
  },
  'notifications.mark-read': async () => {
    const user = await createUser({ roles: ['LAWYER'] });
    const c = await login(user);
    const id = (await notificationsOf(user.id))[0]?.id ?? '';
    return { witness: 'changes', send: (o) => c.post(`/api/v1/notifications/${id}/read`, undefined, o) };
  },
  'preferences.update': async () => {
    const c = await visitor();
    return { witness: 'passes', send: (o) => c.post('/api/v1/preferences', { locale: 'fr' }, o) };
  },
  'admin.accounts.create': async () => {
    const { client } = await adminSession();
    const draft = accountDraft();
    return { witness: 'changes', send: (o) => createAccount(client, draft, o) };
  },
  'admin.accounts.reissue-activation': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], password: null, isDemo: false });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/accounts/${target.id}/activation`, undefined, o) };
  },
  // Phase 3, شطر 5ب: the account's lifecycle (decision 130).
  'admin.accounts.disable': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], isDemo: false });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/accounts/${target.id}/disable`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-CSRF-5B-0001' }, o) };
  },
  // Phase 8, lot 8أ: the settings of the AI layer (decision 302).
  'admin.ai.key.add': async () => {
    const { client } = await adminSession();
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/keys', { provider: 'DEEPSEEK', label: 'مفتاح', key: aiKeyValue(), dailyCap: 10 }, o) };
  },
  'admin.ai.key.replace': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/ai/keys/${keyId}/replace`, { key: aiKeyValue() }, o) };
  },
  'admin.ai.key.settings': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/ai/keys/${keyId}/settings`, { dailyCap: 5, disabled: true }, o) };
  },
  'admin.ai.key.delete': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/ai/keys/${keyId}/delete`, {}, o) };
  },
  'admin.ai.key.test': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/ai/keys/${keyId}/test`, {}, o) };
  },
  'admin.ai.assignment.set': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] }, o) };
  },
  'admin.ai.trial.run': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/functions/SUMMARY/trial', {}, o) };
  },
  'admin.ai.function.activate': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
    setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
    const { id: courtId } = await createCourt();
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId }, o) };
  },
  'admin.ai.function.deactivate': async () => {
    const { client } = await adminSession();
    const keyId = await aiKeyRow(client);
    await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
    setAiFunctionForTests('SUMMARY', { action: 'case.view', measured: true });
    const { id: courtId } = await createCourt();
    await client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId });
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/functions/SUMMARY/deactivate', { courtId }, o) };
  },
  'admin.ai.user-cap.set': async () => {
    const { client } = await adminSession();
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/ai/user-cap', { dailyCap: 40 }, o) };
  },
  // Lot «سجل الأعطال والشهادة الورقية»: the outage register (decision 111).
  'admin.outages.record': async () => {
    const { client } = await adminSession();
    const startedAt = pastHour();
    return { witness: 'changes', send: (o) => client.post('/api/v1/admin/outages', { startedAt: startedAt.toISOString(), endedAt: new Date(startedAt.getTime() + 3_600_000).toISOString() }, o) };
  },
  'admin.outages.end': async () => {
    const { client } = await adminSession();
    const id = await outageRow(true);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/outages/${id}/end`, { endedAt: new Date().toISOString() }, o) };
  },
  'admin.outages.bulletin': async () => {
    const { client } = await adminSession();
    const id = await outageRow(false);
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/outages/${id}/bulletin`, { reference: 'BLG-CSRF-0001' }, o) };
  },
  'admin.accounts.enable': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], isDemo: false, disabled: true });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/accounts/${target.id}/enable`, { reason: 'ERROR_CORRECTION', requestReference: 'REQ-CSRF-5B-0002' }, o) };
  },
  'admin.roles.revoke': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], isDemo: false });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/revoke`, { reason: 'END_OF_DUTIES', requestReference: 'REQ-CSRF-5B-0003' }, o) };
  },
  'admin.lawyers.standing': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], isDemo: false });
    return {
      witness: 'changes',
      send: (o) => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/standing`, { standing: 'SUSPENDED', reason: 'BAR_DECISION', requestReference: 'REQ-CSRF-5B-0004' }, o),
    };
  },
  // Phase 4, lot 4ي: «حساب المكتب».
  'admin.lawyers.firm': async () => {
    const { client } = await adminSession();
    const target = await createUser({ roles: ['LAWYER'], isDemo: false });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/admin/roles/${target.roleAssignmentId}/firm`, { firm: { name: 'مكتب المسبار', kind: 'OFFICE' }, manager: false, requestReference: 'REQ-CSRF-4J-0001' }, o) };
  },
  'office.delegations.grant': async () => {
    const { client, assistant } = await officeSession();
    return { witness: 'changes', send: (o) => client.post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId }, o) };
  },
  'office.delegations.end': async () => {
    const { client, assistant } = await officeSession();
    const granted = await client.post<{ delegationId: string }>('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId });
    return { witness: 'changes', send: (o) => client.post(`/api/v1/office/delegations/${granted.data?.delegationId ?? ''}/end`, {}, o) };
  },
  'filings.prepare': async () => {
    const { client, assistant, lawyer } = await officeSession();
    await client.post('/api/v1/office/delegations', { assistantAssignmentId: assistant.roleAssignmentId });
    const c = await login(assistant);
    return { witness: 'changes', send: (o) => c.post('/api/v1/filings/prepared', { lawyerUserId: lawyer.id }, o) };
  },
  'demo.switch-account': async () => {
    const target = await createUser({ roles: ['LITIGANT'], isDemo: true });
    const c = await visitor();
    return { witness: 'changes', send: (o) => c.post('/api/demo/switch-account', undefined, { ...o, query: { roleAssignmentId: target.roleAssignmentId } }) };
  },

  // Phase 1 and 2: the case's acts, the filing path, the payment
  'cases.action': async () => {
    const lawyer = await filingLawyer();
    const filed = await fileCase(lawyer.client, lawyer.secret, { exhibits: 1 });
    const c = await login(world.registry);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/cases/${filed.caseFileId}/actions/case.registration.stamp`, {}, o) };
  },
  // Phase 3, lot 6ب-2: the bailiff files the scan of the certificate on his envelope in progress (decision 142).
  'envelopes.upload': async () => {
    const bailiff = await createUser({ roles: ['BAILIFF'], label: 'csrf-bailiff-certificate' });
    const secret = await giveSigningSecret(bailiff.id, 'Csrf-bailiff-2026');
    const lawyer = await filingLawyer();
    const filed = await fileCase(lawyer.client, lawyer.secret, { exhibits: 1 });
    const party = (await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 LIMIT 1`, [filed.caseFileId]))[0]?.id;
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, "agentUserId", status, "dispatchedAt", "createdAt")
       VALUES (gen_random_uuid(), $1, $2, 'SUMMONS', 'BAILIFF', $3, 'IN_PROGRESS', now() - interval '2 days', now() - interval '2 days')`,
      [filed.caseFileId, party, bailiff.id],
    );
    // Accepted and started after it is written (Envelope_insert_guard, lot 7).
    await sql(`UPDATE "Envelope" SET "acceptedAt" = now() - interval '1 day', "startedAt" = now() - interval '1 day' WHERE "caseFileId" = $1 AND "agentUserId" = $2`, [filed.caseFileId, bailiff.id]);
    const created = (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "agentUserId" = $2`, [filed.caseFileId, bailiff.id]))[0]?.id;
    const c = await login(bailiff);
    const header = Buffer.from(JSON.stringify({ actAt: new Date(Date.now() - 3_600_000).toISOString(), note: 'سلم الاستدعاء', secret }), 'utf8').toString('base64url');
    return {
      witness: 'changes',
      send: (o) =>
        c.post(`/api/v1/envelopes/${String(created)}/uploads/envelope.certificate.file`, undefined, {
          ...o,
          ...pdfBody('certificate'),
          query: { name: 'certificate.pdf' },
          headers: { 'content-type': 'application/octet-stream', 'x-certificate': header },
        }),
    };
  },
  // Phase 3, lot 6أ: the bailiff's act on his envelope.
  'envelopes.action': async () => {
    const bailiff = await createUser({ roles: ['BAILIFF'], label: 'csrf-bailiff' });
    const lawyer = await filingLawyer();
    const filed = await fileCase(lawyer.client, lawyer.secret, { exhibits: 1 });
    const party = (await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 LIMIT 1`, [filed.caseFileId]))[0]?.id;
    await sql(
      `INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, "agentUserId", status, "dispatchedAt", "createdAt") VALUES (gen_random_uuid(), $1, $2, 'SUMMONS', 'BAILIFF', $3, 'DISPATCHED', now(), now())`,
      [filed.caseFileId, party, bailiff.id],
    );
    const created = (await sql<{ id: string }>(`SELECT id FROM "Envelope" WHERE "caseFileId" = $1 AND "agentUserId" = $2`, [filed.caseFileId, bailiff.id]))[0]?.id;
    const c = await login(bailiff);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/envelopes/${String(created)}/actions/envelope.accept`, {}, o) };
  },
  'cases.upload': async () => {
    const lawyer = await filingLawyer();
    const filed = await fileCase(lawyer.client, lawyer.secret, { exhibits: 1, card: withParties(PUBLIC_DEFENDANT_CASE, [PUBLIC_ESTABLISHMENT]) });
    const c = await login(world.prosecutor);
    return {
      witness: 'changes',
      send: (o) =>
        c.post(`/api/v1/cases/${filed.caseFileId}/uploads/case.prosecution.conclusions`, undefined, {
          ...o,
          ...pdfBody('conclusions'),
          query: { name: 'conclusions.pdf' },
        }),
    };
  },
  'filings.create': async () => {
    const c = await lawyerSession();
    return { witness: 'changes', send: (o) => c.post('/api/v1/filings', {}, o) };
  },
  'filings.create-paper': async () => {
    const c = await login(world.registry);
    return { witness: 'changes', send: (o) => c.post('/api/v1/filings/paper', {}, o) };
  },
  'filings.update': async () => {
    const c = await lawyerSession();
    const draftId = await createDraft(c);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/filings/${draftId}`, { caseType: COMMERCIAL_PAYMENT, defendantLocality: 'casablanca' }, o) };
  },
  'filings.application-text': async () => {
    const c = await lawyerSession();
    const draftId = await createDraft(c);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/filings/${draftId}/application-text`, { text: MODEL_CASE_APPLICATION_TEXT }, o) };
  },
  'filings.documents.upload': async () => {
    const c = await lawyerSession();
    const draftId = await createDraft(c);
    return {
      witness: 'changes',
      send: (o) =>
        c.post(`/api/v1/filings/${draftId}/documents`, undefined, {
          ...o,
          ...pdfBody('exhibit'),
          query: { kind: 'EXHIBIT', name: 'exhibit.pdf', title: 'عقد التوريد', nature: 'ORIGINAL' },
        }),
    };
  },
  'filings.documents.update': async () => {
    const c = await lawyerSession();
    const draftId = await createDraft(c);
    const uploaded = await upload(c, draftId, { kind: 'EXHIBIT', name: 'exhibit.pdf', bytes: pdfBytes('exhibit'), nature: 'ORIGINAL' });
    expect(uploaded.status, describeResponse(uploaded)).toBe(200);
    const documentId = uploaded.data!.documentId;
    return { witness: 'changes', send: (o) => c.post(`/api/v1/filings/${draftId}/documents/${documentId}`, { title: 'عنوان جديد' }, o) };
  },
  // Since decision 120 the lawyer signs before «أداء الرسوم القضائية».
  'filings.payment.open': async () => {
    const { client: c, secret } = await filingLawyer();
    const draftId = await prepareDraft(c, { exhibits: 1 });
    expect((await sign(c, draftId, secret)).status).toBe(200);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/filings/${draftId}/payment`, {}, o) };
  },
  'payments.outcome': async () => {
    const { client: c, secret } = await filingLawyer();
    const draftId = await prepareDraft(c, { exhibits: 1 });
    expect((await sign(c, draftId, secret)).status).toBe(200);
    const { intentId } = await openPayment(c, draftId);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/payments/${intentId}/outcome`, { outcome: 'SUCCEEDED' }, o) };
  },
  // A GET with effects (decision 80): it asks the register and spends the session's budget, in the lawyer's name.
  'registers.commercial.lookup': async () => {
    const c = await lawyerSession();
    return { witness: 'passes', send: (o) => c.get('/api/v1/registers/commercial', { ...o, query: { number: 'RC-DEMO-1001' } }) };
  },
  // Lot 4ك: a judge's private notes.
  'cases.judge-notes': async () => {
    const court = await theCourt();
    const judge = await createUser({ roles: [{ role: 'JUDGE_RAPPORTEUR', courtId: court.id }], label: 'notes-judge' });
    const file = await createCaseFile({ courtId: court.id, status: 'IN_PREPARATION' });
    await sql(`UPDATE "CaseFile" SET "rapporteurUserId" = $2 WHERE id = $1`, [file.id, judge.id]);
    const c = await login(judge);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/cases/${file.id}/judge-notes`, { text: 'ملاحظة', revision: 0 }, o) };
  },
  // A GET with effects (V-16): it asks the signature provider and records signature.verified, in the reader's name.
  'cases.document.signatures': async () => {
    const { client: c, documentId, caseFileId } = await signedApplication();
    return { witness: 'passes', send: (o) => c.get(`/api/v1/cases/${caseFileId}/documents/${documentId}/signatures`, o) };
  },
  'filings.submit': async () => {
    const { client: c, secret } = await filingLawyer();
    const draftId = await prepareDraft(c, { exhibits: 1 });
    return { witness: 'changes', send: (o) => c.post(`/api/v1/filings/${draftId}/submit`, { secret }, o) };
  },
  // Phase 4, lot 4ب: «الإدلاء بالنيابة», and a brief's draft (decision 100).
  'appearances.file': async () => {
    const scenario = await caseScenario({ status: 'IN_PREPARATION' });
    await sql(`UPDATE "CaseParty" SET "idNumber" = 'CS445566' WHERE id = $1`, [scenario.defendantPartyId]);
    const row = (await sql<{ number: number; code: number; year: number }>(`SELECT number, code, year FROM "CaseFile" WHERE id = $1`, [scenario.caseFileId]))[0];
    const lawyer = await createUser({ roles: ['LAWYER'], label: 'csrf-appearing' });
    const secret = await giveSigningSecret(lawyer.id);
    const c = await login(lawyer);
    return {
      witness: 'changes',
      send: (o) => c.post('/api/v1/appearances', { courtId: scenario.courtId, ...row, party: { idNumber: 'CS445566' }, powerText: 'نيابة مكتوبة', secret }, o),
    };
  },
  'expert.report-drafts.create': async () => {
    const scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const c = await login((await openExpertMission(scenario.caseFileId)).expert);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/expert/missions/${scenario.caseFileId}/report-drafts`, {}, o) };
  },
  'report-drafts.text': async () => {
    const { c, draftId } = await reportDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/report-drafts/${draftId}/text`, { text: 'خلاصة الخبرة.' }, o) };
  },
  'report-drafts.main': async () => {
    const { c, draftId } = await reportDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/report-drafts/${draftId}/main`, undefined, { ...o, ...pdfBody('report'), query: { name: 'report.pdf' } }) };
  },
  'report-drafts.annexes.add': async () => {
    const { c, draftId } = await reportDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/report-drafts/${draftId}/annexes`, undefined, { ...o, ...pdfBody('annex'), query: { name: 'annex.pdf', title: 'كشف الحساب' } }) };
  },
  'report-drafts.annexes.remove': async () => {
    const { c, draftId } = await reportDraft();
    const added = await c.post<{ annexes: { id: string }[] }>(`/api/v1/report-drafts/${draftId}/annexes`, undefined, { ...pdfBody('annex'), query: { name: 'annex.pdf', title: 'كشف الحساب' } });
    return { witness: 'changes', send: (o) => c.post(`/api/v1/report-drafts/${draftId}/annexes/${added.data!.annexes[0]!.id}/remove`, {}, o) };
  },
  'brief-drafts.create': async () => {
    const scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const c = await login(scenario.users.defenseLawyer);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/cases/${scenario.caseFileId}/brief-drafts`, { partyId: scenario.defendantPartyId, kind: 'REPLY' }, o) };
  },
  'brief-drafts.text': async () => {
    const { c, draftId } = await briefDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/brief-drafts/${draftId}/text`, { text: 'أولا: في الشكل.' }, o) };
  },
  'brief-drafts.claims': async () => {
    const { c, draftId } = await briefDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/brief-drafts/${draftId}/claims`, { claims: [{ nature: 'DAMAGES', amountCents: 100_000 }] }, o) };
  },
  'brief-drafts.main': async () => {
    const { c, draftId } = await briefDraft();
    return { witness: 'changes', send: (o) => c.post(`/api/v1/brief-drafts/${draftId}/main`, undefined, { ...o, ...pdfBody('brief'), query: { name: 'brief.pdf' } }) };
  },
  'brief-drafts.exhibits.add': async () => {
    const { c, draftId } = await briefDraft();
    return {
      witness: 'changes',
      send: (o) => c.post(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, { ...o, ...pdfBody('exhibit'), query: { name: 'exhibit.pdf', title: 'فاتورة', nature: 'PHOTOCOPY' } }),
    };
  },
  'brief-drafts.exhibits.remove': async () => {
    const { c, draftId } = await briefDraft();
    const added = await c.post<{ exhibitId: string }>(`/api/v1/brief-drafts/${draftId}/exhibits`, undefined, { ...pdfBody('exhibit'), query: { name: 'exhibit.pdf', title: 'فاتورة', nature: 'PHOTOCOPY' } });
    expect(added.status, describeResponse(added)).toBe(200);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/brief-drafts/${draftId}/exhibits/${added.data!.exhibitId}/remove`, {}, o) };
  },
  // Phase 3, lot 4a: «فتح» in «ملفات جديدة» (review of lot 4d, S-3).
  'cases.open': async () => {
    const scenario = await caseScenario({ status: 'RAPPORTEUR_ASSIGNED' });
    const c = await login(scenario.users.rapporteur);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/cases/${scenario.caseFileId}/open`, {}, o) };
  },
  // Phase 3: the president's delegation (decision 87).
  'court.delegations.grant': async () => {
    const { client: c, secret, judge } = await delegatingPresident();
    const today = moroccoDay(new Date());
    return { witness: 'changes', send: (o) => c.post('/api/v1/court/delegations', { deputyUserId: judge.id, startsOn: today, endsOn: today, secret }, o) };
  },
  'court.delegations.end': async () => {
    const { client: c, secret, judge } = await delegatingPresident();
    const today = moroccoDay(new Date());
    const granted = await c.post<{ delegationId: string }>('/api/v1/court/delegations', { deputyUserId: judge.id, startsOn: today, endsOn: today, secret });
    if (granted.status !== 200) throw new Error(`no delegation: ${describeResponse(granted)}`);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/delegations/${granted.data!.delegationId}/end`, { secret }, o) };
  },
  // Phase 5, lot 5أ: what the president of a hearing decides of it.
  'court.hearings.composition': async () => {
    const { users, hearingId } = await hearingToPreside();
    const c = await login(users.panelPresident);
    const body = { expectedVersion: 0, memberUserIds: [users.panelMember.id, users.rapporteur.id], clerkUserId: users.hearingClerk.id };
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/hearings/${hearingId}/composition`, body, o) };
  },
  'court.hearings.mode': async () => {
    const { users, hearingId } = await hearingToPreside();
    const c = await login(users.panelPresident);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/hearings/${hearingId}/mode`, { mode: 'ELECTRONIC' }, o) };
  },
  // Lot 5ب: the hearing opened, and closed.
  'court.hearings.open': async () => {
    const { president, hearingId } = await sittingFile({ open: false });
    const c = await login(president);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/hearings/${hearingId}/open`, {}, o) };
  },
  'court.hearings.raise': async () => {
    const { president, hearingId, caseFileId } = await sittingFile();
    // No file left to decide on.
    await sql(`UPDATE "HearingListing" SET outcome = 'REMOVED', "outcomeAt" = now() WHERE "caseFileId" = $1`, [caseFileId]);
    const c = await login(president);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/hearings/${hearingId}/raise`, {}, o) };
  },
  // Lot 5ج: the draft of the minutes of a file, and the register of a hearing in which nothing was left to decide.
  'cases.minutes': async () => {
    const f = await sittingFile({ marked: true });
    const c = await login(f.clerk);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/cases/${f.caseFileId}/minutes`, { listingId: f.listingId, expectedVersion: 0, proceedings: 'نودي على القضية', submissions: '', declarations: [] }, o) };
  },
  'court.hearings.register': async () => {
    const { clerk, hearingId, caseFileId } = await sittingFile();
    await sql(`UPDATE "HearingListing" SET outcome = 'REMOVED', "outcomeAt" = now() WHERE "caseFileId" = $1`, [caseFileId]);
    await sql(`UPDATE "Hearing" SET "heldAt" = now() WHERE id = $1`, [hearingId]);
    const c = await login(clerk);
    const sha256 = await registerToSign(hearingId);
    return { witness: 'changes', send: (o) => c.post(`/api/v1/court/hearings/${hearingId}/register`, { sha256, secret: HEARING_SECRET }, o) };
  },
};

// ---------------------------------------------------------------------------

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  world = {
    registry: await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registry' }),
    prosecutor: await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor' }),
  };
}, 120_000);

describe('cross-site request forgery on every state-changing route (memo row 12; Phase 2 memo row 18; IR-17)', () => {
  it('has a probe for every non-GET endpoint of the registry that is not public and every GET with effects, and for nothing else', () => {
    expect(Object.keys(PROBES).sort()).toEqual(STATE_CHANGING.map((e) => e.id).sort());
    // The routes the Phases 1 and 2 memos name are among them.
    for (const id of [
      'cases.action',
      'cases.upload',
      'filings.create',
      'filings.create-paper',
      'filings.update',
      'filings.application-text',
      'filings.documents.upload',
      'filings.documents.update',
      'filings.payment.open',
      'filings.submit',
      'payments.outcome',
      'registers.commercial.lookup',
      'cases.document.signatures',
    ]) {
      expect(STATE_CHANGING.map((e) => e.id), id).toContain(id);
    }
  });

  it('leaves out only plain reads: a download is a GET whose one effect is the record of the download itself (decision 80)', () => {
    for (const id of ['filings.documents.file', 'cases.document.file']) {
      const endpoint = ENDPOINTS.find((e) => e.id === id);
      expect(endpoint?.method, id).toBe('GET');
      expect(endpoint?.sideEffects, id).toBeUndefined();
    }
    // The lookup asks the register and spends a budget: a GET with effects, probed above.
    expect(ENDPOINTS.find((e) => e.id === 'registers.commercial.lookup')).toMatchObject({ method: 'GET', sideEffects: true });
    // «التحقق من التوقيع» asks the signature provider and records signature.verified: a GET with effects (V-16).
    expect(ENDPOINTS.find((e) => e.id === 'cases.document.signatures')).toMatchObject({ method: 'GET', sideEffects: true });
  });

  it('refuses «التحقق من التوقيع» sent by a cross-site navigation: the provider is not asked and nothing is recorded but the refusal (V-16)', async () => {
    const { client: c, caseFileId, documentId } = await signedApplication();
    const path = `/api/v1/cases/${caseFileId}/documents/${documentId}/signatures`;
    const forged = await capturingEvents(() => c.get(path, { csrf: 'none', headers: { 'Sec-Fetch-Site': 'cross-site' } }));
    expect({ status: forged.result.status, code: forged.result.code }, describeResponse(forged.result)).toEqual({ status: 403, code: 'CSRF_REJECTED' });
    expect(forged.events.map((e) => ({ action: e.action, step: e.details.step }))).toEqual([{ action: 'access.denied', step: 'CSRF' }]);
    const own = await capturingEvents(() => c.get(path));
    expect(own.result.status, describeResponse(own.result)).toBe(200);
    expect(own.events.map((e) => e.action)).toEqual(['signature.verified']);
  });

  it('refuses the register lookup sent by a cross-site navigation: the register is not asked and the session’s budget is not spent (review of the fix of IR-17, decision 80)', async () => {
    const c = await lawyerSession();
    const lookups = () => sql<{ n: string }>(`SELECT count(*)::text AS n FROM "RateLimitHit" WHERE key LIKE 'register:session:%'`).then((r) => Number(r[0]?.n ?? 0));
    const before = await lookups();
    // A top-level navigation from another site: no token, Sec-Fetch-Site cross-site, the cookies sent (SameSite=Lax).
    const forged = await capturingEvents(() =>
      c.get('/api/v1/registers/commercial', { query: { number: 'RC-DEMO-1001' }, csrf: 'none', headers: { 'Sec-Fetch-Site': 'cross-site' } }),
    );
    expect({ status: forged.result.status, code: forged.result.code }, describeResponse(forged.result)).toEqual({ status: 403, code: 'CSRF_REJECTED' });
    expect(forged.events.map((e) => ({ action: e.action, step: e.details.step }))).toEqual([{ action: 'access.denied', step: 'CSRF' }]);
    // Even with the token, a request another site sends is refused.
    const crossSite = await c.get('/api/v1/registers/commercial', { query: { number: 'RC-DEMO-1001' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(crossSite.code, describeResponse(crossSite)).toBe('CSRF_REJECTED');
    expect(await lookups(), 'no lookup of the budget is spent').toBe(before);
    // The page's own request (same origin, with its token, and no Origin header as a browser sends a GET) is answered.
    const own = await capturingEvents(() => c.get('/api/v1/registers/commercial', { query: { number: 'RC-DEMO-1001' } }));
    expect(own.result.status, describeResponse(own.result)).toBe(200);
    expect(own.events.map((e) => e.action)).toEqual(['registers.commercial.looked-up']);
    expect(await lookups()).toBe(before + 1);
  });

  for (const endpoint of STATE_CHANGING) {
    it(`${endpoint.id}: without a token and with a wrong one, refused at the CSRF step, nothing changed; with the token, ${endpoint.id.startsWith('filings') || endpoint.id.startsWith('cases') || endpoint.id.startsWith('payments') ? 'done' : 'past that step'}`, async () => {
      const probe = PROBES[endpoint.id];
      if (!probe) throw new Error(`no CSRF probe for ${endpoint.id}`);
      const prepared = await probe();
      const before = await fingerprint();
      for (const csrf of ['none', randomBytes(32).toString('base64url')] as const) {
        const { result, events } = await capturingEvents(() => prepared.send({ csrf }));
        const label = `${endpoint.id} with ${csrf === 'none' ? 'no token' : 'a wrong token'}`;
        expect({ status: result.status, code: result.code }, `${label}: ${describeResponse(result)}`).toEqual({ status: 403, code: 'CSRF_REJECTED' });
        expect(
          events.map((e) => ({ action: e.action, step: e.details.step, target: e.details.target })),
          `${label}: one refusal record, at the CSRF step, naming the endpoint, and nothing else`,
        ).toEqual([{ action: 'access.denied', step: 'CSRF', target: endpoint.id }]);
        expect(changedTables(before, await fingerprint()), `${label}: no table changed`).toEqual([]);
      }
      const witness = await prepared.send({});
      expect(witness.code, `${endpoint.id} with its token: ${describeResponse(witness)}`).not.toBe('CSRF_REJECTED');
      if (prepared.witness === 'changes') {
        expect(witness.status, `${endpoint.id} with its token: ${describeResponse(witness)}`).toBe(200);
        expect(changedTables(before, await fingerprint()).length, `${endpoint.id} with its token changes the database`).toBeGreaterThan(0);
      }
    }, 90_000);
  }
});
