import 'server-only';
import type { ActionCode } from '@mahkama/core';

// Every API endpoint of the platform (contract §6). The refusal matrix of the
// integration tests walks this list, and an architecture test checks that it
// matches the route files exactly, so an endpoint cannot exist without being
// covered.

export interface EndpointMeta {
  readonly id: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly access:
    | { readonly kind: 'public' | 'pre-gate' | 'gate' | 'session' }
    | { readonly kind: 'pending-session'; readonly states: readonly string[]; readonly action?: ActionCode }
    | { readonly kind: 'action' | 'demo'; readonly action: ActionCode }
    | { readonly kind: 'named-action'; readonly prefix: 'case.' | 'envelope.' };
  /** import path of the route module */
  readonly module: string;
  /** demo endpoints exist only in a demo build */
  readonly demoBuildOnly?: boolean;
  /** a GET with effects, which passes the CSRF step (decision 80) */
  readonly sideEffects?: true;
}

export const ENDPOINTS: readonly EndpointMeta[] = [
  { id: 'healthz', method: 'GET', path: '/healthz', access: { kind: 'public' }, module: '@/app/healthz/route' },
  { id: 'access.submit', method: 'POST', path: '/api/v1/access', access: { kind: 'pre-gate' }, module: '@/app/api/v1/access/route' },
  { id: 'csrf.token', method: 'GET', path: '/api/v1/csrf', access: { kind: 'pre-gate' }, module: '@/app/api/v1/csrf/route' },
  { id: 'auth.login', method: 'POST', path: '/api/v1/auth/login', access: { kind: 'gate' }, module: '@/app/api/v1/auth/login/route' },
  {
    id: 'auth.second-factor',
    method: 'POST',
    path: '/api/v1/auth/second-factor',
    access: { kind: 'pending-session', states: ['PENDING_SECOND_FACTOR'] },
    module: '@/app/api/v1/auth/second-factor/route',
  },
  {
    id: 'auth.second-factor.resend',
    method: 'POST',
    path: '/api/v1/auth/second-factor/resend',
    access: { kind: 'pending-session', states: ['PENDING_SECOND_FACTOR'] },
    module: '@/app/api/v1/auth/second-factor/resend/route',
  },
  {
    id: 'auth.role',
    method: 'POST',
    path: '/api/v1/auth/role',
    access: { kind: 'pending-session', states: ['PENDING_ROLE'], action: 'account.switch-role' },
    module: '@/app/api/v1/auth/role/route',
  },
  { id: 'auth.logout', method: 'POST', path: '/api/v1/auth/logout', access: { kind: 'session' }, module: '@/app/api/v1/auth/logout/route' },
  {
    id: 'auth.reauth',
    method: 'POST',
    path: '/api/v1/auth/reauth',
    access: { kind: 'action', action: 'account.view-own' },
    module: '@/app/api/v1/auth/reauth/route',
  },
  { id: 'auth.activate', method: 'POST', path: '/api/v1/auth/activate', access: { kind: 'gate' }, module: '@/app/api/v1/auth/activate/route' },
  {
    id: 'notifications.list',
    method: 'GET',
    path: '/api/v1/notifications',
    access: { kind: 'action', action: 'notifications.view-own' },
    module: '@/app/api/v1/notifications/route',
  },
  {
    id: 'notifications.mark-read',
    method: 'POST',
    path: '/api/v1/notifications/:id/read',
    access: { kind: 'action', action: 'notifications.mark-read-own' },
    module: '@/app/api/v1/notifications/[id]/read/route',
  },
  { id: 'preferences.update', method: 'POST', path: '/api/v1/preferences', access: { kind: 'gate' }, module: '@/app/api/v1/preferences/route' },
  {
    id: 'admin.accounts.list',
    method: 'GET',
    path: '/api/v1/admin/accounts',
    access: { kind: 'action', action: 'admin.accounts.list' },
    module: '@/app/api/v1/admin/accounts/route',
  },
  {
    id: 'admin.accounts.create',
    method: 'POST',
    path: '/api/v1/admin/accounts',
    access: { kind: 'action', action: 'admin.accounts.create' },
    module: '@/app/api/v1/admin/accounts/route',
  },
  {
    id: 'admin.accounts.reissue-activation',
    method: 'POST',
    path: '/api/v1/admin/accounts/:id/activation',
    access: { kind: 'action', action: 'admin.accounts.reissue-activation' },
    module: '@/app/api/v1/admin/accounts/[id]/activation/route',
  },
  // Phase 3, شطر 5ب: the account's lifecycle (decision 130).
  {
    id: 'admin.accounts.disable',
    method: 'POST',
    path: '/api/v1/admin/accounts/:id/disable',
    access: { kind: 'action', action: 'admin.accounts.disable' },
    module: '@/app/api/v1/admin/accounts/[id]/disable/route',
  },
  {
    id: 'admin.accounts.enable',
    method: 'POST',
    path: '/api/v1/admin/accounts/:id/enable',
    access: { kind: 'action', action: 'admin.accounts.enable' },
    module: '@/app/api/v1/admin/accounts/[id]/enable/route',
  },
  {
    id: 'admin.roles.revoke',
    method: 'POST',
    path: '/api/v1/admin/roles/:id/revoke',
    access: { kind: 'action', action: 'admin.roles.revoke' },
    module: '@/app/api/v1/admin/roles/[id]/revoke/route',
  },
  {
    id: 'admin.lawyers.standing',
    method: 'POST',
    path: '/api/v1/admin/roles/:id/standing',
    access: { kind: 'action', action: 'admin.lawyers.standing' },
    module: '@/app/api/v1/admin/roles/[id]/standing/route',
  },
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: the outage register (decision 111).
  { id: 'admin.outages.record', method: 'POST', path: '/api/v1/admin/outages', access: { kind: 'action', action: 'admin.outages.record' }, module: '@/app/api/v1/admin/outages/route' },
  {
    id: 'admin.outages.end',
    method: 'POST',
    path: '/api/v1/admin/outages/:id/end',
    access: { kind: 'action', action: 'admin.outages.end' },
    module: '@/app/api/v1/admin/outages/[id]/end/route',
  },
  {
    id: 'admin.outages.bulletin',
    method: 'POST',
    path: '/api/v1/admin/outages/:id/bulletin',
    access: { kind: 'action', action: 'admin.outages.bulletin' },
    module: '@/app/api/v1/admin/outages/[id]/bulletin/route',
  },
  {
    id: 'public.case-status',
    method: 'GET',
    path: '/api/v1/public/case-status',
    access: { kind: 'gate' },
    module: '@/app/api/v1/public/case-status/route',
  },
  { id: 'public.hearings', method: 'GET', path: '/api/v1/public/hearings', access: { kind: 'gate' }, module: '@/app/api/v1/public/hearings/route' },
  {
    id: 'cases.available-actions',
    method: 'GET',
    path: '/api/v1/cases/:caseId/available-actions',
    access: { kind: 'action', action: 'case.actions.list' },
    module: '@/app/api/v1/cases/[caseId]/available-actions/route',
  },
  {
    id: 'cases.action',
    method: 'POST',
    path: '/api/v1/cases/:caseId/actions/:action',
    access: { kind: 'named-action', prefix: 'case.' },
    module: '@/app/api/v1/cases/[caseId]/actions/[action]/route',
  },
  {
    id: 'envelopes.action',
    method: 'POST',
    path: '/api/v1/envelopes/:envelopeId/actions/:action',
    access: { kind: 'named-action', prefix: 'envelope.' },
    module: '@/app/api/v1/envelopes/[envelopeId]/actions/[action]/route',
  },
  {
    id: 'envelopes.upload',
    method: 'POST',
    path: '/api/v1/envelopes/:envelopeId/uploads/:action',
    access: { kind: 'named-action', prefix: 'envelope.' },
    module: '@/app/api/v1/envelopes/[envelopeId]/uploads/[action]/route',
  },
  {
    id: 'envelopes.document',
    method: 'GET',
    path: '/api/v1/envelopes/:envelopeId/document',
    access: { kind: 'action', action: 'envelope.view' },
    module: '@/app/api/v1/envelopes/[envelopeId]/document/route',
  },
  {
    // F4-08 (lot 4د): the brief served and its exhibits, to the bailiff of the brief's envelope alone.
    id: 'envelopes.attachment',
    method: 'GET',
    path: '/api/v1/envelopes/:envelopeId/attachments/:documentId',
    access: { kind: 'action', action: 'envelope.view' },
    module: '@/app/api/v1/envelopes/[envelopeId]/attachments/[documentId]/route',
  },
  {
    id: 'cases.document.file',
    method: 'GET',
    path: '/api/v1/cases/:caseId/documents/:documentId/file',
    access: { kind: 'action', action: 'case.document.read' },
    module: '@/app/api/v1/cases/[caseId]/documents/[documentId]/file/route',
  },
  {
    id: 'cases.document.signatures',
    method: 'GET',
    path: '/api/v1/cases/:caseId/documents/:documentId/signatures',
    access: { kind: 'action', action: 'case.document.read' },
    module: '@/app/api/v1/cases/[caseId]/documents/[documentId]/signatures/route',
    sideEffects: true,
  },
  {
    id: 'cases.open',
    method: 'POST',
    path: '/api/v1/cases/:caseId/open',
    access: { kind: 'action', action: 'case.file.open' },
    module: '@/app/api/v1/cases/[caseId]/open/route',
  },
  {
    id: 'cases.upload',
    method: 'POST',
    path: '/api/v1/cases/:caseId/uploads/:action',
    access: { kind: 'named-action', prefix: 'case.' },
    module: '@/app/api/v1/cases/[caseId]/uploads/[action]/route',
  },
  {
    id: 'filings.create',
    method: 'POST',
    path: '/api/v1/filings',
    access: { kind: 'action', action: 'filing.new' },
    module: '@/app/api/v1/filings/route',
  },
  {
    id: 'filings.create-paper',
    method: 'POST',
    path: '/api/v1/filings/paper',
    access: { kind: 'action', action: 'filing.paper' },
    module: '@/app/api/v1/filings/paper/route',
  },
  {
    id: 'filings.read',
    method: 'GET',
    path: '/api/v1/filings/:draftId',
    access: { kind: 'action', action: 'filing.draft.read' },
    module: '@/app/api/v1/filings/[draftId]/route',
  },
  {
    id: 'filings.update',
    method: 'POST',
    path: '/api/v1/filings/:draftId',
    access: { kind: 'action', action: 'filing.draft.edit' },
    module: '@/app/api/v1/filings/[draftId]/route',
  },
  {
    id: 'brief-drafts.create',
    method: 'POST',
    path: '/api/v1/cases/:caseId/brief-drafts',
    access: { kind: 'action', action: 'brief.draft.create' },
    module: '@/app/api/v1/cases/[caseId]/brief-drafts/route',
  },
  {
    id: 'brief-drafts.read',
    method: 'GET',
    path: '/api/v1/brief-drafts/:draftId',
    access: { kind: 'action', action: 'brief.draft.edit' },
    module: '@/app/api/v1/brief-drafts/[draftId]/route',
  },
  {
    id: 'brief-drafts.text',
    method: 'POST',
    path: '/api/v1/brief-drafts/:draftId/text',
    access: { kind: 'action', action: 'brief.draft.edit' },
    module: '@/app/api/v1/brief-drafts/[draftId]/text/route',
  },
  {
    id: 'brief-drafts.main',
    method: 'POST',
    path: '/api/v1/brief-drafts/:draftId/main',
    access: { kind: 'action', action: 'brief.draft.edit' },
    module: '@/app/api/v1/brief-drafts/[draftId]/main/route',
  },
  {
    id: 'brief-drafts.exhibits.add',
    method: 'POST',
    path: '/api/v1/brief-drafts/:draftId/exhibits',
    access: { kind: 'action', action: 'brief.draft.edit' },
    module: '@/app/api/v1/brief-drafts/[draftId]/exhibits/route',
  },
  {
    id: 'brief-drafts.exhibits.remove',
    method: 'POST',
    path: '/api/v1/brief-drafts/:draftId/exhibits/:exhibitId/remove',
    access: { kind: 'action', action: 'brief.draft.edit' },
    module: '@/app/api/v1/brief-drafts/[draftId]/exhibits/[exhibitId]/remove/route',
  },
  {
    id: 'cases.briefs.read',
    method: 'GET',
    path: '/api/v1/cases/:caseId/briefs/:briefId',
    access: { kind: 'action', action: 'case.view' },
    module: '@/app/api/v1/cases/[caseId]/briefs/[briefId]/route',
  },
  {
    id: 'appearances.file',
    method: 'POST',
    path: '/api/v1/appearances',
    access: { kind: 'action', action: 'counsel.appearance.file' },
    module: '@/app/api/v1/appearances/route',
  },
  {
    id: 'filings.application-text',
    method: 'POST',
    path: '/api/v1/filings/:draftId/application-text',
    access: { kind: 'action', action: 'filing.draft.edit' },
    module: '@/app/api/v1/filings/[draftId]/application-text/route',
  },
  {
    id: 'filings.documents.upload',
    method: 'POST',
    path: '/api/v1/filings/:draftId/documents',
    access: { kind: 'action', action: 'filing.draft.edit' },
    module: '@/app/api/v1/filings/[draftId]/documents/route',
  },
  {
    id: 'filings.documents.update',
    method: 'POST',
    path: '/api/v1/filings/:draftId/documents/:documentId',
    access: { kind: 'action', action: 'filing.draft.edit' },
    module: '@/app/api/v1/filings/[draftId]/documents/[documentId]/route',
  },
  {
    id: 'filings.documents.file',
    method: 'GET',
    path: '/api/v1/filings/:draftId/documents/:documentId/file',
    access: { kind: 'action', action: 'filing.draft.read' },
    module: '@/app/api/v1/filings/[draftId]/documents/[documentId]/file/route',
  },
  {
    id: 'filings.payment.open',
    method: 'POST',
    path: '/api/v1/filings/:draftId/payment',
    access: { kind: 'action', action: 'filing.draft.pay' },
    module: '@/app/api/v1/filings/[draftId]/payment/route',
  },
  {
    id: 'filings.submit',
    method: 'POST',
    path: '/api/v1/filings/:draftId/submit',
    access: { kind: 'action', action: 'filing.draft.submit' },
    module: '@/app/api/v1/filings/[draftId]/submit/route',
  },
  {
    id: 'payments.outcome',
    method: 'POST',
    path: '/api/v1/payments/:intentId/outcome',
    access: { kind: 'action', action: 'payment.simulate' },
    module: '@/app/api/v1/payments/[intentId]/outcome/route',
  },
  {
    id: 'registers.commercial.lookup',
    method: 'GET',
    path: '/api/v1/registers/commercial',
    access: { kind: 'action', action: 'registers.commercial.lookup' },
    module: '@/app/api/v1/registers/commercial/route',
    sideEffects: true,
  },
  {
    id: 'court.delegations.grant',
    method: 'POST',
    path: '/api/v1/court/delegations',
    access: { kind: 'action', action: 'court.delegation.grant' },
    module: '@/app/api/v1/court/delegations/route',
  },
  {
    id: 'court.delegations.end',
    method: 'POST',
    path: '/api/v1/court/delegations/:delegationId/end',
    access: { kind: 'action', action: 'court.delegation.end' },
    module: '@/app/api/v1/court/delegations/[delegationId]/end/route',
  },
  // Phase 3, lot 7: the litigant's space (art. 627).
  { id: 'litigant.contact.verify', method: 'POST', path: '/api/v1/account/contact/verify', access: { kind: 'action', action: 'litigant.verify-contact' }, module: '@/app/api/v1/account/contact/verify/route' },
  { id: 'litigant.contact.verify.confirm', method: 'POST', path: '/api/v1/account/contact/verify/confirm', access: { kind: 'action', action: 'litigant.verify-contact' }, module: '@/app/api/v1/account/contact/verify/confirm/route' },
  { id: 'litigant.contact.change', method: 'POST', path: '/api/v1/account/contact/change', access: { kind: 'action', action: 'litigant.change-contact' }, module: '@/app/api/v1/account/contact/change/route' },
  { id: 'litigant.contact.change.confirm', method: 'POST', path: '/api/v1/account/contact/change/confirm', access: { kind: 'action', action: 'litigant.change-contact' }, module: '@/app/api/v1/account/contact/change/confirm/route' },
  { id: 'litigant.e-service.accept', method: 'POST', path: '/api/v1/account/e-service', access: { kind: 'action', action: 'litigant.accept-e-service' }, module: '@/app/api/v1/account/e-service/route' },
  // Phase 3, lot 7: the space of public-law persons (art. 626).
  { id: 'organization.units.create', method: 'POST', path: '/api/v1/organization/units', access: { kind: 'action', action: 'organization.units.manage' }, module: '@/app/api/v1/organization/units/route' },
  { id: 'organization.staff.set', method: 'POST', path: '/api/v1/organization/staff/:roleAssignmentId', access: { kind: 'action', action: 'organization.staff.manage' }, module: '@/app/api/v1/organization/staff/[roleAssignmentId]/route' },
  { id: 'organization.allocations.set', method: 'POST', path: '/api/v1/organization/allocations', access: { kind: 'action', action: 'organization.case.allocate' }, module: '@/app/api/v1/organization/allocations/route' },
  { id: 'organization.contacts.add', method: 'POST', path: '/api/v1/organization/contacts', access: { kind: 'action', action: 'organization.contacts.manage' }, module: '@/app/api/v1/organization/contacts/route' },
  { id: 'organization.contacts.confirm', method: 'POST', path: '/api/v1/organization/contacts/:contactId/confirm', access: { kind: 'action', action: 'organization.contacts.manage' }, module: '@/app/api/v1/organization/contacts/[contactId]/confirm/route' },
  { id: 'organization.files.list', method: 'GET', path: '/api/v1/organization/files', access: { kind: 'action', action: 'organization.space.view' }, module: '@/app/api/v1/organization/files/route' },
  {
    id: 'demo.outbox',
    method: 'GET',
    path: '/api/demo/outbox',
    access: { kind: 'demo', action: 'demo.outbox.view' },
    module: '@/app/api/demo/outbox/route.demo',
    demoBuildOnly: true,
  },
  {
    id: 'demo.accounts',
    method: 'GET',
    path: '/api/demo/accounts',
    access: { kind: 'demo', action: 'demo.accounts.list' },
    module: '@/app/api/demo/accounts/route.demo',
    demoBuildOnly: true,
  },
  {
    id: 'demo.switch-account',
    method: 'POST',
    path: '/api/demo/switch-account',
    access: { kind: 'demo', action: 'demo.account.switch' },
    module: '@/app/api/demo/switch-account/route.demo',
    demoBuildOnly: true,
  },
  { id: 'api.unknown.get', method: 'GET', path: '/api/*', access: { kind: 'public' }, module: '@/app/api/[...unknown]/route' },
  { id: 'api.unknown.post', method: 'POST', path: '/api/*', access: { kind: 'public' }, module: '@/app/api/[...unknown]/route' },
];
