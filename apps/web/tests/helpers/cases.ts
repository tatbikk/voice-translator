// A case file with its cast, written through the OWNER connection: parties,
// counsel, claims, a time limit and two documents (one visible to everyone
// related to the case, one reserved to the panel before pronouncement). The
// documents go through the platform's own store, so that their bytes and
// hashes are those the download and verification routes read.
import { randomUUID } from 'node:crypto';
import { storeDocument } from '@/server/documents/service';
import { createCaseFile, createCourt, createPanel, createUser, theCourt, type TestUser } from './factories';
import { sql } from './db';

export interface CaseScenario {
  readonly caseFileId: string;
  readonly courtId: string;
  readonly panelId: string;
  readonly plaintiffPartyId: string;
  readonly defendantPartyId: string;
  readonly users: {
    readonly plaintiffLawyer: TestUser;
    readonly defenseLawyer: TestUser;
    readonly otherLawyer: TestUser;
    readonly rapporteur: TestUser;
    readonly otherRapporteur: TestUser;
    readonly panelPresident: TestUser;
    readonly panelMember: TestUser;
    readonly hearingClerk: TestUser;
    readonly registrationClerk: TestUser;
    readonly otherCourtClerk: TestUser;
    readonly prosecutor: TestUser;
    readonly admin: TestUser;
    readonly validator: TestUser;
    readonly bailiff: TestUser;
    readonly expert: TestUser;
  };
  /** a document every related user may read */
  readonly applicationDocumentId: string;
  /** the judgment draft: panel only, until pronouncement */
  readonly draftDocumentId: string;
}

async function setPanel(user: TestUser, panelId: string): Promise<void> {
  await sql(`UPDATE "RoleAssignment" SET "panelId" = $1 WHERE id = $2`, [panelId, user.roleAssignmentId]);
}

export async function caseScenario(options: { status?: string } = {}): Promise<CaseScenario> {
  const court = await theCourt();
  const panelId = await createPanel(court.id);
  const otherCourt = await createCourt();
  const users = {
    plaintiffLawyer: await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' }),
    defenseLawyer: await createUser({ roles: ['LAWYER'], label: 'defense-lawyer' }),
    otherLawyer: await createUser({ roles: ['LAWYER'], label: 'other-lawyer' }),
    rapporteur: await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'rapporteur' }),
    otherRapporteur: await createUser({ roles: ['JUDGE_RAPPORTEUR'], label: 'other-rapporteur' }),
    panelPresident: await createUser({ roles: ['PANEL_PRESIDENT'], label: 'panel-president' }),
    panelMember: await createUser({ roles: ['PANEL_MEMBER'], label: 'panel-member' }),
    hearingClerk: await createUser({ roles: ['CLERK_HEARING'], label: 'hearing-clerk' }),
    registrationClerk: await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registration-clerk' }),
    otherCourtClerk: await createUser({ roles: [{ role: 'CLERK_REGISTRATION', courtId: otherCourt.id }], label: 'other-clerk' }),
    prosecutor: await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor' }),
    admin: await createUser({ roles: ['SYSTEM_ADMIN'], label: 'admin' }),
    validator: await createUser({ roles: ['RULES_LEGAL_VALIDATOR'], label: 'validator' }),
    bailiff: await createUser({ roles: ['BAILIFF'], label: 'bailiff' }),
    expert: await createUser({ roles: ['EXPERT'], label: 'expert' }),
  };
  for (const user of [users.rapporteur, users.panelPresident, users.panelMember]) await setPanel(user, panelId);

  const file = await createCaseFile({ courtId: court.id, status: options.status ?? 'IN_PREPARATION' });
  await sql(
    `UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', subject = 'دعوى أداء',
       "panelId" = $2, "rapporteurUserId" = $3, procedure = 'WRITTEN', "registeredAt" = now() WHERE id = $1`,
    [file.id, panelId, users.rapporteur.id],
  );

  const plaintiffPartyId = randomUUID();
  const defendantPartyId = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position)
     VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة ألف للتوريدات', 1), ($2, $3, 'DEFENDANT', 'LEGAL', 'شركة باء للصناعة', 2)`,
    [plaintiffPartyId, defendantPartyId, file.id],
  );
  await sql(
    `INSERT INTO "Representation" (id, "partyId", "lawyerUserId", "startedAt") VALUES ($1, $2, $3, now()), ($4, $5, $6, now())`,
    [randomUUID(), plaintiffPartyId, users.plaintiffLawyer.id, randomUUID(), defendantPartyId, users.defenseLawyer.id],
  );
  await sql(
    `INSERT INTO "Claim" (id, "caseFileId", "partyId", category, nature, "amountCents", "filedAt")
     VALUES ($1, $2, $3, 'PRINCIPAL', 'DEBT', 48600000, now())`,
    [randomUUID(), file.id, plaintiffPartyId],
  );

  const application = await storeDocument({
    caseFileId: file.id,
    bytes: new TextEncoder().encode('%PDF-1.7\n% application\n'),
    mediaType: 'application/pdf',
    docType: 'APPLICATION',
    visibility: 'CASE',
    channel: 'ELECTRONIC',
    declaredNature: 'ORIGINAL',
    generated: false,
    depositedByUserId: users.plaintiffLawyer.id,
    depositedByPartyId: plaintiffPartyId,
  });
  const draft = await storeDocument({
    caseFileId: file.id,
    bytes: new TextEncoder().encode('%PDF-1.7\n% judgment draft\n'),
    mediaType: 'application/pdf',
    docType: 'JUDGMENT',
    visibility: 'PANEL',
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    depositedByUserId: users.rapporteur.id,
    depositedByPartyId: null,
  });

  return {
    caseFileId: file.id,
    courtId: court.id,
    panelId,
    plaintiffPartyId,
    defendantPartyId,
    users,
    applicationDocumentId: application.id,
    draftDocumentId: draft.id,
  };
}

