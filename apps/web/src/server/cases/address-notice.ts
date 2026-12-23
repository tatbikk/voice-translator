import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  actionScope,
  addressWithinDistrict,
  lawArticles,
  namesKingdom,
  OTHER_IN_KINGDOM,
  placesOf,
  placesReplacedBy,
  sameClient,
  sameClientName,
  SECURITY_POLICY,
  stripInvisible,
  NATURAL_PLACES,
  SEAT_PLACES,
  type CaseSnapshot,
  type DistrictRuleSet,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { getDb } from '../db';
import { informBailiff } from '../envelopes/designation';
import { appendEvent, type EventActor } from '../events/append';
import type { ErrorCode } from '../http/responses';
import { emailSchema } from '../http/schemas';
import { enqueue } from '../jobs/queue';
import { createNotification } from '../notifications/service';
import { districtRules } from '../rules/store';
import { institutionStaff } from './deposit';
import { scopesWhere } from './scope';

// «إشعار بتغيير العنوان» (arts. 77 and 627; conception, line 195; ت-128) and «تعيين محل المخابرة» (arts. 78 and 353; ت-113),
// by counsel for his client (Phase 4, lot 4ي). The first reaches, in one act, every running file where he represents that
// client: the files are selected by the act's own scope (core, actionScope), the client told by the core (sameClient; س121).
// The second is of one file, in the district of its court. The address before is superseded, never erased; what the court
// found in the national database, and the address of the client's own account, where he is served, are not counsel's to
// change. In each file: a notice (AddressNotice), its event, its receipt printed by the worker, and whoever serves the
// party told: the rapporteur, the notification office, the bailiff who holds an envelope of it; and the client himself.

type Tx = Prisma.TransactionClient;

export const CHANGE_ACT = 'case.address.change-notice';
export const ELECT_ACT = 'case.address.elect';
/**
 * The most files one act reaches: the log is locked meanwhile (a hundred took 1.7 s beside the database, R4J-12). What remains
 * is told, and reached by the same act again.
 */
export const MAX_FILES = 50;

const text = (max: number) => z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(max));
const locality = z.string().regex(/^[a-z][a-z0-9-]{1,40}$/);
const PlaceChange = z
  .strictObject({ kind: z.literal('PLACE'), place: z.enum([...NATURAL_PLACES, ...SEAT_PLACES]), value: text(300), locality: locality.optional(), country: text(100).optional() })
  // A place left unknown, or the Kingdom named as abroad, would open the longest time to appear (art. 89; R4J-4).
  .refine((v) => (v.locality === undefined) !== (v.country === undefined) && (v.country === undefined || !namesKingdom(v.country)));
export const ChangeBody = z.strictObject({
  partyId: z.uuid(),
  change: z.discriminatedUnion('kind', [PlaceChange, z.strictObject({ kind: z.literal('EMAIL'), value: emailSchema })]),
  /** the lawyer's signing secret, asked when the notice reaches more than one file (F4-28) */
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
});
export const ElectBody = z.strictObject({ partyId: z.uuid(), value: text(300), locality });
/** As the act runs: whether the secret given was checked, never the secret itself. */
export type ChangeValue = Omit<z.infer<typeof ChangeBody>, 'secret'> & { readonly secretChecked: boolean };
export type ElectValue = z.infer<typeof ElectBody>;

export type NoticeOutcome =
  | { readonly ok: true; readonly value: { readonly noticeId: string; readonly filedAt: string; readonly files: number; readonly remaining: number; readonly sameNameElsewhere: number } }
  | { readonly ok: false; readonly reason: string; readonly status: number; readonly code: ErrorCode };
const refuse = (reason: string, status: number, code: ErrorCode): NoticeOutcome => ({ ok: false, reason, status, code });

const partySelect = {
  id: true,
  caseFileId: true,
  personKind: true,
  displayName: true,
  idNumber: true,
  litigantUserId: true,
  organizationId: true,
  addresses: { where: { supersededAt: null }, select: { id: true, kind: true, value: true, source: true, locality: true, country: true } },
  representations: { where: { endedAt: null }, select: { lawyerUserId: true } },
  caseFile: { select: { number: true, code: true, year: true, courtId: true, rapporteurUserId: true, court: { select: { code: true } } } },
} as const satisfies Prisma.CasePartySelect;
type PartyRow = Prisma.CasePartyGetPayload<{ select: typeof partySelect }>;

