import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ACTION_ORIGINS,
  authorize,
  DECLARATION_KINDS,
  declarationProblem,
  DECLARATIONS_MAX,
  HEARING_PRESIDENTS,
  MINUTES_NOTE_MAX,
  MINUTES_TEXT_MAX,
  minutesKnown,
  SECURITY_POLICY,
  stripInvisible,
  type AttendanceEntry,
  type CaseSnapshot,
  type DeclaringParty,
  type HearingMode,
  type MinutesDeclaration,
  type MinutesStage,
  type PartySide,
  type RoleCode,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { orderBytes } from '../cases/cure-defects';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { enqueue } from '../jobs/queue';
import { asJson } from '../json';
import { createNotification } from '../notifications/service';
import { openCircleInTransaction, signInTransaction, voidReturnedCircle, type CircleSignerRef } from '../signature/service';
import type { HearingActInput, HearingOutcomeOf } from './decisions';
import { previousHearingOf } from './deposits';
import { MINUTED_LISTING } from './minutes-state';
import { LAST_MODE, modeOf } from './resource';

// «محضر الجلسة» (Phase 5, lot 5ج; arts. 91, 112 and 189; decision 164; س143): of a file in one of its hearings, in four sections: who
// attended and what was decided, carried from the rows of lot 5ب; what took place and what was submitted, in the words of the clerk of the
// composition. He drafts it, and signs it once the file was decided on: its text is then a fixed record of the file, and a circle of two
// signatures opens on its hash. The president signs that very text, which closes it and opens it to whoever opens the file, or gives it
// back with what he remarks, which voids the clerk's signature and writes nothing in his place. Corrected afterwards by an annex of the
// same two alone. Each runs in its act's transaction, the file locked; the database refuses the rest (HearingMinutes_guard, Signature_guard).
// The event log says who did what to which document; never what was said, nor what the president remarked.

type Tx = Prisma.TransactionClient;

export const RECORD_ACT = 'case.minutes.record';
export const SIGN_ACT = 'case.minutes.sign';
export const RETURN_ACT = 'case.minutes.return';
export const CORRECT_ACT = 'case.minutes.correct';
/** The type of the fixed record, of the minutes and of an annex, and the purpose of its circle. */
export const MINUTES_DOCUMENT = 'HEARING_MINUTES';
export const MINUTES_PURPOSE = 'HEARING_MINUTES';

const secret = z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional();
const written = (max: number) => z.string().max(max).transform(stripInvisible);
const required = (max: number) => written(max).pipe(z.string().trim().min(1).max(max));
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const ids = z.array(z.uuid()).max(DECLARATIONS_MAX);
const Declaration = z.strictObject({
  kind: z.enum(DECLARATION_KINDS),
  partyIds: ids.min(1),
  origin: z.enum(ACTION_ORIGINS).nullish(),
  claimId: z.uuid().nullish(),
  specialPowerPartyIds: ids.optional(),
  text: written(MINUTES_NOTE_MAX).nullish(),
});

export const RecordMinutesBody = z.strictObject({
  listingId: z.uuid(),
  /** the version the clerk read, 0 for none */
  expectedVersion: z.number().int().min(0),
  proceedings: written(MINUTES_TEXT_MAX),
  submissions: written(MINUTES_TEXT_MAX),
  declarations: z.array(Declaration).max(DECLARATIONS_MAX),
});
/** The clerk signs the version he read; the president, the hash of the text he read. */
export const SignMinutesBody = z.union([z.strictObject({ minutesId: z.uuid(), expectedVersion: z.number().int().min(1), secret }), z.strictObject({ minutesId: z.uuid(), sha256: hash, secret })]);
export const ReturnMinutesBody = z.strictObject({ minutesId: z.uuid(), sha256: hash, reason: required(MINUTES_NOTE_MAX) });
/** `minutesId`: the minutes corrected */
export const CorrectMinutesBody = z.strictObject({ minutesId: z.uuid(), text: required(MINUTES_NOTE_MAX), secret });
export type RecordMinutesValue = z.infer<typeof RecordMinutesBody>;
type WithoutSecret<T> = T extends unknown ? Omit<T, 'secret'> : never;
export type SignMinutesValue = WithoutSecret<z.infer<typeof SignMinutesBody>>;
export type ReturnMinutesValue = z.infer<typeof ReturnMinutesBody>;
export type CorrectMinutesValue = WithoutSecret<z.infer<typeof CorrectMinutesBody>>;