/**
 * An expertise of the file whose mission is open to an expert of its own (Phase 4, lot 4هـ): its sum deposited, served on him
 * and accepted, no document opened to him, no meeting summoned. The file goes to «في الخبرة».
 */
export async function openExpertMission(caseFileId: string): Promise<{ expert: TestUser; investigationId: string }> {
  const expert = await createUser({ roles: ['EXPERT'], label: 'mission-expert' });
  const investigationId = randomUUID();
  const orderId = randomUUID();
  await sql(
    `INSERT INTO "Document" (id, "caseFileId", "docType", "mediaType", "byteSize", sha256, "storageKey", visibility, channel, generated, "depositedAt")
     VALUES ($1, $2, 'ORDER', 'application/json', 2, repeat('a', 64), $3, 'CASE', 'ELECTRONIC', true, now())`,
    [orderId, caseFileId, `test/${orderId}`],
  );
  await sql(`UPDATE "CaseFile" SET status = 'IN_EXPERTISE', facts = array_append(facts, 'INVESTIGATION_ONGOING') WHERE id = $1`, [caseFileId]);
  await sql(
    `INSERT INTO "Investigation" (id, "caseFileId", kind, "expertUserId", "depositedAt", "acceptedAt", "missionNotifiedAt", "missionDocumentId", "createdAt")
     VALUES ($1, $2, 'EXPERTISE', $3, now(), now(), now(), $4, now())`,
    [investigationId, caseFileId, expert.id, orderId],
  );
  return { expert, investigationId };
}

/** A hearing to come of a panel, and those who may sit in it (lot 5أ). */
export async function hearingToPreside() {
  const scenario = await caseScenario({ status: 'READY' });
  const hearingId = randomUUID();
  await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt", kind) VALUES ($1, $2, $3, 'القاعة 2', now() + interval '20 days', 'ORDINARY')`, [hearingId, scenario.courtId, scenario.panelId]);
  return { users: scenario.users, hearingId };
}
