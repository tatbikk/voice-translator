import 'server-only';
import {
  authorize,
  benchHoldsRapporteur,
  followsHearing,
  formatCaseNumber,
  judgesHearing,
  minutesKnown,
  minutesStageShown,
  type AttendanceEntry,
  type CaseSnapshot,
  type HearingMode,
  type HearingOutcome,
  type MinutesStage,
  type ProsecutionAttendance,
  type HearingSnapshot,
  type UserSubject,
} from '@mahkama/core';
import { caseSnapshot } from '../cases/snapshot';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { depositsSince, previousHearingOf, type Deposit } from './deposits';
import { DECIDED_LISTING, LAST_MODE, modeOf } from './resource';
import { servicesFor, type PartyService } from './service-state';

// «جدول الجلسة» of one hearing with its indicators (study, lines 291, 453 and 489; art. 90; Phase 5, lot 5أ), for the judges of
// its panel and the hearing clerks of its court (core, hearing.roll.view): the files in the order of the roll, each with its
// state, the service of every party for this very hearing, what was deposited since the hearing before, and whether its
// rapporteur sits. Every file is asked of the core for this reader, as the case page is (case.view): one he may not open is
// not in it. It writes nothing.

export interface HearingPerson {
  readonly userId: string;
  readonly fullName: string;
}

export interface CompositionView {
  readonly version: number;
  readonly president: HearingPerson;
  /** the most senior first */
  readonly members: readonly HearingPerson[];
  readonly clerk: HearingPerson;
  readonly fixedAt: Date;
  /** why it changed, from the second version on: the judges' of the panel to read, not the clerks' */
  readonly reason: string | null;
}

export interface HearingRollFile {
  readonly caseFileId: string;
  readonly number: string;
  readonly status: string;
  readonly rapporteurName: string | null;
  /** null while no composition is fixed */
  readonly rapporteurSits: boolean | null;
  readonly parties: readonly (PartyService & { readonly name: string; readonly side: string; readonly service: Pick<PartyService, 'state' | 'at'> })[];
  readonly previousHearingAt: Date | null;
  readonly deposits: readonly Deposit[];
  /** the presences as last marked by its clerk (lot 5ب); null before */
  readonly attendance: { readonly parties: readonly Pick<AttendanceEntry, 'partyId' | 'state'>[]; readonly prosecution: ProsecutionAttendance | null } | null;
  /** what was decided on it in this hearing, and the hearing it goes to; null before */
  readonly result: { readonly outcome: HearingOutcome; readonly nextAt: Date | null } | null;
  /** where its minutes in this hearing stand (lot 5ج), to whoever may know of them; null otherwise, and before the presences are marked */
  readonly minutes: MinutesStage | null;
}

export interface HearingDayView {
  readonly hearingId: string;
  readonly startsAt: Date;
  readonly room: string;
  readonly courtName: string;
  readonly panelName: string;
  readonly kind: 'ORDINARY' | 'PRONOUNCEMENT';
  readonly openedAt: Date | null;
  readonly heldAt: Date | null;
  readonly held: boolean;
  readonly mode: HearingMode;
  readonly composition: CompositionView | null;
  readonly files: readonly HearingRollFile[];
  /** the roll holds more than the files looked at (HEARING_FILES_SHOWN): never how many, which were not asked of the core */
  readonly cut: boolean;
}

/** How many files of a hearing the page shows at once. */
export const HEARING_FILES_SHOWN = 60;

/** The last composition of a hearing, by name; why it changed, to the judges of its panel alone. */
export async function compositionOf(subject: UserSubject, hearing: Pick<HearingSnapshot, 'hearingId' | 'courtId' | 'panelId'>): Promise<CompositionView | null> {
  const db = getDb();
  const row = await db.hearingComposition.findFirst({ where: { hearingId: hearing.hearingId }, orderBy: { version: 'desc' } });
  if (!row) return null;
  const users = await db.user.findMany({ where: { id: { in: [row.presidentUserId, ...row.memberUserIds, row.clerkUserId] } }, select: { id: true, fullName: true } });
  const person = (userId: string): HearingPerson => ({ userId, fullName: users.find((u) => u.id === userId)?.fullName ?? '' });
  return { version: row.version, president: person(row.presidentUserId), members: row.memberUserIds.map(person), clerk: person(row.clerkUserId), fixedAt: row.fixedAt, reason: judgesHearing(subject, hearing) ? row.reason : null };
}