const refuse = (reason: string, status: number, code: ErrorCode) => ({ ok: false, reason, status, code }) as const;
const UNKNOWN = refuse('MINUTES', 404, 'NOT_FOUND');
const OVER = refuse('STATE_CHANGED', 409, 'ACTION_NO_LONGER_AVAILABLE');
const CHANGED = refuse('MINUTES_CHANGED', 409, 'MINUTES_CHANGED');

const LISTING = {
  id: true,
  hearing: {
    select: {
      id: true,
      startsAt: true,
      room: true,
      courtId: true,
      panelId: true,
      benchClerkUserId: true,
      benchPresidentUserId: true,
      panel: { select: { name: true } },
      modeDecisions: LAST_MODE,
      compositions: { orderBy: { version: 'desc' }, take: 1, select: { presidentUserId: true, memberUserIds: true, clerkUserId: true } },
    },
  },
  attendances: { orderBy: { version: 'desc' }, take: 1, select: { parties: true, prosecution: true } },
  decision: { select: { kind: true, reasonCode: true, reason: true, decidedAt: true, decidedByRoleAssignmentId: true, toHearing: { select: { startsAt: true, room: true } } } },
} as const satisfies Prisma.HearingListingSelect;
type Listing = Prisma.HearingListingGetPayload<{ select: typeof LISTING }>;
const MINUTES = {
  id: true,
  listingId: true,
  position: true,
  version: true,
  proceedings: true,
  submissions: true,
  declarations: true,
  correction: true,
  documentId: true,
  circleId: true,
  submittedAt: true,
  signedAt: true,
  document: { select: { sha256: true } },
  listing: { select: LISTING },
} as const satisfies Prisma.HearingMinutesSelect;
type Minutes = Prisma.HearingMinutesGetPayload<{ select: typeof MINUTES }>;

const entriesOf = (value: Prisma.JsonValue | undefined): AttendanceEntry[] => (value ?? []) as unknown as AttendanceEntry[];
const declarationsOf = (value: Prisma.JsonValue): MinutesDeclaration[] => value as unknown as MinutesDeclaration[];
const isClerkOf = (subject: UserSubject, listing: Listing) => subject.role === 'CLERK_HEARING' && listing.hearing.benchClerkUserId === subject.userId;
const isPresidentOf = (subject: UserSubject, listing: Listing) => (HEARING_PRESIDENTS as readonly RoleCode[]).includes(subject.role) && listing.hearing.benchPresidentUserId === subject.userId;

/** The parties of the file and the claims each makes, of the application or of a brief served: none of a brief its opponent may not know of (س74). */
async function declaringParties(db: Pick<Tx, 'caseParty'>, caseFileId: string) {
  const rows = await db.caseParty.findMany({
    where: { caseFileId },
    orderBy: { position: 'asc' },
    select: {
      id: true,
      side: true,
      displayName: true,
      claimsMade: { where: { claim: { is: { OR: [{ briefId: null }, { brief: { is: { servedAt: { not: null } } } }] } } }, orderBy: { claim: { filedAt: 'asc' } }, select: { claim: { select: { id: true, briefId: true, category: true, nature: true, amountCents: true } } } },
    },
  });
  return rows.map((p) => ({ partyId: p.id, side: p.side, name: p.displayName, claims: p.claimsMade.map(({ claim }) => ({ claimId: claim.id, incidental: claim.briefId !== null, category: claim.category, nature: claim.nature, amountCents: claim.amountCents })) }));
}
type Party = Awaited<ReturnType<typeof declaringParties>>[number];

const wrong = (declarations: readonly MinutesDeclaration[], attendance: readonly AttendanceEntry[], parties: readonly DeclaringParty[]) => declarations.some((d) => declarationProblem(d, { attendance, parties }) !== null);
const invalidDeclaration = refuse('DECLARATION', 422, 'DECLARATION_INVALID');

