import 'server-only';
import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import type { MinutesRecord } from './minutes';

// The printed text of the minutes of a file in a hearing and of an annex to them (lot 5ج; art. 91), from their fixed records:
// cases/order-print.ts prints them, with both signatures, as it prints every order. The four sections of the study (line 453), each value
// escaped by the template: what the clerk wrote is read, never interpreted.

const t = translator('ar');
const T = 'documents.minutes';

export const MINUTES_ACTS = ['HEARING_MINUTES', 'HEARING_MINUTES_ANNEX'] as const;
export const isMinutesAct = (act: string): act is (typeof MINUTES_ACTS)[number] => (MINUTES_ACTS as readonly string[]).includes(act);

export interface AnnexRecord {
  readonly act: 'HEARING_MINUTES_ANNEX';
  readonly number: number;
  readonly text: string;
  readonly minutesSha256: string | null;
  readonly hearingStartsAt: string;
  readonly room: string;
}

const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
const when = (iso: string) => ({ date: formatMoroccoDate(new Date(iso)), time: formatMoroccoTime(new Date(iso)) });
const list = (names: readonly string[]) => names.join(t('documents.orderCopy.separator'));

/** What a party stated, in the words of arts. 8 and 189. */
function declared(d: MinutesRecord['declarations'][number], sum: (cents: bigint) => string): string[] {
  const names = list(d.parties);
  const [party] = d.parties;
  const claim = d.claim
    ? t(d.claim.amountCents === null ? `${T}.claimNoAmount` : `${T}.claim`, { nature: t(`case.claims.nature.${d.claim.nature}`), category: t(`case.claims.category.${d.claim.category}`), ...(d.claim.amountCents === null ? {} : { amount: sum(BigInt(d.claim.amountCents)) }) })
    : '';
  return [
    d.kind === 'CONCILIATION' ? t(`${T}.declared.CONCILIATION`, { names }) : d.kind === 'CLAIM_WITHDRAWN' ? t(`${T}.declared.CLAIM_WITHDRAWN`, { party: party ?? '', claim }) : t(`${T}.declared.ACTION_WITHDRAWN.${d.origin ?? 'ORIGINAL'}`, { party: party ?? '' }),
    ...(d.text === null ? [] : lines(d.text)),
    ...d.represented.map((r) => t(r.specialPower ? `${T}.specialPower` : `${T}.noSpecialPower`, { party: r.party })),
  ];
}

export function minutesBody(record: Readonly<Record<string, unknown>>, sum: (cents: bigint) => string): { title: string; intro: string; paragraphs: readonly string[]; closing: string } {
  if (record.act === 'HEARING_MINUTES_ANNEX') {
    const annex = record as unknown as AnnexRecord;
    return {
      title: t('documents.title.order-copy.HEARING_MINUTES_ANNEX', { number: annex.number }),
      intro: t(`${T}.annexIntro`, { ...when(annex.hearingStartsAt), room: annex.room, number: annex.number }),
      paragraphs: lines(annex.text),
      closing: t(`${T}.annexClosing`, { hash: annex.minutesSha256 ?? '' }),
    };
  }
  const m = record as unknown as MinutesRecord;
  const next = m.decision.nextAt === null ? null : when(m.decision.nextAt);
  return {
    title: t('documents.title.order-copy.HEARING_MINUTES'),
    intro: t(`${T}.intro`, { ...when(m.hearingStartsAt), room: m.room, panel: m.panel, mode: t(`${T}.mode.${m.mode}`), president: m.composition.president, clerk: m.composition.clerk }) + (m.composition.members.length > 0 ? ` ${t(`${T}.members`, { names: list(m.composition.members) })}` : ''),
    paragraphs: [
      t(`${T}.section.attendance`),
      ...m.attendance.map((a) => t(a.counsel ? `${T}.presenceCounsel` : `${T}.presence`, { name: a.name, side: t(`case.parties.side.${a.side}`), state: t(`attendance.state.${a.state}`), ...(a.counsel ? { counsel: a.counsel } : {}) }) + (a.shortNotice ? ` ${t(`${T}.shortNotice`)}` : '')),
      ...(m.prosecution === null ? [] : [t(`attendance.prosecution.${m.prosecution}`)]),
      t(`${T}.section.proceedings`),
      ...lines(m.proceedings),
      t(`${T}.section.submissions`),
      ...m.briefs.map((b) => t(`${T}.brief`, { kind: t(`briefs.kind.${b.kind}`), party: b.party, date: when(b.filedAt).date })),
      ...lines(m.submissions),
      ...m.declarations.flatMap((d) => declared(d, sum)),
      ...(m.briefs.length === 0 && m.submissions === '' && m.declarations.length === 0 ? [t(`${T}.nothingSubmitted`)] : []),
      t(`${T}.section.decision`),
      t(`hearingResults.outcome.${m.decision.kind}`),
      ...(m.decision.reasonCode === null ? [] : [t(`${T}.reason`, { reason: t(`hearingResults.reason.${m.decision.reasonCode}`) })]),
      ...(m.decision.reason === null ? [] : lines(m.decision.reason)),
      ...(next ? [t(m.decision.kind === 'RESERVED' ? `${T}.pronouncement` : `${T}.next`, { ...next, room: m.decision.nextRoom ?? '' })] : []),
    ],
    closing: t(`${T}.closing`),
  };
}
