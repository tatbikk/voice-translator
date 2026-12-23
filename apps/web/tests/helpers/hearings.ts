// A hearing sitting now and a file listed in it, written through the OWNER connection under the guards of the database (Phase 5, lot
// 5ب): its composition fixed, opened by its president, the presences marked by its clerk when asked.
import { randomUUID } from 'node:crypto';
import { moroccoDay, startOfMoroccoDay, type UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { minutesOf } from '@/server/hearings/minutes';
import { registerPreview } from '@/server/hearings/register';
import { hearingResource } from '@/server/hearings/resource';
import { createCaseFile, createPanel, createUser, theCourt, type TestUser } from './factories';
import { giveSigningSecret } from './filings';
import { one, sql } from './db';

export const HEARING_SECRET = ['Hearing', 'secret', '2026'].join('-');
const DAY = 86_400_000;

/** Earlier today, on the day of Morocco: a hearing whose hour has come. */
export const earlierToday = (): Date => new Date(Math.max(startOfMoroccoDay(moroccoDay(clock.now())).getTime(), clock.now().getTime() - 60_000));

export interface Bench {
  readonly president: TestUser;
  readonly members: readonly [TestUser, TestUser];
  readonly clerk: TestUser;
}

/** Fixes the composition of a hearing whose hour has come, and opens it. */
export async function composeAndOpen(hearingId: string, bench: Bench, options: { open?: boolean } = {}): Promise<void> {
  await sql(
    `INSERT INTO "HearingComposition" (id, "hearingId", version, "presidentUserId", "memberUserIds", "clerkUserId", "fixedByRoleAssignmentId", "fixedAt") VALUES ($1, $2, 1, $3, $4::uuid[], $5, $6, $7)`,
    [randomUUID(), hearingId, bench.president.id, bench.members.map((m) => m.id), bench.clerk.id, bench.president.roleAssignmentId, clock.now()],
  );
  if (options.open !== false) await sql(`UPDATE "Hearing" SET "openedAt" = $2 WHERE id = $1`, [hearingId, clock.now()]);
}

/** Marks every party of the file present, itself, in the hearing it is listed in. */
export async function markEveryonePresent(caseFileId: string, clerk: TestUser): Promise<void> {
  await sql(
    `INSERT INTO "HearingAttendance" (id, "listingId", version, parties, "recordedByUserId", "recordedAt")
     SELECT $1, l.id, 1, (SELECT coalesce(jsonb_agg(jsonb_build_object('partyId', p.id, 'state', 'IN_PERSON', 'counselUserId', NULL, 'shortNotice', false)), '[]'::jsonb) FROM "CaseParty" p WHERE p."caseFileId" = $2), $3, $4
       FROM "HearingListing" l WHERE l."caseFileId" = $2 AND l.outcome IS NULL`,
    [randomUUID(), caseFileId, clerk.id, clock.now()],
  );
}

/** Gives the file back to its rapporteur, in the hearing it is listed in: decided on, its minutes are its clerk's to write (lot 5ج). */
export async function giveBackInHearing(caseFileId: string, president: TestUser): Promise<string> {
  const [listing] = await sql<{ id: string }>(`SELECT id FROM "HearingListing" WHERE "caseFileId" = $1 AND outcome IS NULL`, [caseFileId]);
  if (!listing) throw new Error('giveBackInHearing: the file is listed in no hearing');
  await sql(
    `INSERT INTO "HearingDecision" (id, "caseFileId", "listingId", kind, "compositionId", "attendanceId", reason, parties, "decidedByUserId", "decidedByRoleAssignmentId", "decidedAt")
     SELECT $1, $2, l.id, 'RETURNED', c.id, a.id, 'استكمال التجهيز', '[]'::jsonb, $3, $4, $5
       FROM "HearingListing" l JOIN "HearingComposition" c ON c."hearingId" = l."hearingId" JOIN "HearingAttendance" a ON a."listingId" = l.id WHERE l.id = $6`,
    [randomUUID(), caseFileId, president.id, president.roleAssignmentId, clock.now(), listing.id],
  );
  await sql(`UPDATE "HearingListing" SET outcome = 'RETURNED', "outcomeAt" = $2 WHERE id = $1`, [listing.id, clock.now()]);
  await sql(`UPDATE "CaseFile" SET "nextHearingId" = NULL WHERE id = $1`, [caseFileId]);
  return listing.id;
}

/** A draft of the minutes of the listing, as its clerk wrote it (lot 5ج). */
export async function draftMinutes(caseFileId: string, listingId: string, clerk: TestUser): Promise<string> {
  const id = randomUUID();
  await sql(`INSERT INTO "HearingMinutes" (id, "caseFileId", "listingId", position, version, proceedings, "writtenByUserId", "writtenAt") VALUES ($1, $2, $3, 0, 1, 'نودي على القضية', $4, $5)`, [id, caseFileId, listingId, clerk.id, clock.now()]);
  return id;
}

export interface SittingFile extends Bench {
  readonly panelId: string;
  readonly caseFileId: string;
  readonly hearingId: string;
  /** an ordinary hearing of the panel to come */
  readonly nextHearingId: string;
  readonly partyIds: readonly [string, string];
  /** the listing of the file in the hearing */
  readonly listingId: string;
}

/**
 * A ready file with two parties, listed in a hearing of a panel of its own; of the bench of another (`bench`), or in its very hearing
 * (`beside`), when one is given.
 */
export async function sittingFile(options: { open?: boolean; marked?: boolean; bench?: SittingFile; beside?: SittingFile } = {}): Promise<SittingFile> {
  const court = await theCourt();
  const of = options.beside ?? options.bench;
  const panelId = of?.panelId ?? (await createPanel(court.id));
  const judge = (role: 'PANEL_PRESIDENT' | 'PANEL_MEMBER' | 'JUDGE_RAPPORTEUR', label: string) => createUser({ roles: [{ role, courtId: court.id, panelId }], label });
  const bench: Bench = of ?? {
    president: await judge('PANEL_PRESIDENT', 'sitting-president'),
    members: [await judge('PANEL_MEMBER', 'sitting-member'), await judge('JUDGE_RAPPORTEUR', 'sitting-rapporteur')],
    clerk: await createUser({ roles: [{ role: 'CLERK_HEARING', courtId: court.id }], label: 'sitting-clerk' }),
  };
  const { president, members, clerk } = bench;
  if (!of) for (const user of [president, clerk]) await giveSigningSecret(user.id, HEARING_SECRET);
  const hearing = async (startsAt: Date): Promise<string> => {
    const id = randomUUID();
    await sql(`INSERT INTO "Hearing" (id, "courtId", "panelId", room, "startsAt") VALUES ($1, $2, $3, 'القاعة 1', $4)`, [id, court.id, panelId, startsAt]);
    return id;
  };
  const hearingId = options.beside?.hearingId ?? (await hearing(earlierToday()));
  const nextHearingId = options.beside?.nextHearingId ?? (await hearing(new Date(clock.now().getTime() + 40 * DAY)));
  const file = await createCaseFile({ courtId: court.id, status: 'READY' });
  await sql(`UPDATE "CaseFile" SET kind = 'FIRST_INSTANCE', "caseType" = '8201', procedure = 'WRITTEN', "panelId" = $2, "rapporteurUserId" = $3, "registeredAt" = $4 WHERE id = $1`, [file.id, panelId, members[1].id, new Date(clock.now().getTime() - 60 * DAY)]);
  const partyIds = [randomUUID(), randomUUID()] as const;
  await sql(`INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position) VALUES ($1, $3, 'PLAINTIFF', 'LEGAL', 'شركة مدعية للاختبار', 1), ($2, $3, 'DEFENDANT', 'LEGAL', 'شركة مدعى عليها للاختبار', 2)`, [...partyIds, file.id]);
  const listingId = randomUUID();
  await sql(`WITH l AS (INSERT INTO "HearingListing" (id, "hearingId", "caseFileId", "listedAt") VALUES ($1, $2, $3, $4)) UPDATE "CaseFile" SET "nextHearingId" = $2 WHERE id = $3`, [listingId, hearingId, file.id, new Date(clock.now().getTime() - 20 * DAY)]);
  if (!options.beside) await composeAndOpen(hearingId, { president, members, clerk }, options.open === false ? { open: false } : {});
  if (options.marked) await markEveryonePresent(file.id, clerk);
  return { president, members, clerk, panelId, caseFileId: file.id, hearingId, nextHearingId, partyIds, listingId };
}

/** The text the clerk is about to sign, as his page gives it to him (review R5C-3); a hash of nothing while there is none. */
export async function textToSign(caseFileId: string, clerk: TestUser): Promise<string> {
  const { courtId } = await one<{ courtId: string }>(`SELECT "courtId" FROM "RoleAssignment" WHERE id = $1`, [clerk.roleAssignmentId]);
  const subject: UserSubject = { kind: 'user', userId: clerk.id, role: 'CLERK_HEARING', roleAssignmentId: clerk.roleAssignmentId, courtId, panelId: null, organizationId: null, isDemoAccount: false, roleCount: 1, verificationStatus: 'VERIFIED_SIMULATED' };
  const snapshot = await caseSnapshot(caseFileId, clock.now());
  const views = snapshot ? await minutesOf(subject, snapshot, clock.now()) : [];
  return views.find((v) => v.preview)?.preview?.sha256 ?? NO_TEXT;
}
export const NO_TEXT = '0'.repeat(64);

/** The text of the register of a hearing as its page gives it to whoever signs it next (review R5C-3). */
export async function registerToSign(hearingId: string): Promise<string> {
  const [kept] = await sql<{ sha256: string }>(`SELECT sha256 FROM "HearingRegister" WHERE "hearingId" = $1`, [hearingId]);
  const resource = await hearingResource(hearingId);
  return kept?.sha256 ?? (resource?.kind === 'hearing' ? (await registerPreview(resource.snapshot))?.sha256 : undefined) ?? NO_TEXT;
}