/** «تحرير المحضر»: the draft of its clerk, written over the version he read. */
export async function recordMinutes(tx: Tx, input: HearingActInput<RecordMinutesValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const listing = await tx.hearingListing.findFirst({ where: { id: value.listingId, caseFileId, ...MINUTED_LISTING }, select: LISTING });
  if (!listing || !isClerkOf(subject, listing)) return UNKNOWN;
  const minutes = await tx.hearingMinutes.findUnique({ where: { listingId_position: { listingId: listing.id, position: 0 } }, select: { id: true, version: true, documentId: true } });
  if (minutes && minutes.documentId !== null) return OVER;
  if (value.expectedVersion !== (minutes?.version ?? 0)) return CHANGED;
  const declarations = value.declarations.map((d): MinutesDeclaration => {
    const text = d.text?.trim() ?? '';
    return { kind: d.kind, partyIds: d.partyIds, origin: d.origin ?? null, claimId: d.claimId ?? null, specialPowerPartyIds: d.specialPowerPartyIds ?? [], text: text === '' ? null : text };
  });
  if (declarations.length > 0 && wrong(declarations, entriesOf(listing.attendances[0]?.parties), await declaringParties(tx, caseFileId))) return invalidDeclaration;
  const version = (minutes?.version ?? 0) + 1;
  const minutesId = minutes?.id ?? randomUUID();
  const draft = { version, proceedings: value.proceedings, submissions: value.submissions, declarations: asJson(declarations), writtenByUserId: subject.userId, writtenAt: now };
  if (minutes) await tx.hearingMinutes.update({ where: { id: minutesId }, data: draft });
  else await tx.hearingMinutes.create({ data: { id: minutesId, caseFileId, listingId: listing.id, position: 0, ...draft } });
  await appendEvent(tx, { action: 'case.minutes.recorded', details: { caseFileId, listingId: listing.id, minutesId, version, declarations: declarations.length }, caseFileId, actor, legalBasis });
  return { ok: true, value: { minutesId, version }, told: null };
}

/** «توقيع المحضر»: the clerk's, which fixes the text; then the president's on the text he read, which closes it. An annex waits for him alone. */
export async function signMinutes(tx: Tx, input: HearingActInput<SignMinutesValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, value } = input;
  const minutes = await tx.hearingMinutes.findFirst({ where: { id: value.minutesId, caseFileId }, select: MINUTES });
  if (!minutes) return UNKNOWN;
  if ('sha256' in value) return isPresidentOf(subject, minutes.listing) ? presidentSigns(tx, input, minutes, value.sha256) : UNKNOWN;
  if (!isClerkOf(subject, minutes.listing)) return UNKNOWN;
  if (minutes.position !== 0 || minutes.documentId !== null || minutes.listing.decision === null) return OVER;
  if (minutes.version !== value.expectedVersion) return CHANGED;
  if (minutes.proceedings.trim() === '') return refuse('MINUTES_INCOMPLETE', 422, 'MINUTES_INCOMPLETE');
  // Asked again on the presences the decision was taken on: the last, and marked no more.
  const parties = await declaringParties(tx, caseFileId);
  const declarations = declarationsOf(minutes.declarations);
  if (wrong(declarations, entriesOf(minutes.listing.attendances[0]?.parties), parties)) return invalidDeclaration;
  return submit(tx, input, minutes, { ...(await minutesContent(tx, caseFileId, minutes, minutes.listing.decision, parties, declarations)) });
}