/** The other parties the lawyer represents in the files he may file the notice in now, one party a file. */
async function representedElsewhere(db: Pick<Tx, 'caseParty'>, subject: UserSubject, anchor: PartyRow, now: Date): Promise<{ same: PartyRow[]; sameName: number }> {
  const rows = await db.caseParty.findMany({
    where: {
      personKind: anchor.personKind,
      caseFileId: { not: anchor.caseFileId },
      representations: { some: { lawyerUserId: subject.userId, endedAt: null } },
      caseFile: { is: scopesWhere(subject, now, actionScope(subject, CHANGE_ACT)) },
    },
    orderBy: [{ caseFileId: 'asc' }, { position: 'asc' }],
    select: partySelect,
  });
  const same = rows.filter((r) => sameClient(anchor, r));
  const files = new Set(same.map((r) => r.caseFileId));
  return {
    same: same.filter((r, i) => same.findIndex((other) => other.caseFileId === r.caseFileId) === i),
    sameName: new Set(rows.filter((r) => !files.has(r.caseFileId) && sameClientName(anchor, r)).map((r) => r.caseFileId)).size,
  };
}

interface NewAddress {
  readonly change: 'PLACE' | 'EMAIL' | 'ELECTED';
  readonly kind: 'DOMICILE' | 'RESIDENCE' | 'REGISTERED_OFFICE' | 'BRANCH' | 'ELECTED' | 'ELECTRONIC';
  readonly value: string;
  readonly locality: string | null;
  readonly country: string | null;
}

/** The addresses in force the new one replaces: never what the court found, nor the address of the client's own account. */
function replacedBy(next: NewAddress, party: PartyRow) {
  const kinds: readonly string[] = next.change === 'PLACE' ? placesReplacedBy(next.kind as (typeof NATURAL_PLACES)[number]) : [next.kind];
  return party.addresses.filter((a) => kinds.includes(a.kind) && a.source !== 'NATIONAL_ID_DATABASE' && a.source !== 'PLATFORM');
}

function standsAlready(next: NewAddress, party: PartyRow): boolean {
  const [only, ...more] = replacedBy(next, party);
  return only !== undefined && more.length === 0 && only.kind === next.kind && only.value === next.value && only.locality === next.locality && only.country === next.country;
}

