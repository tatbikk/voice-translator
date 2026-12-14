import 'server-only';
import { authorize, isUnitStaffRole, lawArticles, organisationReach, type Resource, type UserSubject } from '@mahkama/core';
import { getEnv } from '../config/env';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { scopesWhere } from '../cases/scope';
import { caseSnapshot } from '../cases/snapshot';
import type { SessionContext } from '../auth/sessions';
import { checkContactCode, codeOpen, issueContactCode, normaliseContact, type ContactChannel, type IssueOutcome } from '../accounts/contact';
import { emptyPage, PAGE_SIZE, readPage, type Page } from '../lists/paging';

// «فضاء الإدارات والمؤسسات والجماعات الترابية» (art. 626; conception, line 405; study, «واجهة الإدارة العمومية والوكيل
// القضائي للمملكة»; Phase 3, lot 7). The core decides who may act (actions.ts, conditions.ts) and who sees which file
// (institution.ts); this module writes what was decided, each act with its event, and reads the space's lists.

const LEGAL_BASIS = lawArticles(626);
const MAX_UNITS = 200;

/** The subject's own organisation, the resource of its space; none for a role without one. */
export const ownOrganization = (_params: unknown, { session }: { session: SessionContext | null }): Promise<Resource | null> => {
  const organizationId = session?.roleAssignment?.organizationId ?? null;
  return Promise.resolve(organizationId ? { kind: 'organization', organizationId } : null);
};

/** The subject's own organisation as the resource of a page of its space; none for a role without one. */
export function organizationOfSubject(subject: UserSubject): Promise<Resource | null> {
  return Promise.resolve(subject.organizationId ? { kind: 'organization', organizationId: subject.organizationId } : null);
}

/** A role assignment of an organisation's staff, which its supervisor attaches to a unit or names his deputy. */
export async function organizationStaff(roleAssignmentId: string): Promise<Resource | null> {
  const row = await getDb().roleAssignment.findUnique({ where: { id: roleAssignmentId }, select: { organizationId: true, role: true, revokedAt: true } });
  return row ? { kind: 'organization-staff', organizationId: row.organizationId, role: row.role, revoked: row.revokedAt !== null } : null;
}

export async function createUnit(organizationId: string, name: string, kind: 'LEGAL_SERVICE' | 'REGIONAL_DIRECTORATE', actor: EventActor, clientIdHash: string) {
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    if ((await tx.organizationUnit.count({ where: { organizationId } })) >= MAX_UNITS) return { ok: false as const, refusal: 'TOO_MANY_UNITS' as const };
    const unit = await tx.organizationUnit.create({ data: { organizationId, name: name.trim(), kind, createdByUserId: actor.userId, createdAt: clock.now() } });
    await appendEvent(tx, { action: 'organization.unit.created', details: { organizationId, unitId: unit.id, kind }, actor, clientIdHash, legalBasis: LEGAL_BASIS });
    return { ok: true as const, id: unit.id };
  });
}