/** The clerk's signature: the text filed as a fixed record, kept from whoever may not know of it, a circle of the two opened on its hash and signed by him. */
async function submit(tx: Tx, input: HearingActInput<unknown>, minutes: Pick<Minutes, 'id' | 'position' | 'listing'>, content: Readonly<Record<string, unknown>>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  const { listing } = minutes;
  const documentId = randomUUID();
  const bytes = orderBytes({ ...content, minutesId: minutes.id, listingId: listing.id, caseFileId, at: now.toISOString() });
  const sha256 = sha256Hex(bytes);
  const storageKey = `cases/${caseFileId}/${documentId}`;
  await documentStore().put(storageKey, bytes, 'application/json');
  // Never wider than the panel until both signed; the core keeps it to the two (unsignedMinutes).
  await createCaseDocument(
    tx,
    { id: documentId, caseFileId, storageKey, sha256, byteSize: bytes.byteLength, mediaType: 'application/json', docType: MINUTES_DOCUMENT, title: null, declaredNature: null, channel: 'ELECTRONIC', depositedByUserId: subject.userId, depositedByPartyId: null, depositedAt: now, generated: true, simulated: false, visibility: 'PANEL' },
    { actor, legalBasis },
  );
  const clerk: CircleSignerRef = { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role };
  const president = await presidentSigner(tx, listing);
  if (!president) return OVER;
  const { circleId } = await openCircleInTransaction(tx, { documentId, documentSha256: sha256, caseFileId, purpose: MINUTES_PURPOSE, signers: [clerk, president], actor, legalBasis });
  const signed = await signInTransaction(tx, { circleId, signer: clerk, actor, legalBasis });
  if (!signed.ok) return refuse(signed.reason, 409, 'ACTION_NO_LONGER_AVAILABLE');
  await tx.hearingMinutes.update({ where: { id: minutes.id }, data: { documentId, circleId, submittedAt: now } });
  await appendEvent(tx, { action: 'case.minutes.submitted', details: { caseFileId, listingId: listing.id, minutesId: minutes.id, documentId, number: minutes.position }, caseFileId, actor, legalBasis });
  await tell(tx, caseFileId, president.userId, minutes.position === 0 ? 'notifications.case.minutes-to-sign' : 'notifications.case.minutes-annex-to-sign');
  return { ok: true, value: { minutesId: minutes.id, documentId, sha256 }, told: null };
}

async function presidentSigns(tx: Tx, input: HearingActInput<unknown>, minutes: Minutes, sha256: string): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis } = input;
  const { documentId, circleId } = minutes;
  if (documentId === null || circleId === null || minutes.signedAt !== null) return OVER;
  if (minutes.document?.sha256 !== sha256) return CHANGED;
  const signed = await signInTransaction(tx, { circleId, signer: { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role }, actor, legalBasis });
  // The stored text is not the one the clerk signed, or his circle names another role of the president: he may give it back.
  if (!signed.ok) return refuse(signed.reason, 409, signed.reason === 'CIRCLE_CLOSED' ? 'ACTION_NO_LONGER_AVAILABLE' : 'MINUTES_NOT_SIGNABLE');
  await tx.hearingMinutes.update({ where: { id: minutes.id }, data: { signedAt: now } });
  await tx.document.update({ where: { id: documentId }, data: { visibility: 'CASE' } });
  await appendEvent(tx, { action: 'case.minutes.signed', details: { caseFileId, listingId: minutes.listingId, minutesId: minutes.id, documentId, number: minutes.position }, caseFileId, actor, legalBasis });
  await enqueue(tx, 'case.order.print', { documentId, legalBasis });
  return { ok: true, value: { minutesId: minutes.id, documentId }, told: null };
}

/** «إعادة المحضر إلى كاتبه»: before he signs. The text given back stays as it was signed, withdrawn; the clerk's draft is his again. */
export async function returnMinutes(tx: Tx, input: HearingActInput<ReturnMinutesValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, actor, now, legalBasis, value } = input;
  const minutes = await tx.hearingMinutes.findFirst({ where: { id: value.minutesId, caseFileId }, select: MINUTES });
  if (!minutes || !isPresidentOf(subject, minutes.listing)) return UNKNOWN;
  const { documentId, circleId } = minutes;
  if (documentId === null || circleId === null || minutes.signedAt !== null) return OVER;
  if (minutes.document?.sha256 !== value.sha256) return CHANGED;
  await tx.hearingMinutesReturn.create({ data: { id: randomUUID(), minutesId: minutes.id, documentId, reason: value.reason, returnedByUserId: subject.userId, returnedAt: now } });
  await voidReturnedCircle(tx, { circleId, documentId, documentSha256: value.sha256, caseFileId, actor, legalBasis });
  await tx.document.update({ where: { id: documentId }, data: { withdrawnAt: now } });
  await tx.hearingMinutes.update({ where: { id: minutes.id }, data: { documentId: null, circleId: null, submittedAt: null } });
  await appendEvent(tx, { action: 'case.minutes.returned', details: { caseFileId, listingId: minutes.listingId, minutesId: minutes.id, documentId, number: minutes.position }, caseFileId, actor, legalBasis });
  const clerkUserId = minutes.listing.hearing.benchClerkUserId;
  if (clerkUserId !== null) await tell(tx, caseFileId, clerkUserId, minutes.position === 0 ? 'notifications.case.minutes-returned' : 'notifications.case.minutes-annex-returned');
  return { ok: true, value: { minutesId: minutes.id }, told: null };
}

