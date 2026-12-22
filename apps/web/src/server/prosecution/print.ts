import 'server-only';
import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { translator } from '@/i18n/translate';

// The printed text of the orders of lot 4ز (arts. 20 and 27), from their fixed records: cases/order-print.ts prints them as it
// prints every order.

const t = translator('ar');

/** The acts whose text is here, each with the articles its basis falls back on. */
const ARTICLES = {
  FILE_PRESENTATION: [20],
  PROSECUTION_TIME: [20],
  INCOMPETENCE_CONFIRMED: [20, 27],
  INCOMPETENCE_RAISED: [20, 27],
  INCOMPETENCE_JUDGMENT: [27],
} as const satisfies Record<string, readonly number[]>;
export type ProsecutionAct = keyof typeof ARTICLES;
export const PROSECUTION_ACTS = Object.keys(ARTICLES) as readonly ProsecutionAct[];
export const isProsecutionAct = (act: string): act is ProsecutionAct => Object.hasOwn(ARTICLES, act);

interface Writing {
  readonly signer: string;
  readonly role: string;
  readonly basis: (articles: readonly number[]) => string;
  readonly days: (days: number) => string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const rows = (value: unknown) => (Array.isArray(value) ? value : []) as { title?: unknown; docType?: unknown; sha256?: unknown; kind?: unknown; textSha256?: unknown; filedAt?: unknown }[];
const day = (value: unknown) => (text(value) === '' ? '' : formatMoroccoDate(new Date(`${text(value)}T12:00:00Z`)));
const kindOf = (value: unknown) => t(`briefs.kind.${['REPLY', 'REJOINDER', 'POST_EXPERTISE'].includes(text(value)) ? text(value) : 'REPLY'}`);

export function prosecutionBody(record: Readonly<Record<string, unknown>> & { readonly act: string }, w: Writing): { title: string; intro: string; paragraphs: readonly string[]; closing: string } {
  const act = record.act as ProsecutionAct;
  const T = `documents.orderCopy.prosecution.${act}`;
  const received = new Date(text(record.receivedAt));
  const valid = !Number.isNaN(received.getTime());
  const common = {
    signer: w.signer,
    role: w.role,
    basis: w.basis(ARTICLES[act]),
    party: text(record.partyName),
    kind: kindOf(record.kind),
    raisedOn: day(record.raisedOn),
    day: day(record.judgmentDate),
    days: w.days(typeof record.days === 'number' ? record.days : 0),
    date: valid ? formatMoroccoDate(received) : '',
    time: valid ? formatMoroccoTime(received) : '',
  };
  const paragraphs: string[] = [];
  if (act === 'INCOMPETENCE_JUDGMENT') {
    paragraphs.push(t(`${T}.${record.competent === true ? 'competent' : 'incompetent'}`));
    paragraphs.push(t(`${T}.operative`, { text: text(record.operative) }));
  }
  if (text(record.unservedReason) !== '') paragraphs.push(t(`${T}.unserved`, { reason: text(record.unservedReason) }));
  if (text(record.reason) !== '') paragraphs.push(t('documents.orderCopy.expert.reason', { reason: text(record.reason) }));
  // What was presented, each document and each brief with its hash (art. 20: «مشتملا على مستندات الخصوم ومذكراتهم»).
  const documents = rows(record.documents).map((d, i) =>
    t('documents.orderCopy.expert.missionDocument', { number: i + 1, title: text(d.title) !== '' ? text(d.title) : t(`case.docType.${text(d.docType)}`), hash: text(d.sha256) }),
  );
  const briefs = rows(record.briefs).filter((b) => text(b.textSha256) !== '').map((b, i) => t('documents.orderCopy.expert.missionBrief', { number: documents.length + i + 1, kind: kindOf(b.kind), hash: text(b.textSha256) }));
  if (documents.length + briefs.length > 0) paragraphs.push(t('documents.orderCopy.prosecution.listed'), ...documents, ...briefs);
  return { title: t(`documents.title.order-copy.${act}`), intro: t(`${T}.intro`, common), paragraphs, closing: t(`${T}.closing`, common) };
}
