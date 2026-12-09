// «استدعاء الأطراف وتبليغ المقال الافتتاحي», «إعادة الاستدعاء» and «الأمر بالتبليغ بطريقة أخرى» (arts. 81, 83
// and 101; Phase 3, lot 4و; plan of lot 4, decisions 5, 6 and 7). What the core decides of them, as pure
// rules: who is summoned and who is «الطرف الآخر» of art. 101; the channel of each summons; and the
// form of the summons code, whose value and format are a presumption until the regulation fixes them
// (decision 100). Generating the code's random bytes and keeping its keyed hash are the server's.
import { originalServiceChannel, type ServiceChannelParty } from './cure-defects';
import type { PartySide } from './snapshot';
import type { CaseKind } from './states';

/** The sides one summons order summons, by kind of file: every party of the suit (decision 85). */
const SUMMONED_BY_KIND: Readonly<Record<CaseKind, readonly PartySide[]>> = {
  FIRST_INSTANCE: ['PLAINTIFF', 'DEFENDANT', 'GUARANTOR'],
  APPEAL: ['APPELLANT', 'RESPONDENT', 'GUARANTOR'],
  ENFORCEMENT: [],
};

/** Whether a party of this side is summoned to the hearing of a file of this kind. */
export function summonedSide(kind: CaseKind, side: PartySide): boolean {
  return SUMMONED_BY_KIND[kind].includes(side);
}

/**
 * «الطرف الآخر» of art. 101: it receives, with its summons, a copy of the application and the notice
 * to file its briefs and exhibits before the hearing. The claimant receives his summons alone.
 */
export function answeringSide(side: PartySide): boolean {
  return side === 'DEFENDANT' || side === 'GUARANTOR' || side === 'RESPONDENT';
}

/** The heading a party is listed under in a summons (art. 81): the claimants, the defendants, the guarantors. */
export type SummonsGroup = 'CLAIMANTS' | 'DEFENDANTS' | 'GUARANTORS';

/**
 * The heading of a party in a summons: the guarantor sued with the debtor under a heading of his own,
 * never among the defendants (review of lot 4و, finding 2).
 */
export function summonsGroup(side: PartySide): SummonsGroup {
  if (side === 'GUARANTOR') return 'GUARANTORS';
  return answeringSide(side) ? 'DEFENDANTS' : 'CLAIMANTS';
}

/** The channels of an envelope (the database's EnvelopeChannel). */
export type EnvelopeChannel = 'ELECTRONIC' | 'BAILIFF' | 'CLERK' | 'ADMINISTRATIVE' | 'REGISTERED_MAIL';

/**
 * What «الأمر بالتبليغ بطريقة أخرى» may order (art. 83, para. 2; decision 86): a clerk of the registry,
 * the administrative way, registered mail; and the electronic account, for a party who has one only.
 * Never the bailiff, which is the law's rule and needs no order.
 */
export const ORDERED_CHANNELS = ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL', 'ELECTRONIC'] as const;
export type OrderedChannel = (typeof ORDERED_CHANNELS)[number];

/** Whether the law gives the party an electronic account to be served in (arts. 626 to 629; decision 106). */
export function hasServiceAccount(party: ServiceChannelParty): boolean {
  return originalServiceChannel(party) !== 'BAILIFF';
}

/** Whether the rapporteur may order this channel for this party: the account only to whom has one (plan decision 5). */
export function channelOrderAllowed(channel: OrderedChannel, party: ServiceChannelParty): boolean {
  return channel !== 'ELECTRONIC' || hasServiceAccount(party);
}

/**
 * The channels the rapporteur may order for the parties ticked, given whether each has an account: the
 * electronic account only when every one has one, and to nobody while none is ticked (plan decision 5;
 * review of lot 4و, finding 3).
 */
export function orderableChannels(accounts: readonly boolean[]): OrderedChannel[] {
  const account = accounts.length > 0 && accounts.every((a) => a);
  return ORDERED_CHANNELS.filter((c) => c !== 'ELECTRONIC' || account);
}

/**
 * The channel of a summons: the one the rapporteur ordered for the party, if the party may still be
 * served by it; otherwise the law's (the party's account, else the bailiff of art. 83).
 */
export function summonsChannel(party: ServiceChannelParty, ordered: OrderedChannel | null): EnvelopeChannel {
  if (ordered !== null && channelOrderAllowed(ordered, party)) return ordered;
  return hasServiceAccount(party) ? 'ELECTRONIC' : 'BAILIFF';
}

/** The symbols of a summons code: digits and capitals, without I, L, O and U, which are misread. */
export const SUMMONS_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Its length in symbols: one hundred bits (memo row 18: long, random). */
export const SUMMONS_CODE_LENGTH = 20;
/** The random bytes it is made of. */
export const SUMMONS_CODE_BYTES = 13;

/** The summons code of random bytes, in groups of four symbols: «ABCD-EFGH-JKMN-PQRS-TVWX». */
export function formatSummonsCode(bytes: Uint8Array): string {
  if (bytes.byteLength < SUMMONS_CODE_BYTES) throw new Error('formatSummonsCode: too few random bytes');
  let symbols = '';
  for (let i = 0; i < SUMMONS_CODE_LENGTH; i++) {
    let value = 0;
    for (let bit = i * 5; bit < i * 5 + 5; bit++) value = (value << 1) | (((bytes[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1);
    symbols += SUMMONS_CODE_ALPHABET.charAt(value);
  }
  return groups(symbols);
}

/** Groups of four symbols, joined by dashes. */
const groups = (symbols: string) => (symbols.match(/.{1,4}/g) ?? []).join('-');

/** The letters a holder may type for a digit. */
const READ_AS: Readonly<Record<string, string>> = { O: '0', I: '1', L: '1' };

/**
 * A code as its holder typed it, read back to its printed form: any case, spaces and dashes, O for zero
 * and I or L for one; null when it is not a code.
 */
export function normalizeSummonsCode(input: string): string | null {
  const symbols = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[OIL]/g, (c) => READ_AS[c] ?? c);
  if (symbols.length !== SUMMONS_CODE_LENGTH) return null;
  for (const c of symbols) if (!SUMMONS_CODE_ALPHABET.includes(c)) return null;
  return groups(symbols);
}