/** «تحرير ملحق تصحيح»: of minutes both signed, by the same clerk, signed at once; one given back is written again in its place. */
export async function correctMinutes(tx: Tx, input: HearingActInput<CorrectMinutesValue>): Promise<HearingOutcomeOf> {
  const { caseFileId, subject, now, value } = input;
  const minutes = await tx.hearingMinutes.findFirst({ where: { id: value.minutesId, caseFileId, position: 0 }, select: MINUTES });
  if (!minutes || !isClerkOf(subject, minutes.listing)) return UNKNOWN;
  if (minutes.signedAt === null) return OVER;
  const { listing } = minutes;
  const last = await tx.hearingMinutes.findFirst({ where: { listingId: listing.id }, orderBy: { position: 'desc' }, select: { id: true, position: true, version: true, documentId: true, signedAt: true } });
  const again = last && last.position > 0 && last.signedAt === null ? last : null;
  if (again && again.documentId !== null) return OVER;
  const annex = { id: again?.id ?? randomUUID(), position: again?.position ?? (last?.position ?? 0) + 1, listing };
  const draft = { version: (again?.version ?? 0) + 1, correction: value.text, writtenByUserId: subject.userId, writtenAt: now };
  if (again) await tx.hearingMinutes.update({ where: { id: annex.id }, data: draft });
  else await tx.hearingMinutes.create({ data: { id: annex.id, caseFileId, listingId: listing.id, position: annex.position, ...draft } });
  return submit(tx, input, annex, {
    act: 'HEARING_MINUTES_ANNEX',
    number: annex.position,
    text: value.text,
    minutesDocumentId: minutes.documentId,
    minutesSha256: minutes.document?.sha256 ?? null,
    hearingStartsAt: listing.hearing.startsAt.toISOString(),
    room: listing.hearing.room,
  });
}

/** The president of the bench, in the role he decided in while it stands; else in the one he presides the panel by now (س143). */
async function presidentSigner(tx: Tx, listing: Listing): Promise<CircleSignerRef | null> {
  const { hearing, decision } = listing;
  const userId = hearing.benchPresidentUserId;
  if (userId === null) return null;
  const roles = await tx.roleAssignment.findMany({
    where: { userId, OR: [...(decision ? [{ id: decision.decidedByRoleAssignmentId }] : []), { courtId: hearing.courtId, panelId: hearing.panelId, role: { in: [...HEARING_PRESIDENTS] }, revokedAt: null }] },
    orderBy: { createdAt: 'desc' },
    select: { id: true, role: true, revokedAt: true },
  });
  const held = roles.find((r) => r.id === decision?.decidedByRoleAssignmentId && r.revokedAt === null) ?? roles.find((r) => r.revokedAt === null) ?? roles[0];
  return held ? { userId, roleAssignmentId: held.id, role: held.role } : null;
}

async function tell(tx: Tx, caseFileId: string, userId: string, templateKey: string): Promise<void> {
  const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { number: true, code: true, year: true } });
  await createNotification(tx, { userId, kind: 'INFORMATION', templateKey, params: { number: `${String(file.number)}/${String(file.code)}/${String(file.year)}` }, targetPath: `/cases/${caseFileId}`, caseFileId });
}

// ---------------------------------------------------------------------------
// The text of the minutes, as the two sign it: names and codes, printed in words by the worker and by the page.

