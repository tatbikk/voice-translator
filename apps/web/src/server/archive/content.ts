import 'server-only';
import { formatMoroccoDate, roleLabelKey, statusLabelKey, type RoleCode } from '@mahkama/core';
import { dateTime, dirhams, longDay } from '@/components/case/format';
import type { Translator } from '@/i18n/translate';
import type { BriefView } from '../briefs/view';
import type { CaseView } from '../cases/view';

// The texts of «تنزيل الملف» (arts. 102 and 621, para. 3: a file lost is made again from what the platform and the parties keep;
// Phase 4, lot 4ك): the data of the file, each brief, and the index. All are written from the page's own view of the requester
// (cases/view.ts), already filtered for him by the core: nothing is read here, and nothing kept from him is counted or named.

const rule = '----------------------------------------';
const block = (title: string, lines: readonly string[], empty: string) => [title, rule, ...(lines.length > 0 ? lines : [empty]), ''];

export function fileDataText(t: Translator, view: CaseView, requestedBy: string, now: Date): string {
  const h = view.header;
  const T = 'archive.data';
  const field = (label: string, value: string) => t('archive.field', { label, value });
  const none = t('archive.none');
  const lines = [
    t(`${T}.title`),
    rule,
    field(t('case.header.number'), `${String(h.number.number)}/${String(h.number.code)}/${String(h.number.year)}`),
    field(t('case.header.nationalRef'), h.nationalRef),
    field(t('case.header.court'), h.courtName),
    field(t('case.header.panel'), h.panelName ?? none),
    field(t('case.header.type'), h.caseType ? t(`case.type.${h.caseType}`) : t('case.type.unknown')),
    field(t('case.header.status'), t(statusLabelKey(h.status as Parameters<typeof statusLabelKey>[0]))),
    field(t('case.header.rapporteur'), h.rapporteurName ?? t('case.header.noRapporteur')),
    field(t('case.header.nextHearing'), h.nextHearing ? dateTime(t, h.nextHearing) : t('case.header.noHearing')),
    field(t(`${T}.requestedBy`), requestedBy),
    field(t(`${T}.requestedAt`), dateTime(t, now)),
    '',
    t('archive.nature'),
    '',
    ...block(
      t('case.tabs.parties'),
      view.parties.flatMap((p) => [
        `${p.displayName} — ${t(`case.parties.side.${p.side}`)}`,
        ...(p.quality ? [`  ${field(t('case.parties.quality'), p.quality)}`] : []),
        ...(p.legalRepresentative ? [`  ${field(t('case.parties.representative'), p.legalRepresentative)}`] : []),
        ...(p.idNumber ? [`  ${field(t(`${T}.idNumber`), p.idNumber)}`] : []),
        `  ${field(t('case.parties.counsel'), p.counsel.length > 0 ? p.counsel.join(t('actions.basis.articleSeparator')) : t('case.parties.noCounsel'))}`,
        ...p.addresses.map((a) => `  ${field(t(`case.parties.address.${a.kind}`), a.value)}`),
      ]),
      none,
    ),
    ...block(
      t('case.tabs.claims'),
      view.claims.map((c) =>
        [t(`case.claims.category.${c.category}`), t(`case.claims.nature.${c.nature}`), c.amountCents === null ? t('case.claims.noAmount') : dirhams(t, c.amountCents), c.parties.join(t('actions.basis.articleSeparator'))].join(' | '),
      ),
      none,
    ),
    ...block(
      t('case.tabs.timeline'),
      view.timeline.map((e) => {
        const key = e.action === 'case.transition.recorded' && e.detailAction ? `actions.${e.detailAction}.label` : `case.timeline.event.${e.action}`;
        const label = t(key);
        return [dateTime(t, e.occurredAt), label === key ? t('case.timeline.event.other') : label, e.actorRole ? t(roleLabelKey(e.actorRole as RoleCode, h.courtDegree)) : t('case.timeline.system')].join(' | ');
      }),
      none,
    ),
    ...block(
      t('case.tabs.services'),
      view.services.map((s) => {
        const at = s.servedAt ?? s.deemedServedAt ?? s.dispatchedAt;
        return [s.party, t(`case.services.purpose.${s.purpose}`), t(`case.services.channel.${s.channel}`), t(`case.services.status.${s.status}`), at ? dateTime(t, at) : none].join(' | ');
      }),
      none,
    ),
    ...block(
      t('case.tabs.deadlines'),
      view.deadlines.map((d) =>
        [t(`case.deadlines.rule.${d.ruleCode}`), d.party ?? none, field(t(`${T}.from`), formatMoroccoDate(d.startsAt)), field(t(`${T}.lastDay`), longDay(d.lastDay)), ...(d.uncertain ? [t(`${T}.uncertain`)] : [])].join(' | '),
      ),
      none,
    ),
    ...block(t('case.tabs.payments'), view.payments.payments.map((p) => [dateTime(t, p.paidAt), dirhams(t, p.amountCents), p.operationRef].join(' | ')), none),
    ...block(t('case.tabs.decisions'), view.decisions.map((d) => [formatMoroccoDate(d.issuedAt), t(`case.decisions.kind.${d.kind}`)].join(' | ')), none),
  ];
  return lines.join('\r\n');
}