/** Signed by both, whoever opens the file; before, its clerk, and its president once it waits for him (core, minutesKnown). */
function minutesStageFor(subject: UserSubject, snapshot: CaseSnapshot, hearing: HearingSnapshot, minutes: { readonly documentId: string | null; readonly signedAt: Date | null } | undefined): MinutesStage | null {
  if (!hearing.composition) return null;
  const stage: MinutesStage = !minutes ? 'NONE' : minutes.signedAt !== null ? 'SIGNED' : minutes.documentId !== null ? 'SUBMITTED' : 'DRAFT';
  if (!minutesKnown(subject, snapshot, { ...hearing.composition, courtId: hearing.courtId, panelId: hearing.panelId, signed: stage === 'SIGNED' })) return null;
  return minutesStageShown(subject, stage);
}

/** The listings that make the roll of a hearing: those open in it, and those a decision was taken on; never one moved or taken away. */
export const ON_ROLL = { OR: [{ outcome: null }, DECIDED_LISTING] };

export async function hearingRollOf(subject: UserSubject, hearing: HearingSnapshot, now: Date): Promise<HearingDayView> {
  // The page asked the core already; whoever does not follow the hearing reads nothing here either.
  if (!followsHearing(subject, hearing)) throw new Error('hearingRollOf: the subject does not follow the hearing');
  const env = getEnv();
  const context = { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
  const db = getDb();
  const { hearingId } = hearing;
  const row = await db.hearing.findUniqueOrThrow({
    where: { id: hearingId },
    select: {
      room: true,
      court: { select: { name: true } },
      panel: { select: { name: true } },
      modeDecisions: LAST_MODE,
      listings: {
        where: ON_ROLL,
        orderBy: [{ listedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
        select: {
          caseFileId: true,
          listedAt: true,
          outcome: true,
          attendances: { orderBy: { version: 'desc' }, take: 1, select: { parties: true, prosecution: true } },
          decision: { select: { kind: true, toHearing: { select: { startsAt: true } } } },
          minutes: { where: { position: 0 }, select: { documentId: true, signedAt: true } },
          caseFile: { select: { number: true, code: true, year: true, rapporteur: { select: { fullName: true } }, parties: { orderBy: { position: 'asc' }, select: { id: true, displayName: true, side: true } } } },
        },
      },
    },
  });
  const composition = await compositionOf(subject, hearing);
  const files: HearingRollFile[] = [];
  let cut = false;
  for (const listing of row.listings) {
    if (files.length === HEARING_FILES_SHOWN) {
      cut = true;
      break;
    }
    const snapshot = await caseSnapshot(listing.caseFileId, now);
    if (!snapshot || !authorize(subject, 'case.view', { kind: 'case', snapshot }, context).allowed) continue;
    const file = listing.caseFile;
    const [marked] = listing.attendances;
    const services = new Map((await servicesFor(snapshot, hearing, listing.listedAt, now)).map((x) => [x.partyId, x]));
    const previousHearingAt = await previousHearingOf(listing.caseFileId, hearing);
    files.push({
      caseFileId: listing.caseFileId,
      number: formatCaseNumber(file),
      status: snapshot.status,
      rapporteurName: file.rapporteur?.fullName ?? null,
      rapporteurSits: hearing.composition ? benchHoldsRapporteur(hearing.composition, snapshot.rapporteurUserId) : null,
      parties: file.parties.flatMap((p) => {
        const service = services.get(p.id);
        return service ? [{ ...service, name: p.displayName, side: p.side, service: { state: service.state, at: service.at } }] : [];
      }),
      previousHearingAt,
      deposits: await depositsSince(subject, snapshot, previousHearingAt),
      attendance: marked ? { parties: (marked.parties as unknown as AttendanceEntry[]).map(({ partyId, state }) => ({ partyId, state })), prosecution: marked.prosecution as ProsecutionAttendance | null } : null,
      result: listing.decision ? { outcome: listing.decision.kind as HearingOutcome, nextAt: listing.decision.toHearing?.startsAt ?? null } : null,
      minutes: marked ? minutesStageFor(subject, snapshot, hearing, listing.minutes[0]) : null,
    });
  }
  return {
    hearingId,
    startsAt: hearing.startsAt,
    room: row.room,
    courtName: row.court.name,
    panelName: row.panel.name,
    kind: hearing.kind,
    openedAt: hearing.openedAt,
    heldAt: hearing.heldAt,
    held: hearing.heldAt !== null,
    mode: modeOf(row.modeDecisions),
    composition,
    files,
    cut,
  };
}