export interface MinutesPresence {
  readonly name: string;
  readonly side: PartySide;
  readonly state: AttendanceEntry['state'];
  readonly counsel: string | null;
  readonly shortNotice: boolean;
}
export interface MinutesClaim {
  readonly category: string;
  readonly nature: string;
  /** centimes, in digits; null without a fixed amount */
  readonly amountCents: string | null;
}
export interface MinutesRecord {
  readonly act: 'HEARING_MINUTES';
  readonly hearingStartsAt: string;
  readonly room: string;
  readonly mode: HearingMode;
  readonly panel: string;
  readonly composition: { readonly president: string; readonly members: readonly string[]; readonly clerk: string };
  readonly attendance: readonly MinutesPresence[];
  /** of a file referred to the prosecution */
  readonly prosecution: string | null;
  readonly proceedings: string;
  /** the briefs served since the hearing before, which every party knows of */
  readonly briefs: readonly { readonly kind: string; readonly party: string; readonly filedAt: string }[];
  readonly submissions: string;
  readonly declarations: readonly {
    readonly kind: MinutesDeclaration['kind'];
    readonly parties: readonly string[];
    readonly origin: MinutesDeclaration['origin'];
    readonly claim: MinutesClaim | null;
    /** whose counsel or agent stated it, and whether he showed a special power */
    readonly represented: readonly { readonly party: string; readonly specialPower: boolean }[];
    readonly text: string | null;
  }[];
  readonly decision: { readonly kind: string; readonly reasonCode: string | null; readonly reason: string | null; readonly decidedAt: string; readonly nextAt: string | null; readonly nextRoom: string | null };
}