/** Who serves the party or follows its service, and the party itself; never the lawyer who files the notice. */
async function tell(tx: Tx, input: { readonly party: PartyRow; readonly next: NewAddress; readonly subject: UserSubject }): Promise<void> {
  const { party, next, subject } = input;
  const file = party.caseFile;
  const clerks = await tx.roleAssignment.findMany({ where: { ...USABLE_ROLE, role: 'CLERK_NOTIFICATION', courtId: file.courtId }, select: { userId: true } });
  const named = [...(file.rapporteurUserId ? [file.rapporteurUserId] : []), ...(party.litigantUserId ? [party.litigantUserId] : []), ...party.representations.map((r) => r.lawyerUserId)];
  const standing = await tx.user.findMany({ where: { id: { in: named }, disabledAt: null }, select: { id: true } });
  const staff = party.organizationId ? await institutionStaff(tx, party.organizationId, party.caseFileId) : [];
  const users = new Set([...clerks.map((c) => c.userId), ...standing.map((u) => u.id), ...staff]);
  users.delete(subject.userId);
  const number = `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
  for (const userId of users) {
    await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.case.address-changed', params: { number }, targetPath: `/cases/${party.caseFileId}`, caseFileId: party.caseFileId });
  }
  if (next.change === 'EMAIL') return;
  const held = await tx.envelope.groupBy({
    by: ['agentUserId'],
    where: { caseFileId: party.caseFileId, partyId: party.id, status: { in: ['DISPATCHED', 'IN_PROGRESS'] }, supersededAt: null, agentUserId: { not: null } },
    _count: { _all: true },
  });
  for (const row of held) if (row.agentUserId) await informBailiff(tx, row.agentUserId, party.caseFileId, 'notifications.bailiff.address-changed', row._count._all);
}

async function write(
  tx: Tx,
  input: { readonly parties: readonly PartyRow[]; readonly next: NewAddress; readonly districts: DistrictRuleSet; readonly subject: UserSubject; readonly actor: EventActor; readonly now: Date; readonly legalBasis: LegalBasis },
): Promise<string> {
  const { parties, next, districts, subject, actor, now, legalBasis } = input;
  const noticeId = randomUUID();
  for (const party of parties) {
    await tx.partyAddress.updateMany({ where: { id: { in: replacedBy(next, party).map((a) => a.id) }, supersededAt: null }, data: { supersededAt: now } });
    const place = next.locality !== null || next.country !== null;
    const address = await tx.partyAddress.create({
      data: {
        partyId: party.id,
        kind: next.kind,
        value: next.value,
        source: 'DECLARED',
        locality: next.locality,
        country: next.country,
        // Of the district of each file's own court (arts. 88 and 89).
        withinCourtDistrict: place ? addressWithinDistrict({ districts, courtCode: party.caseFile.court.code, address: { ...(next.locality ? { locality: next.locality } : {}), ...(next.country ? { country: next.country } : {}) } }) : null,
        validFrom: now,
      },
      select: { id: true },
    });
    const id = randomUUID();
    await tx.addressNotice.create({
      data: { id, noticeId, caseFileId: party.caseFileId, partyId: party.id, lawyerUserId: subject.userId, change: next.change, addressId: address.id, files: parties.length, filedAt: now },
    });
    await appendEvent(tx, {
      action: 'case.address.changed',
      details: { caseFileId: party.caseFileId, partyId: party.id, noticeId, change: next.change, files: parties.length },
      caseFileId: party.caseFileId,
      actor,
      legalBasis,
    });
    await tell(tx, { party, next, subject });
    await enqueue(tx, 'case.address-notice.print', { addressNoticeId: id, legalBasis });
  }
  return noticeId;
}

interface ActInput<V> {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly value: V;
  readonly legalBasis: LegalBasis;
}

/** The party the lawyer names in the file he acts in: his client there, never another party of it. */
async function clientOf(tx: Tx, input: ActInput<{ readonly partyId: string }>): Promise<PartyRow | null> {
  const party = input.snapshot.parties.find((p) => p.partyId === input.value.partyId);
  if (!party?.counselUserIds.includes(input.subject.userId)) return null;
  return tx.caseParty.findFirst({ where: { id: party.partyId, caseFileId: input.caseFileId }, select: partySelect });
}

export async function changeAddress(tx: Tx, input: ActInput<ChangeValue>): Promise<NoticeOutcome> {
  const { subject, actor, now, value } = input;
  const anchor = await clientOf(tx, input);
  if (!anchor) return refuse('NOT_CLIENT', 403, 'FORBIDDEN');
  const { change } = value;
  // Art. 627 is of the electronic address alone.
  const legalBasis = change.kind === 'EMAIL' ? lawArticles(77, 627) : input.legalBasis;
  const districts = await districtRules(now);
  if (change.kind === 'PLACE') {
    if (!placesOf(anchor.personKind).includes(change.place)) return refuse('PLACE_KIND', 422, 'INVALID_INPUT');
    if (change.locality !== undefined && change.locality !== OTHER_IN_KINGDOM && !districts.localities.includes(change.locality)) return refuse('LOCALITY', 422, 'INVALID_INPUT');
  }
  const next: NewAddress =
    change.kind === 'PLACE'
      ? { change: 'PLACE', kind: change.place, value: change.value, locality: change.locality ?? null, country: change.country ?? null }
      : { change: 'EMAIL', kind: 'ELECTRONIC', value: change.value, locality: null, country: null };
  const elsewhere = await representedElsewhere(tx, subject, anchor, now);
  const waiting = [anchor, ...elsewhere.same].filter((p) => !standsAlready(next, p));
  if (waiting.length === 0) return refuse('NO_CHANGE', 409, 'NO_CHANGE');
  // A session left open is not enough to move a client in all his files (F4-28; R4J-9).
  if (waiting.length > 1 && !value.secretChecked) return refuse('SIGNING_SECRET_MISSING', 422, 'SIGNING_SECRET_INVALID');
  const parties = waiting.slice(0, MAX_FILES);
  const noticeId = await write(tx, { parties, next, districts, subject, actor, now, legalBasis });
  return { ok: true, value: { noticeId, filedAt: now.toISOString(), files: parties.length, remaining: waiting.length - parties.length, sameNameElsewhere: elsewhere.sameName } };
}

export async function electAddress(tx: Tx, input: ActInput<ElectValue>): Promise<NoticeOutcome> {
  const { subject, actor, now, value, legalBasis } = input;
  const anchor = await clientOf(tx, input);
  if (!anchor) return refuse('NOT_CLIENT', 403, 'FORBIDDEN');
  const districts = await districtRules(now);
  // «بدائرة نفوذ المحكمة» (art. 78): a locality the table does not place within it, or a court it does not know, is refused.
  if (addressWithinDistrict({ districts, courtCode: anchor.caseFile.court.code, address: { locality: value.locality } }) !== true) return refuse('OUTSIDE_DISTRICT', 422, 'ADDRESS_OUTSIDE_DISTRICT');
  const next: NewAddress = { change: 'ELECTED', kind: 'ELECTED', value: value.value, locality: value.locality, country: null };
  if (standsAlready(next, anchor)) return refuse('NO_CHANGE', 409, 'NO_CHANGE');
  const noticeId = await write(tx, { parties: [anchor], next, districts, subject, actor, now, legalBasis });
  return { ok: true, value: { noticeId, filedAt: now.toISOString(), files: 1, remaining: 0, sameNameElsewhere: 0 } };
}

export interface AddressChangeClient {
  readonly partyId: string;
  readonly name: string;
  readonly places: readonly string[];
  /** the files the notice would reach, this one first */
  readonly files: readonly string[];
  /** files where he represents a party of the same name that nothing else tells to be the same client (س121) */
  readonly sameNameElsewhere: number;
  /** the files among them where the client is named otherwise, for the lawyer to check before he confirms (R4J-14) */
  readonly otherNames: readonly { readonly number: string; readonly name: string }[];
}
export interface AddressChangeOptions {
  readonly clients: readonly AddressChangeClient[];
  readonly localities: readonly string[];
  /** what «مدينة أخرى بالمملكة» sends as its locality */
  readonly otherLocality: string;
  /** the localities of the district of the file's court: those of «محل المخابرة» */
  readonly districtLocalities: readonly string[];
}

/** What the lawyer is shown before the act: his clients in the file, and the files the notice would reach. */
export async function addressChangeOptions(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<AddressChangeOptions> {
  const db = getDb();
  const districts = await districtRules(now);
  const mine = snapshot.parties.filter((p) => p.counselUserIds.includes(subject.userId)).map((p) => p.partyId);
  const rows = await db.caseParty.findMany({ where: { id: { in: mine }, caseFileId: snapshot.caseFileId }, orderBy: { position: 'asc' }, select: partySelect });
  const clients: AddressChangeClient[] = [];
  const number = (p: PartyRow) => `${String(p.caseFile.number)}/${String(p.caseFile.code)}/${String(p.caseFile.year)}`;
  for (const row of rows) {
    const { same, sameName } = await representedElsewhere(db, subject, row, now);
    clients.push({ partyId: row.id, name: row.displayName, places: placesOf(row.personKind), files: [row, ...same].map(number), sameNameElsewhere: sameName, otherNames: same.filter((p) => !sameClientName(row, p)).map((p) => ({ number: number(p), name: p.displayName })) });
  }
  const courtCode = rows[0]?.caseFile.court.code ?? '';
  return {
    clients,
    localities: districts.localities,
    otherLocality: OTHER_IN_KINGDOM,
    districtLocalities: districts.localities.filter((l) => addressWithinDistrict({ districts, courtCode, address: { locality: l } }) === true),
  };
}
