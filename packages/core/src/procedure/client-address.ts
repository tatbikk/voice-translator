// «إشعار بتغيير العنوان» and «تعيين محل المخابرة» (arts. 77, 78, 353 and 627; conception, line 195; Phase 4, lot 4ي). What the
// core decides of them, as pure rules: when a party of two files is one client (س121), and which kinds of place are a
// person's. Which files counsel reaches is the action table's (case.address.change-notice), asked for each of them.
import { stripInvisible } from '../filing/card';

/** An identity or register number as a case card states it, compared without case, spaces or separators. */
export function normalizeIdNumber(value: string): string {
  return stripInvisible(value).toUpperCase().replace(/[\s\-./]/g, '');
}

const normalizeName = (value: string): string => stripInvisible(value).replace(/\s+/g, ' ').trim();

export interface ClientIdentity {
  readonly personKind: 'NATURAL' | 'LEGAL' | 'PUBLIC';
  readonly displayName: string;
  readonly idNumber: string | null;
  readonly litigantUserId: string | null;
  readonly organizationId: string | null;
}

/** Whether two parties bear the same name, whatever else is known of them: told to the lawyer, never enough to write (س121). */
export function sameClientName(a: ClientIdentity, b: ClientIdentity): boolean {
  return a.personKind === b.personKind && normalizeName(a.displayName) !== '' && normalizeName(a.displayName) === normalizeName(b.displayName);
}

/**
 * Whether two parties are one client (س121): the same account; or the same number, a natural person's by itself, a
 * company's with its name, since a trade register is a court's own and its numbers repeat from one to another.
 */
export function sameClient(a: ClientIdentity, b: ClientIdentity): boolean {
  if (a.personKind !== b.personKind) return false;
  if (a.litigantUserId !== null && a.litigantUserId === b.litigantUserId) return true;
  if (a.organizationId !== null && a.organizationId === b.organizationId) return true;
  if (a.personKind === 'PUBLIC') return false;
  const number = normalizeIdNumber(a.idNumber ?? '');
  if (number === '' || number !== normalizeIdNumber(b.idNumber ?? '')) return false;
  return a.personKind === 'NATURAL' || sameClientName(a, b);
}

/** The kinds of place of a person (art. 77): a natural person's domicile or residence, any other's seat or branch. */
export const NATURAL_PLACES = ['DOMICILE', 'RESIDENCE'] as const;
export const SEAT_PLACES = ['REGISTERED_OFFICE', 'BRANCH'] as const;
export type ClientPlace = (typeof NATURAL_PLACES)[number] | (typeof SEAT_PLACES)[number];

export function placesOf(personKind: ClientIdentity['personKind']): readonly ClientPlace[] {
  return personKind === 'NATURAL' ? NATURAL_PLACES : SEAT_PLACES;
}

/** The kinds a new place replaces: a natural person has one place, his domicile or else his residence (as the case card shows one). */
export function placesReplacedBy(place: ClientPlace): readonly ClientPlace[] {
  return (NATURAL_PLACES as readonly string[]).includes(place) ? NATURAL_PLACES : [place];
}