async function minutesContent(tx: Tx, caseFileId: string, minutes: Minutes, decision: NonNullable<Listing['decision']>, parties: readonly Party[], declarations: readonly MinutesDeclaration[]): Promise<MinutesRecord> {
  const { hearing, attendances } = minutes.listing;
  const entries = entriesOf(attendances[0]?.parties);
  const sat = hearing.compositions[0];
  const people = [...(sat ? [sat.presidentUserId, ...sat.memberUserIds, sat.clerkUserId] : []), ...entries.flatMap((e) => (e.counselUserId ? [e.counselUserId] : []))];
  const users = new Map((await tx.user.findMany({ where: { id: { in: people } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  const name = (userId: string | null | undefined) => (userId ? (users.get(userId) ?? '') : '');
  const party = (partyId: string) => parties.find((p) => p.partyId === partyId);
  const before = await previousHearingOf(caseFileId, { hearingId: hearing.id, startsAt: hearing.startsAt }, tx);
  // Served, and never what an opponent does not know of yet (س74); what came after the decision belongs to the next hearing.
  const briefs = await tx.brief.findMany({
    where: { caseFileId, servedAt: { not: null, lte: decision.decidedAt }, filedAt: { lte: decision.decidedAt, ...(before ? { gt: before } : {}) } },
    orderBy: [{ filedAt: 'asc' }, { id: 'asc' }],
    select: { kind: true, partyId: true, filedAt: true },
  });
  return {
    act: 'HEARING_MINUTES',
    hearingStartsAt: hearing.startsAt.toISOString(),
    room: hearing.room,
    mode: modeOf(hearing.modeDecisions),
    panel: hearing.panel.name,
    composition: { president: name(sat?.presidentUserId), members: (sat?.memberUserIds ?? []).map(name), clerk: name(sat?.clerkUserId) },
    attendance: entries.map((e) => ({ name: party(e.partyId)?.name ?? '', side: party(e.partyId)?.side ?? 'PLAINTIFF', state: e.state, counsel: e.counselUserId ? name(e.counselUserId) : null, shortNotice: e.shortNotice })),
    prosecution: attendances[0]?.prosecution ?? null,
    proceedings: minutes.proceedings.trim(),
    briefs: briefs.map((b) => ({ kind: b.kind, party: party(b.partyId)?.name ?? '', filedAt: b.filedAt.toISOString() })),
    submissions: minutes.submissions.trim(),
    declarations: declarations.map((d) => {
      const claim = d.claimId === null ? undefined : parties.flatMap((p) => p.claims).find((c) => c.claimId === d.claimId);
      return {
        kind: d.kind,
        parties: d.partyIds.map((id) => party(id)?.name ?? ''),
        origin: d.origin,
        claim: claim ? { category: claim.category, nature: claim.nature, amountCents: claim.amountCents === null ? null : String(claim.amountCents) } : null,
        represented: d.partyIds.filter((id) => entries.some((e) => e.partyId === id && e.state !== 'IN_PERSON')).map((id) => ({ party: party(id)?.name ?? '', specialPower: d.specialPowerPartyIds.includes(id) })),
        text: d.text,
      };
    }),
    decision: { kind: decision.kind, reasonCode: decision.reasonCode, reason: decision.reason, decidedAt: decision.decidedAt.toISOString(), nextAt: decision.toHearing?.startsAt.toISOString() ?? null, nextRoom: decision.toHearing?.room ?? null },
  };
}

// ---------------------------------------------------------------------------
// What the page of the file shows of its minutes, to whoever may know of them.

export interface MinutesSignature {
  readonly name: string;
  readonly role: RoleCode;
  readonly at: Date;
}
export interface AnnexView {
  readonly minutesId: string;
  readonly number: number;
  readonly stage: Exclude<MinutesStage, 'NONE'>;
  readonly text: string;
  readonly sha256: string | null;
  readonly signatures: readonly MinutesSignature[];
  readonly copyDocumentId: string | null;
  readonly returned: MinutesReturned | null;
}
export interface MinutesReturned {
  readonly reason: string;
  readonly at: Date;
}
/** What the clerk writes from: the parties as he marked them, with the claims each may withdraw. */
export interface MinutesForm {
  readonly version: number;
  readonly proceedings: string;
  readonly submissions: string;
  readonly declarations: readonly MinutesDeclaration[];
  readonly parties: readonly { readonly partyId: string; readonly name: string; readonly side: PartySide; readonly state: AttendanceEntry['state']; readonly claims: readonly (MinutesClaim & { readonly claimId: string; readonly incidental: boolean })[] }[];
}
export interface MinutesView {
  readonly listingId: string;
  readonly minutesId: string | null;
  readonly hearingId: string;
  readonly hearingAt: Date;
  readonly room: string;
  readonly stage: MinutesStage;
  readonly decided: boolean;
  /** its clerk's, until he signs */
  readonly form: MinutesForm | null;
  /** the last remark of the president, while the clerk writes again */
  readonly returned: MinutesReturned | null;
  /** the text as signed; null while it is written, or when what is stored is not what was signed */
  readonly record: MinutesRecord | null;
  readonly sha256: string | null;
  readonly signatures: readonly MinutesSignature[];
  readonly copyDocumentId: string | null;
  readonly corrections: readonly AnnexView[];
  /** what the reader may do of them now */
  readonly may: { readonly record: boolean; readonly sign: boolean; readonly giveBack: boolean; readonly correct: boolean };
}

async function recordOf(document: { readonly storageKey: string; readonly sha256: string }): Promise<MinutesRecord | null> {
  const bytes = await documentStore().get(document.storageKey);
  return bytes && sha256Hex(bytes) === document.sha256 ? (JSON.parse(new TextDecoder().decode(bytes)) as MinutesRecord) : null;
}

/** The minutes of the file, hearing after hearing, each to whoever may know of it (core, minutesKnown); a hearing whose minutes nobody began, to its clerk. */
export async function minutesOf(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<MinutesView[]> {
  const db = getDb();
  const env = getEnv();
  const { caseFileId } = snapshot;
  const allowed = (code: string) => authorize(subject, code, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed;
  const signedBy = { select: { signerRole: true, signedAt: true, signer: { select: { fullName: true } } }, orderBy: { position: 'asc' } } as const;
  const listings = await db.hearingListing.findMany({
    where: { caseFileId, ...MINUTED_LISTING },
    orderBy: { hearing: { startsAt: 'asc' } },
    select: {
      ...LISTING,
      minutes: {
        orderBy: { position: 'asc' },
        select: { id: true, position: true, version: true, proceedings: true, submissions: true, declarations: true, correction: true, documentId: true, signedAt: true, document: { select: { id: true, storageKey: true, sha256: true } }, circle: { select: { signatures: signedBy } }, returns: { orderBy: { returnedAt: 'desc' }, take: 1, select: { reason: true, returnedAt: true } } },
      },
    },
  });
  const documentIds = listings.flatMap((l) => l.minutes.flatMap((m) => (m.signedAt !== null && m.documentId !== null ? [m.documentId] : [])));
  const copies = new Map((await db.document.findMany({ where: { caseFileId, attestsDocumentId: { in: documentIds }, docType: `${MINUTES_DOCUMENT}_COPY`, withdrawnAt: null }, select: { id: true, attestsDocumentId: true } })).map((d) => [d.attestsDocumentId, d.id]));
  type Row = (typeof listings)[number]['minutes'][number];
  const stageOf = (m: Row): Exclude<MinutesStage, 'NONE'> => (m.signedAt !== null ? 'SIGNED' : m.documentId !== null ? 'SUBMITTED' : 'DRAFT');
  const signatures = (m: Row): MinutesSignature[] => (m.circle?.signatures ?? []).map((s) => ({ name: s.signer.fullName, role: s.signerRole as RoleCode, at: s.signedAt }));
  const returnedOf = (m: Row): MinutesReturned | null => (m.documentId === null && m.returns[0] ? { reason: m.returns[0].reason, at: m.returns[0].returnedAt } : null);
  let parties: Party[] | null = null;
  const views: MinutesView[] = [];
  for (const l of listings) {
    const { benchClerkUserId: clerkUserId, benchPresidentUserId: presidentUserId } = l.hearing;
    if (clerkUserId === null || presidentUserId === null) continue;
    const known = (signed: boolean) => minutesKnown(subject, snapshot, { clerkUserId, presidentUserId, signed });
    const clerk = isClerkOf(subject, l) && known(false);
    const president = isPresidentOf(subject, l) && known(false);
    const main = l.minutes.find((m) => m.position === 0);
    const stage = main ? stageOf(main) : 'NONE';
    // A text the clerk still writes is his alone; the president reads it once it is signed.
    if (!(stage === 'SIGNED' ? known(true) : clerk || (president && stage === 'SUBMITTED'))) continue;
    const entries = entriesOf(l.attendances[0]?.parties);
    let form: MinutesForm | null = null;
    if (clerk && (stage === 'NONE' || stage === 'DRAFT')) {
      parties ??= await declaringParties(db, caseFileId);
      form = {
        version: main?.version ?? 0,
        proceedings: main?.proceedings ?? '',
        submissions: main?.submissions ?? '',
        declarations: main ? declarationsOf(main.declarations) : [],
        parties: parties.map((p) => ({ partyId: p.partyId, name: p.name, side: p.side, state: entries.find((e) => e.partyId === p.partyId)?.state ?? 'ABSENT', claims: p.claims.map((c) => ({ ...c, amountCents: c.amountCents === null ? null : String(c.amountCents) })) })),
      };
    }
    const annexes = l.minutes.filter((m) => m.position > 0 && (m.signedAt !== null || clerk || (president && m.documentId !== null)));
    const waits = l.minutes.some((m) => m.position > 0 && stageOf(m) === 'SUBMITTED');
    const presidentTurn = president && (stage === 'SUBMITTED' || waits);
    views.push({
      listingId: l.id,
      minutesId: main?.id ?? null,
      hearingId: l.hearing.id,
      hearingAt: l.hearing.startsAt,
      room: l.hearing.room,
      stage,
      decided: l.decision !== null,
      form,
      returned: main && clerk ? returnedOf(main) : null,
      record: main?.document ? await recordOf(main.document) : null,
      sha256: main?.document?.sha256 ?? null,
      signatures: main ? signatures(main) : [],
      copyDocumentId: main?.documentId ? (copies.get(main.documentId) ?? null) : null,
      corrections: annexes.map((m) => ({ minutesId: m.id, number: m.position, stage: stageOf(m), text: m.correction ?? '', sha256: m.document?.sha256 ?? null, signatures: signatures(m), copyDocumentId: m.documentId ? (copies.get(m.documentId) ?? null) : null, returned: clerk ? returnedOf(m) : null })),
      may: {
        record: form !== null && allowed(RECORD_ACT),
        sign: (clerk && stage === 'DRAFT' && l.decision !== null && allowed(SIGN_ACT)) || (presidentTurn && allowed(SIGN_ACT)),
        giveBack: presidentTurn && allowed(RETURN_ACT),
        correct: clerk && stage === 'SIGNED' && !waits && allowed(CORRECT_ACT),
      },
    });
  }
  return views;
}