/** A brief: its kind, its party, its instant, its state, and its numbered paragraphs, as the page shows them. */
export function briefText(t: Translator, brief: BriefView): string {
  const field = (label: string, value: string) => t('archive.field', { label, value });
  return [
    t(`briefs.kind.${brief.kind}`),
    rule,
    field(t('archive.brief.party'), brief.partyName),
    field(t('archive.brief.filedAt'), dateTime(t, brief.filedAt)),
    field(t('archive.brief.state'), brief.servedAt ? t('archive.brief.served', { date: formatMoroccoDate(brief.servedAt) }) : t(brief.afterReady ? 'archive.brief.afterReady' : 'archive.brief.notServed')),
    ...(brief.textSha256 ? [field(t('archive.brief.sha'), brief.textSha256)] : []),
    ...brief.claims.map((c) => field(t(`case.claims.category.${c.category}`), [t(`case.claims.nature.${c.nature}`), c.amountCents === null ? t('case.claims.noAmount') : dirhams(t, c.amountCents), ...(c.description ? [c.description] : [])].join(' | '))),
    '',
    ...brief.paragraphs.map((p, i) => `${String(i + 1)}. ${p}`),
    '',
  ].join('\r\n');
}

export interface IndexRow {
  /** its name in the archive; null when it could not be included */
  readonly name: string | null;
  readonly title: string;
  readonly depositor: string | null;
  readonly depositedAt: Date;
  readonly sha256: string;
  readonly withdrawn: boolean;
  readonly reason: 'ALTERED' | 'UNAVAILABLE' | null;
}

export function indexText(t: Translator, number: string, rows: readonly IndexRow[], briefs: readonly string[], now: Date): string {
  const field = (label: string, value: string) => t('archive.field', { label, value });
  const included = rows.filter((r) => r.name !== null);
  const left = rows.filter((r) => r.name === null);
  const line = (r: IndexRow) => [
    r.name ?? r.title,
    ...(r.name ? [`  ${field(t('archive.index.document'), r.title)}`] : [`  ${t(`archive.index.reason.${r.reason ?? 'UNAVAILABLE'}`)}`]),
    ...(r.depositor ? [`  ${field(t('archive.index.depositor'), r.depositor)}`] : []),
    `  ${field(t('archive.index.depositedAt'), dateTime(t, r.depositedAt))}`,
    `  ${field(t('archive.index.sha'), r.sha256)}`,
    ...(r.withdrawn ? [`  ${t('case.documents.withdrawn')}`] : []),
  ];
  return [
    t('archive.index.title', { number }),
    rule,
    field(t('archive.data.requestedAt'), dateTime(t, now)),
    '',
    t('archive.nature'),
    t('archive.scope'),
    '',
    ...block(t('archive.index.documents'), included.flatMap(line), t('archive.none')),
    ...block(t('archive.index.briefs'), briefs, t('archive.none')),
    ...(left.length > 0 ? block(t('archive.index.left'), left.flatMap(line), '') : []),
  ].join('\r\n');
}
