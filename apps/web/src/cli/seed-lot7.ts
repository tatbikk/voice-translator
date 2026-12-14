// The demo data of the litigant's space and of the space of public-law persons (Phase 3, lot 7; arts. 626 and 627).
// Everything here is fictitious (seed-data/institution.ts), and idempotent: each step is taken only when it was not.
//   - «السيد جيم» accepted electronic service when his party was registered: his account says so, with the same instant
//     (his e-mail and phone are verified by then), so that his account page reads as the party's does;
//   - two more litigants verified nothing and accepted nothing, each linked to a natural party without counsel of a demo
//     file (1188, and a guarantor added to 1067), so that the owner can try «التحقق من البريد الإلكتروني والهاتف» and «قبول التبليغ الإلكتروني»;
//   - the demo administration is a party to two demo files; its supervisor «السيدة خاء» has a legal service and a
//     regional directorate, «السيد ذال» is attached to the first, and the two files are allocated to it, so that he
//     still sees them (a unit's staff sees the files allocated to its unit alone).
import { createHash, randomUUID } from 'node:crypto';
import { addressWithinDistrict } from '@mahkama/core';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { appendStandaloneEvent } from '@/server/events/append';
import { allocateFile, createUnit, setStaff } from '@/server/organizations/space';
import { districtRules } from '@/server/rules/store';
import { demoEmail, DEMO_ORGANIZATIONS, type DemoCourtKey } from './seed-data/accounts';
import { DEMO_ADMINISTRATION_PARTIES, DEMO_ADMINISTRATION_PARTY, DEMO_NEW_LITIGANTS, DEMO_UNITS, DEMO_UNIT_STAFF } from './seed-data/institution';
import { actingAs } from './seed-lot5';

/** The client of the seed: a fixed digest, as the acts through the interface carry the digest of their client. */
const CLIENT = createHash('sha256').update('demo-seed').digest('hex');

/** «السيد جيم»: his account carries the acceptance of his party, at the same instant. */
async function backfillAcceptance(): Promise<boolean> {
  const db = getDb();
  const user = await db.user.findUnique({ where: { email: demoEmail('litigant') }, select: { id: true, eServiceAcceptedAt: true } });
  if (!user || user.eServiceAcceptedAt) return false;
  const parties = await db.caseParty.findMany({ where: { litigantUserId: user.id, eServiceAcceptedAt: { not: null } }, select: { eServiceAcceptedAt: true } });
  const at = parties.map((p) => p.eServiceAcceptedAt).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0];
  if (!at) return false;
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: at, phoneVerifiedAt: at, eServiceAcceptedAt: at } });
  await appendStandaloneEvent({ action: 'litigant.e-service.accepted', details: { userId: user.id, parties: parties.length }, clientIdHash: CLIENT });
  return true;
}

/** Each new demo litigant is linked to a natural party without counsel (added to its file when the fixture has none); nothing of his is verified or accepted. */
async function linkNewLitigants(courtId: string): Promise<number> {
  const db = getDb();
  const districts = await districtRules(clock.now());
  let linked = 0;
  for (const spec of DEMO_NEW_LITIGANTS) {
    const user = await db.user.findUnique({ where: { email: demoEmail(spec.account) }, select: { id: true } });
    const file = await db.caseFile.findFirst({ where: { courtId, number: spec.file, isDemo: true }, select: { id: true, court: { select: { code: true } }, _count: { select: { parties: true } } } });
    if (!user || !file || file._count.parties === 0) continue;
    let party = await db.caseParty.findFirst({ where: { caseFileId: file.id, displayName: spec.party, personKind: 'NATURAL' }, select: { id: true, litigantUserId: true } });
    if (!party && spec.add) {
      const last = await db.caseParty.findFirst({ where: { caseFileId: file.id }, orderBy: { position: 'desc' }, select: { position: true } });
      const id = randomUUID();
      party = await db.caseParty.create({
        data: { id, caseFileId: file.id, side: spec.add.side, personKind: 'NATURAL', displayName: spec.party, quality: spec.add.quality, position: (last?.position ?? 0) + 1 },
        select: { id: true, litigantUserId: true },
      });
      await db.partyAddress.create({
        data: {
          partyId: id,
          kind: 'DOMICILE',
          value: spec.add.address,
          source: 'DECLARED',
          locality: spec.add.locality,
          withinCourtDistrict: addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality: spec.add.locality } }),
          validFrom: new Date(clock.now().getTime() - 40 * 86_400_000),
        },
      });
    }
    if (party && spec.add) {
      await repairPlace(party.id, spec.add.quality, 'DOMICILE', spec.add.locality, addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality: spec.add.locality } }));
    }
    if (!party || party.litigantUserId) continue;
    await db.caseParty.update({ where: { id: party.id }, data: { litigantUserId: user.id } });
    linked += 1;
  }
  return linked;
}

/** The quality and the place of a party this seed added, written again where an older run left them empty. */
async function repairPlace(partyId: string, quality: string, kind: 'DOMICILE' | 'REGISTERED_OFFICE', locality: string, within: boolean | null): Promise<void> {
  const db = getDb();
  await db.caseParty.updateMany({ where: { id: partyId, quality: null }, data: { quality } });
  await db.partyAddress.updateMany({ where: { partyId, kind, locality: null, country: null }, data: { locality, withinCourtDistrict: within } });
}

