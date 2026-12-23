import 'server-only';
import { minutesDuties, type CaseSnapshot, type MinutesPresident, type MinutesRow } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { DECIDED_LISTING } from './resource';

// Where the minutes of a file stand in each of its hearings (Phase 5, lot 5ج; art. 91), read alike by the file's snapshot and by the
// lists: of a listing its clerk marked the presences of, and never one the file was only moved or taken from. Who writes and signs them
// is the bench of that very hearing, which the first decision taken in it fixed.

type Db = Pick<Prisma.TransactionClient, 'hearingListing' | 'hearingMinutesReturn'>;

/** A listing minutes are written on. */
export const MINUTED_LISTING = { attendances: { some: {} }, OR: [{ outcome: null }, DECIDED_LISTING] } satisfies Prisma.HearingListingWhereInput;
const CLOSED = { position: 0, signedAt: { not: null } } satisfies Prisma.HearingMinutesWhereInput;
/** Signed by the clerk, waiting for the president: the minutes, or an annex to them. */
export const WAITING = { documentId: { not: null }, signedAt: null } satisfies Prisma.HearingMinutesWhereInput;

const benchClerk = (userId: string) => ({ hearing: { is: { benchClerkUserId: userId } } }) satisfies Prisma.HearingListingWhereInput;
/** The files whose minutes await the user, by what he may do of them (core, minutesDuties). */
export const MINUTES_DUTIES = {
  /** decided on in his hearing, and nobody began its minutes: what awaits him (core, minutesToBegin) */
  BEGINNER: (userId: string) => ({ listings: { some: { AND: [MINUTED_LISTING, benchClerk(userId)], decision: { isNot: null }, minutes: { none: {} } } } }),
  WRITER: (userId: string) => ({ listings: { some: { AND: [MINUTED_LISTING, benchClerk(userId)], minutes: { none: { position: 0, documentId: { not: null } } } } } }),
  CLERK_SIGNER: (userId: string) => ({ listings: { some: { ...benchClerk(userId), decision: { isNot: null }, minutes: { some: { position: 0, documentId: null } } } } }),
  PRESIDENT_SIGNER: ({ userId, courtId, panelId }: MinutesPresident) => ({ listings: { some: { hearing: { is: { benchPresidentUserId: userId, courtId, panelId } }, minutes: { some: WAITING } } } }),
  CORRECTOR: (userId: string) => ({ listings: { some: { ...benchClerk(userId), minutes: { some: CLOSED, none: WAITING } } } }),
} satisfies Record<string, (who: never) => Prisma.CaseFileWhereInput>;

export type MinutesOfFile = Pick<CaseSnapshot, 'minutesNextSigners'> & Required<Pick<CaseSnapshot, 'minutesWriterUserIds' | 'minutesClerkSignerUserIds' | 'minutesCorrectorUserIds' | 'minutesToBeginUserIds' | 'unsignedMinutes'>>;

export async function minutesOfFile(db: Db, caseFileId: string): Promise<MinutesOfFile> {
  const listings = await db.hearingListing.findMany({
    where: { caseFileId, ...MINUTED_LISTING },
    select: {
      hearing: { select: { courtId: true, panelId: true, benchClerkUserId: true, benchPresidentUserId: true } },
      decision: { select: { id: true } },
      minutes: { select: { position: true, documentId: true, signedAt: true, returns: { select: { documentId: true } } } },
    },
  });
  const rows: MinutesRow[] = [];
  const unsigned: { documentId: string; clerkUserId: string; presidentUserId: string; courtId: string; panelId: string }[] = [];
  for (const l of listings) {
    const { benchClerkUserId: clerkUserId, benchPresidentUserId: presidentUserId, courtId, panelId } = l.hearing;
    if (clerkUserId === null || presidentUserId === null) continue;
    const main = l.minutes.find((m) => m.position === 0);
    const waits = (m: (typeof l.minutes)[number]) => m.documentId !== null && m.signedAt === null;
    rows.push({
      clerkUserId,
      presidentUserId,
      courtId,
      panelId,
      decided: l.decision !== null,
      stage: main === undefined ? 'NONE' : main.signedAt !== null ? 'SIGNED' : main.documentId !== null ? 'SUBMITTED' : 'DRAFT',
      correctionPending: l.minutes.some((m) => m.position > 0 && waits(m)),
    });
    // What was given back stays the two signers', as it was signed.
    for (const m of l.minutes) for (const documentId of [...(waits(m) && m.documentId ? [m.documentId] : []), ...m.returns.map((r) => r.documentId)]) unsigned.push({ documentId, clerkUserId, presidentUserId, courtId, panelId });
  }
  const duties = minutesDuties(rows);
  return { minutesNextSigners: duties.signers, minutesWriterUserIds: duties.writers, minutesClerkSignerUserIds: duties.clerkSigners, minutesCorrectorUserIds: duties.correctors, minutesToBeginUserIds: duties.beginners, unsignedMinutes: unsigned };
}
