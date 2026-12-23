import 'server-only';
import { translator } from '@/i18n/translate';

// The printed text of the orders of the preparation (lot 4ح; arts. 105, 122, 619 and 631), from their fixed records:
// cases/order-print.ts prints them as it prints every order.

const t = translator('ar');

/** The acts whose text is here, each with the articles its basis falls back on. */
const ARTICLES = {
  PRODUCTION_ORDER: [105, 122],
  PRODUCTION_REFUSAL: [122],
  ORIGINAL_ORDER: [105, 631],
  FEE_WARNING: [619],
} as const satisfies Record<string, readonly number[]>;
export type PreparationAct = keyof typeof ARTICLES;
export const isPreparationAct = (act: string): act is PreparationAct => Object.hasOwn(ARTICLES, act);

interface Writing {
  readonly signer: string;
  readonly role: string;
  readonly basis: (articles: readonly number[]) => string;
  readonly days: (days: number) => string;
  readonly sum: (cents: bigint) => string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const rows = (value: unknown) => (Array.isArray(value) ? value : []) as { title?: unknown; docType?: unknown; sha256?: unknown }[];

export function preparationBody(record: Readonly<Record<string, unknown>> & { readonly act: string }, w: Writing): { title: string; intro: string; paragraphs: readonly string[]; closing: string } {
  const act = record.act as PreparationAct;
  const T = `documents.orderCopy.preparation.${act}`;
  const common = {
    signer: w.signer,
    role: w.role,
    basis: w.basis(ARTICLES[act]),
    addressee: text(record.addresseeName),
    requester: text(record.requesterName),
    kind: text(record.documentKind),
    days: w.days(typeof record.days === 'number' ? record.days : 0),
    amount: typeof record.amountCents === 'number' ? w.sum(BigInt(record.amountCents)) : '',
  };
  const paragraphs: string[] = [];
  if (text(record.thirdPartyAddress) !== '') paragraphs.push(t(`${T}.address`, { address: text(record.thirdPartyAddress) }));
  for (const [i, d] of rows(record.documents).entries()) {
    paragraphs.push(t('documents.orderCopy.expert.missionDocument', { number: i + 1, title: text(d.title) !== '' ? text(d.title) : t(`case.docType.${text(d.docType)}`), hash: text(d.sha256) }));
  }
  if (text(record.reason) !== '') paragraphs.push(t('documents.orderCopy.expert.reason', { reason: text(record.reason) }));
  // Of the judge's own motion (art. 105): nobody asked, and the periodic fine of art. 122, which rests on a request, is not named.
  const own = act === 'PRODUCTION_ORDER' && text(record.requesterName) === '' ? 'own.' : '';
  return { title: t(`documents.title.order-copy.${act}`), intro: t(`${T}.${own}intro`, common), paragraphs, closing: t(`${T}.${own}closing`, common) };
}

/**
 * «أمر بصيغة القاضي» (lot 4ك; art. 105): the judge's words as he wrote them, a line a paragraph, then the office that carries it out.
 * The template escapes every value: what he writes is read, never interpreted.
 */
export function writtenOrderBody(record: Readonly<Record<string, unknown>>, w: { readonly signer: string; readonly role: string; readonly basis: string }): { title: string; intro: string; paragraphs: readonly string[]; closing: string } {
  const T = 'documents.orderCopy.written';
  const lines = text(record.text).split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  const party = text(record.partyName);
  return {
    title: t('documents.title.order-copy.WRITTEN_ORDER'),
    intro: t(`${T}.intro`, { signer: w.signer, role: w.role, basis: w.basis }),
    paragraphs: party === '' ? lines : [...lines, t(`${T}.party`, { party })],
    closing: t(`${T}.closing`, { office: t(`roles.${text(record.office)}`) }),
  };
}
