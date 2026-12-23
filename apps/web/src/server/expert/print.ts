import 'server-only';
import { formatMoroccoDate } from '@mahkama/core';
import { translator } from '@/i18n/translate';

// The printed text of what is signed when an expertise meets an incident, and of the expert's fees (Phase 4, lot 4و; arts. 86,
// 119, 120, 123 to 128 and 195 to 197), from its fixed record: cases/order-print.ts prints it as it prints every order.

const t = translator('ar');

/** The acts whose text is here, each with the articles its basis falls back on. */
const ARTICLES = {
  EXPERT_CHALLENGE: [126],
  EXPERT_CHALLENGE_RULING: [126],
  EXPERT_RECUSAL: [125, 126],
  EXPERT_REPLACEMENT: [123, 125],
  EXPERT_EXTENSION_REQUEST: [124],
  EXPERT_DEADLINE_EXTENSION: [124],
  EXPERT_EXTENSION_REFUSED: [124],
  EXPERT_REPORT_RETURN: [128],
  EXPERT_SERVICE_EXHAUSTED: [86, 127],
  EXPERT_FEE_RAISE_DECISION: [119],
  EXPERT_FEE_STATEMENT: [119, 120],
  EXPERT_FEE_ORDER: [195, 196],
  EXPERT_FEE_OBJECTION: [197],
  EXPERT_OWN_FEE_OBJECTION: [197],
  EXPERT_FEE_RULING: [197],
  EXPERT_FEE_AUTHORIZATION: [120],
} as const satisfies Record<string, readonly number[]>;
type Incident = keyof typeof ARTICLES;

export const isExpertiseIncident = (act: string): act is Incident => Object.hasOwn(ARTICLES, act);

/** The deposit an order charges a party with: within the days the judge fixed (art. 119; IR-22), else within the ceiling of the article. */
export function depositText(sum: { readonly amount: string; readonly party: string }, fixed: unknown, days: (n: number) => string): string {
  return typeof fixed === 'number' ? t('documents.orderCopy.investigation.sumWithin', { ...sum, days: days(fixed) }) : t('documents.orderCopy.investigation.sum', sum);
}

interface Writing {
  readonly signer: string;
  readonly role: string;
  readonly basis: (articles: readonly number[]) => string;
  readonly days: (days: number) => string;
  readonly sum: (cents: number) => string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const amount = (value: unknown): number | null => (typeof value === 'number' ? value : null);

export function expertiseIncidentBody(record: Readonly<Record<string, unknown>> & { readonly act: string }, w: Writing): { title: string; intro: string; paragraphs: readonly string[]; closing: string } {
  const act = record.act as Incident;
  const T = `documents.orderCopy.incident.${act}`;
  const cents = (value: unknown) => w.sum(amount(value) ?? 0);
  const day = text(record.rulingDate);
  const expert = record.expert as { fullName?: unknown } | null | undefined;
  const common = {
    signer: w.signer,
    role: w.role,
    basis: w.basis(ARTICLES[act]),
    expert: text(record.expertName),
    party: text(record.partyName),
    days: w.days(amount(record.days) ?? 0),
    amount: cents(record.amountCents),
    previous: cents(record.previousCents),
    day: day === '' ? '' : formatMoroccoDate(new Date(`${day}T12:00:00Z`)),
    newExpert: text(expert?.fullName),
    previousExpert: text(record.previousExpertName),
  };
  const paragraphs: string[] = [];
  const said = (key: string, value: unknown) => {
    if (text(value) !== '') paragraphs.push(t(key, { text: text(value) }));
  };
  for (const ground of Array.isArray(record.grounds) ? record.grounds : []) paragraphs.push(t('documents.orderCopy.incident.ground', { ground: t(`expert.ground.${String(ground)}`) }));
  if (act === 'EXPERT_CHALLENGE_RULING') paragraphs.push(t(`${T}.${record.upheld === true ? 'upheld' : 'dismissed'}`, common));
  if (act === 'EXPERT_REPLACEMENT') {
    paragraphs.push(t('documents.orderCopy.incident.replacementGround', { ground: t(`expert.replacementGround.${text(record.ground)}`) }));
    for (const point of (Array.isArray(record.points) ? record.points : []) as { number?: unknown; text?: unknown }[]) {
      paragraphs.push(t('documents.orderCopy.investigation.point', { number: amount(point.number) ?? 0, text: text(point.text) }));
    }
    const sum = amount(record.amountCents);
    const party = text(record.depositPartyName);
    if (sum === null) paragraphs.push(t('documents.orderCopy.investigation.legalAid', { party }));
    else if (record.deposited === true) paragraphs.push(t(`${T}.deposited`, { amount: w.sum(sum) }));
    else paragraphs.push(depositText({ amount: w.sum(sum), party }, record.depositDays, w.days));
  }
  if (act === 'EXPERT_FEE_RAISE_DECISION') {
    const granted = amount(record.grantedCents);
    paragraphs.push(granted === null ? t(`${T}.refused`) : t(`${T}.granted`, { amount: w.sum(granted) }));
  }
  said('documents.orderCopy.incident.statement', record.statement);
  said('documents.orderCopy.incident.operative', record.operative);
  said('documents.orderCopy.incident.detail', record.detail);
  if (text(record.reason) !== '') paragraphs.push(t('documents.orderCopy.expert.reason', { reason: text(record.reason) }));
  // What the sum held does not cover is stated in the order itself (art. 196, para. 2).
  if ((amount(record.outstandingCents) ?? 0) > 0) paragraphs.push(t('documents.orderCopy.incident.outstanding', { amount: cents(record.outstandingCents) }));
  return { title: t(`documents.title.order-copy.${act}`), intro: t(`${T}.intro`, common), paragraphs, closing: t(`${T}.closing`, common) };
}