/** The administration as a party of a demo file, once. */
async function addAdministrationParties(courtId: string, organizationId: string): Promise<number> {
  const db = getDb();
  const districts = await districtRules(clock.now());
  let added = 0;
  for (const spec of DEMO_ADMINISTRATION_PARTIES) {
    const file = await db.caseFile.findFirst({ where: { courtId, number: spec.file, isDemo: true }, select: { id: true, court: { select: { code: true } }, _count: { select: { parties: true } } } });
    if (!file || file._count.parties === 0) continue;
    const existing = await db.caseParty.findFirst({ where: { caseFileId: file.id, organizationId }, select: { id: true } });
    if (existing) {
      // A party seeded before its quality and place (review V-03; seed-upgrade.test.ts) gets them again, as the fixture's do.
      await repairPlace(existing.id, spec.quality, 'REGISTERED_OFFICE', DEMO_ADMINISTRATION_PARTY.locality, addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality: DEMO_ADMINISTRATION_PARTY.locality } }));
      continue;
    }
    const last = await db.caseParty.findFirst({ where: { caseFileId: file.id }, orderBy: { position: 'desc' }, select: { position: true } });
    const id = randomUUID();
    await db.caseParty.create({
      data: {
        id,
        caseFileId: file.id,
        side: spec.side,
        personKind: 'PUBLIC',
        publicEntityKind: 'STATE',
        displayName: DEMO_ADMINISTRATION_PARTY.name,
        quality: spec.quality,
        organizationId,
        position: (last?.position ?? 0) + 1,
      },
    });
    await db.partyAddress.create({
      data: {
        partyId: id,
        kind: 'REGISTERED_OFFICE',
        value: DEMO_ADMINISTRATION_PARTY.address,
        source: 'DECLARED',
        locality: DEMO_ADMINISTRATION_PARTY.locality,
        withinCourtDistrict: addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality: DEMO_ADMINISTRATION_PARTY.locality } }),
        validFrom: new Date(clock.now().getTime() - 40 * 86_400_000),
      },
    });
    added += 1;
  }
  return added;
}

/** The units of the demo administration, its staff member attached to the first, and its files allocated to it. */
async function seedAdministrationSpace(courtId: string, organizationId: string): Promise<{ units: number; staff: number; allocations: number }> {
  const db = getDb();
  const supervisor = await actingAs('administration.supervisor', 'PUBLIC_ADMIN_SUPERVISOR');
  const unitIds = new Map<string, string>();
  let units = 0;
  for (const unit of DEMO_UNITS) {
    const existing = await db.organizationUnit.findFirst({ where: { organizationId, name: unit.name }, select: { id: true } });
    if (existing) {
      unitIds.set(unit.name, existing.id);
      continue;
    }
    const created = await createUnit(organizationId, unit.name, unit.kind, supervisor.actor, CLIENT);
    if (!created.ok) throw new Error(`seed-lot7: unit refused (${created.refusal})`);
    unitIds.set(unit.name, created.id);
    units += 1;
  }
  const unitId = unitIds.get(DEMO_UNIT_STAFF.unit);
  if (!unitId) throw new Error('seed-lot7: the unit of the staff member is missing');

  // The staff member is attached to his unit when he is attached to none (what the supervisor later sets is kept).
  let staff = 0;
  const member = await db.user.findUnique({ where: { email: demoEmail(DEMO_UNIT_STAFF.account) }, select: { id: true } });
  const assignment = member ? await db.roleAssignment.findFirst({ where: { userId: member.id, organizationId, role: 'PUBLIC_ADMIN_LITIGATION', revokedAt: null }, select: { id: true, organizationUnitId: true } }) : null;
  if (assignment && assignment.organizationUnitId === null) {
    const done = await setStaff(organizationId, assignment.id, { unitId, serviceDeputy: false }, supervisor.actor, CLIENT);
    if (!done.ok) throw new Error(`seed-lot7: staff refused (${done.refusal})`);
    staff += 1;
  }

  // Each file the administration is a party to is allocated to the unit when it was allocated to none.
  let allocations = 0;
  for (const spec of DEMO_ADMINISTRATION_PARTIES) {
    const file = await db.caseFile.findFirst({ where: { courtId, number: spec.file, isDemo: true }, select: { id: true } });
    if (!file) continue;
    if (!(await db.caseParty.findFirst({ where: { caseFileId: file.id, organizationId }, select: { id: true } }))) continue;
    if (await db.organizationCaseAllocation.findUnique({ where: { organizationId_caseFileId: { organizationId, caseFileId: file.id } }, select: { id: true } })) continue;
    const done = await allocateFile(organizationId, file.id, unitId, supervisor.actor, CLIENT);
    if (!done.ok) throw new Error(`seed-lot7: allocation refused (${done.refusal})`);
    allocations += 1;
  }
  return { units, staff, allocations };
}

export async function seedLot7(courtIds: Record<DemoCourtKey, string>): Promise<{ acceptance: boolean; linked: number; parties: number; units: number; staff: number; allocations: number }> {
  const db = getDb();
  const organization = await db.organization.findFirst({ where: { name: DEMO_ORGANIZATIONS.administration.name, kind: DEMO_ORGANIZATIONS.administration.kind }, select: { id: true } });
  if (!organization) throw new Error('seed-lot7: the demo administration is missing');
  const acceptance = await backfillAcceptance();
  const linked = await linkNewLitigants(courtIds.firstInstance);
  const parties = await addAdministrationParties(courtIds.firstInstance, organization.id);
  const space = await seedAdministrationSpace(courtIds.firstInstance, organization.id);
  return { acceptance, linked, parties, ...space };
}