/** Attaches a staff member to a unit of the same organisation (or to none), and names him deputy for service or not. */
export async function setStaff(
  organizationId: string,
  roleAssignmentId: string,
  input: { readonly unitId: string | null; readonly serviceDeputy: boolean },
  actor: EventActor,
  clientIdHash: string,
): Promise<{ ok: true } | { ok: false; refusal: 'NOT_FOUND' }> {
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "RoleAssignment" WHERE id = ${roleAssignmentId}::uuid FOR UPDATE`;
    const target = await tx.roleAssignment.findUnique({ where: { id: roleAssignmentId }, select: { organizationId: true, role: true, revokedAt: true } });
    // Read again under the lock: the core decided on the row as it was read before.
    if (!target || target.organizationId !== organizationId || !isUnitStaffRole(target.role) || target.revokedAt) return { ok: false, refusal: 'NOT_FOUND' };
    if (input.unitId !== null && !(await tx.organizationUnit.findFirst({ where: { id: input.unitId, organizationId }, select: { id: true } }))) {
      return { ok: false, refusal: 'NOT_FOUND' };
    }
    await tx.roleAssignment.update({ where: { id: roleAssignmentId }, data: { organizationUnitId: input.unitId, serviceDeputy: input.serviceDeputy } });
    await appendEvent(tx, {
      action: 'organization.staff.set',
      details: { organizationId, roleAssignmentId, unitId: input.unitId, serviceDeputy: input.serviceDeputy },
      actor,
      clientIdHash,
      legalBasis: LEGAL_BASIS,
    });
    return { ok: true };
  });
}

/** Allocates a file the organisation is a party to, to one of its units (or takes it back). */
export async function allocateFile(
  organizationId: string,
  caseFileId: string,
  unitId: string | null,
  actor: EventActor,
  clientIdHash: string,
): Promise<{ ok: true } | { ok: false; refusal: 'NOT_FOUND' }> {
  return eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    const party = await tx.caseParty.findFirst({ where: { caseFileId, organizationId }, select: { id: true } });
    if (!party) return { ok: false, refusal: 'NOT_FOUND' };
    if (unitId !== null && !(await tx.organizationUnit.findFirst({ where: { id: unitId, organizationId }, select: { id: true } }))) return { ok: false, refusal: 'NOT_FOUND' };
    const now = clock.now();
    await tx.organizationCaseAllocation.upsert({
      where: { organizationId_caseFileId: { organizationId, caseFileId } },
      create: { organizationId, caseFileId, unitId, allocatedByUserId: actor.userId, allocatedAt: now },
      update: { unitId, allocatedByUserId: actor.userId, allocatedAt: now },
    });
    await appendEvent(tx, { action: 'organization.case.allocated', details: { organizationId, caseFileId, unitId }, actor, clientIdHash, caseFileId, legalBasis: LEGAL_BASIS });
    return { ok: true };
  });
}

/** Records a contact of the organisation (art. 626), not verified, and sends its code. */
export async function addContact(organizationId: string, channel: ContactChannel, value: string, actor: EventActor, clientIdHash: string, sessionId: string): Promise<IssueOutcome & { id?: string }> {
  const contact = await getDb().organizationContact.create({
    data: { organizationId, channel: channel === 'EMAIL' ? 'EMAIL' : 'SMS', value: normaliseContact(channel, value), createdByUserId: actor.userId, createdAt: clock.now() },
  });
  const issued = await issueContactCode({ userId: actor.userId, purpose: 'ORGANIZATION', channel, value, organizationContactId: contact.id, actor, clientIdHash, sessionId });
  return issued.ok ? { ...issued, id: contact.id } : issued;
}

/** Confirms the code of a contact of the subject's organisation: it is verified. */
export async function confirmContact(
  organizationId: string,
  contactId: string,
  code: string,
  actor: EventActor,
): Promise<{ ok: true } | { ok: false; refusal: 'NOT_FOUND' | 'CONTACT_CODE_INVALID' }> {
  if (!(await codeOpen(actor.userId, 'ORGANIZATION', 'EMAIL', contactId)) && !(await codeOpen(actor.userId, 'ORGANIZATION', 'PHONE', contactId))) {
    const exists = await getDb().organizationContact.findFirst({ where: { id: contactId, organizationId }, select: { id: true } });
    return { ok: false, refusal: exists ? 'CONTACT_CODE_INVALID' : 'NOT_FOUND' };
  }
  return eventTransaction(async (tx) => {
    const contact = await tx.organizationContact.findFirst({ where: { id: contactId, organizationId }, select: { id: true, channel: true, verifiedAt: true } });
    if (!contact) return { ok: false, refusal: 'NOT_FOUND' };
    const channel: ContactChannel = contact.channel === 'EMAIL' ? 'EMAIL' : 'PHONE';
    const checked = await checkContactCode(tx, { userId: actor.userId, purpose: 'ORGANIZATION', channel, code, organizationContactId: contactId, actor });
    if (!checked.ok) return checked;
    if (!contact.verifiedAt) await tx.organizationContact.update({ where: { id: contactId }, data: { verifiedAt: clock.now() } });
    await appendEvent(tx, { action: 'organization.contact.verified', details: { organizationId, contactId, channel }, actor, legalBasis: LEGAL_BASIS });
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// «القائمة الموحدة»: the running files of the organisation, for or against it, the nearest limit first.

export interface UnifiedListRow {
  readonly caseFileId: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly courtName: string;
  readonly status: string;
  /** for the organisation (it sues) or against it */
  readonly position: 'FOR' | 'AGAINST';
  readonly unitId: string | null;
  readonly unitName: string | null;
  readonly nextDeadline: { readonly code: string; readonly endsAt: string } | null;
  readonly nextHearingAt: string | null;
}

const SUING_SIDES = new Set(['PLAINTIFF', 'APPELLANT', 'ENFORCEMENT_CREDITOR']);
const LIST_CAP = 1000;

/** The unified list of the subject's organisation, within his scope, decided row by row by the core. */
export async function unifiedList(subject: UserSubject, page = 1, pageSize: number = PAGE_SIZE.institution): Promise<{ rows: UnifiedListRow[]; total: number; cut: boolean }> {
  const organizationId = subject.organizationId;
  if (!organizationId) return { rows: [], total: 0, cut: false };
  const now = clock.now();
  const files = await getDb().caseFile.findMany({
    where: { AND: [scopesWhere(subject, now), { status: { not: 'CLOSED' } }, { parties: { some: { organizationId } } }] },
    select: {
      id: true,
      number: true,
      code: true,
      year: true,
      status: true,
      court: { select: { name: true } },
      nextHearing: { select: { startsAt: true } },
      parties: { where: { organizationId }, select: { id: true, side: true } },
      organizationAllocations: { where: { organizationId }, select: { unitId: true, unit: { select: { name: true } } } },
      timeLimits: { where: { status: 'RUNNING', endsAt: { gt: now } }, orderBy: { endsAt: 'asc' }, select: { ruleCode: true, endsAt: true, partyId: true } },
    },
    orderBy: { id: 'asc' },
    take: LIST_CAP + 1,
  });
  const cut = files.length > LIST_CAP;
  const sorted = files
    .slice(0, LIST_CAP)
    .map((f) => {
      const own = new Set(f.parties.map((p) => p.id));
      // The organisation's own limits, and the file's.
      const next = f.timeLimits.find((t) => t.partyId === null || own.has(t.partyId)) ?? null;
      return { f, next };
    })
    .sort((a, b) => (a.next?.endsAt.getTime() ?? Number.POSITIVE_INFINITY) - (b.next?.endsAt.getTime() ?? Number.POSITIVE_INFINITY) || a.f.id.localeCompare(b.f.id));
  const start = (Math.max(1, page) - 1) * pageSize;
  const env = getEnv();
  const context = { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
  const rows: UnifiedListRow[] = [];
  for (const { f, next } of sorted.slice(start, start + pageSize)) {
    // The core decides each row shown.
    const snapshot = await caseSnapshot(f.id, now);
    if (!snapshot || !authorize(subject, 'case.view', { kind: 'case', snapshot }, context).allowed) continue;
    const allocation = f.organizationAllocations[0];
    rows.push({
      caseFileId: f.id,
      number: f.number,
      code: f.code,
      year: f.year,
      courtName: f.court.name,
      status: f.status,
      position: f.parties.some((p) => SUING_SIDES.has(p.side)) ? 'FOR' : 'AGAINST',
      unitId: allocation?.unitId ?? null,
      unitName: allocation?.unit?.name ?? null,
      nextDeadline: next ? { code: next.ruleCode, endsAt: next.endsAt.toISOString() } : null,
      nextHearingAt: f.nextHearing?.startsAt.toISOString() ?? null,
    });
  }
  return { rows, total: sorted.length, cut };
}

/** The space's settings for its supervisor: units, staff, contacts (values shown to the supervisor of the organisation only). */
export async function spaceSettings(organizationId: string) {
  const db = getDb();
  const [units, staff, contacts] = await Promise.all([
    db.organizationUnit.findMany({ where: { organizationId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, kind: true } }),
    db.roleAssignment.findMany({
      where: { organizationId, revokedAt: null, role: 'PUBLIC_ADMIN_LITIGATION' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, organizationUnitId: true, serviceDeputy: true, user: { select: { fullName: true } } },
    }),
    db.organizationContact.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, channel: true, value: true, verifiedAt: true } }),
  ]);
  return {
    units,
    staff: staff.map((s) => ({ roleAssignmentId: s.id, fullName: s.user.fullName, unitId: s.organizationUnitId, serviceDeputy: s.serviceDeputy })),
    contacts: contacts.map((c) => ({ id: c.id, channel: c.channel === 'EMAIL' ? 'EMAIL' : 'PHONE', value: c.value, verifiedAt: c.verifiedAt?.toISOString() ?? null })),
  };
}

/** «سجل الاطلاع»: records, once, the first opening of a document addressed to a party of the reader's organisation. */
export async function recordOpening(subject: UserSubject, documentId: string, caseFileId: string): Promise<void> {
  if (!subject.organizationId) return;
  const db = getDb();
  const doc = await db.document.findFirst({ where: { id: documentId, caseFileId }, select: { addresseePartyId: true } });
  if (!doc?.addresseePartyId) return;
  const addressee = await db.caseParty.findFirst({ where: { id: doc.addresseePartyId, caseFileId }, select: { organizationId: true } });
  if (addressee?.organizationId !== subject.organizationId) return;
  await db.documentOpening.createMany({ data: [{ documentId, userId: subject.userId, openedAt: clock.now() }], skipDuplicates: true });
}

/** The units of an organisation, for the selector of whoever allocates its files (the core decided he may). */
export async function organizationUnits(organizationId: string): Promise<{ id: string; name: string; kind: 'LEGAL_SERVICE' | 'REGIONAL_DIRECTORATE' }[]> {
  const units = await getDb().organizationUnit.findMany({ where: { organizationId }, orderBy: { createdAt: 'asc' }, take: MAX_UNITS, select: { id: true, name: true, kind: true } });
  return units.map((u) => ({ id: u.id, name: u.name, kind: u.kind === 'LEGAL_SERVICE' ? 'LEGAL_SERVICE' : 'REGIONAL_DIRECTORATE' }));
}

export interface OpeningLogRow {
  readonly documentId: string;
  readonly caseFileId: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly title: string | null;
  readonly partyName: string;
  readonly depositedAt: Date;
  /** who opened it first, by name alone, and when; none while nobody has */
  readonly firstOpenedBy: string | null;
  readonly firstOpenedAt: Date | null;
}

/**
 * «سجل الاطلاع» (conception, line 405): for each document served on a party of the organisation, who of its staff opened it
 * first, and when. Read by whoever reaches every file of the organisation (its supervisor, his deputy for service and
 * the state judicial agent), as the core decides (organisationReach); the staff are named, never their contacts.
 */
export async function openingLog(subject: UserSubject, asked = 1): Promise<Page<OpeningLogRow>> {
  const reach = organisationReach(subject);
  if (reach.kind !== 'ALL') return emptyPage(PAGE_SIZE.institution);
  const db = getDb();
  const parties = await db.caseParty.findMany({ where: { organizationId: reach.organizationId }, select: { id: true, caseFileId: true, displayName: true } });
  if (parties.length === 0) return emptyPage(PAGE_SIZE.institution);
  const where = { addresseePartyId: { in: parties.map((p) => p.id) }, withdrawnAt: null };
  const page = await readPage(
    PAGE_SIZE.institution,
    asked,
    () => db.document.count({ where }),
    ({ skip, take }) =>
      db.document.findMany({
        where,
        orderBy: [{ depositedAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
        select: { id: true, caseFileId: true, title: true, depositedAt: true, addresseePartyId: true, caseFile: { select: { number: true, code: true, year: true } } },
      }),
  );
  const openings = await db.documentOpening.findMany({ where: { documentId: { in: page.rows.map((d) => d.id) } }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }], select: { documentId: true, userId: true, openedAt: true } });
  const first = new Map<string, { userId: string; openedAt: Date }>();
  for (const o of openings) if (!first.has(o.documentId)) first.set(o.documentId, { userId: o.userId, openedAt: o.openedAt });
  const users = await db.user.findMany({ where: { id: { in: [...new Set([...first.values()].map((f) => f.userId))] } }, select: { id: true, fullName: true } });
  const names = new Map(users.map((u) => [u.id, u.fullName]));
  const partyName = new Map(parties.map((p) => [p.id, p.displayName]));
  const rows: OpeningLogRow[] = page.rows.map((d) => {
    const opened = first.get(d.id);
    return {
      documentId: d.id,
      caseFileId: d.caseFileId,
      number: d.caseFile.number,
      code: d.caseFile.code,
      year: d.caseFile.year,
      title: d.title,
      partyName: partyName.get(d.addresseePartyId ?? '') ?? '',
      depositedAt: d.depositedAt,
      firstOpenedBy: opened ? (names.get(opened.userId) ?? null) : null,
      firstOpenedAt: opened?.openedAt ?? null,
    };
  });
  return { ...page, rows };
}
